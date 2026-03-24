# archpulse

**Live architecture visualization for Claude Code.**

See your project's dependency graph update in real-time as you code. An MCP server that scans your codebase, watches for file changes, and streams a live force-directed graph to your browser.

![node >=18](https://img.shields.io/badge/node-%3E%3D18-brightgreen)
![license MIT](https://img.shields.io/badge/license-MIT-blue)

## What it does

```
You write code in Claude Code
        │
        ▼
archpulse watches your files (fs.watch)
        │
        ▼
Re-analyzes import/require dependencies
        │
        ▼
Pushes update via WebSocket
        │
        ▼
Browser graph updates in real-time
  • Currently edited module pulses red
  • Affected dependencies highlight yellow
  • Click any node → copy to clipboard → paste to Claude
```

## Quick Start

### Claude Code

Add to your project's `.mcp.json`:

```json
{
  "mcpServers": {
    "arch": {
      "command": "npx",
      "args": ["-y", "archpulse", "/path/to/your/project"]
    }
  }
}
```

Or if installed locally:

```json
{
  "mcpServers": {
    "arch": {
      "command": "node",
      "args": ["node_modules/archpulse/index.js", "/path/to/your/project"],
      "env": {
        "ARCH_WS_PORT": "9210"
      }
    }
  }
}
```

### Claude Desktop

Add to your Claude Desktop config (`claude_desktop_config.json`):

```json
{
  "mcpServers": {
    "arch": {
      "command": "npx",
      "args": ["-y", "archpulse", "/path/to/your/project"]
    }
  }
}
```

Then ask Claude: **"Show me the architecture"** or **"Launch the architecture graph"**.

## MCP Tools

| Tool | What it does |
|---|---|
| `arch_map` | Bird's-eye view: modules, layers, file counts, line counts |
| `arch_inspect` | Deep dive into a module: files, exports, dependencies |
| `arch_deps` | Full upstream/downstream dependency chain for any file |
| `arch_hotspots` | Complexity hotspots: largest files, highest coupling, issues |
| `arch_visual` | Open the live force-directed graph in your browser |

### Example conversations

```
You: "What does the architecture look like?"
  → Claude calls arch_map, gives you a structured overview

You: "I want to modify the auth module"
  → Claude calls arch_inspect("auth") + arch_deps("auth")
  → Shows you all files, exports, and what depends on auth

You: "What's the riskiest part of this codebase?"
  → Claude calls arch_hotspots
  → Points out god files, high coupling, critical nodes

You: "Show me the live graph"
  → Claude calls arch_visual
  → Browser opens with interactive force-directed graph
  → You see modules as circles, dependencies as lines
  → Click a module → paste to Claude → Claude knows what you picked
```

## Live Visualization

The browser graph features:

- **Force-directed layout** — modules naturally cluster by their dependencies
- **Node size** = lines of code
- **Edge thickness** = dependency strength
- **Colors** = architectural layers:
  - Blue: routes / pages
  - Green: services / components
  - Orange: lib / infrastructure
  - Purple: MCP / contracts
  - Gray: other
- **Red pulse** = file you're currently editing
- **Yellow highlight** = modules affected by your edit
- **Click to copy** — click any node, its name is copied to clipboard. Paste it to Claude and Claude instantly knows which module you're talking about.
- **Drag nodes** — rearrange the layout by dragging
- **Zoom & pan** — scroll to zoom, drag background to pan
- **Recent changes** — bottom-right panel shows a live log of file changes

## How it works

```
┌─────────────────────────────────────────────┐
│              archpulse MCP Server            │
│                                              │
│  scanner.js   — parse imports, build graph   │
│  watcher.js   — fs.watch, detect changes     │
│  websocket.js — push updates to browser      │
│  index.js     — MCP tools + orchestration    │
│                                              │
│  visual/index.html — D3 force graph (1 file) │
└─────────────────────────────────────────────┘
```

1. **Scan** — recursively find all `.js/.ts/.tsx/.jsx` files, parse `import`/`require` statements, build a dependency graph
2. **Classify** — auto-detect layers (route, service, lib, component, page) and domains (auth, jobs, payment, etc.)
3. **Aggregate** — group files into modules by domain + layer
4. **Watch** — `fs.watch` on all directories, debounce changes, re-scan on edit
5. **Stream** — WebSocket broadcasts the graph to all connected browsers every time something changes

## Supported languages

Currently parses `import`/`require` in:
- `.js`, `.mjs`, `.cjs`
- `.ts`, `.tsx`
- `.jsx`
- `.vue`, `.svelte`

Supports `@/` path aliases (Next.js convention).

## Configuration

| Environment Variable | Default | Description |
|---|---|---|
| `ARCH_PROJECT_ROOT` | `cwd` | Project root to scan |
| `ARCH_WS_PORT` | `9210` | WebSocket server port |

You can also pass the project root as a CLI argument:

```bash
npx archpulse /path/to/your/project
```

## Zero dependencies (almost)

The only runtime dependency is `@modelcontextprotocol/sdk`. Everything else is built-in Node.js:

- File scanning: `fs.readdirSync`
- File watching: `fs.watch`
- WebSocket: raw `http` + crypto handshake (no `ws` package)
- Visualization: single HTML file with D3 from CDN
- Import parsing: regex (no AST parser needed for 95% accuracy)

## License

MIT
