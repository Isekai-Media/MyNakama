// The panel a user would see, served the way the dev server serves it: the ui build as files (any other path gets
// index.html, the app's router takes it from there) and the daemon's routes (/api, /plugin, /ws, /avatar) passed
// through, WebSocket upgrades included. One server for both sources, so the payload needs no vite.
import { createServer, request } from 'node:http';
import { connect } from 'node:net';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { extname, join, normalize, relative, isAbsolute } from 'node:path';
import { once } from 'node:events';

const DAEMON_PREFIXES = ['/api', '/plugin', '/ws', '/avatar'];

const TYPES = {
  '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
  '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.wasm': 'application/wasm', '.glb': 'model/gltf-binary',
  '.wav': 'audio/wav', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg',
};

/** True when the path belongs to the daemon (a prefix, then the end or a slash or a query). */
export function toDaemon(path) {
  return DAEMON_PREFIXES.some((p) => path === p || path.startsWith(`${p}/`) || path.startsWith(`${p}?`));
}

async function fileFor(dist, pathname) {
  const file = normalize(join(dist, decodeURIComponent(pathname)));
  const rel = relative(dist, file);
  if (rel.startsWith('..') || isAbsolute(rel)) return null;
  try { return (await stat(file)).isFile() ? file : null; } catch { return null; }
}

export async function startPanel({ dist, port, daemonPort }) {
  const server = createServer(async (req, res) => {
    const { pathname } = new URL(req.url, 'http://x');
    if (toDaemon(pathname)) {
      const upstream = request({ host: '127.0.0.1', port: daemonPort, method: req.method, path: req.url, headers: { ...req.headers, host: `127.0.0.1:${daemonPort}` } }, (up) => {
        res.writeHead(up.statusCode ?? 502, up.headers);
        up.pipe(res);
      });
      upstream.on('error', () => { if (!res.headersSent) res.writeHead(502); res.end(); });
      req.pipe(upstream);
      return;
    }
    const file = (await fileFor(dist, pathname)) ?? join(dist, 'index.html');
    res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-cache' });
    createReadStream(file).pipe(res);
  });
  server.on('upgrade', (req, socket, head) => {
    const { pathname } = new URL(req.url, 'http://x');
    if (!toDaemon(pathname)) { socket.destroy(); return; }
    const up = connect(daemonPort, '127.0.0.1', () => {
      const headers = { ...req.headers, host: `127.0.0.1:${daemonPort}` };
      const lines = Object.entries(headers).flatMap(([k, v]) => (Array.isArray(v) ? v : [v]).map((x) => `${k}: ${x}`));
      up.write(`${req.method} ${req.url} HTTP/1.1\r\n${lines.join('\r\n')}\r\n\r\n`);
      if (head?.length) up.write(head);
      up.pipe(socket);
      socket.pipe(up);
    });
    const drop = () => { up.destroy(); socket.destroy(); };
    up.on('error', drop);
    socket.on('error', drop);
  });
  server.listen(port, '127.0.0.1');
  await once(server, 'listening');
  const sockets = new Set();
  server.on('connection', (s) => { sockets.add(s); s.on('close', () => sockets.delete(s)); });
  return {
    origin: `http://127.0.0.1:${port}`,
    stop: async () => { for (const s of sockets) s.destroy(); await new Promise((ok) => server.close(ok)); },
  };
}
