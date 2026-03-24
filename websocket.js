/**
 * websocket.js — 最小 WebSocket 服务器（零依赖，纯 Node.js 实现）
 */
import { createServer } from 'http';
import crypto from 'crypto';

export class SimpleWebSocketServer {
  constructor(opts = {}) {
    this.port = opts.port || 9210;
    this.clients = new Set();
    this.server = null;
  }

  start() {
    this.server = createServer((req, res) => {
      // 允许 CORS 的 HTTP 请求（给 visual/index.html 用）
      res.writeHead(200, {
        'Content-Type': 'text/plain',
        'Access-Control-Allow-Origin': '*',
      });
      res.end('mcp-arch-server ws ok');
    });

    this.server.on('upgrade', (req, socket) => {
      const key = req.headers['sec-websocket-key'];
      if (!key) {
        socket.destroy();
        return;
      }

      const acceptKey = crypto
        .createHash('sha1')
        .update(key + '258EAFA5-E914-47DA-95CA-5AB9ADBA40B5')
        .digest('base64');

      socket.write(
        'HTTP/1.1 101 Switching Protocols\r\n' +
        'Upgrade: websocket\r\n' +
        'Connection: Upgrade\r\n' +
        `Sec-WebSocket-Accept: ${acceptKey}\r\n` +
        '\r\n'
      );

      this.clients.add(socket);
      socket.on('close', () => this.clients.delete(socket));
      socket.on('error', () => this.clients.delete(socket));
    });

    this.server.listen(this.port, () => {
      // 静默启动
    });

    return this;
  }

  broadcast(data) {
    const json = typeof data === 'string' ? data : JSON.stringify(data);
    const payload = Buffer.from(json, 'utf-8');

    // WebSocket 帧编码
    let frame;
    if (payload.length < 126) {
      frame = Buffer.alloc(2 + payload.length);
      frame[0] = 0x81; // text frame
      frame[1] = payload.length;
      payload.copy(frame, 2);
    } else if (payload.length < 65536) {
      frame = Buffer.alloc(4 + payload.length);
      frame[0] = 0x81;
      frame[1] = 126;
      frame.writeUInt16BE(payload.length, 2);
      payload.copy(frame, 4);
    } else {
      frame = Buffer.alloc(10 + payload.length);
      frame[0] = 0x81;
      frame[1] = 127;
      frame.writeBigUInt64BE(BigInt(payload.length), 2);
      payload.copy(frame, 10);
    }

    for (const client of this.clients) {
      try {
        client.write(frame);
      } catch {
        this.clients.delete(client);
      }
    }
  }

  stop() {
    for (const client of this.clients) {
      try { client.destroy(); } catch {}
    }
    this.clients.clear();
    if (this.server) {
      this.server.close();
    }
  }

  get clientCount() {
    return this.clients.size;
  }
}
