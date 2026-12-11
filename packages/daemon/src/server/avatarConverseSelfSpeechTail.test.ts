/**
 * The converse route's self-speech lock, the daemon's half:
 * a spoken turn is refused with 409 while the mouth speaks, while lines are queued, and for `SELF_SPEECH_TAIL_MS` after
 * the last say ended (room echo and reverb). The refused sentence is published `dropped` with reason `self_speech` and
 * never reaches the conversation. The security file pins speaking and queued; this one pins the tail and the body.
 */
import { afterEach, expect, it, vi } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';

vi.mock('../cli/pty/client.js', () => ({ spawnPtyProcess: () => { throw Error('No CLI in HTTP tests'); } }));

import { buildServer, type HttpServerOptions } from './http.js';
import { SELF_SPEECH_TAIL_MS } from './routes/avatar.js';
import { EventBus } from '../core/eventBus.js';
import type { DaemonEvent } from '../core/events.js';
import { AlertRing } from '../stream/alerts/ring.js';
import { ChatStore } from '../stream/chat/store.js';
import { PersonaStore } from '../personas/store.js';
import { SettingsStore } from '../settings/store.js';
import { defaultSettings } from '../settings/defaults.js';

const HEADERS = { host: '127.0.0.1:3751', 'content-type': 'application/json' };
let app: FastifyInstance | undefined;
let root: string | undefined;
let ring: AlertRing | undefined;
let sentences: DaemonEvent[] = [];

type Busy = { speaking: boolean; queued: number; lastEndedAt?: number };

async function serve(busy: () => Busy) {
  root = await mkdtemp(join(tmpdir(), 'nakama-selfspeech-tail-'));
  const initial = { ...defaultSettings(), dataDir: root, port: 3751 };
  const bus = new EventBus();
  sentences = [];
  bus.subscribe((e) => { if (e.type === 'mic.sentence') sentences.push(e); });
  ring = new AlertRing(bus);
  const converse = vi.fn(async (text: string) => ({ ok: true, reply: `re: ${text}` }));
  const personas = new PersonaStore({ personasDir: join(root, 'personas'), defaults: () => ({ cooldowns: initial.defaultCooldowns }) });
  app = await buildServer({
    host: '127.0.0.1', port: 3751, settings: new SettingsStore(initial as never), personas, personasDir: join(root, 'personas'), bus,
    chat: new ChatStore({ sessionsDir: join(root, 'sessions') }),
    alertRing: ring, sbConnected: () => false, sbState: () => 'disconnected',
    platformsRead: {}, moderationGate: { handle: async () => ({ ok: false, reason: 'moderation_off' }) },
    manager: { applyConfigChange: async () => {}, save: async () => ({ needsRestart: false }), snapshot: () => [], get: () => null, activeForRoles: () => null, list: () => [] },
    dispatcher: { getBotUsernames: () => [], setBotUsernames: () => {} }, applySbConnection: () => {}, beforeShutdown: () => {},
    avatarHub: { setAudioOutput: () => {}, sayBusy: busy }, thoughtDirector: {}, entitlement: {},
    cliPool: { responseMarkers: () => ({ open: '<<O>>', close: '<<C>>', skip: '<<S>>' }) },
    conversation: { converse },
    streamDir: join(root, 'stream'), voiceService: { stop: async () => {} },
  } as unknown as HttpServerOptions);
  return converse;
}
const post = (text: string) => app!.inject({ method: 'POST', url: '/api/avatar/converse', headers: HEADERS, payload: { text } });

afterEach(async () => {
  await app?.close();
  ring?.stop();
  if (root) await rm(root, { recursive: true, force: true });
  app = undefined; root = undefined; ring = undefined;
});

it('the tail is two seconds, named', () => {
  expect(SELF_SPEECH_TAIL_MS).toBe(2_000);
});

it('inside the tail (the last say ended 1 s ago) the turn is refused 409 self_speech and published dropped', async () => {
  const converse = await serve(() => ({ speaking: false, queued: 0, lastEndedAt: Date.now() - 1_000 }));
  const res = await post('yes keep that');
  expect(res.statusCode).toBe(409);
  expect(res.json()).toEqual({ ok: false, error: 'busy', reason: 'self_speech' });
  expect(converse).not.toHaveBeenCalled();
  expect(sentences).toHaveLength(1);
  expect(sentences[0]).toMatchObject({ type: 'mic.sentence', text: 'yes keep that', fate: 'dropped', reason: 'self_speech' });
});

it('after the tail (the last say ended 2.5 s ago) the streamer\'s turn goes through', async () => {
  const converse = await serve(() => ({ speaking: false, queued: 0, lastEndedAt: Date.now() - 2_500 }));
  const res = await post('remember the raid is at nine');
  expect(res.statusCode).toBe(200);
  expect(converse).toHaveBeenCalledTimes(1);
});

it('queued lines alone refuse the turn, with the same body and the dropped sentence', async () => {
  const converse = await serve(() => ({ speaking: false, queued: 1 }));
  const res = await post('yes');
  expect(res.statusCode).toBe(409);
  expect(res.json()).toMatchObject({ error: 'busy', reason: 'self_speech' });
  expect(converse).not.toHaveBeenCalled();
  expect(sentences[0]).toMatchObject({ fate: 'dropped', reason: 'self_speech' });
});

it('a hub with no say ever ended (no lastEndedAt) and a quiet mouth does not refuse', async () => {
  const converse = await serve(() => ({ speaking: false, queued: 0 }));
  expect((await post('hello')).statusCode).toBe(200);
  expect(converse).toHaveBeenCalledTimes(1);
});
