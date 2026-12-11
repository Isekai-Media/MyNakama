/** The memory setting on the routes: Settings reads where the file is and whether saving is on, turns saving off, and
 *  moves the file to Nakama's private folder in one click. The move takes no path from the request. */
import { afterEach, beforeEach, expect, it } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EventBus } from '../../core/eventBus.js';
import type { ChatEvent } from '../../stream/chat/types.js';
import { MEMORY_DB_FILE } from '../../memory/knowledge/paths.js';
import { APP_PRIVATE_FOLDER } from '../../memory/knowledge/root.js';
import { memorySaving, recordStore } from '../../memory/record/location.js';
import { startRecording, type Recording } from '../../memory/record/recorder.js';
import { StreamSessions } from '../../memory/record/session.js';
import type { MemorySetting } from '../../settings/types.js';
import { recordRoutes } from './record.js';

let dir: string, app: FastifyInstance, rec: Recording, cloud: boolean;
let memory: MemorySetting | undefined;
const chosen = () => join(dir, 'OneDrive', 'Nakama', MEMORY_DB_FILE);
const privatePath = () => join(dir, 'data', APP_PRIVATE_FOLDER, MEMORY_DB_FILE);
const line = (id: string): ChatEvent => ({ id, ts: 1000, platform: 'twitch', userId: 'u1', username: 'sam', displayName: 'Sam', message: `line ${id}` });

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'nakama-record-store-routes-'));
  mkdirSync(join(dir, 'OneDrive', 'Nakama'), { recursive: true });
  memory = undefined; cloud = true;
  const settings = {
    get: () => ({ memory }),
    setMemory: async (patch: Partial<MemorySetting>) => { memory = { save: patch.save ?? memory?.save ?? true, ...((patch.private ?? memory?.private) ? { private: true } : {}) }; return {} as never; },
  };
  const bus = new EventBus();
  rec = startRecording({ path: chosen(), bus, sessions: new StreamSessions({ bus }), saving: () => memorySaving(settings.get()) })!;
  app = Fastify();
  await recordRoutes(app, { recording: () => rec, store: recordStore({ settings, dataDir: join(dir, 'data'), cloud: () => cloud, recording: () => rec }) });
});
afterEach(async () => { await app.close(); rec.close(); rmSync(dir, { recursive: true, force: true }); });

it('the status says whether saving is on, where the file is, whether that folder is cloud-synced, and where the private folder is', async () => {
  rec.saveChat(line('a'), false);
  expect((await app.inject('/api/record/status')).json()).toMatchObject({
    on: true, path: chosen(), rows: 1, saving: true, location: 'folder', cloud: true, privatePath: privatePath(),
  });
  cloud = false;
  expect((await app.inject('/api/record/status')).json()).toMatchObject({ cloud: false });
});

it('saving is turned off and on again by a true or a false, and nothing else', async () => {
  const off = await app.inject({ method: 'PUT', url: '/api/record/saving', payload: { on: false } });
  expect(off.json()).toEqual({ saving: false });
  expect(memory).toEqual({ save: false });
  rec.saveChat(line('a'), false);
  expect((await app.inject('/api/record/status')).json()).toMatchObject({ saving: false, rows: 0 });
  expect((await app.inject({ method: 'PUT', url: '/api/record/saving', payload: { on: true } })).json()).toEqual({ saving: true });
  rec.saveChat(line('b'), false);
  expect((await app.inject('/api/record/status')).json()).toMatchObject({ saving: true, rows: 1 });
  for (const payload of [{ on: 'false' }, { on: 0 }, {}, { save: false }]) {
    expect((await app.inject({ method: 'PUT', url: '/api/record/saving', payload })).statusCode).toBe(400);
  }
});

it('one click moves the file to the private folder: every row is there, the old file stays, and the setting is saved', async () => {
  for (let i = 0; i < 25; i++) rec.saveChat(line(`c${i}`), false);
  // Any path in the request is ignored: the target is Nakama's own private folder and nothing else.
  const moved = await app.inject({ method: 'POST', url: '/api/record/move', payload: { path: join(dir, 'elsewhere', 'x.db') } });
  expect(moved.statusCode).toBe(200);
  expect(moved.json()).toEqual({ ok: true, path: privatePath() });
  expect(existsSync(join(dir, 'elsewhere'))).toBe(false);
  expect(existsSync(chosen())).toBe(true);
  expect(memory).toEqual({ save: true, private: true });
  expect((await app.inject('/api/record/status')).json()).toMatchObject({ path: privatePath(), rows: 25, location: 'private', cloud: false });
  // A second click has nothing to do.
  const again = await app.inject({ method: 'POST', url: '/api/record/move' });
  expect(again.statusCode).toBe(409);
  expect(again.json()).toMatchObject({ error: 'already_private' });
});

it('a file already in the private folder is never replaced: the move is refused in plain words and the setting is unchanged', async () => {
  mkdirSync(join(dir, 'data', APP_PRIVATE_FOLDER), { recursive: true });
  const bus = new EventBus();
  const other = startRecording({ path: privatePath(), bus, sessions: new StreamSessions({ bus }) })!;
  other.close();
  const res = await app.inject({ method: 'POST', url: '/api/record/move' });
  expect(res.statusCode).toBe(409);
  expect(res.json()).toMatchObject({ error: 'memory_file_exists' });
  expect(memory).toBeUndefined();
  expect((await app.inject('/api/record/status')).json()).toMatchObject({ path: chosen(), location: 'folder' });
});
