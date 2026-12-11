/** The lean session log: a served request writes nothing at the default level (the panel polls several routes a
 *  second, and that was 99.7% of a session's log); a refused one writes one `http.refused` line naming the route's
 *  template, never the URL. Every line is read at the logger's destination, so a child logger's lines (Fastify's
 *  own request lines go through one) are seen too. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { buildServer, UNMATCHED_ROUTE, type HttpServerOptions } from './http.js';
import { EventBus } from '../core/eventBus.js';
import { AlertRing } from '../stream/alerts/ring.js';
import { ChatStore } from '../stream/chat/store.js';
import { PersonaStore } from '../personas/store.js';
import { SettingsStore } from '../settings/store.js';
import { defaultSettings } from '../settings/defaults.js';

const sink = vi.hoisted(() => ({ lines: [] as string[] }));
vi.mock('../core/logger.js', async (original) => {
  const real = await original<typeof import('../core/logger.js')>();
  return { ...real, logger: real.createLogger({ level: 'info', console: { write: (chunk: string) => sink.lines.push(chunk) } }) };
});
vi.mock('../cli/pty/client.js', () => ({ spawnPtyProcess: () => { throw Error('No CLI in HTTP tests'); } }));

const HEADERS = { host: '127.0.0.1:3749' };
const SECRET = 'private-viewer-message';
let app: FastifyInstance;
let root: string;
let ring: AlertRing;

type Line = { level: number; msg: string; evt?: string; [field: string]: unknown };
const written = (): Line[] => sink.lines.map((line) => JSON.parse(line) as Line);
const refusals = (): Line[] => written().filter((line) => line.evt === 'http.refused');

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'nakama-request-log-'));
  const initial = { ...defaultSettings(), dataDir: root, port: 3749 };
  const settings = new SettingsStore(initial);
  const personas = new PersonaStore({ personasDir: join(root, 'personas'), defaults: () => ({ cooldowns: initial.defaultCooldowns }) });
  const bus = new EventBus();
  ring = new AlertRing(bus);
  app = await buildServer({
    host: '127.0.0.1', port: 3749, settings, personas, personasDir: join(root, 'personas'), bus,
    chat: new ChatStore(), alertRing: ring, sbConnected: () => false, sbState: () => 'disconnected',
    platformsRead: {}, moderationGate: { handle: async () => ({ ok: false, reason: 'moderation_off' }) },
    manager: { applyConfigChange: async () => {}, save: async () => ({ updated: null, needsRestart: false }), snapshot: () => [], get: () => null },
    dispatcher: { getBotUsernames: () => [], setBotUsernames: () => {} }, applySbConnection: () => {}, beforeShutdown: () => {},
    avatarHub: { setAudioOutput: () => {} }, thoughtDirector: {}, conversation: {}, cliPool: {}, entitlement: {},
    streamDir: join(root, 'stream'), voiceService: { stop: async () => {} },
  } as unknown as HttpServerOptions);
  // A route of the test's own that throws, with a parameter that can carry any text.
  app.get('/api/test-throws/:word', async () => { throw new Error('the route threw'); });
  sink.lines.length = 0;
});

afterEach(async () => {
  await app?.close();
  ring?.stop();
  await rm(root, { recursive: true, force: true });
});

it('a served request writes no line at all, from the logger or from any child of it', async () => {
  for (const url of ['/api/personas', '/api/settings']) {
    expect((await app.inject({ method: 'GET', url, headers: HEADERS })).statusCode).toBe(200);
  }
  expect(written()).toEqual([]);
});

it('a path no route matched writes one line with a fixed word: neither the path text nor the query reaches the log', async () => {
  const response = await app.inject({ method: 'POST', url: `/api/no-such-route/${SECRET}?token=hunter2`, headers: HEADERS });
  expect(response.statusCode).toBe(404);
  expect(refusals()).toHaveLength(1);
  expect(refusals()[0]).toMatchObject({ level: 30, msg: 'request refused', method: 'POST', route: UNMATCHED_ROUTE, status: 404 });
  expect(refusals()[0]).not.toHaveProperty('path');
  expect(sink.lines.join('')).not.toContain(SECRET);
  expect(sink.lines.join('')).not.toContain('hunter2');
});

it('a route that throws writes one line naming its template, never the text in its parameter', async () => {
  const response = await app.inject({ method: 'GET', url: `/api/test-throws/${SECRET}?q=hunter2`, headers: HEADERS });
  expect(response.statusCode).toBe(500);
  expect(refusals()).toHaveLength(1);
  expect(refusals()[0]).toMatchObject({ method: 'GET', route: '/api/test-throws/:word', status: 500 });
  expect(sink.lines.join('')).not.toContain(SECRET);
  expect(sink.lines.join('')).not.toContain('hunter2');
});

it('a body over the limit (413) writes one line naming the route', async () => {
  const body = JSON.stringify({ kind: 'follow', message: 'x', params: { text: SECRET.repeat(2000) } });
  const response = await app.inject({ method: 'POST', url: '/api/chat/test', headers: { ...HEADERS, 'content-type': 'application/json' }, payload: body });
  expect(response.statusCode).toBe(413);
  expect(refusals()).toHaveLength(1);
  expect(refusals()[0]).toMatchObject({ method: 'POST', route: '/api/chat/test', status: 413 });
  expect(sink.lines.join('')).not.toContain(SECRET);
});

it('a request the local-control guard refuses (403) writes one line naming the template, never the path text', async () => {
  const response = await app.inject({ method: 'GET', url: `/api/personas/${SECRET}`, headers: { ...HEADERS, origin: 'http://evil.example' } });
  expect(response.statusCode).toBe(403);
  expect(refusals()).toHaveLength(1);
  expect(refusals()[0]).toMatchObject({ method: 'GET', route: '/api/personas/:id', status: 403 });
  expect(sink.lines.join('')).not.toContain(SECRET);
});
