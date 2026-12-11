/**
 * The library routes after the V1 library cut: worlds and props are listed; atmospheres are not a
 * library kind any more (lighting is the renderer's built-in presets and a world's own tintKeys), so there is no
 * atmospheres route, and a world's entry carries no default atmosphere even when an old scene.json still names one.
 */
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import websocket from '@fastify/websocket';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
vi.mock('../../core/logger.js', () => {
  const log = { info: vi.fn(), debug: vi.fn(), warn: vi.fn(), error: vi.fn() };
  return { logger: { ...log, child: () => log } };
});
import { avatarRoutes } from './avatar.js';
import * as library from '../../avatar/library.js';
import { AvatarHub } from '../../avatar/hub.js';
import { EventBus } from '../../core/eventBus.js';

let base: string;
let previous: string | undefined;
let app: FastifyInstance;

beforeAll(async () => {
  base = await realpath(await mkdtemp(join(tmpdir(), 'nakama-library-routes-')));
  const world = join(base, 'worlds', 'kept_world');
  await mkdir(world, { recursive: true });
  await writeFile(join(world, 'world.glb'), 'glTF');
  await writeFile(join(world, 'scene.json'), JSON.stringify({ name: 'Kept', atmosphere: 'soft_day' }));
  const atmosphere = join(base, 'atmospheres', 'soft_day');
  await mkdir(atmosphere, { recursive: true });
  await writeFile(join(atmosphere, 'atmosphere.json'), JSON.stringify({ name: 'Soft day', sky: 'color' }));
  previous = process.env.NAKAMA_LIBRARY;
  process.env.NAKAMA_LIBRARY = base;
});

afterAll(async () => {
  if (previous === undefined) delete process.env.NAKAMA_LIBRARY;
  else process.env.NAKAMA_LIBRARY = previous;
  await rm(base, { recursive: true, force: true });
});

afterEach(async () => { await app?.close(); });

async function setup() {
  app = Fastify();
  await app.register(websocket);
  await avatarRoutes(app, { hub: new AvatarHub({ bus: new EventBus() }), store: {} as never, bus: new EventBus() });
  await app.ready();
}

it('there is no atmospheres route, even with an atmospheres folder on disk', async () => {
  await setup();
  expect((await app.inject('/api/avatar/library/atmospheres')).statusCode).toBe(404);
});

it('the library module lists no atmospheres', () => {
  expect('listAtmospheres' in library).toBe(false);
});

it('a world is listed with no default atmosphere; its scene.json is passed through as it is', async () => {
  await setup();
  const res = await app.inject('/api/avatar/library/worlds');
  expect(res.statusCode).toBe(200);
  const [world] = res.json().worlds;
  expect(world.id).toBe('kept_world');
  expect(world).not.toHaveProperty('atmosphere');
  expect(world.meta.atmosphere).toBe('soft_day');
});
