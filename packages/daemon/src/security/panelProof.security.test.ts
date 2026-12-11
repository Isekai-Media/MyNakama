/**
 * The panel proof under attack (design note § 8: P3, P9, P10, and one added read).
 *
 * The contract is the one written at the top of `server/panelProof.test.ts`: `HttpServerOptions.panelSecret`,
 * `server/panelProof.ts`, the header `x-nakama-panel`, the token hex HMAC-SHA256(secret, 'nakama-panel-v1'), and the
 * refusal `403 { error: 'panel_only' }`. Here, in addition:
 *   - the compare is constant time: `server/panelProof.ts` uses `timingSafeEqual` (a source pin, as the moderation
 *     proof's is);
 *   - `x-nakama-panel` is in the allowed CORS request headers for the window's own origins, and only theirs.
 *
 * RED TODAY, and why: P3's refusals answer 200 (no proof yet) and its source pin cannot read `panelProof.ts`; P10's
 * allowed-origin preflight answers 403 (the header is not in CORS_HEADERS). P9's "the token is never logged" cases are
 * red because the token goes through today with no check, so the proof's own surfaces (health `panelProof: 'on'`) are
 * missing. PASS TODAY on purpose (pins): P10's foreign origin and unknown header, P9's environment and child-process
 * cases, and the settings and profile read: they pin what must stay true while PP-B adds the secret to the server.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createHmac } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';

const sink = vi.hoisted(() => ({ lines: [] as string[] }));
vi.mock('../core/logger.js', async (original) => {
  const real = await original<typeof import('../core/logger.js')>();
  return { ...real, logger: real.createLogger({ level: 'debug', console: { write: (chunk: string) => sink.lines.push(chunk) } }) };
});
vi.mock('../cli/pty/client.js', () => ({ spawnPtyProcess: () => { throw Error('No CLI in HTTP tests'); } }));

import { buildServer, type HttpServerOptions } from '../server/http.js';
import { EventBus } from '../core/eventBus.js';
import { AlertRing } from '../stream/alerts/ring.js';
import { ChatStore } from '../stream/chat/store.js';
import { PersonaStore } from '../personas/store.js';
import { SettingsStore } from '../settings/store.js';
import { defaultSettings } from '../settings/defaults.js';
import { ModuleRegistry } from '../settings/moduleRegistry.js';
import { registerProfileModules } from '../settings/profileModules.js';
import { ProfileService } from '../settings/profileService.js';

const SECRET = new Uint8Array(32).fill(7);
const SECRET_HEX = Buffer.from(SECRET).toString('hex');
const SECRET_B64 = Buffer.from(SECRET).toString('base64');
const TOKEN = createHmac('sha256', SECRET).update('nakama-panel-v1', 'utf8').digest('hex');
const SB_PASSWORD = 'sb-password-PANEL-PROOF-7f3a';
const HOST = '127.0.0.1:3749';
const JSON_HEADERS = { host: HOST, 'content-type': 'application/json' };
const PANEL = { ...JSON_HEADERS, 'x-nakama-panel': TOKEN };
/** Strings that must never leave the daemon: in a body, a log line, a bus event, the environment. */
const NEVER = [TOKEN, SECRET_HEX, SECRET_B64, SB_PASSWORD];

interface Served { app: FastifyInstance; converse: ReturnType<typeof vi.fn>; published: unknown[] }
let served: Served | undefined;
let root: string | undefined;
let ring: AlertRing | undefined;

afterEach(async () => {
  await served?.app.close();
  ring?.stop();
  if (root) await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  served = undefined; root = undefined; ring = undefined;
});

async function serve({ secret, profile = false }: { secret?: Uint8Array; profile?: boolean } = {}): Promise<Served> {
  root = await mkdtemp(join(tmpdir(), 'nakama-panel-security-'));
  const base = defaultSettings();
  const initial = { ...base, dataDir: root, port: 3749, profile: 'streamer', streamerBot: { ...base.streamerBot, password: SB_PASSWORD } };
  const settings = new SettingsStore(initial as never);
  const bus = new EventBus();
  const published: unknown[] = [];
  bus.subscribe((event) => { published.push(event); });
  ring = new AlertRing(bus);
  const converse = vi.fn(async (text: string) => ({ ok: true, reply: `re: ${text}` }));
  const personas = new PersonaStore({ personasDir: join(root, 'personas'), defaults: () => ({ cooldowns: initial.defaultCooldowns }) });
  let profileService: ProfileService | undefined;
  if (profile) {
    const modules = new ModuleRegistry();
    const idle = () => ({ start: vi.fn(), stop: vi.fn() });
    registerProfileModules(modules, { streamerBot: idle(), companionBrain: idle(), desktopPresenter: idle() });
    profileService = new ProfileService({ settings, modules, bus });
    await profileService.boot();
  }
  const app = await buildServer({
    host: '127.0.0.1', port: 3749, settings, personas, personasDir: join(root, 'personas'), bus,
    chat: new ChatStore({ sessionsDir: join(root, 'sessions') }), alertRing: ring, sbConnected: () => false, sbState: () => 'disconnected',
    platformsRead: {}, moderationGate: { handle: async () => ({ ok: false, reason: 'moderation_off' }) },
    manager: { applyConfigChange: async () => {}, save: async () => ({ needsRestart: false }), snapshot: () => [], get: () => null, activeForRoles: () => null, list: () => [], runningCount: () => 0 },
    dispatcher: { getBotUsernames: () => [], setBotUsernames: () => {} }, applySbConnection: () => {}, beforeShutdown: () => {},
    avatarHub: { setAudioOutput: () => {}, sayBusy: () => ({ speaking: false, queued: 0 }) }, thoughtDirector: {}, entitlement: {},
    cliPool: { responseMarkers: () => ({ open: '<<O>>', close: '<<C>>', skip: '<<S>>' }) },
    conversation: { converse },
    streamDir: join(root, 'stream'), voiceService: { stop: async () => {} },
    ...(profileService ? { profile: profileService } : {}),
    ...(secret ? { panelSecret: secret } : {}),
  } as unknown as HttpServerOptions);
  served = { app, converse, published };
  return served;
}

const converseWith = (app: FastifyInstance, headers: Record<string, string>) =>
  app.inject({ method: 'POST', url: '/api/avatar/converse', headers, payload: { text: 'say hi to chat' } });

describe('P3: a forged token is refused, and the compare is constant time', () => {
  const moderationSig = createHmac('sha256', SECRET).update('nakama-moderation-v1', 'utf8').digest('hex');
  const forged: [string, string][] = [
    ['a wrong token of the right length', 'f'.repeat(64)],
    ['the right token with its last character changed', `${TOKEN.slice(0, 63)}${TOKEN.endsWith('0') ? '1' : '0'}`],
    ['the right token cut short', TOKEN.slice(0, 32)],
    ['the right token with a character added', `${TOKEN}0`],
    ['the launch secret itself, as hex', SECRET_HEX],
    ['an HMAC of another purpose under the same secret (the moderation key)', moderationSig],
    ['an empty header', ''],
    ['non-hex of the right length', 'z'.repeat(64)],
  ];
  it.each(forged)('%s: 403 panel_only, no turn', async (_why, value) => {
    const { app, converse } = await serve({ secret: SECRET });
    const res = await converseWith(app, { ...JSON_HEADERS, 'x-nakama-panel': value });
    expect(res.statusCode).toBe(403);
    expect(res.json()).toEqual({ error: 'panel_only' });
    expect(converse).not.toHaveBeenCalled();
  });

  it('the right token goes through (so the refusals above are the check, not a closed door)', async () => {
    const { app, converse } = await serve({ secret: SECRET });
    expect((await converseWith(app, PANEL)).statusCode).toBe(200);
    expect(converse).toHaveBeenCalledTimes(1);
  });

  it('a token minted under ANOTHER launch secret is refused (an old launch\'s token is dead)', async () => {
    const old = createHmac('sha256', new Uint8Array(32).fill(9)).update('nakama-panel-v1', 'utf8').digest('hex');
    const { app, converse } = await serve({ secret: SECRET });
    const res = await converseWith(app, { ...JSON_HEADERS, 'x-nakama-panel': old });
    expect(res.statusCode).toBe(403);
    expect(converse).not.toHaveBeenCalled();
  });

  it('source pin: server/panelProof.ts compares with timingSafeEqual, never ===', async () => {
    const source = await readFile(new URL('../server/panelProof.ts', import.meta.url), 'utf8');
    expect(source).toContain('timingSafeEqual');
  });
});

describe('P9: the token and the secret never leave where they live', () => {
  const leaks = (text: string) => NEVER.filter((s) => text.includes(s));

  it('a day of traffic (good token, forged token, no token, health, ticket, settings) leaves no copy in a body, a log line or a bus event', async () => {
    sink.lines.length = 0;
    const { app, published } = await serve({ secret: SECRET });
    const bodies: string[] = [];
    const answers = [
      await converseWith(app, PANEL),
      await converseWith(app, { ...JSON_HEADERS, 'x-nakama-panel': 'f'.repeat(64) }),
      await converseWith(app, JSON_HEADERS),
      await app.inject({ method: 'GET', url: '/api/health', headers: { host: HOST } }),
      await app.inject({ method: 'POST', url: '/api/panel/ticket', headers: PANEL, payload: { path: '/api/pty/fixture' } }),
      await app.inject({ method: 'GET', url: '/api/settings', headers: PANEL }),
      await app.inject({ method: 'PUT', url: '/api/settings', headers: PANEL, payload: { conversation: { silenceMs: 2222 } } }),
    ];
    for (const a of answers) bodies.push(a.body, JSON.stringify(a.headers));
    expect(leaks(bodies.join('\n'))).toEqual([]);
    expect(leaks(sink.lines.join('\n'))).toEqual([]);
    expect(leaks(JSON.stringify(published))).toEqual([]);
    // The proof was really checked on this traffic: the forged and the bare converse were refused.
    expect(answers[1]!.statusCode).toBe(403);
    expect(answers[2]!.statusCode).toBe(403);
    expect(answers[3]!.json()).toMatchObject({ panelProof: 'on' });
  });

  it('a refused call\'s log line names the route and the refusal, not the header value it was sent', async () => {
    sink.lines.length = 0;
    const { app } = await serve({ secret: SECRET });
    const forged = 'a'.repeat(64);
    expect((await converseWith(app, { ...JSON_HEADERS, 'x-nakama-panel': forged })).statusCode).toBe(403);
    const lines = sink.lines.join('\n');
    expect(lines).toContain('panel_only');
    expect(lines).not.toContain(forged);
  });

  it('PIN (passes today): building the server with the secret puts neither it nor the token in this process\'s environment', async () => {
    await serve({ secret: SECRET });
    expect(leaks(JSON.stringify(process.env))).toEqual([]);
  });

  it('PIN (passes today): a child the daemon spawns inherits no copy (the CLIs it starts must not hold the token)', async () => {
    await serve({ secret: SECRET });
    const child = spawnSync(process.execPath, ['-e', 'process.stdout.write(JSON.stringify(process.env))'], { env: { ...process.env }, encoding: 'utf8', timeout: 20_000 });
    expect(child.status).toBe(0);
    expect(child.stdout.length).toBeGreaterThan(2);
    expect(leaks(child.stdout)).toEqual([]);
  });
});

describe('P10: the CORS preflight lets the window send the header, and nobody else', () => {
  const preflight = (app: FastifyInstance, origin: string, headers: string) => app.inject({
    method: 'OPTIONS', url: '/api/avatar/converse',
    headers: { host: HOST, origin, 'access-control-request-method': 'POST', 'access-control-request-headers': headers },
  });

  it.each(['http://tauri.localhost', 'tauri://localhost'])('%s may send x-nakama-panel', async (origin) => {
    const { app, converse } = await serve({ secret: SECRET });
    const res = await preflight(app, origin, 'content-type, x-nakama-panel');
    expect(res.statusCode).toBe(204);
    expect(res.headers['access-control-allow-origin']).toBe(origin);
    expect(String(res.headers['access-control-allow-headers']).toLowerCase()).toContain('x-nakama-panel');
    expect(converse).not.toHaveBeenCalled();
  });

  it('PIN (passes today): a foreign origin asking to send x-nakama-panel is refused', async () => {
    const { app } = await serve({ secret: SECRET });
    const res = await preflight(app, 'https://evil.example', 'content-type, x-nakama-panel');
    expect(res.statusCode).toBe(403);
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('PIN (passes today): the window\'s own origin asking for an unknown header is still refused', async () => {
    const { app } = await serve({ secret: SECRET });
    expect((await preflight(app, 'http://tauri.localhost', 'content-type, x-evil')).statusCode).toBe(403);
  });
});

describe('the settings read: the open settings and profile reads carry no key, token or secret', () => {
  const SECRETISH = /password|secret|token|apikey|api_key|private/i;
  /** Every [path, value] where a secret-looking key holds a non-empty string. */
  function secretKeys(value: unknown, path = ''): string[] {
    if (Array.isArray(value)) return value.flatMap((v, i) => secretKeys(v, `${path}[${i}]`));
    if (value && typeof value === 'object') {
      return Object.entries(value).flatMap(([k, v]) => {
        const here = path ? `${path}.${k}` : k;
        const hit = SECRETISH.test(k) && typeof v === 'string' && v.length > 0 ? [here] : [];
        return [...hit, ...secretKeys(v, here)];
      });
    }
    return [];
  }

  it.each(['/api/settings', '/api/profile'])('GET %s, with no proof, on a daemon holding a secret, an SB password and a profile', async (url) => {
    const { app } = await serve({ secret: SECRET, profile: true });
    const res = await app.inject({ method: 'GET', url, headers: { host: HOST } });
    expect(res.statusCode).toBe(200);
    const body = res.json() as Record<string, unknown>;
    expect(Object.keys(body).length).toBeGreaterThan(0);
    expect(NEVER.filter((s) => res.body.includes(s))).toEqual([]);
    expect(secretKeys(body)).toEqual([]);
  });
});
