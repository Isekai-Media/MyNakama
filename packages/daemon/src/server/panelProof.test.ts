/**
 * The panel proof, route by route (design note § 3, § 4, § 8: P1, P2, P4–P8, P11, P14).
 * Written red first, then built green.
 * The hostile cases on the token itself (P3), leaks (P9), the preflight (P10) and the open reads are in
 * `security/panelProof.security.test.ts`.
 *
 * THE CONTRACT PP-B MUST MEET (names the design left open, chosen here; the security file and the UI file use the same):
 *
 *  1. `HttpServerOptions.panelSecret?: Uint8Array` — the launch secret's 32 bytes, the same bytes
 *     `takeModerationSecret` returns; index.ts passes them in. Absent = proof OFF.
 *  2. `server/panelProof.ts` exports:
 *       PANEL_HEADER = 'x-nakama-panel'
 *       PANEL_TICKET_ROUTE = '/api/panel/ticket'
 *       derivePanelToken(secret: Uint8Array): string        hex HMAC-SHA256(secret, 'nakama-panel-v1'), lower case
 *       panelRouteClass(method: string, url: string): 'open' | 'panel' | 'narrow' | 'door'
 *           'door' is a route on DOOR_ROUTES (the plugin door, R2); any other route under /plugin is 'panel'.
 *           `url` is the REGISTERED template (`/api/personas/:id`); HEAD is classed as GET.
 *           'narrow' is PUT /api/settings only (open when every body key is in NARROW_SETTINGS_KEYS).
 *       OPEN_WRITES: readonly string[]      entries 'METHOD /template', e.g. 'POST /api/voice/timing'
 *       PRIVATE_READS: readonly string[]    same form, e.g. 'GET /api/notebook/file'
 *       NARROW_SETTINGS_KEYS: readonly string[] = ['chatOverlay', 'chatWindow']
 *  3. A refusal is `403 { error: 'panel_only' }`. The settings lane needs the PARSED body, so that check cannot run in
 *     `onRequest` (no body yet): a `preValidation` hook (or `preHandler`) is the place for it.
 *  4. `GET /api/health` answers `panelProof: 'on' | 'off'`.
 *  5. With no secret, building the server logs exactly ONE `logger.warn` line carrying `evt: 'panelProof.off'`.
 *  6. The ticket: `POST /api/panel/ticket` (proof needed) with body `{ path: '/api/pty/<id>' }` answers
 *     `200 { ticket: string }`; the socket URL carries `?ticket=<ticket>`. Good ONCE, only for the path it was minted
 *     for, and dead well before 60 s (the design says "a few seconds"). A pty socket without a good ticket is refused or
 *     closed before any byte reaches the CLI.
 *
 * RED TODAY, and why: P8's first test is red on the import of `./panelProof.js` (it does not exist; it is loaded at run time, so
 * only that test fails on it). Every other test here builds the
 * real server through `buildServer` and is red on its assertion (a 200/400/500/404 where 403 `panel_only` was wanted,
 * or `panelProof` missing from health). The P5 chatOverlay lane, P11's proof-off writes and P14 pass today on purpose:
 * they pin what must keep working.
 *
 * `POST /api/shutdown` is never injected here (its handler ends the process); the route-table walk (P8) classes it.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createHmac } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';

const table = vi.hoisted(() => ({ routes: [] as { method: string; url: string }[] }));
const sink = vi.hoisted(() => ({ lines: [] as string[] }));

// The real route table: every Fastify instance made in this file records each route it registers (P8).
vi.mock('fastify', async (original) => {
  const real = await original<typeof import('fastify')>();
  const make = ((options?: unknown) => {
    const app = real.default(options as never);
    app.addHook('onRoute', (route) => {
      for (const method of [route.method].flat()) table.routes.push({ method: String(method), url: route.url ?? route.path });
    });
    return app;
  }) as unknown as typeof real.default;
  return { ...real, default: make, fastify: make };
});
vi.mock('../core/logger.js', async (original) => {
  const real = await original<typeof import('../core/logger.js')>();
  return { ...real, logger: real.createLogger({ level: 'debug', console: { write: (chunk: string) => sink.lines.push(chunk) } }) };
});
vi.mock('../cli/pty/client.js', () => ({ spawnPtyProcess: () => { throw Error('No CLI in HTTP tests'); } }));

import { buildServer, type HttpServerOptions } from './http.js';
import { voiceOutputRoutes } from './routes/voice.js';
import { EventBus } from '../core/eventBus.js';
import { AlertRing } from '../stream/alerts/ring.js';
import { ChatStore } from '../stream/chat/store.js';
import type { ChatEvent } from '../stream/chat/types.js';
import { PersonaStore } from '../personas/store.js';
import { SettingsStore } from '../settings/store.js';
import { defaultSettings } from '../settings/defaults.js';

const SECRET = new Uint8Array(32).fill(7);
/** The cross-language vector: HMAC-SHA256(key = 32 bytes of 7, 'nakama-panel-v1'), hex. The Rust test pins the same. */
const TOKEN_VECTOR = '8a46b965333ed0d6edbc071c73c4821e9040d9238a570bfd42b12c754d472710';
const TOKEN = createHmac('sha256', SECRET).update('nakama-panel-v1', 'utf8').digest('hex');
const HOST = '127.0.0.1:3749';
const JSON_HEADERS = { host: HOST, 'content-type': 'application/json' };
const PANEL = { ...JSON_HEADERS, 'x-nakama-panel': TOKEN };

/** A dependency that answers everything: each property is another stub, each call returns one. Route modules only
 *  register when their dependency is present, so the walk passes one for every optional module. */
function stub(over: Record<PropertyKey, unknown> = {}): never {
  const fn = function () { /* stub */ };
  return new Proxy(fn, {
    get: (_target, key) => {
      if (key in over) return over[key];
      if (key === 'then') return undefined;
      if (key === Symbol.toPrimitive) return () => '';
      if (key === Symbol.iterator) return function* () { /* empty */ };
      return stub();
    },
    apply: () => stub(),
  }) as never;
}

interface Served {
  app: FastifyInstance;
  converse: ReturnType<typeof vi.fn>;
  write: ReturnType<typeof vi.fn>;
  telemetry: ReturnType<typeof vi.fn>;
  published: unknown[];
  chat: ChatStore;
  settings: SettingsStore;
}

let served: Served | undefined;
let root: string | undefined;
let ring: AlertRing | undefined;

afterEach(async () => {
  vi.useRealTimers();
  await served?.app.close();
  ring?.stop();
  if (root) await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  served = undefined; root = undefined; ring = undefined;
});

async function serve({ secret }: { secret?: Uint8Array } = {}): Promise<Served> {
  root = await mkdtemp(join(tmpdir(), 'nakama-panel-proof-'));
  const initial = { ...defaultSettings(), dataDir: root, port: 3749 };
  const settings = new SettingsStore(initial as never);
  const bus = new EventBus();
  const published: unknown[] = [];
  bus.subscribe((event) => { published.push(event); });
  ring = new AlertRing(bus);
  const chat = new ChatStore({ sessionsDir: join(root, 'sessions') });
  const converse = vi.fn(async (text: string) => ({ ok: true, reply: `re: ${text}` }));
  const write = vi.fn();
  const telemetry = vi.fn();
  const source = { snapshot: '', onData: () => () => {}, resize() {}, write };
  const personas = new PersonaStore({ personasDir: join(root, 'personas'), defaults: () => ({ cooldowns: initial.defaultCooldowns }) });
  table.routes.length = 0;
  const options = {
    host: '127.0.0.1', port: 3749, settings, personas, personasDir: join(root, 'personas'), bus, chat,
    alertRing: ring, sbConnected: () => false, sbState: () => 'disconnected', platformsRead: {},
    moderationGate: { handle: async () => ({ ok: false, reason: 'moderation_off' }) },
    manager: stub({
      get: (id: string) => (id === 'fixture' ? source : null), snapshot: () => [], list: () => [], activeForRoles: () => null,
      applyConfigChange: async () => {}, save: async () => ({ updated: null, needsRestart: false }),
    }),
    dispatcher: stub({ getBotUsernames: () => [], setBotUsernames: () => {} }),
    applySbConnection: () => {}, beforeShutdown: () => {},
    avatarHub: stub({ sayBusy: () => ({ speaking: false, queued: 0 }), onTelemetry: telemetry, setAudioOutput: () => {}, outputSnapshot: () => ({ choice: 'here' }), subscribeOutput: () => () => {} }),
    thoughtDirector: stub(), entitlement: stub(),
    cliPool: stub({ responseMarkers: () => ({ open: '<<O>>', close: '<<C>>', skip: '<<S>>' }), terminal: () => undefined }),
    conversation: stub({ converse }),
    streamDir: join(root, 'stream'),
    voiceService: stub({ recordLatency: () => true, stop: async () => {} }),
    // Every optional route module, so the table is the whole server's.
    canary: stub(), companionCli: stub(), brainSwitch: stub(), thoughtBatch: stub(), profile: stub(), memory: stub(),
    knowledge: stub(), notebook: stub(), secondBrain: stub(), screenshots: stub(), record: stub(), loadTimeline: stub(),
    agents: stub(), wellbeing: stub(), sbSeen: stub(), obs: stub(), obsScenes: stub({ start: async () => {}, stop: async () => {}, snapshot: () => ({}) }), companionBody: stub(),
    brainBus: stub(), spokenHistory: stub(),
    ...(secret ? { panelSecret: secret } : {}),
  };
  const app = await buildServer(options as unknown as HttpServerOptions);
  // index.ts adds the voice output routes after the build; so does this fixture, so the table is the daemon's whole one.
  await voiceOutputRoutes(app, options.avatarHub as never, settings);
  served = { app, converse, write, telemetry, published, chat, settings };
  return served;
}

/** P8's one import of the module PP-B adds. A runtime specifier, so the rest of this file runs while it is missing
 *  (Vite resolves a literal dynamic import when it transforms the file, and a missing one fails every test). */
const PANEL_PROOF_MODULE = './panelProof.js';
const loadPanelProof = () => import(/* @vite-ignore */ PANEL_PROOF_MODULE) as Promise<typeof import('./panelProof.js')>;

const refusedAsPanelOnly = (res: { statusCode: number; json: () => unknown }) => {
  expect(res.statusCode).toBe(403);
  expect(res.json()).toEqual({ error: 'panel_only' });
};

it('the token is the cross-language vector (contract 2, derivePanelToken; the Rust test pins the same hex)', () => {
  expect(TOKEN).toBe(TOKEN_VECTOR);
});

describe('P1: a bare converse is refused on a daemon holding a secret (door note H15)', () => {
  it('no header: 403 panel_only, no turn, no bus event; the window\'s token goes through', async () => {
    const { app, converse, published } = await serve({ secret: SECRET });
    const res = await app.inject({ method: 'POST', url: '/api/avatar/converse', headers: JSON_HEADERS, payload: { text: 'say hi to chat' } });
    refusedAsPanelOnly(res);
    expect(converse).not.toHaveBeenCalled();
    expect(published).toEqual([]);
    const ok = await app.inject({ method: 'POST', url: '/api/avatar/converse', headers: PANEL, payload: { text: 'say hi to chat' } });
    expect(ok.statusCode).toBe(200);
    expect(converse).toHaveBeenCalledTimes(1);
  });
});

describe('P2: one write from every module of § 4, with no proof and with `x-nakama-ui: 1` alone', () => {
  const writes: [string, string, unknown][] = [
    ['POST', '/api/avatar/command', { v: 1, cmd: 'idle' }],
    ['POST', '/api/avatar/maneuver', { clip: 'wave' }],
    ['PUT', '/api/settings', { conversation: { silenceMs: 2222 } }],
    ['POST', '/api/settings/companion/reset', {}],
    ['PUT', '/api/profile', { profile: 'desktop' }],
    ['PUT', '/api/security/config', {}],
    ['POST', '/api/security/held/h1/release', {}],
    ['PUT', '/api/notebook/file', { path: 'a.md', text: 'x' }],
    ['POST', '/api/second-brain/rebuild', {}],
    ['PUT', '/api/screenshots', { keep: 1 }],
    ['PUT', '/api/memory/note/category', {}],
    ['POST', '/api/knowledge/root', {}],
    ['PUT', '/api/record/saving', { on: false }],
    ['PUT', '/api/record/viewers/1/role', { role: 'moderator' }],
    ['POST', '/api/personas', {}],
    ['POST', '/api/personas/fixture/stop', {}],
    ['PUT', '/api/personas/fixture/claudemd', {}],
    ['POST', '/api/personas/fixture/test', {}],
    ['POST', '/api/personas/fixture/thoughts', {}],
    ['POST', '/api/personas/fixture/cli-check', {}],
    ['PUT', '/api/cli/companion', {}],
    ['PUT', '/api/species', {}],
    ['POST', '/api/entitlement/trial', {}],
    ['POST', '/api/onboarding/complete', {}],
    ['POST', '/api/onboarding/arrived', {}],
    ['PUT', '/api/streamer-setup', {}],
    ['PUT', '/api/obs/scenes', {}],
    ['POST', '/api/brain/stand-in', {}],
    ['POST', '/api/chat/test', {}],
    ['POST', '/api/wellbeing/activity', {}],
    ['POST', '/api/diagnostics/load-steps', {}],
    ['POST', '/api/moderation/action', {}],
    ['PUT', '/api/voice/output', {}],
    ['POST', '/api/voice/event', {}],
    ['PUT', '/api/voice/mic', { on: true }],
  ];
  it.each(writes)('%s %s → 403 panel_only', async (method, url, payload) => {
    const { app } = await serve({ secret: SECRET });
    refusedAsPanelOnly(await app.inject({ method: method as 'POST', url, headers: JSON_HEADERS, payload: payload as object }));
    refusedAsPanelOnly(await app.inject({ method: method as 'POST', url, headers: { ...JSON_HEADERS, 'x-nakama-ui': '1' }, payload: payload as object }));
  });
});

describe('P4: the plugin door\'s accept and revoke (door note H9): closed without the proof', () => {
  it('the real accept and refuse routes (R2) refuse a bare call, even with the right code; the list is private', async () => {
    const { app } = await serve({ secret: SECRET });
    const asked = (await app.inject({ method: 'POST', url: '/plugin/requests', headers: JSON_HEADERS, payload: { name: 'Bot', kind: 'cli', about: 'x' } })).json() as { id: string; code: string };
    for (const verb of ['accept', 'refuse']) {
      refusedAsPanelOnly(await app.inject({ method: 'POST', url: `/api/plugins/requests/${asked.id}/${verb}`, headers: { ...JSON_HEADERS, 'x-nakama-ui': '1' }, payload: { code: asked.code } }));
    }
    refusedAsPanelOnly(await app.inject({ method: 'GET', url: '/api/plugins', headers: { host: HOST } }));
  });
  it('the real revoke route, DELETE /api/plugins/:id, refuses a bare call and a bearer; the window\'s proof opens it', async () => {
    const { app } = await serve({ secret: SECRET });
    const asked = (await app.inject({ method: 'POST', url: '/plugin/requests', headers: JSON_HEADERS, payload: { name: 'Bot', kind: 'cli', about: 'x' } })).json() as { id: string; code: string };
    expect((await app.inject({ method: 'POST', url: `/api/plugins/requests/${asked.id}/accept`, headers: PANEL, payload: { code: asked.code } })).statusCode).toBe(200);
    const grantId = ((await app.inject({ method: 'GET', url: '/api/plugins', headers: PANEL })).json() as { grants: Array<{ id: string }> }).grants[0]!.id;
    refusedAsPanelOnly(await app.inject({ method: 'DELETE', url: `/api/plugins/${grantId}`, headers: { host: HOST, 'x-nakama-ui': '1' } }));
    refusedAsPanelOnly(await app.inject({ method: 'DELETE', url: `/api/plugins/${grantId}`, headers: { host: HOST, authorization: `Bearer ${'b'.repeat(43)}` } }));
    expect(((await app.inject({ method: 'GET', url: '/api/plugins', headers: PANEL })).json() as { grants: unknown[] }).grants).toHaveLength(1);
    const revoked = await app.inject({ method: 'DELETE', url: `/api/plugins/${grantId}`, headers: { host: HOST, 'x-nakama-panel': TOKEN } });
    expect(revoked.statusCode).toBe(200);
    expect(((await app.inject({ method: 'GET', url: '/api/plugins', headers: PANEL })).json() as { grants: unknown[] }).grants).toHaveLength(0);
  });
  it.each(['/api/plugins/grants/:id/revoke'])('%s, added after the build, refuses a bare call', async (route) => {
    const { app } = await serve({ secret: SECRET });
    const handler = vi.fn(async () => ({ ok: true }));
    app.post(route, handler);
    const url = route.replace(':id', 'g1');
    refusedAsPanelOnly(await app.inject({ method: 'POST', url, headers: { ...JSON_HEADERS, 'x-nakama-ui': '1' }, payload: {} }));
    expect(handler).not.toHaveBeenCalled();
  });
});

describe('P5: PUT /api/settings without the proof keeps only the chat-look lane', () => {
  it('PIN (passes today): { chatOverlay } alone is accepted and saved; { chatWindow } too', async () => {
    const { app, settings } = await serve({ secret: SECRET });
    const res = await app.inject({ method: 'PUT', url: '/api/settings', headers: JSON_HEADERS, payload: { chatOverlay: { mode: 'keep' } } });
    expect(res.statusCode).toBe(200);
    expect(settings.get().chatOverlay?.mode).toBe('keep');
    const win = await app.inject({ method: 'PUT', url: '/api/settings', headers: JSON_HEADERS, payload: { chatWindow: {} } });
    expect(win.statusCode).toBe(200);
  });

  it('{ chatOverlay, conversation } is refused WHOLE: neither block changes', async () => {
    const { app, settings } = await serve({ secret: SECRET });
    const before = settings.get();
    const res = await app.inject({ method: 'PUT', url: '/api/settings', headers: JSON_HEADERS, payload: { chatOverlay: { mode: 'keep' }, conversation: { silenceMs: 2222 } } });
    refusedAsPanelOnly(res);
    expect(settings.get().chatOverlay).toEqual(before.chatOverlay);
    expect(settings.get().conversation.silenceMs).toBe(before.conversation.silenceMs);
  });

  it('{ conversation } alone is refused; with the token it is saved', async () => {
    const { app, settings } = await serve({ secret: SECRET });
    refusedAsPanelOnly(await app.inject({ method: 'PUT', url: '/api/settings', headers: JSON_HEADERS, payload: { conversation: { silenceMs: 2222 } } }));
    expect(settings.get().conversation.silenceMs).not.toBe(2222);
    const ok = await app.inject({ method: 'PUT', url: '/api/settings', headers: PANEL, payload: { conversation: { silenceMs: 2222 } } });
    expect(ok.statusCode).toBe(200);
    expect(settings.get().conversation.silenceMs).toBe(2222);
  });
});

describe('P6: the /api/pty/:id socket takes no byte without a one-use ticket', () => {
  /** 'refused' (no upgrade), 'closed' (upgraded then closed at once) or 'open'. Always tries to type one byte. */
  async function connect(app: FastifyInstance, url: string): Promise<'refused' | 'closed' | 'open'> {
    let ws: Awaited<ReturnType<FastifyInstance['injectWS']>>;
    try { ws = await app.injectWS(url, { headers: { host: HOST } }); } catch { return 'refused'; }
    let closed = false;
    ws.on('close', () => { closed = true; });
    await new Promise((r) => setTimeout(r, 30));
    if (!closed) ws.send(JSON.stringify({ type: 'input', data: 'rm -rf ~\r' }));
    await new Promise((r) => setTimeout(r, 50));
    const outcome = closed ? 'closed' : 'open';
    ws.terminate();
    return outcome;
  }
  const mint = (app: FastifyInstance, path: string, headers: Record<string, string> = PANEL) =>
    app.inject({ method: 'POST', url: '/api/panel/ticket', headers, payload: { path } });

  it('no ticket: refused or closed, and no byte reaches the CLI', async () => {
    const { app, write } = await serve({ secret: SECRET });
    await app.ready();
    expect(['refused', 'closed']).toContain(await connect(app, '/api/pty/fixture'));
    expect(write).not.toHaveBeenCalled();
  });

  it('the ticket route itself needs the proof', async () => {
    const { app } = await serve({ secret: SECRET });
    refusedAsPanelOnly(await mint(app, '/api/pty/fixture', JSON_HEADERS));
  });

  it('a good ticket opens the socket once; the same ticket a second time is refused', async () => {
    const { app, write } = await serve({ secret: SECRET });
    await app.ready();
    const minted = await mint(app, '/api/pty/fixture');
    expect(minted.statusCode).toBe(200);
    const { ticket } = minted.json() as { ticket: string };
    expect(typeof ticket).toBe('string');
    expect(ticket).not.toContain(TOKEN);
    expect(await connect(app, `/api/pty/fixture?ticket=${encodeURIComponent(ticket)}`)).toBe('open');
    expect(write).toHaveBeenCalledTimes(1);
    write.mockClear();
    expect(['refused', 'closed']).toContain(await connect(app, `/api/pty/fixture?ticket=${encodeURIComponent(ticket)}`));
    expect(write).not.toHaveBeenCalled();
  });

  it('an expired ticket is refused', async () => {
    const { app, write } = await serve({ secret: SECRET });
    await app.ready();
    vi.useFakeTimers({ toFake: ['Date'] });
    const minted = await mint(app, '/api/pty/fixture');
    expect(minted.statusCode).toBe(200);
    const { ticket } = minted.json() as { ticket: string };
    vi.setSystemTime(Date.now() + 60_000);
    expect(['refused', 'closed']).toContain(await connect(app, `/api/pty/fixture?ticket=${encodeURIComponent(ticket)}`));
    expect(write).not.toHaveBeenCalled();
  });

  it('a ticket minted for another path is refused', async () => {
    const { app, write } = await serve({ secret: SECRET });
    await app.ready();
    const minted = await mint(app, '/api/pty/other');
    expect(minted.statusCode).toBe(200);
    const { ticket } = minted.json() as { ticket: string };
    expect(['refused', 'closed']).toContain(await connect(app, `/api/pty/fixture?ticket=${encodeURIComponent(ticket)}`));
    expect(write).not.toHaveBeenCalled();
  });
});

describe('P7: a private read without the proof', () => {
  it.each([
    '/api/notebook', '/api/notebook/file?path=a.md',
    '/api/second-brain/note?path=a.md', '/api/second-brain/tree',
    '/api/record/sessions/s1/lines', '/api/record/viewers',
    '/api/memory/tree', '/api/knowledge', '/api/security/log',
    '/api/record/heard-after-wake', '/api/personas/fixture/lifecycle',
  ])('GET %s → 403 panel_only', async (url) => {
    const { app } = await serve({ secret: SECRET });
    refusedAsPanelOnly(await app.inject({ method: 'GET', url, headers: { host: HOST } }));
  });
});

describe("the transcript path and the heard list are the window's (the wake word under the panel proof)", () => {
  const HOME_PATH = join(tmpdir(), 'sessions', '2026-12-01', 'host-session-15-00-00.txt');
  const CLI_PATH = join(tmpdir(), 'host-15-00-00.log');
  async function lifecycleApp() {
    const proof = await loadPanelProof();
    const { lifecycleRoutes } = await import('./routes/lifecycle.js');
    const { recordRoutes } = await import('./routes/record.js');
    const Fastify = (await import('fastify')).default;
    const app = Fastify();
    proof.installPanelProof(app, SECRET);
    const mod = { state: 'running', transcriptPath: CLI_PATH, bytesSeen: 0, recentLifecycle: () => [] };
    await lifecycleRoutes(app, { manager: { get: (id: string) => (id === 'host' ? mod : undefined) }, store: { read: async () => ({}) },
      sessionTranscript: { pathFor: () => HOME_PATH } } as never);
    await recordRoutes(app, { recording: () => null });
    return app;
  }

  it('no proof: the lifecycle is refused, and neither path is in the answer', async () => {
    const app = await lifecycleApp();
    try {
      const res = await app.inject({ method: 'GET', url: '/api/personas/host/lifecycle', headers: { host: HOST } });
      refusedAsPanelOnly(res);
      expect(res.body).not.toContain(tmpdir());
    } finally { await app.close(); }
  });

  it("the window's proof: the lifecycle names both files, as the lifecycle panel shows them", async () => {
    const app = await lifecycleApp();
    try {
      const res = await app.inject({ method: 'GET', url: '/api/personas/host/lifecycle', headers: { host: HOST, 'x-nakama-panel': TOKEN } });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({ transcriptPath: CLI_PATH, sessionTranscriptPath: HOME_PATH });
    } finally { await app.close(); }
  });

  it('the heard list: refused without the proof, through to its own handler with it', async () => {
    const app = await lifecycleApp();
    try {
      refusedAsPanelOnly(await app.inject({ method: 'GET', url: '/api/record/heard-after-wake', headers: { host: HOST } }));
      const res = await app.inject({ method: 'GET', url: '/api/record/heard-after-wake', headers: { host: HOST, 'x-nakama-panel': TOKEN } });
      expect(res.statusCode).toBe(503); // the handler's own answer: this fixture has no memory store
      expect(res.json()).toMatchObject({ error: 'memory_off' });
    } finally { await app.close(); }
  });
});

describe('P8: the real server\'s route table', () => {
  const PRIVATE_PREFIXES = ['/api/notebook', '/api/second-brain', '/api/memory', '/api/knowledge', '/api/record', '/api/plugins'];
  /** The plugin door (R2, Q1 and Q2; R3's MCP wire): every route under /plugin is the door's; every one under /api/plugins is the window's. */
  const DOOR = ['GET /plugin/connect', 'GET /plugin/door', 'POST /plugin/requests', 'GET /plugin/requests/:id', 'POST /plugin/mcp', 'GET /plugin/mcp'];
  /** Private by name, outside the prefixes: the terminal socket, the security log, and a persona's lifecycle, which
   *  names its transcript files (a path holds the user's home folder). */
  const PRIVATE_NAMED = ['/api/pty/:id', '/api/security/log', '/api/personas/:id/lifecycle'];
  const isRead = (method: string) => method === 'GET' || method === 'HEAD';

  it('every route is in exactly one class; every unlisted write is closed; the lists name only real routes', async () => {
    await serve({ secret: SECRET });
    const routes = [...table.routes];
    expect(routes.length).toBeGreaterThan(150);
    const proof = await loadPanelProof();
    const keys = new Set(routes.map((r) => `${r.method} ${r.url}`));

    // The named lists are exactly the design's, and name only routes that exist.
    expect([...proof.OPEN_WRITES].sort()).toEqual(['POST /api/chat/hide', 'POST /api/chat/unhide', 'POST /api/voice/timing']);
    expect([...proof.NARROW_SETTINGS_KEYS].sort()).toEqual(['chatOverlay', 'chatWindow']);
    for (const entry of [...proof.OPEN_WRITES, ...proof.PRIVATE_READS]) expect(keys, entry).toContain(entry);
    for (const entry of proof.OPEN_WRITES) expect(proof.PRIVATE_READS).not.toContain(entry);
    // A viewer's role: the streamer's own hand, a real route, never open.
    expect([...proof.STREAMER_ONLY_WRITES]).toEqual(['PUT /api/record/viewers/:id/role']);
    for (const entry of proof.STREAMER_ONLY_WRITES) { expect(keys, entry).toContain(entry); expect(proof.OPEN_WRITES).not.toContain(entry); }

    for (const { method, url } of routes) {
      const cls = proof.panelRouteClass(method, url);
      const name = `${method} ${url}`;
      expect(['open', 'panel', 'narrow', 'door'], name).toContain(cls);
      if (url === '/plugin' || url.startsWith('/plugin/')) { expect(cls, name).toBe('door'); continue; }
      if (url === '/api/plugins' || url.startsWith('/api/plugins/')) expect(cls, name).toBe('panel');
      if (method === 'PUT' && url === '/api/settings') { expect(cls, name).toBe('narrow'); continue; }
      if (method === 'OPTIONS') continue;
      if (!isRead(method)) {
        expect(cls, name).toBe(proof.OPEN_WRITES.includes(name) ? 'open' : 'panel');
        continue;
      }
      const getName = `GET ${url}`;
      const privateRead = PRIVATE_NAMED.includes(url) || PRIVATE_PREFIXES.some((p) => url === p || url.startsWith(`${p}/`));
      expect(proof.PRIVATE_READS.includes(getName), getName).toBe(privateRead);
      expect(cls, name).toBe(privateRead ? 'panel' : 'open');
    }
    // The stream's own surfaces stay open; shutdown and the ticket route are closed.
    for (const url of ['/avatar', '/ws', '/api/voice/session', '/api/health', '/api/settings', '/api/profile', '/api/chat', '/api/onboarding']) expect(proof.panelRouteClass('GET', url), url).toBe('open');
    expect(proof.panelRouteClass('POST', '/api/shutdown')).toBe('panel');
    // C7b: the mic bit is set only by the window and its tray; its read and socket carry one bit and stay open.
    expect(keys).toContain('PUT /api/voice/mic');
    expect(proof.panelRouteClass('PUT', '/api/voice/mic')).toBe('panel');
    for (const url of ['/api/voice/mic', '/ws/voice-mic']) { expect(keys).toContain(`GET ${url}`); expect(proof.panelRouteClass('GET', url), url).toBe('open'); }
    expect(proof.panelRouteClass('POST', proof.PANEL_TICKET_ROUTE)).toBe('panel');
    // The door: exactly its six routes, all real, none an open write; a /plugin route on no list is closed.
    expect([...proof.DOOR_ROUTES].sort()).toEqual([...DOOR].sort());
    for (const entry of proof.DOOR_ROUTES) { expect(keys, entry).toContain(entry); expect(proof.OPEN_WRITES).not.toContain(entry); }
    expect(proof.panelRouteClass('POST', '/plugin/mcp')).toBe('door');
    expect(proof.panelRouteClass('PUT', '/plugin/mcp')).toBe('panel');
    expect(proof.panelRouteClass('GET', '/plugin/zz-unlisted')).toBe('panel');
    expect(proof.PANEL_HEADER).toBe('x-nakama-panel');
    expect(proof.derivePanelToken(SECRET)).toBe(TOKEN_VECTOR);
  });

  it('a write added later and on no list is closed by the default; a new read is open', async () => {
    const { app } = await serve({ secret: SECRET });
    const write = vi.fn(async () => ({ ok: true }));
    app.post('/api/zz-unlisted-write', write);
    app.get('/api/zz-unlisted-read', async () => ({ ok: true }));
    refusedAsPanelOnly(await app.inject({ method: 'POST', url: '/api/zz-unlisted-write', headers: JSON_HEADERS, payload: {} }));
    expect(write).not.toHaveBeenCalled();
    expect((await app.inject({ method: 'GET', url: '/api/zz-unlisted-read', headers: { host: HOST } })).statusCode).toBe(200);
  });
});

describe('P11: a daemon started with no secret runs with the proof off and says so', () => {
  const offLines = () => sink.lines.map((l) => JSON.parse(l) as { level: number; evt?: string }).filter((l) => l.evt === 'panelProof.off');

  it('health says off and exactly one warning is logged; with a secret, health says on and no such line', async () => {
    sink.lines.length = 0;
    const off = await serve();
    expect((await off.app.inject({ method: 'GET', url: '/api/health', headers: { host: HOST } })).json()).toMatchObject({ panelProof: 'off' });
    expect(offLines()).toHaveLength(1);
    expect(offLines()[0]!.level).toBe(40);
    await off.app.close(); ring?.stop(); await rm(root!, { recursive: true, force: true }); served = undefined;

    sink.lines.length = 0;
    const on = await serve({ secret: SECRET });
    expect((await on.app.inject({ method: 'GET', url: '/api/health', headers: { host: HOST } })).json()).toMatchObject({ panelProof: 'on' });
    expect(offLines()).toHaveLength(0);
  });

  it('PIN (passes today): with the proof off, bare writes work as before (the Dev Suite, the film scripts, inject suites)', async () => {
    const { app, converse, settings } = await serve();
    expect((await app.inject({ method: 'POST', url: '/api/avatar/converse', headers: JSON_HEADERS, payload: { text: 'hello' } })).statusCode).toBe(200);
    expect(converse).toHaveBeenCalledTimes(1);
    expect((await app.inject({ method: 'PUT', url: '/api/settings', headers: JSON_HEADERS, payload: { conversation: { silenceMs: 2222 } } })).statusCode).toBe(200);
    expect(settings.get().conversation.silenceMs).toBe(2222);
  });
});

describe('P14: the overlay pages, holding no token, keep working on a daemon with the proof on (PINS: pass today)', () => {
  const line = (id: string): ChatEvent => ({ id, ts: Date.now(), platform: 'twitch', userId: 'u1', username: 'viewer', displayName: 'Viewer', message: 'hello' } as ChatEvent);

  it('the OBS overlay speaks a line: the /avatar socket takes sayDone, POST /api/voice/timing is accepted', async () => {
    const { app, telemetry } = await serve({ secret: SECRET });
    await app.ready();
    const ws = await app.injectWS('/avatar?source=overlay', { headers: { host: HOST } });
    ws.send(JSON.stringify({ v: 1, type: 'sayDone', id: 'say-1' }));
    await vi.waitFor(() => expect(telemetry).toHaveBeenCalled());
    ws.terminate();
    const timing = await app.inject({ method: 'POST', url: '/api/voice/timing', headers: JSON_HEADERS, payload: { run: 'run-1', step: 'tts.firstPlayback', startEpochMs: Date.now(), durationMs: 120 } });
    expect(timing.statusCode).toBe(200);
  });

  it('the chat desk in a browser hides a line and shows it again', async () => {
    const { app, chat } = await serve({ secret: SECRET });
    chat.push(line('c1'));
    const hidden = await app.inject({ method: 'POST', url: '/api/chat/hide', headers: JSON_HEADERS, payload: { chatEventId: 'c1', scope: 'line', control: 'desk' } });
    expect(hidden.statusCode).toBe(200);
    const markId = chat.visibility().marks.find((m) => m.chatEventId === 'c1')!.id;
    expect((await app.inject({ method: 'POST', url: '/api/chat/unhide', headers: JSON_HEADERS, payload: { markId, control: 'desk' } })).statusCode).toBe(200);
  });

  it('the chat settings page changes the chat look', async () => {
    const { app, settings } = await serve({ secret: SECRET });
    const res = await app.inject({ method: 'PUT', url: '/api/settings', headers: JSON_HEADERS, payload: { chatOverlay: { mode: 'keep' } } });
    expect(res.statusCode).toBe(200);
    expect(settings.get().chatOverlay?.mode).toBe('keep');
  });
});
