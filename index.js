#!/usr/bin/env node
/**
 * archpulse — Live architecture visualization MCP server
 *
 * Real-time dependency graph in your browser while you vibe code.
 * Works with Claude Code and Claude Desktop.
 *
 * Tools:
 *  1. arch_map      — bird's-eye view of the project architecture
 *  2. arch_inspect   — deep dive into a specific module
 *  3. arch_deps      — full upstream/downstream dependency chain
 *  4. arch_hotspots  — complexity hotspots and potential issues
 *  5. arch_visual    — launch interactive force-directed graph in browser
 */
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import path from 'path';
import { fileURLToPath } from 'url';
import { execSync } from 'child_process';
import fs from 'fs';

import { buildDependencyGraph, aggregateModules, parseImports } from './scanner.js';
import { FileWatcher } from './watcher.js';
import { SimpleWebSocketServer } from './websocket.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// ── 项目根目录 ──────────────────────────────────────────
const PROJECT_ROOT = process.env.ARCH_PROJECT_ROOT
  || process.argv[2]
  || path.resolve(process.cwd());

// ── 状态 ────────────────────────────────────────────────
let graph = null;
let modules = null;
let editingFiles = new Set();

function refreshGraph() {
  graph = buildDependencyGraph(PROJECT_ROOT);
  modules = aggregateModules(graph);
}

function getGraphPayload() {
  return {
    modules: modules.modules.map(m => ({
      id: m.id,
      domain: m.domain,
      layer: m.layer,
      fileCount: m.files.length,
      totalLines: m.totalLines,
    })),
    edges: modules.edges,
    editing: [...editingFiles],
    recentChanges: watcher.getRecentChanges(10),
    timestamp: Date.now(),
  };
}

// ── 初始扫描 ─────────────────────────────────────────────
refreshGraph();

// ── WebSocket 服务器 ─────────────────────────────────────
const wsPort = parseInt(process.env.ARCH_WS_PORT || '9210', 10);
const ws = new SimpleWebSocketServer({ port: wsPort });
ws.start();

// ── 文件监听 ─────────────────────────────────────────────
const watcher = new FileWatcher(PROJECT_ROOT);
watcher.start();

watcher.on('change', ({ file }) => {
  editingFiles.add(file);
  // 3 秒后移出编辑状态
  setTimeout(() => {
    editingFiles.delete(file);
    ws.broadcast(getGraphPayload());
  }, 3000);

  refreshGraph();
  ws.broadcast(getGraphPayload());
});

// ── 定期推送（保持连接活跃 + 新客户端能立刻看到数据）────
setInterval(() => {
  if (ws.clientCount > 0) {
    ws.broadcast(getGraphPayload());
  }
}, 5000);

// ── MCP Server ───────────────────────────────────────────
const server = new McpServer({
  name: 'archpulse',
  version: '0.1.0',
});

// ── Tool: arch_map ───────────────────────────────────────
server.tool(
  'arch_map',
  'Get a bird\'s-eye view of the project architecture: modules, layers, file count, lines of code',
  {},
  async () => {
    refreshGraph();

    const layerGroups = {};
    for (const mod of modules.modules) {
      if (!layerGroups[mod.layer]) layerGroups[mod.layer] = [];
      layerGroups[mod.layer].push({
        domain: mod.domain,
        files: mod.files.length,
        lines: mod.totalLines,
        exports: mod.exports.slice(0, 10),
      });
    }

    const summary = {
      project: path.basename(PROJECT_ROOT),
      totalFiles: graph.nodes.length,
      totalLines: graph.nodes.reduce((s, n) => s + n.lineCount, 0),
      totalEdges: graph.edges.length,
      layers: layerGroups,
      topDependencies: graph.nodes
        .sort((a, b) => b.dependedBy.length - a.dependedBy.length)
        .slice(0, 10)
        .map(n => ({ file: n.relPath, dependedBy: n.dependedBy.length })),
    };

    return {
      content: [{ type: 'text', text: JSON.stringify(summary, null, 2) }],
    };
  }
);

// ── Tool: arch_inspect ───────────────────────────────────
server.tool(
  'arch_inspect',
  'Deep dive into a specific module: file list, exports, dependencies',
  { module_name: z.string().describe('Module name or keyword, e.g. "jobs", "auth", "agent"') },
  async ({ module_name }) => {
    refreshGraph();

    const keyword = module_name.toLowerCase();
    const matchingNodes = graph.nodes.filter(n =>
      n.relPath.toLowerCase().includes(keyword) ||
      n.domain.includes(keyword)
    );

    if (matchingNodes.length === 0) {
      return {
        content: [{ type: 'text', text: `No modules found matching "${module_name}"` }],
      };
    }

    const result = matchingNodes.map(n => ({
      file: n.relPath,
      layer: n.layer,
      domain: n.domain,
      lines: n.lineCount,
      exports: n.exports,
      dependsOn: n.dependsOn,
      dependedBy: n.dependedBy,
    }));

    return {
      content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
    };
  }
);

// ── Tool: arch_deps ──────────────────────────────────────
server.tool(
  'arch_deps',
  'Analyze full dependency chain (upstream and downstream) of a file or module',
  { target: z.string().describe('File path or keyword') },
  async ({ target }) => {
    refreshGraph();

    const keyword = target.toLowerCase();
    const node = graph.nodes.find(n =>
      n.relPath.toLowerCase().includes(keyword)
    );

    if (!node) {
      return {
        content: [{ type: 'text', text: `No file found matching "${target}"` }],
      };
    }

    // BFS 找完整依赖链
    function bfs(startId, direction) {
      const visited = new Set();
      const queue = [startId];
      visited.add(startId);
      while (queue.length > 0) {
        const current = queue.shift();
        const currentNode = graph.nodes.find(n => n.relPath === current);
        if (!currentNode) continue;
        const neighbors = direction === 'up' ? currentNode.dependedBy : currentNode.dependsOn;
        for (const neighbor of neighbors) {
          if (!visited.has(neighbor)) {
            visited.add(neighbor);
            queue.push(neighbor);
          }
        }
      }
      visited.delete(startId);
      return [...visited];
    }

    const upstream = bfs(node.relPath, 'up');
    const downstream = bfs(node.relPath, 'down');

    return {
      content: [{
        type: 'text',
        text: JSON.stringify({
          file: node.relPath,
          layer: node.layer,
          domain: node.domain,
          directDependsOn: node.dependsOn,
          directDependedBy: node.dependedBy,
          fullUpstream: upstream,
          fullDownstream: downstream,
          impactScope: `Modifying this file may affect ${upstream.length} upstream file(s)`,
        }, null, 2),
      }],
    };
  }
);

// ── Tool: arch_hotspots ──────────────────────────────────
server.tool(
  'arch_hotspots',
  'Find complexity hotspots: largest files, most depended-on modules, potential issues',
  {},
  async () => {
    refreshGraph();

    const bySize = [...graph.nodes]
      .sort((a, b) => b.lineCount - a.lineCount)
      .slice(0, 10)
      .map(n => ({ file: n.relPath, lines: n.lineCount }));

    const byDepsIn = [...graph.nodes]
      .sort((a, b) => b.dependedBy.length - a.dependedBy.length)
      .slice(0, 10)
      .map(n => ({ file: n.relPath, dependedBy: n.dependedBy.length }));

    const byDepsOut = [...graph.nodes]
      .sort((a, b) => b.dependsOn.length - a.dependsOn.length)
      .slice(0, 10)
      .map(n => ({ file: n.relPath, dependsOn: n.dependsOn.length }));

    // 检测潜在问题
    const issues = [];
    for (const n of graph.nodes) {
      if (n.lineCount > 500) {
        issues.push(`${n.relPath} has ${n.lineCount} lines — consider splitting`);
      }
      if (n.dependedBy.length > 15) {
        issues.push(`${n.relPath} is depended on by ${n.dependedBy.length} files — critical node`);
      }
      if (n.dependsOn.length > 15) {
        issues.push(`${n.relPath} depends on ${n.dependsOn.length} files — high coupling`);
      }
    }

    return {
      content: [{
        type: 'text',
        text: JSON.stringify({
          largestFiles: bySize,
          mostDependedOn: byDepsIn,
          mostDependencies: byDepsOut,
          issues: issues.slice(0, 20),
        }, null, 2),
      }],
    };
  }
);

// ── Tool: arch_visual ────────────────────────────────────
server.tool(
  'arch_visual',
  'Launch live architecture visualization — interactive force-directed graph in browser',
  {},
  async () => {
    const htmlPath = path.join(__dirname, 'visual', 'index.html');

    // 尝试用浏览器打开
    try {
      const platform = process.platform;
      if (platform === 'win32') {
        execSync(`start "" "${htmlPath}"`, { stdio: 'ignore' });
      } else if (platform === 'darwin') {
        execSync(`open "${htmlPath}"`, { stdio: 'ignore' });
      } else {
        execSync(`xdg-open "${htmlPath}" 2>/dev/null || wslview "${htmlPath}" 2>/dev/null`, { stdio: 'ignore' });
      }
    } catch {
      // 静默失败
    }

    return {
      content: [{
        type: 'text',
        text: [
          `Live architecture graph started.`,
          ``,
          `WebSocket: ws://localhost:${wsPort}`,
          `HTML: ${htmlPath}`,
          ``,
          `Browser should open automatically. If not, open the HTML file manually.`,
          ``,
          `Features:`,
          `  - Nodes = modules (size reflects lines of code)`,
          `  - Edges = dependencies (thickness reflects strength)`,
          `  - Colors = layers (route / service / lib / frontend)`,
          `  - Red pulse = currently editing`,
          `  - Yellow highlight = affected modules`,
          `  - Click node to copy module name, then paste to Claude`,
        ].join('\n'),
      }],
    };
  }
);

// ── 启动 ─────────────────────────────────────────────────
const transport = new StdioServerTransport();
await server.connect(transport);
