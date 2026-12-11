/** The studio's test routes: the maneuver test (contract M1) and silent test alerts (contract S1). */
import { afterEach, expect, it, vi } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import websocket from '@fastify/websocket';
import { avatarRoutes } from './avatar.js';
import { EventBus } from '../../core/eventBus.js';
import type { AlertEvent, DaemonEvent } from '../../core/events.js';
import type { AvatarCommand } from '../../avatar/types.js';

vi.mock('../../core/logger.js', () => {
  const log = { info: vi.fn(), debug: vi.fn(), warn: vi.fn(), error: vi.fn() };
  return { logger: { ...log, child: () => log } };
});

let app: FastifyInstance;
afterEach(async () => { await app.close(); });

async function setup() {
  const bus = new EventBus();
  const sent: AvatarCommand[] = [];
  const hub = { send: (c: AvatarCommand) => sent.push(c), rendererCount: 1, connected: true };
  const published: DaemonEvent[] = [];
  bus.subscribe((e) => published.push(e));
  app = Fastify();
  await app.register(websocket);
  await avatarRoutes(app, { hub: hub as never, store: {} as never, bus });
  await app.ready();
  return { sent, published };
}

const post = (url: string, payload?: unknown) => app.inject({ method: 'POST', url, payload: payload as never });

it.each(['fly_roll', 'fly_flip'] as const)('M1: %s is accepted (202) and broadcast as one maneuver command', async (clip) => {
  const { sent } = await setup();
  const res = await post('/api/avatar/maneuver', { clip });
  expect(res.statusCode).toBe(202);
  expect(res.json()).toMatchObject({ ok: true, clip });
  expect(sent).toEqual([{ v: 1, cmd: 'maneuver', clip }]);
});

it.each([
  ['an unknown clip', { clip: 'fly_spin' }],
  ['a clip that is not a string', { clip: 5 }],
  ['no clip', {}],
  ['no body', undefined],
])('M1: %s is refused (400) and nothing is broadcast', async (_label, body) => {
  const { sent } = await setup();
  const res = await post('/api/avatar/maneuver', body);
  expect(res.statusCode).toBe(400);
  expect(sent).toHaveLength(0);
});

it('S1: a test alert with speak false carries it to the brain', async () => {
  const { published } = await setup();
  expect((await post('/api/avatar/alert', { kind: 'follow', speak: false })).statusCode).toBe(200);
  const alert = published.find((e) => e.type === 'alert') as AlertEvent;
  expect(alert).toMatchObject({ kind: 'follow', test: true, speak: false });
});

it('S1: without speak, the alert is exactly as before (no speak field)', async () => {
  const { published } = await setup();
  await post('/api/avatar/alert', { kind: 'follow' });
  const alert = published.find((e) => e.type === 'alert') as AlertEvent;
  expect(alert).not.toHaveProperty('speak');
  await post('/api/avatar/alert', { kind: 'raid', speak: true });
  expect(published.filter((e) => e.type === 'alert').at(-1)).toMatchObject({ kind: 'raid', speak: true });
});

it('S1: a speak that is not a boolean is refused', async () => {
  const { published } = await setup();
  expect((await post('/api/avatar/alert', { kind: 'follow', speak: 'no' })).statusCode).toBe(400);
  expect(published.filter((e) => e.type === 'alert')).toHaveLength(0);
});
