import type { FastifyInstance } from 'fastify';
import type { NakamaSettings } from '../settings/types.js';

/** Matches the panel's default; installations with a different panel set panelPort. */
const DEFAULT_PANEL_PORT = 1421;
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]']);
const TAURI_ORIGINS = ['http://tauri.localhost', 'tauri://localhost'];
const CORS_METHODS = ['GET', 'HEAD', 'POST', 'PUT', 'DELETE', 'OPTIONS'];
/** What a preflight from an allowed origin may ask to send. `x-nakama-ui` is the panel's own mark on a write (the
 *  notebook's and the screenshots' routes need it, `routes/notebook.ts` `fromPanel`): without it here the desktop
 *  window's own writes were refused at the preflight. The origin is checked first, so
 *  only the app's own window is ever told it may send it. */
const CORS_HEADERS = ['content-type', 'x-nakama-ui', 'x-nakama-panel'];
const REFUSAL_LOG_WINDOW_MS = 60_000;
const REFUSAL_LOG_CAP_PER_ORIGIN = 1;
const REFUSAL_LOG_MAX_ORIGINS = 256;

function isLoopbackHost(host: string | undefined): boolean {
  if (!host) return false;
  const match = /^(localhost|127\.0\.0\.1|\[::1\])(?::([0-9]+))?$/i.exec(host);
  return !!match && (match[2] === undefined || (Number(match[2]) > 0 && Number(match[2]) <= 65535));
}

/** Register at the root before routes, so HTTP and WS upgrades share the same gate. */
export function installLocalControlGuard(
  app: FastifyInstance,
  settings: Pick<NakamaSettings, 'host' | 'port' | 'panelPort'>,
): void {
  const panelPort = settings.panelPort ?? DEFAULT_PANEL_PORT;
  if (!Number.isInteger(panelPort) || panelPort < 1 || panelPort > 65535) {
    throw new Error('Invalid panelPort for local control origins');
  }
  const allowedOrigins = new Set([
    ...Array.from(LOOPBACK_HOSTS, (host) => new URL(`http://${host}:${panelPort}`).origin),
    ...TAURI_ORIGINS,
  ]);
  // Keep existing keys for the whole window: rotating origins cannot evict a
  // repeated offender and reopen its log budget. The total budget is bounded too.
  const refusalCounts = new Map<string, number>();
  let refusalWindowStart = Date.now();
  const warnRefusal = (origin: string | undefined, host: string | undefined, reason: string): void => {
    const now = Date.now();
    if (now < refusalWindowStart || now - refusalWindowStart >= REFUSAL_LOG_WINDOW_MS) {
      refusalCounts.clear();
      refusalWindowStart = now;
    }
    const key = origin === undefined ? `host:${host ?? ''}` : `origin:${origin}`;
    const count = refusalCounts.get(key) ?? 0;
    if (count >= REFUSAL_LOG_CAP_PER_ORIGIN || (!refusalCounts.has(key) && refusalCounts.size >= REFUSAL_LOG_MAX_ORIGINS)) return;
    refusalCounts.set(key, count + 1);
    app.log.warn({ origin, host, reason }, 'Local control request refused');
  };
  const daemonHost = settings.host === '::1' ? '[::1]' : settings.host;
  if (LOOPBACK_HOSTS.has(daemonHost)) {
    for (const host of LOOPBACK_HOSTS) {
      allowedOrigins.add(new URL(`http://${host}:${settings.port}`).origin);
    }
  }

  app.addHook('onRequest', async (request, reply) => {
    const origin = request.headers.origin;
    // Browser-free probes/scripts omit Origin. Browsers send it on cross-site
    // mutations and WS upgrades; Host also blocks same-origin DNS rebinding.
    // Check the actual Host, never forwarded headers supplied by a caller.
    if (!isLoopbackHost(request.headers.host) || (origin !== undefined && !allowedOrigins.has(origin))) {
      warnRefusal(origin, request.headers.host, !isLoopbackHost(request.headers.host) ? 'host_not_loopback' : 'origin_not_allowed');
      return reply.code(403).send({ error: 'forbidden' });
    }
    reply.header('Vary', 'Origin');
    if (origin !== undefined) {
      reply.header('Access-Control-Allow-Origin', origin);
      if (request.method === 'OPTIONS' && request.headers['access-control-request-method']) {
        const method = request.headers['access-control-request-method'];
        const headers = String(request.headers['access-control-request-headers'] ?? '')
          .split(',').map(header => header.trim().toLowerCase()).filter(Boolean);
        if (!CORS_METHODS.includes(String(method)) || headers.some(header => !CORS_HEADERS.includes(header))) {
          warnRefusal(origin, request.headers.host, 'preflight_not_allowed');
          return reply.code(403).send({ error: 'forbidden' });
        }
        reply.header('Access-Control-Allow-Methods', CORS_METHODS.join(', '));
        reply.header('Access-Control-Allow-Headers', CORS_HEADERS.join(', '));
        return reply.code(204).send();
      }
    }
  });
}
