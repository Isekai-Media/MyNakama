/**
 * `POST HEARD_ROUTE` through the real server (the wiring habit: a new route lands with a test that calls
 * it through `buildServer`): it is mounted, it sits behind the local-control guard like `/converse` (a foreign origin
 * is refused before anything is saved), and from the panel's origin it saves one heard row and calls no conversation.
 */
import { afterEach, expect, it, vi } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';

vi.mock('../cli/pty/client.js', () => ({ spawnPtyProcess: () => { throw Error('No CLI in HTTP tests'); } }));

import { HEARD_ROUTE } from '@nakama/contracts/events';
import { buildServer, type HttpServerOptions } from './http.js';
import { EventBus } from '../core/eventBus.js';
import type { MicSentenceEvent } from '../core/events.js';
import { AlertRing } from '../stream/alerts/ring.js';
import { ChatStore } from '../stream/chat/store.js';
import { PersonaStore } from '../personas/store.js';
import { SettingsStore } from '../settings/store.js';
import { defaultSettings } from '../settings/defaults.js';

const HEADERS = { host: '127.0.0.1:3749', 'content-type': 'application/json' };
const HEARD = { id: 'a1b2c3d4-0000-4000-8000-000000000002', text: 'chat, watch this', heardAt: Date.now(), reason: 'asleep' };
let app: FastifyInstance | undefined;
let root: string | undefined;
let ring: AlertRing | undefined;

afterEach(async () => {
  await app?.close();
  ring?.stop();
  if (root) await rm(root, { recursive: true, force: true });
  app = undefined; root = undefined; ring = undefined;
});

it('is mounted, refuses a foreign origin, and saves from the panel without a conversation', async () => {
  root = await mkdtemp(join(tmpdir(), 'nakama-heard-'));
  const initial = { ...defaultSettings(), dataDir: root, port: 3749 };
  const bus = new EventBus();
  ring = new AlertRing(bus);
  const events: MicSentenceEvent[] = [];
  bus.subscribe((e) => { if (e.type === 'mic.sentence') events.push(e); });
  const converse = vi.fn();
  const personas = new PersonaStore({ personasDir: join(root, 'personas'), defaults: () => ({ cooldowns: initial.defaultCooldowns }) });
  app = await buildServer({
    host: '127.0.0.1', port: 3749, settings: new SettingsStore(initial as never), personas, personasDir: join(root, 'personas'), bus,
    chat: new ChatStore({ sessionsDir: join(root, 'sessions') }),
    alertRing: ring, sbConnected: () => false, sbState: () => 'disconnected',
    platformsRead: {}, moderationGate: { handle: async () => ({ ok: false, reason: 'moderation_off' }) },
    manager: { applyConfigChange: async () => {}, save: async () => ({ needsRestart: false }), snapshot: () => [], get: () => null, activeForRoles: () => null, list: () => [] },
    dispatcher: { getBotUsernames: () => [], setBotUsernames: () => {} }, applySbConnection: () => {}, beforeShutdown: () => {},
    avatarHub: { setAudioOutput: () => {}, sayBusy: () => ({ speaking: false, queued: 0 }) }, thoughtDirector: {}, entitlement: {},
    cliPool: { responseMarkers: () => ({ open: '<<O>>', close: '<<C>>', skip: '<<S>>' }) },
    conversation: { converse },
    streamDir: join(root, 'stream'), voiceService: { stop: async () => {} },
  } as unknown as HttpServerOptions);

  const evil = await app.inject({ method: 'POST', url: HEARD_ROUTE, headers: { ...HEADERS, origin: 'https://evil.example' }, payload: HEARD });
  expect(evil.statusCode).toBe(403);
  expect(events).toHaveLength(0);

  const ok = await app.inject({ method: 'POST', url: HEARD_ROUTE, headers: { ...HEADERS, origin: 'http://127.0.0.1:1421' }, payload: HEARD });
  expect(ok.statusCode).toBe(200);
  expect(events).toHaveLength(1);
  expect(events[0]).toMatchObject({ id: HEARD.id, fate: 'heard', reason: 'asleep' });
  expect(converse).not.toHaveBeenCalled();
});
