/**
 * scanner.js — 扫描项目文件，解析 import/require 依赖，构建依赖图
 */
import fs from 'fs';
import path from 'path';

const IGNORE_DIRS = new Set([
  'node_modules', '.git', '.next', 'dist', 'build', '.worktrees',
  '.codex-agents', '.codex-run', '.codepilot-uploads', '.ai-context',
  'public', '.claude'
]);

const CODE_EXTENSIONS = new Set([
  '.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.vue', '.svelte'
]);

/**
 * 递归扫描目录，返回所有代码文件
 */
export function scanFiles(rootDir, opts = {}) {
  const files = [];
  const maxDepth = opts.maxDepth || 10;

  function walk(dir, depth) {
    if (depth > maxDepth) return;
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.name.startsWith('.') && IGNORE_DIRS.has(entry.name)) continue;
      if (IGNORE_DIRS.has(entry.name)) continue;

      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(fullPath, depth + 1);
      } else if (entry.isFile() && CODE_EXTENSIONS.has(path.extname(entry.name))) {
        // 跳过 tmp 文件
        if (entry.name.startsWith('tmp-')) continue;
        files.push(fullPath);
      }
    }
  }

  walk(rootDir, 0);
  return files;
}

/**
 * 解析单个文件的 import/require 语句
 */
export function parseImports(filePath) {
  let content;
  try {
    content = fs.readFileSync(filePath, 'utf-8');
  } catch {
    return { imports: [], lineCount: 0, exports: [] };
  }

  const lines = content.split('\n');
  const lineCount = lines.length;
  const imports = [];
  const exports = [];

  // 匹配 import ... from '...'
  const importFromRe = /import\s+(?:(?:\{[^}]*\}|[^{}\s,]+)(?:\s*,\s*(?:\{[^}]*\}|[^{}\s,]+))*\s+from\s+)?['"]([^'"]+)['"]/g;
  // 匹配 require('...')
  const requireRe = /require\s*\(\s*['"]([^'"]+)['"]\s*\)/g;
  // 匹配 export function/const/class
  const exportRe = /export\s+(?:default\s+)?(?:async\s+)?(?:function|const|let|var|class)\s+(\w+)/g;

  let match;
  while ((match = importFromRe.exec(content))) {
    imports.push(match[1]);
  }
  while ((match = requireRe.exec(content))) {
    imports.push(match[1]);
  }
  while ((match = exportRe.exec(content))) {
    exports.push(match[1]);
  }

  return { imports, lineCount, exports };
}

/**
 * 解析导入路径，转换为实际文件路径
 */
function resolveImportPath(importPath, fromFile, rootDir) {
  // 跳过 node_modules 包
  if (!importPath.startsWith('.') && !importPath.startsWith('/') && !importPath.startsWith('@/')) {
    return null;
  }

  // 处理 @/ 别名 (Next.js)
  let resolved;
  if (importPath.startsWith('@/')) {
    // 在 agent-network 里 @/ 指向项目根
    const agentNetworkRoot = path.join(rootDir, 'agent-network');
    resolved = path.join(agentNetworkRoot, importPath.slice(2));
  } else {
    resolved = path.resolve(path.dirname(fromFile), importPath);
  }

  // 尝试不同的扩展名
  const extensions = ['', '.js', '.ts', '.tsx', '.jsx', '.mjs', '/index.js', '/index.ts', '/index.tsx'];
  for (const ext of extensions) {
    const candidate = resolved + ext;
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return null;
}

/**
 * 构建完整依赖图
 */
export function buildDependencyGraph(rootDir) {
  const files = scanFiles(rootDir);
  const nodes = new Map(); // filePath → nodeData
  const edges = [];        // { source, target }

  // 第一遍：收集所有节点
  for (const filePath of files) {
    const { imports, lineCount, exports } = parseImports(filePath);
    const relPath = path.relative(rootDir, filePath).replace(/\\/g, '/');
    const layer = detectLayer(relPath);
    const domain = detectDomain(relPath);

    nodes.set(filePath, {
      id: relPath,
      filePath,
      relPath,
      lineCount,
      imports,
      exports,
      layer,
      domain,
      dependsOn: [],
      dependedBy: [],
    });
  }

  // 第二遍：解析依赖关系
  for (const [filePath, node] of nodes) {
    for (const imp of node.imports) {
      const resolved = resolveImportPath(imp, filePath, rootDir);
      if (resolved && nodes.has(resolved)) {
        const targetNode = nodes.get(resolved);
        node.dependsOn.push(targetNode.relPath);
        targetNode.dependedBy.push(node.relPath);
        edges.push({ source: node.relPath, target: targetNode.relPath });
      }
    }
  }

  return { nodes: [...nodes.values()], edges };
}

/**
 * 检测文件属于哪个层级
 */
function detectLayer(relPath) {
  if (relPath.startsWith('agent-network/app/')) return 'page';
  if (relPath.startsWith('agent-network/components/')) return 'component';
  if (relPath.startsWith('agent-network/lib/')) return 'frontend-lib';
  if (relPath.startsWith('backend/routes/')) return 'route';
  if (relPath.startsWith('backend/services/')) return 'service';
  if (relPath.startsWith('backend/lib/loops/')) return 'loop';
  if (relPath.startsWith('backend/lib/')) return 'lib';
  if (relPath.startsWith('backend/mcp/')) return 'mcp';
  if (relPath.startsWith('backend/contracts/')) return 'contract';
  if (relPath.startsWith('backend/runtime/')) return 'runtime';
  if (relPath.startsWith('backend/cli/')) return 'cli';
  return 'other';
}

/**
 * 检测文件属于哪个业务域
 */
function detectDomain(relPath) {
  const name = path.basename(relPath).toLowerCase();
  if (name.includes('job') || name.includes('escrow')) return 'jobs';
  if (name.includes('agent001') || name.includes('orchestrat')) return 'agent';
  if (name.includes('identity') || name.includes('auth') || name.includes('session')) return 'identity';
  if (name.includes('x402') || name.includes('payment') || name.includes('receipt')) return 'payment';
  if (name.includes('mcp') || name.includes('tool')) return 'mcp';
  if (name.includes('trust') || name.includes('anchor') || name.includes('onchain')) return 'trust';
  if (name.includes('market') || name.includes('trade') || name.includes('price')) return 'market';
  if (name.includes('a2a') || name.includes('network') || name.includes('discovery')) return 'network';
  if (name.includes('news') || name.includes('feed') || name.includes('data')) return 'data';
  return 'core';
}

/**
 * 聚合成模块级别的视图（用于可视化）
 */
export function aggregateModules(graph) {
  const modules = new Map();

  for (const node of graph.nodes) {
    // 按 domain + layer 聚合
    const key = `${node.domain}:${node.layer}`;
    if (!modules.has(key)) {
      modules.set(key, {
        id: key,
        domain: node.domain,
        layer: node.layer,
        files: [],
        totalLines: 0,
        exports: [],
      });
    }
    const mod = modules.get(key);
    mod.files.push(node.relPath);
    mod.totalLines += node.lineCount;
    mod.exports.push(...node.exports);
  }

  // 聚合模块间的边
  const moduleEdges = new Map();
  for (const edge of graph.edges) {
    const sourceNode = graph.nodes.find(n => n.relPath === edge.source);
    const targetNode = graph.nodes.find(n => n.relPath === edge.target);
    if (!sourceNode || !targetNode) continue;

    const sourceKey = `${sourceNode.domain}:${sourceNode.layer}`;
    const targetKey = `${targetNode.domain}:${targetNode.layer}`;
    if (sourceKey === targetKey) continue;

    const edgeKey = `${sourceKey}→${targetKey}`;
    moduleEdges.set(edgeKey, (moduleEdges.get(edgeKey) || 0) + 1);
  }

  const edges = [...moduleEdges.entries()].map(([key, weight]) => {
    const [source, target] = key.split('→');
    return { source, target, weight };
  });

  return { modules: [...modules.values()], edges };
}
