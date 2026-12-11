/** A renderer that connects is greeted with the companion prefs resolved for the profile (size, energy, range). */
import { afterEach, expect, it, vi } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import websocket from '@fastify/websocket';
import { avatarRoutes } from './avatar.js';
import { AvatarHub } from '../../avatar/hub.js';
import { EventBus } from '../../core/eventBus.js';
import { DEFAULT_COMPANION_PREFS } from '../../settings/companionPrefs.js';
import { DEFAULT_COMPANION_EVENTS, DEFAULT_COMPANION_IDLE } from '../../settings/companionBehaviour.js';
import type { NakamaProfile } from '../../settings/profile.js';

vi.mock('../../core/logger.js', () => {
  const log = { info: vi.fn(), debug: vi.fn(), warn: vi.fn(), error: vi.fn() };
  return { logger: { ...log, child: () => log } };
});

let app: FastifyInstance;
afterEach(async () => { await app.close(); });

async function greeting(profile: NakamaProfile | null, prefs = DEFAULT_COMPANION_PREFS): Promise<unknown> {
  const bus = new EventBus();
  app = Fastify();
  await app.register(websocket);
  await avatarRoutes(app, { hub: new AvatarHub({ bus }), store: {} as never, bus, companionPrefs: () => prefs, profile: () => profile });
  await app.ready();
  const received: unknown[] = [];
  const ws = await app.injectWS('/avatar?source=overlay', {}, { onInit: (s) => s.on('message', (m: Buffer) => received.push(JSON.parse(m.toString()))) });
  await new Promise((r) => setTimeout(r, 30));
  ws.terminate();
  return received.find((c) => (c as { cmd: string }).cmd === 'companionPrefs');
}

it('a streamer renderer is greeted lively, everywhere', async () => {
  expect(await greeting('streamer')).toEqual({ v: 1, cmd: 'companionPrefs', size: 1, energy: 'lively', range: 'everywhere', frameCap: 60, idleRate: 0, events: DEFAULT_COMPANION_EVENTS, idle: DEFAULT_COMPANION_IDLE, bubbleFollow: true, showFps: false });
});

it('a desktop renderer is greeted calm; a chosen energy and range win', async () => {
  expect(await greeting('desktop')).toMatchObject({ energy: 'calm' });
  expect(await greeting('desktop', { ...DEFAULT_COMPANION_PREFS, energy: 'hyper', range: 'ground' })).toMatchObject({ energy: 'hyper', range: 'ground' });
});

it('a renderer is greeted with the chosen frame cap', async () => {
  expect(await greeting('streamer', { ...DEFAULT_COMPANION_PREFS, frameCap: 60 })).toMatchObject({ frameCap: 60 });
});
