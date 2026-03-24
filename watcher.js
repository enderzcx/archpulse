/**
 * watcher.js — 监听文件变化，增量更新依赖图，推送到 WebSocket 客户端
 */
import fs from 'fs';
import path from 'path';
import { EventEmitter } from 'events';

const IGNORE_DIRS = new Set([
  'node_modules', '.git', '.next', 'dist', 'build', '.worktrees',
  '.codex-agents', '.codex-run', '.codepilot-uploads', 'mcp-arch-server'
]);

const CODE_EXTENSIONS = new Set([
  '.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.vue', '.svelte'
]);

export class FileWatcher extends EventEmitter {
  constructor(rootDir, opts = {}) {
    super();
    this.rootDir = rootDir;
    this.debounceMs = opts.debounceMs || 300;
    this.watchers = [];
    this._pending = null;
    this._recentChanges = []; // { file, type, time }
  }

  start() {
    this._watchDir(this.rootDir, 0);
    return this;
  }

  stop() {
    for (const w of this.watchers) {
      try { w.close(); } catch {}
    }
    this.watchers = [];
  }

  getRecentChanges(limit = 10) {
    return this._recentChanges.slice(-limit);
  }

  _watchDir(dir, depth) {
    if (depth > 8) return;

    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }

    try {
      const watcher = fs.watch(dir, (eventType, filename) => {
        if (!filename) return;
        if (filename.startsWith('.') || filename.startsWith('tmp-')) return;

        const fullPath = path.join(dir, filename);
        const ext = path.extname(filename);

        if (!CODE_EXTENSIONS.has(ext)) return;

        const relPath = path.relative(this.rootDir, fullPath).replace(/\\/g, '/');

        // 记录变更
        this._recentChanges.push({
          file: relPath,
          type: eventType,
          time: Date.now(),
        });
        if (this._recentChanges.length > 50) {
          this._recentChanges = this._recentChanges.slice(-50);
        }

        // 防抖
        if (this._pending) clearTimeout(this._pending);
        this._pending = setTimeout(() => {
          this.emit('change', {
            file: relPath,
            type: eventType,
            fullPath,
          });
        }, this.debounceMs);
      });
      this.watchers.push(watcher);
    } catch {
      // 某些目录可能没权限
    }

    for (const entry of entries) {
      if (IGNORE_DIRS.has(entry.name)) continue;
      if (entry.name.startsWith('.')) continue;
      if (entry.isDirectory()) {
        this._watchDir(path.join(dir, entry.name), depth + 1);
      }
    }
  }
}
