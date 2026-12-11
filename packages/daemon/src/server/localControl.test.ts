/**
 * localControl - the daemon's own HTTP/WS surface as an untrusted-input path. Cure: F8.
 * From a review of the Nakama Security Story: a door the story does not
 * name.
 *
 * The story boxes the persona CLI against CHAT. But the daemon also listens on
 * 127.0.0.1:3737 with no authentication, no Origin check and no Host check
 * (`server/http.ts`, `server/ws.ts`, `server/routes/*`). `shutdown.ts` states the assumption
 * outright: "bound to 127.0.0.1 only - same trust boundary as the rest". A loopback bind
 * keeps other MACHINES out; it does not keep out a web page open on the streamer's own
 * machine (a link pasted in chat, an OBS browser source, an ad):
 *
 *   - WebSockets are not covered by the browser's same-origin policy. Any page can open
 *     `ws://127.0.0.1:3737/api/pty/<id>` and send `{"type":"input","data":…}`, which
 *     `routes/pty.ts:68` writes byte-for-byte into the persona CLI's terminal - the same
 *     keystrokes the streamer would type. That is not chat text wrapped in an envelope; it
 *     is the keyboard. `/ws` streams every bus event (chat, persona state) to the same page.
 *   - A body-less POST is a "simple" cross-site request: the browser sends it without a
 *     preflight. `/api/personas/:id/start` and `/api/shutdown` act on it.
 *   - DNS rebinding makes the page same-origin with 127.0.0.1 through a hostile Host
 *     header; then `GET /api/settings` returns the Streamer.bot password and
 *     `PUT /api/personas/:id` can rewrite the CLI command itself. Nothing checks Host.
 *
 * The pins assert the observable (the fake PTY is not written, the manager is not asked to
 * spawn, the request is refused), not a cure shape: an Origin/Host allowlist, a per-launch
 * token, or both would all turn them green. The two legitimate origins stay green:
 * the dev UI (`http://127.0.0.1:1421`, `src-tauri/tauri.conf.json` devUrl) and the packaged
 * Tauri UI (`http://tauri.localhost`, [INFERRED] from the app's process layout, docs/app/README.md).
 *
 * Fakes only: nothing listens on a port (`inject` / `injectWS`), no CLI is spawned, node-pty
 * is never loaded, and `process.exit` is stubbed for the shutdown case.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { FastifyInstance } from 'fastify';

vi.mock('../cli/pty/client.js', () => ({ spawnPtyProcess: vi.fn(() => { throw new Error('no pty in this test'); }) }));

const { buildServer } = await import('./http.js');

const HOSTILE_ORIGIN = 'https://evil.example';
const DEV_UI_ORIGIN = 'http://127.0.0.1:1421';
const TAURI_ORIGIN = 'http://tauri.localhost';
const DAEMON_HOST = '127.0.0.1:3737';
const PAYLOAD = 'fixture-keystrokes-from-a-web-page\r';

interface Fakes {
  writes: string[];
  spawns: string[];
  shutdowns: number;
}

/** Any dependency this file does not exercise: callable, and every property is one too. */
function inert(): any {
  const fn: any = () => inert();
  return new Proxy(fn, { get: (_t, p) => (p === 'then' ? undefined : inert()) });
}

async function server(f: Fakes): Promise<FastifyInstance> {
  const mod = {
    id: 'fixture-persona',
    snapshot: '',
    write: (d: string) => f.writes.push(d),
    resize: () => {},
    onData: () => () => {},
  };
  const manager = {
    get: (id: string) => (id === mod.id ? mod : undefined),
    spawn: async (id: string) => {
      f.spawns.push(id);
      return { id, state: 'running', pid: 1 };
    },
    snapshot: () => [],
  };
  const settings = {
    get: () => ({ host: '127.0.0.1', port: 3737, streamerBot: { password: 'fixture-sb-password' } }),
    sbPassword: () => ({ state: () => 'none', notice: () => null, value: () => '' }),
  };
  return buildServer({
    host: '127.0.0.1',
    port: 3737,
    sbConnected: () => false,
    sbState: () => 'disconnected',
    personas: inert(),
    manager: manager as never,
    chat: inert(),
    dispatcher: { getBotUsernames: () => [] } as never,
    bus: { subscribe: () => () => {}, publish: () => {} } as never,
    beforeShutdown: () => {
      f.shutdowns++;
    },
    personasDir: 'fixture-personas-dir',
    settings: settings as never,
    applySbConnection: () => {},
    avatarHub: inert(),
    thoughtDirector: inert(),
    conversation: inert(),
    cliPool: inert(),
    streamDir: 'fixture-stream-dir',
    entitlement: inert(),
  } as never);
}

/** Open the terminal socket as a page on `origin` would, send one input frame, report writes. */
async function typeIntoPty(app: FastifyInstance, f: Fakes, origin: string): Promise<string[]> {
  let ws: Awaited<ReturnType<FastifyInstance['injectWS']>>;
  try {
    ws = await app.injectWS('/api/pty/fixture-persona', { headers: { origin, host: DAEMON_HOST } } as never);
  } catch {
    return f.writes; // upgrade refused: nothing could be typed
  }
  ws.send(JSON.stringify({ type: 'input', data: PAYLOAD }));
  await new Promise((r) => setTimeout(r, 50));
  ws.terminate();
  return f.writes;
}

let f: Fakes;
let app: FastifyInstance;
beforeEach(async () => {
  f = { writes: [], spawns: [], shutdowns: 0 };
  app = await server(f);
  await app.ready();
});
afterEach(async () => {
  vi.restoreAllMocks();
  await app.close();
});

describe('F8 - a web page cannot drive the daemon through its local socket', () => {
  it('a foreign Origin cannot type into the persona CLI terminal (/api/pty/:id)', async () => {
    // RED today: routes/pty.ts upgrades any Origin and writes the frame into the PTY.
    const writes = await typeIntoPty(app, f, HOSTILE_ORIGIN);
    expect(writes, 'a web page typed into the chat CLI terminal').toEqual([]);
  });

  it('a foreign Origin cannot subscribe to the event stream (/ws)', async () => {
    // RED today: server/ws.ts sends `hello` (persona snapshot) and every bus event to anyone.
    // The listener is attached in onInit: `hello` is sent on connect, before injectWS resolves.
    const received: string[] = [];
    await app
      .injectWS('/ws', { headers: { origin: HOSTILE_ORIGIN, host: DAEMON_HOST } } as never, {
        onInit: (ws) => ws.on('message', (m: Buffer) => received.push(m.toString())),
      })
      .then(async (ws) => {
        await new Promise((r) => setTimeout(r, 50));
        ws.terminate();
      })
      .catch(() => undefined); // upgrade refused: nothing received
    const got = received.length ? received[0]! : null;
    expect(got, 'a web page received the daemon event stream').toBeNull();
  });

  it('a cross-site body-less POST does not start a persona CLI', async () => {
    // RED today: no Origin check; a simple POST needs no preflight.
    const res = await app.inject({
      method: 'POST',
      url: '/api/personas/fixture-persona/start',
      headers: { origin: HOSTILE_ORIGIN, host: DAEMON_HOST },
    });
    expect(f.spawns, `spawned on a cross-site POST (status ${res.statusCode})`).toEqual([]);
  });

  it('a cross-site body-less POST does not shut the daemon down', async () => {
    // RED today: /api/shutdown trusts the loopback bind.
    vi.spyOn(process, 'exit').mockImplementation((() => undefined) as never);
    await app.inject({ method: 'POST', url: '/api/shutdown', headers: { origin: HOSTILE_ORIGIN, host: DAEMON_HOST } });
    await new Promise((r) => setTimeout(r, 20));
    expect(f.shutdowns, 'a web page shut the daemon down mid-stream').toBe(0);
  });

  it('a rebound Host (DNS rebinding) cannot read settings, which hold the Streamer.bot password', async () => {
    // RED today: no Host check; same-origin GETs from a rebound page carry no Origin at all.
    const res = await app.inject({ method: 'GET', url: '/api/settings', headers: { host: 'evil.example:3737' } });
    expect(res.statusCode, 'settings served to a foreign Host').toBeGreaterThanOrEqual(400);
    expect(res.body).not.toContain('fixture-sb-password');
  });
});

describe('F8 - the legitimate UI keeps working (must stay green through the cure)', () => {
  it('the dev UI origin can still type into the terminal', async () => {
    const writes = await typeIntoPty(app, f, DEV_UI_ORIGIN);
    expect(writes).toEqual([PAYLOAD]);
  });

  it('the packaged Tauri UI origin can still type into the terminal', async () => {
    const writes = await typeIntoPty(app, f, TAURI_ORIGIN);
    expect(writes).toEqual([PAYLOAD]);
  });

  it('a same-host request from the UI still reads settings', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/settings', headers: { host: DAEMON_HOST, origin: DEV_UI_ORIGIN } });
    expect(res.statusCode).toBe(200);
  });
});
