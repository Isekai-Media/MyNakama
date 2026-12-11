/**
 * The security layer as the daemon composes it (the security layer, "the layer composed"). ONE log and ONE config
 * getter, made by `composeSecurityLayer` (the factory `index.ts` calls), reach every door: the chat dispatcher, the
 * mic's turn through `buildServer`, and Settings → Safety's routes. A save in the settings store applies to the next
 * line, never the default config; a held line shows in the log, is released exactly once, and a discard never sends.
 * The Streamer.bot client's door is `securityLayerAlerts.test.ts` (it mocks `ws`, which the server needs).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';

vi.mock('../cli/pty/client.js', () => ({ spawnPtyProcess: () => { throw Error('No CLI in HTTP tests'); } }));

import { buildServer, type HttpServerOptions } from './http.js';
import { composeSecurityLayer } from './securityLayer.js';
import { EventBus } from '../core/eventBus.js';
import { AlertRing } from '../stream/alerts/ring.js';
import { ChatStore } from '../stream/chat/store.js';
import { ChatDispatcher, type SbSender } from '../stream/chat/dispatcher.js';
import type { ChatEvent } from '../stream/chat/types.js';
import { PersonaStore } from '../personas/store.js';
import type { PersonaConfig } from '../personas/types.js';
import type { DecoderBlock } from '../personas/decoder.js';
import { defaultAvatarConfig } from '../avatar/types.js';
import { SettingsStore } from '../settings/store.js';
import { defaultSettings } from '../settings/defaults.js';
import { loadSettings } from '../settings/load.js';
import { DevEventHub } from '../diagnostics/devEvents/hub.js';
import { VoiceInTraces } from '../diagnostics/devEvents/voiceInTraces.js';
import type { SecurityLayerDeps } from '../security/layer/log.js';

const HEADERS = { host: '127.0.0.1:3751', 'content-type': 'application/json' };
const MARKERS = { open: '<<NAKAMA_OPEN>>', close: '<<NAKAMA_CLOSE>>', skip: '<<NAKAMA_SKIP>>' };

function persona(): PersonaConfig {
  return {
    id: 'cohost', name: 'Cohost', displayName: 'Cohost', color: '#8b5cf6', enabled: true,
    cli: { command: 'mock', args: [], cwd: null, env: {} }, claudeMdPath: './CLAUDE.md',
    responseFormat: { openMarker: '<<SAY>>', closeMarker: '<<DONE>>', skipMarker: '<<PASS>>' },
    filters: { respondToMentions: ['@cohost'], respondToKeywords: [], respondToQuestions: false, ignorePrefixes: ['!'], ignoreSenders: [] },
    cooldowns: { perPersonaSeconds: 0, perChatterSeconds: 0, globalCapPerHour: 1000 },
    limits: { replyMaxChars: 400 }, streamerBot: { replyActionName: 'Cohost Reply', messageArgName: 'message', prependName: true },
    memory: { personaMemoryEnabled: false, viewerMemoryEnabled: false },
    commands: [], avatar: defaultAvatarConfig(), tts: { enabled: false }, sprite: { enabled: false },
  } as PersonaConfig;
}

let app: FastifyInstance;
let root: string;
let ring: AlertRing;
let store: SettingsStore;
let layer: SecurityLayerDeps;
let converse: ReturnType<typeof vi.fn>;
let dev: DevEventHub;
let traces: VoiceInTraces;
let bus: EventBus;
let posted: string[];
/** What the chat door drafted (and so said): a mention's reply is spoken only and never posted. */
let drafted: string[];
let writes: string[];

/** The daemon's composition, smallest form: the settings store, the factory, and the doors it is handed to. */
async function compose(security?: Record<string, unknown>): Promise<void> {
  root = await mkdtemp(join(tmpdir(), 'nakama-layer-composed-'));
  const initial = { ...defaultSettings(), dataDir: root, port: 3751, ...(security ? { security } : {}) };
  store = new SettingsStore(initial as never);
  layer = composeSecurityLayer(store);
  bus = new EventBus();
  ring = new AlertRing(bus);
  posted = [];
  drafted = [];
  bus.subscribe((e) => { if (e.type === 'reply.draft') drafted.push(e.text); });
  writes = [];
  let listener: ((b: DecoderBlock) => void) | null = null;
  const mod = {
    persona: persona(), state: 'running' as const, writes, recordChatLifecycle: vi.fn(),
    onDecoderBlock(cb: (b: DecoderBlock) => void) { listener = cb; return () => { listener = null; }; },
    write(data: string) {
      writes.push(data);
      setTimeout(() => listener?.({ kind: 'reply', text: 'sure thing!', closedAt: Date.now(), fallback: false }), 5);
    },
  };
  const sb: SbSender = { connected: true, async doActionAwait(_n, args) { posted.push(String(args?.message)); return { ok: true, status: 'ok' as const }; } };
  const dispatcher = new ChatDispatcher({
    bus, manager: { list: () => [mod] } as never, viewers: { touch: vi.fn(async () => null) } as never, sb,
    botUsernames: [], security: layer,
  });
  converse = vi.fn(async (text: string) => ({ ok: true, reply: `re: ${text}` }));
  dev = new DevEventHub();
  traces = new VoiceInTraces();
  const personas = new PersonaStore({ personasDir: join(root, 'personas'), defaults: () => ({ cooldowns: initial.defaultCooldowns }) });
  app = await buildServer({
    host: '127.0.0.1', port: 3751, settings: store, personas, personasDir: join(root, 'personas'), bus,
    chat: new ChatStore({ sessionsDir: join(root, 'sessions') }),
    alertRing: ring, sbConnected: () => false, sbState: () => 'disconnected',
    platformsRead: {}, moderationGate: { handle: async () => ({ ok: false, reason: 'moderation_off' }) },
    manager: { applyConfigChange: async () => {}, save: async () => ({ needsRestart: false }), snapshot: () => [], get: () => null, activeForRoles: () => null, list: () => [] },
    dispatcher, applySbConnection: () => {}, beforeShutdown: () => {},
    avatarHub: { setAudioOutput: () => {}, sayBusy: () => ({ speaking: false, queued: 0 }) }, thoughtDirector: {}, entitlement: {},
    cliPool: { responseMarkers: () => MARKERS },
    conversation: { converse },
    devVoice: { sink: dev, traces },
    securityLayer: layer,
    streamDir: join(root, 'stream'), voiceService: { stop: async () => {} },
  } as unknown as HttpServerOptions);
}

let n = 0;
const chat = (message: string, c: Partial<ChatEvent> = {}) => bus.publish({ type: 'chat.message', chat: {
  id: `c-${++n}`, ts: Date.now(), platform: 'twitch', username: `viewer${n}`, displayName: 'Viewer', message, ...c,
} });
const prompts = () => writes.filter((w) => w !== '\r');
const say = (text: string) => { traces.heard(text); return app.inject({ method: 'POST', url: '/api/avatar/converse', headers: HEADERS, payload: { text } }); };
const readLog = async () => (await app.inject({ method: 'GET', url: '/api/security/log', headers: HEADERS })).json();
const answer = (act: 'release' | 'discard', id: string) => app.inject({ method: 'POST', url: `/api/security/held/${id}/${act}`, headers: HEADERS });
/** Lets the dispatcher's async steps (the viewer touch, the fake CLI's reply timer, the post) run. */
const settle = () => new Promise((r) => setTimeout(r, 60));
const LANDED_DEADLINE_MS = 2000;
/** A positive waits on its condition (the settle sleep stays for the holds); never a longer sleep. */
const landed = (assertion: () => void) => vi.waitFor(assertion, { timeout: LANDED_DEADLINE_MS, interval: 5 });

beforeEach(() => { n = 0; });
afterEach(async () => {
  await app?.close();
  ring?.stop();
  if (root) await rm(root, { recursive: true, force: true });
});

describe('(a) the user’s config, read live, on the chat door', () => {
  it('a saved lower cap applies to the next chat line, not the default config', async () => {
    await compose();
    chat('@cohost hello there friend');
    await vi.waitFor(() => expect(drafted).toHaveLength(1));
    expect(prompts().at(-1)).toContain('hello there friend');
    await store.setSecurity({ chat: { maxChars: 12 } });
    chat('@cohost hello there friend');
    await vi.waitFor(() => expect(drafted).toHaveLength(2));
    expect(posted).toEqual([]);
    expect(prompts().at(-1)).not.toContain('there friend');
  });

  it('hold turned on in Settings holds the next chat line: nothing is posted, the shared log has it', async () => {
    await compose();
    await store.setSecurity({ chat: { holdForReview: true } });
    chat('@cohost hello');
    await vi.waitFor(() => expect(layer.log.held()).toHaveLength(1));
    await settle();
    expect(posted).toEqual([]);
    await landed(() => expect(layer.log.held()[0]).toMatchObject({ channel: 'chat', kind: 'hold', reason: 'held_for_review' }));
  });
});

describe('(b) the release through Settings → Safety', () => {
  it('the routes are mounted on the composed log: active, the held chat line listed, released once, discard never sends', async () => {
    await compose({ chat: { holdForReview: true } });
    expect((await app.inject({ method: 'GET', url: '/api/security/config', headers: HEADERS })).json().active).toBe(true);
    chat('@cohost first');
    chat('@cohost second');
    await vi.waitFor(() => expect(layer.log.held()).toHaveLength(2));
    const log = await readLog();
    expect(log.active).toBe(true);
    expect(log.held.map((h: { channel: string; text: string }) => [h.channel, h.text])).toEqual([['chat', '@cohost first'], ['chat', '@cohost second']]);
    const [first, second] = log.held as Array<{ id: string }>;

    const released = await answer('release', first!.id);
    expect(released.statusCode).toBe(200);
    await vi.waitFor(() => expect(drafted).toHaveLength(1));
    expect((await answer('release', first!.id)).statusCode).toBe(404);

    expect((await answer('discard', second!.id)).statusCode).toBe(200);
    expect((await answer('release', second!.id)).statusCode).toBe(404);
    await settle();
    // Released once, as the first line's mention turn: said to the viewer by name, put in by code (`spokenTo`).
    expect(drafted).toEqual(['Viewer, sure thing!']);
    expect(posted).toEqual([]);
    expect((await readLog()).held).toEqual([]);
  });
});

describe('(c) the mic’s hold parks in the same log', () => {
  it('a held spoken turn answers 202 with its id, sits beside chat’s, and is released to the conversation once', async () => {
    await compose({ chat: { holdForReview: true }, mic: { holdForReview: true } });
    chat('@cohost from chat');
    await vi.waitFor(() => expect(layer.log.held()).toHaveLength(1));
    const res = await say('hello dragon');
    expect(res.statusCode).toBe(202);
    const id = res.json().id as string;
    expect(id).toEqual(expect.any(String));
    expect(dev.recent().map((e) => e.code)).toContain('LAYER_HELD');
    expect(converse).not.toHaveBeenCalled();

    const held = (await readLog()).held as Array<{ id: string; channel: string }>;
    expect(held.map((h) => h.channel)).toEqual(['chat', 'mic']);
    expect(held.find((h) => h.channel === 'mic')!.id).toBe(id);

    expect((await answer('release', id)).statusCode).toBe(200);
    await vi.waitFor(() => expect(converse).toHaveBeenCalledTimes(1));
    expect(converse.mock.calls[0]![0]).toBe('hello dragon');
    expect((await answer('release', id)).statusCode).toBe(404);
    await settle();
    expect(converse).toHaveBeenCalledTimes(1);
  });
});

describe('(d) fails closed: a broken settings file never opens the companion to strangers', () => {
  /** The `security` block as the daemon loads it from a hand-edited settings.json on disk. */
  async function fromDisk(security: unknown): Promise<Record<string, unknown>> {
    const dir = await mkdtemp(join(tmpdir(), 'nakama-layer-disk-'));
    try {
      await writeFile(join(dir, 'settings.json'), JSON.stringify({ security }), 'utf-8');
      return (await loadSettings(dir)).security as unknown as Record<string, unknown>;
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }

  it('an unreadable address or hold on disk reads as nobody and hold', async () => {
    await compose(await fromDisk({ chat: { address: 'nobody', holdForReview: 'yes' }, mic: { address: 7, holdForReview: null } }));
    const c = layer.config();
    expect([c.chat.address, c.chat.holdForReview, c.mic.address, c.mic.holdForReview]).toEqual(['streamer', true, 'streamer', true]);
  });

  it('an unreadable hold on disk holds a stranger\'s chat line; it is not offered to the persona', async () => {
    await compose(await fromDisk({ chat: { holdForReview: 'yes' } }));
    chat('@cohost hello from a stranger');
    await vi.waitFor(() => expect(layer.log.held()).toHaveLength(1));
    await settle();
    await landed(() => expect(layer.log.held()[0]).toMatchObject({ channel: 'chat', kind: 'hold', reason: 'held_for_review' }));
    expect(prompts()).toEqual([]);
    expect(posted).toEqual([]);
  });

  it('an unreadable address on disk sets a stranger\'s chat line aside; it is not offered to the persona', async () => {
    await compose(await fromDisk({ chat: { address: 'nobody' } }));
    chat('@cohost hello from a stranger');
    await vi.waitFor(() => expect(layer.log.list().length).toBeGreaterThan(0));
    await settle();
    await landed(() => expect(layer.log.list().at(-1)).toMatchObject({ channel: 'chat', kind: 'drop', reason: 'sender_not_allowed' }));
    expect(prompts()).toEqual([]);
    expect(posted).toEqual([]);
  });

  it('a settings file with no security channels (a fresh install) still answers the stranger as today', async () => {
    await compose(await fromDisk({ chatCliSafeMode: true }));
    chat('@cohost hello there');
    await vi.waitFor(() => expect(drafted).toHaveLength(1));
    expect(posted).toEqual([]);
    expect(layer.log.held()).toEqual([]);
  });
});
