import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { DEV_EVENT_CODES, DEV_EVENTS_ORIGIN_ENV, DEV_EVENTS_PORT_ENV, DEV_EVENTS_ROUTES, DEV_SUITE_DEFAULT_PORT, DEV_TRIGGER_HEADER } from '@nakama/contracts/devEvents';
import type { DevEventHub } from './hub.js';

/** The dev port from the flag; null (off) unless it is a whole number from 1024 to 65535. */
export function devEventsPort(env: NodeJS.ProcessEnv = process.env): number | null {
  const raw = env[DEV_EVENTS_PORT_ENV]?.trim();
  if (!raw || !/^\d{4,5}$/.test(raw)) return null;
  const port = Number(raw);
  return port >= 1024 && port <= 65535 ? port : null;
}

/** The one dev trigger: hear the given audio and send it as a spoken turn. Resolves with the turn's trace. */
export type VoiceTurnTrigger = (pcm: string) => Promise<{ trace: string | null; status: number }>;

/** The voice-out dev trigger: hand a fixture reply line to the mouth under `trace` (or a fresh one). */
export type ReplyTrigger = (trace: unknown) => { trace: string; sayId: string };

export interface DevEventServer { port: number; close(): Promise<void> }

/** The largest trigger body: the hearing path's own ten seconds of 16 kHz float32, base64, plus the JSON around it. */
const TRIGGER_BODY_MAX = 1_400_000;
/** The most live SSE readers at once; one more gets 503. */
export const DEV_EVENT_READERS_MAX = 8;
/** The Dev Suite page's default origin. */
export const DEV_SUITE_ORIGIN = `http://127.0.0.1:${DEV_SUITE_DEFAULT_PORT}`;
const EXACT_LOOPBACK_ORIGIN = /^http:\/\/127\.0\.0\.1:\d{1,5}$/;

/** The one page origin the port answers: the override when it is an exact `http://127.0.0.1:<port>`, else the Dev Suite's. */
export function devEventsOrigin(env: NodeJS.ProcessEnv = process.env): string {
  const raw = env[DEV_EVENTS_ORIGIN_ENV]?.trim();
  return raw && EXACT_LOOPBACK_ORIGIN.test(raw) ? raw : DEV_SUITE_ORIGIN;
}

/**
 * The dev-event port: plain `node:http` on 127.0.0.1, opened only when the flag names a port, and separate from the
 * daemon's control server (its local control guard stays as it is). Only the Dev Suite page's origin may read it
 * (`allowedOrigin`, see `devEventsOrigin`); a request with no Origin (a script) is let through; any other origin is
 * refused, and a Host that is not `127.0.0.1:<this port>` is refused (DNS rebinding). The trigger needs the dev
 * header, so another origin's POST needs a preflight, which is refused. One trigger turn runs at a time (429), and
 * at most `DEV_EVENT_READERS_MAX` readers attach (503).
 */
export async function startDevEventServer(opts: { port: number; hub: DevEventHub; trigger?: VoiceTurnTrigger; reply?: ReplyTrigger; allowedOrigin?: string }): Promise<DevEventServer> {
  const { hub, trigger, reply } = opts;
  const allowedOrigin = opts.allowedOrigin ?? DEV_SUITE_ORIGIN;
  const sockets = new Set<ServerResponse>();
  let triggerBusy = false;
  const server = createServer((req, res) => {
    const origin = req.headers.origin;
    const host = req.headers.host ?? '';
    const address = server.address();
    const port = address && typeof address === 'object' ? address.port : opts.port;
    if (host !== `127.0.0.1:${port}`) return refuse(res, 421, 'wrong host');
    if (origin !== undefined && origin !== allowedOrigin) return refuse(res, 403, 'origin refused');
    if (origin) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
    }
    const path = (req.url ?? '/').split('?')[0];
    if (req.method === 'OPTIONS') {
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST');
      res.setHeader('Access-Control-Allow-Headers', `content-type, ${DEV_TRIGGER_HEADER}`);
      res.writeHead(204).end();
      return;
    }
    if (req.method === 'GET' && path === DEV_EVENTS_ROUTES.stream) {
      if (sockets.size >= DEV_EVENT_READERS_MAX) return refuse(res, 503, `at most ${DEV_EVENT_READERS_MAX} readers`);
      res.on('error', () => {}); // a write after the reader left must never become an uncaught error
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
      res.write(': attached\n\n'); // a comment line sends the headers now, so a reader opens even on an empty ring
      for (const event of hub.recent()) res.write(`data: ${JSON.stringify(event)}\n\n`);
      sockets.add(res);
      const detach = (): void => { off(); sockets.delete(res); };
      const off = hub.subscribe(event => {
        // A reader that fell behind is dropped, never buffered: unsubscribed first, so no later event writes to it.
        if (res.writableLength > 256_000) { detach(); res.end(); return; }
        res.write(`data: ${JSON.stringify(event)}\n\n`);
      });
      req.on('close', detach);
      return;
    }
    if (req.method === 'GET' && path === DEV_EVENTS_ROUTES.recent) return json(res, 200, { events: hub.recent() });
    if (req.method === 'GET' && path === DEV_EVENTS_ROUTES.codes) return json(res, 200, { codes: DEV_EVENT_CODES });
    if (req.method === 'POST' && path === DEV_EVENTS_ROUTES.voiceTurn && trigger) {
      if (req.headers[DEV_TRIGGER_HEADER] !== '1') return refuse(res, 403, `the ${DEV_TRIGGER_HEADER} header is required`);
      if (triggerBusy) return refuse(res, 429, 'a trigger turn is already running');
      triggerBusy = true;
      void readBody(req).then(async body => {
        const pcm = (body as { pcm?: unknown } | null)?.pcm;
        if (typeof pcm !== 'string') return refuse(res, 400, 'pcm required');
        try { json(res, 200, await trigger(pcm)); }
        catch (error) { json(res, 500, { error: error instanceof Error ? error.message : String(error) }); }
      }, () => refuse(res, 400, 'bad body')).finally(() => { triggerBusy = false; });
      return;
    }
    if (req.method === 'POST' && path === DEV_EVENTS_ROUTES.reply && reply) {
      if (req.headers[DEV_TRIGGER_HEADER] !== '1') return refuse(res, 403, `the ${DEV_TRIGGER_HEADER} header is required`);
      void readBody(req).then(body => json(res, 200, reply((body as { trace?: unknown } | null)?.trace)), () => refuse(res, 400, 'bad body'));
      return;
    }
    refuse(res, 404, 'not found');
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(opts.port, '127.0.0.1', () => { server.off('error', reject); resolve(); });
  });
  const address = server.address();
  return {
    port: address && typeof address === 'object' ? address.port : opts.port,
    close: () => new Promise<void>(resolve => {
      for (const res of sockets) res.end();
      server.close(() => resolve());
    }),
  };
}

function json(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(body));
}
function refuse(res: ServerResponse, status: number, error: string): void { json(res, status, { error }); }
function readBody(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > TRIGGER_BODY_MAX) { reject(new Error('too large')); req.destroy(); return; }
      chunks.push(chunk);
    });
    req.on('end', () => { try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch (error) { reject(error); } });
    req.on('error', reject);
  });
}
