/**
 * `GET /api/stream/summary` reads the memory store's row.
 *
 * CHANGED ON PURPOSE: this file used to pin the route reading the knowledge root's files (`readStreamSummary`: the
 * newest dated note under `<root>/streams`, then the legacy `SUMMARY.md`, from a `streamDir` read per request). The
 * summary is now a checked row and no file is read, so those four tests became these. The row's own behaviour is
 * pinned in `memory/record/summary.test.ts`.
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import websocket from '@fastify/websocket';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
vi.mock('../../core/logger.js', () => {
  const log = { info: vi.fn(), debug: vi.fn(), warn: vi.fn(), error: vi.fn() };
  return { logger: { ...log, child: () => log } };
});
import { avatarRoutes } from './avatar.js';
import { AvatarHub } from '../../avatar/hub.js';
import { EventBus } from '../../core/eventBus.js';

let app: FastifyInstance;
let base: string;
beforeEach(async () => { base = await mkdtemp(join(tmpdir(), 'nakama-stream-summary-')); });
afterEach(async () => { await app?.close(); await rm(base, { recursive: true, force: true }); });

type Row = { text: string; at: number } | null;
async function serve(deps: { streamSummary?: () => Row; streamDir?: string }) {
  app = Fastify();
  await app.register(websocket);
  await avatarRoutes(app, { hub: new AvatarHub({ bus: new EventBus() }), store: {} as never, bus: new EventBus(), ...deps });
  await app.ready();
}
const get = () => app.inject({ url: '/api/stream/summary' });

it('answers 200 with the row, in the shape the file had: the heading, when it was written, the text', async () => {
  await serve({ streamSummary: () => ({ text: 'Today chat asked about the raid.', at: Date.UTC(2026, 10, 4, 20, 0, 0) }) });
  const res = await get();
  expect(res.statusCode).toBe(200);
  expect(res.json()).toEqual({ summary: '# Stream Summary (rolling)\n\n_Last updated: 2026-11-04T20:00:00.000Z_\n\nToday chat asked about the raid.\n' });
});

it('the row is read per request: the next request gets the newer summary', async () => {
  let row: Row = { text: 'first', at: 1 };
  const streamSummary = vi.fn(() => row);
  await serve({ streamSummary });
  expect((await get()).json().summary).toContain('first');
  row = { text: 'second', at: 2 };
  expect((await get()).json().summary).toContain('second');
  expect(streamSummary).toHaveBeenCalledTimes(2);
});

it('no summary yet is still the plain 404, and no store at all is a 503', async () => {
  await serve({ streamSummary: () => null });
  expect((await get()).statusCode).toBe(404);
  await app.close();
  await serve({});
  expect((await get()).statusCode).toBe(503);
});

it('a summary file on disk is never read: with files in the folder and no row, the answer is 404', async () => {
  const dir = join(base, 'root', 'streams');
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, '2026-11-04.md'), '---\ntype: stream\n---\nfrom a file\n');
  await writeFile(join(dir, 'SUMMARY.md'), '# Stream summary\nOld digest.\n');
  await serve({ streamDir: dir, streamSummary: () => null });
  const res = await get();
  expect(res.statusCode).toBe(404);
  expect(res.body).not.toContain('from a file');
});
