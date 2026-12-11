/** The studio-to-OBS relay route and the OBS dragon's state for the studio (one live dragon, its contract). */
import { afterEach, expect, it, vi } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import websocket from '@fastify/websocket';
vi.mock('../../core/logger.js', () => {
  const log = { info: vi.fn(), debug: vi.fn(), warn: vi.fn(), error: vi.fn() };
  return { logger: { ...log, child: () => log } };
});
import { avatarRoutes } from './avatar.js';
import { AvatarHub } from '../../avatar/hub.js';
import { EventBus } from '../../core/eventBus.js';

let app: FastifyInstance;
afterEach(async () => { await app.close(); });

async function setup() {
  const hub = new AvatarHub({ bus: new EventBus() });
  app = Fastify();
  await app.register(websocket);
  await avatarRoutes(app, { hub, store: {} as never, bus: new EventBus() });
  await app.ready();
  return hub;
}
const post = (payload: unknown) => app.inject({ method: 'POST', url: '/api/avatar/studio', payload: payload as never });

it('one studio op goes to the OBS source and is answered with how many took it', async () => {
  const hub = await setup();
  const got: string[] = [];
  hub.addClient((m) => got.push(m), 'overlay');
  const res = await post({ op: 'hour', hour: 21 });
  expect(res.statusCode).toBe(200);
  expect(res.json()).toEqual({ ok: true, renderers: 1 });
  expect(got.map((m) => JSON.parse(m))).toContainEqual({ v: 1, cmd: 'studio', op: { op: 'hour', hour: 21 } });
});

it('with no OBS source connected it is a 409 not_live, and nothing is sent', async () => {
  const hub = await setup();
  const got: string[] = [];
  hub.addClient((m) => got.push(m), 'preview');
  const res = await post({ op: 'shadow', on: false });
  expect(res.statusCode).toBe(409);
  expect(res.json().error).toBe('not_live');
  expect(got).toEqual([]);
});

it('a body that is not one known studio op is a 400: hello, say, dormant, an unknown op, a list, too large', async () => {
  const hub = await setup();
  hub.addClient(() => undefined, 'overlay');
  for (const body of [{ op: 'hello' }, { op: 'say', text: 'hi' }, { op: 'dormant', on: true }, { op: 'nap' }, [{ op: 'play', clip: 'x' }], { clip: 'x' }, { op: 'play', clip: 'x'.repeat(10_000) }]) {
    expect((await post(body)).statusCode, JSON.stringify(body).slice(0, 40)).toBe(400);
  }
});

it('the studio reads whether OBS is live, whether it watches, and the OBS dragon’s last state', async () => {
  const hub = await setup();
  expect((await app.inject('/api/avatar/studio-state')).json()).toEqual({ live: false, watching: false, state: null, reaction: null, loads: {} });
  hub.addClient(() => undefined, 'preview');
  const obs = hub.addClient(() => undefined, 'overlay');
  hub.onTelemetry(JSON.stringify({ v: 1, evt: 'studioState', energy: 'calm' }), obs);
  expect((await app.inject('/api/avatar/studio-state')).json()).toEqual({ live: true, watching: true, state: { energy: 'calm' }, reaction: null, loads: {} });
});
