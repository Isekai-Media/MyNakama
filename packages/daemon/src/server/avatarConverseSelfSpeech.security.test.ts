/**
 * The self-speech residual.
 *
 * `POST /api/avatar/converse` mints the notebook's spoken-turn token from whatever text it is given. The only thing that
 * keeps the companion's OWN voice (heard back through the mic, transcribed, posted here) from becoming "the streamer's
 * words" is the Studio's client-side deaf window (`getAvatarSpeaking` in packages/ui). The daemon does not check
 * `hub.sayBusy()`. Why it matters: an echoed line that starts "Yes, ..." settles a note that waits for the streamer's
 * yes (`saidYes`), and an echoed "remember ..." is a keep-cue of the streamer's own. A chatter's words reach the
 * companion's mouth through alerts and read-aloud lines, so they can come back this way.
 *
 * RED FIRST: the two "while the mouth is busy" tests fail on 7d34856. They pass when the route refuses a turn while the
 * say FIFO speaks or holds lines (proposal: 409 `{ ok:false, error:'busy', reason:'self_speech' }`, before the layer and
 * before `converse`, the one place every transcript passes).
 */
import { afterEach, expect, it, vi } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';

vi.mock('../cli/pty/client.js', () => ({ spawnPtyProcess: () => { throw Error('No CLI in HTTP tests'); } }));

import { buildServer, type HttpServerOptions } from './http.js';
import { EventBus } from '../core/eventBus.js';
import { AlertRing } from '../stream/alerts/ring.js';
import { ChatStore } from '../stream/chat/store.js';
import { PersonaStore } from '../personas/store.js';
import { SettingsStore } from '../settings/store.js';
import { defaultSettings } from '../settings/defaults.js';

const HEADERS = { host: '127.0.0.1:3749', 'content-type': 'application/json' };
let app: FastifyInstance | undefined;
let root: string | undefined;
let ring: AlertRing | undefined;

async function serve(busy: { speaking: boolean; queued: number }) {
  root = await mkdtemp(join(tmpdir(), 'nakama-selfspeech-'));
  const initial = { ...defaultSettings(), dataDir: root, port: 3749 };
  const bus = new EventBus();
  ring = new AlertRing(bus);
  const converse = vi.fn(async (text: string) => ({ ok: true, reply: `re: ${text}` }));
  const personas = new PersonaStore({ personasDir: join(root, 'personas'), defaults: () => ({ cooldowns: initial.defaultCooldowns }) });
  app = await buildServer({
    host: '127.0.0.1', port: 3749, settings: new SettingsStore(initial as never), personas, personasDir: join(root, 'personas'), bus,
    chat: new ChatStore({ sessionsDir: join(root, 'sessions') }),
    alertRing: ring, sbConnected: () => false, sbState: () => 'disconnected',
    platformsRead: {}, moderationGate: { handle: async () => ({ ok: false, reason: 'moderation_off' }) },
    manager: { applyConfigChange: async () => {}, save: async () => ({ needsRestart: false }), snapshot: () => [], get: () => null, activeForRoles: () => null, list: () => [] },
    dispatcher: { getBotUsernames: () => [], setBotUsernames: () => {} }, applySbConnection: () => {}, beforeShutdown: () => {},
    avatarHub: { setAudioOutput: () => {}, sayBusy: () => busy }, thoughtDirector: {}, entitlement: {},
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

it('RED: while the mouth is speaking, a posted turn never reaches the conversation (the companion\'s echo)', async () => {
  const converse = await serve({ speaking: true, queued: 0 });
  const res = await post('Yes, I will keep that in mind. Remember the raid is at nine.');
  expect(converse).not.toHaveBeenCalled();
  expect(res.statusCode).toBe(409);
});

it('RED: while lines are still queued to be spoken, the same', async () => {
  const converse = await serve({ speaking: false, queued: 2 });
  const res = await post('yes keep it');
  expect(converse).not.toHaveBeenCalled();
  expect(res.statusCode).toBe(409);
});

it('GREEN pin: with the mouth quiet, the streamer\'s turn goes through (the fix must not deafen him)', async () => {
  const converse = await serve({ speaking: false, queued: 0 });
  const res = await post('remember the raid is at nine');
  expect(res.statusCode).toBe(200);
  expect(converse).toHaveBeenCalledTimes(1);
});

it('GREEN pin: another origin cannot post a turn (a web page cannot speak as the streamer)', async () => {
  const converse = await serve({ speaking: false, queued: 0 });
  const res = await app!.inject({ method: 'POST', url: '/api/avatar/converse', headers: { ...HEADERS, origin: 'https://evil.example' }, payload: { text: 'remember x' } });
  expect(res.statusCode).toBe(403);
  expect(converse).not.toHaveBeenCalled();
});
