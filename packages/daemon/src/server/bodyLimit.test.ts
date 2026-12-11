import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { request } from 'node:http';
import type { FastifyInstance } from 'fastify';
import { buildServer, type HttpServerOptions } from './http.js';
import { EventBus } from '../core/eventBus.js';
import { AlertRing } from '../stream/alerts/ring.js';
import { ChatStore } from '../stream/chat/store.js';
import { PersonaStore } from '../personas/store.js';
import { SettingsStore } from '../settings/store.js';
import { defaultSettings } from '../settings/defaults.js';
import type { PersonaUpdatePayload } from '../personas/types.js';

vi.mock('../cli/pty/client.js', () => ({ spawnPtyProcess: () => { throw Error('No CLI in HTTP tests'); } }));

const LIMIT = 32 * 1024;
const SAVE_LIMIT = 1024 * 1024;
const HOST = '127.0.0.1:3749';
const HEADERS = { host: HOST, 'content-type': 'application/json' };
const DOORS = ['/api/chat/test', '/api/avatar/alert'];
let app: FastifyInstance;
let root: string;
let ring: AlertRing;
let chat: ChatStore;
let personas: PersonaStore;
let settings: SettingsStore;
let published: ReturnType<typeof vi.fn>;

/** Exact JSON byte length, valid for both test doors, including a multibyte character. */
function payload(bytes: number): string {
  const base = JSON.stringify({ kind: 'follow', message: '\u732b', params: { text: '' } });
  return JSON.stringify({ kind: 'follow', message: '\u732b', params: { text: 'x'.repeat(bytes - Buffer.byteLength(base)) } });
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'nakama-body-limit-'));
  const initial = { ...defaultSettings(), dataDir: root, port: 3749 };
  settings = new SettingsStore(initial);
  personas = new PersonaStore({ personasDir: join(root, 'personas'), defaults: () => ({ cooldowns: initial.defaultCooldowns }) });
  const bus = new EventBus();
  published = vi.fn();
  bus.subscribe(published);
  ring = new AlertRing(bus);
  chat = new ChatStore({ sessionsDir: join(root, 'sessions') });
  // Real HTTP composition and persistence; external integrations cannot start in this fixture.
  app = await buildServer({
    host: '127.0.0.1', port: 3749, settings, personas, personasDir: join(root, 'personas'), bus, chat,
    alertRing: ring, sbConnected: () => false, sbState: () => 'disconnected',
    platformsRead: {}, moderationGate: { handle: async () => ({ ok: false, reason: 'moderation_off' }) },
    manager: {
      applyConfigChange: async () => {},
      save: async (id: string, patch: PersonaUpdatePayload) => ({ updated: await personas.update(id, patch), needsRestart: false }),
      snapshot: () => [],
      // No persona is running in this fixture: the real manager answers null for one that is not started.
      get: () => null,
    },
    dispatcher: { getBotUsernames: () => [], setBotUsernames: () => {} }, applySbConnection: () => {}, beforeShutdown: () => {},
    avatarHub: { setAudioOutput: () => {} }, thoughtDirector: {}, conversation: {}, cliPool: {}, entitlement: {},
    streamDir: join(root, 'stream'), voiceService: { stop: async () => {} },
  } as unknown as HttpServerOptions);
});

afterEach(async () => {
  await app?.close();
  ring?.stop();
  await rm(root, { recursive: true, force: true });
});

it.each(DOORS)('%s refuses one byte over the limit without publishing or retaining anything', async url => {
  const body = payload(LIMIT + 1);
  expect(Buffer.byteLength(body)).toBe(LIMIT + 1);
  const response = await app.inject({ method: 'POST', url, headers: HEADERS, payload: body });
  expect(response.statusCode).toBe(413);
  expect(response.json()).toMatchObject({ error: 'bad_request' });
  expect(published).not.toHaveBeenCalled();
  expect(chat.recent(500)).toEqual([]);
  expect(ring.recent(500)).toEqual([]);
  // The exact boundary is accepted after a refusal, including UTF-8 byte accounting.
  expect((await app.inject({ method: 'POST', url, headers: HEADERS, payload: payload(LIMIT) })).statusCode).toBe(200);
  expect(published).toHaveBeenCalledTimes(1);
});

it('the default also bounds other controls and malformed oversized JSON before parsing', async () => {
  for (const url of ['/api/avatar/command', ...DOORS]) {
    expect((await app.inject({ method: 'POST', url, headers: HEADERS, payload: 'x'.repeat(LIMIT + 1) })).statusCode).toBe(413);
  }
  expect((await app.inject({ method: 'POST', url: DOORS[0], headers: HEADERS, payload: '{' })).statusCode).toBe(400);
  expect(published).not.toHaveBeenCalled();
});

it('large legitimate persona create/update, instructions and settings saves persist', async () => {
  const context = 'Relevant companion context. '.repeat(32);
  const commands = Array.from({ length: 40 }, (_, i) => ({ trigger: `!topic${i}`, enabled: true, aiMode: true, staticText: '', aiContext: context, cooldownSeconds: 30 }));
  const create = { name: 'Fixture', enabled: false, commands };
  expect(Buffer.byteLength(JSON.stringify(create))).toBeGreaterThan(LIMIT);
  const created = await app.inject({ method: 'POST', url: '/api/personas', headers: HEADERS, payload: create });
  expect(created.statusCode).toBe(201);
  const id = created.json().id;
  expect((await personas.read(id)).commands).toEqual(commands);
  const updated = await app.inject({ method: 'PUT', url: `/api/personas/${id}`, headers: HEADERS, payload: { commands } });
  expect(updated.statusCode).toBe(200);
  const content = 'Companion instructions: \u732b\n'.repeat(1600);
  expect(Buffer.byteLength(JSON.stringify({ content }))).toBeGreaterThan(LIMIT);
  expect((await app.inject({ method: 'PUT', url: `/api/personas/${id}/claudemd`, headers: HEADERS, payload: { content } })).statusCode).toBe(200);
  expect(await readFile(join(root, 'personas', id, 'CLAUDE.md'), 'utf8')).toBe(content);
  const botUsernames = Array.from({ length: 2000 }, (_, i) => `channel_helper_${i}`);
  expect(Buffer.byteLength(JSON.stringify({ streamerBot: { botUsernames } }))).toBeGreaterThan(LIMIT);
  expect((await app.inject({ method: 'PUT', url: '/api/settings', headers: HEADERS, payload: { streamerBot: { botUsernames } } })).statusCode).toBe(200);
  expect(settings.get().streamerBot.botUsernames).toEqual(botUsernames);
});

it.each([
  ['POST', '/api/personas'], ['PUT', '/api/personas/fixture'],
  ['PUT', '/api/personas/fixture/claudemd'], ['PUT', '/api/settings'],
] as const)('%s %s keeps the old 1 MiB ceiling', async (method, url) => {
  const response = await app.inject({ method, url, headers: HEADERS, payload: payload(SAVE_LIMIT + 1) });
  expect(response.statusCode).toBe(413);
});

it('real chunked HTTP refuses both doors with empty rings, then saves a persona on the same listener', async () => {
  // Default ephemeral port for parallel suites; the dispatched scratch proof sets this to 3749.
  const address = await app.listen({ host: '127.0.0.1', port: Number(process.env.NAKAMA_BODY_LIMIT_TEST_PORT ?? 0) });
  for (const url of DOORS) {
    const response = await new Promise<{ status: number; body: string }>((resolve, reject) => {
      const req = request(address + url, { method: 'POST', headers: HEADERS }, res => {
        let body = '';
        res.on('data', chunk => { body += chunk; });
        res.on('end', () => resolve({ status: res.statusCode!, body }));
      });
      req.on('error', reject);
      const body = payload(LIMIT + 1);
      req.write(body.slice(0, 100));
      req.end(body.slice(100));
    });
    expect(response.status).toBe(413);
    expect(JSON.parse(response.body)).toMatchObject({ error: 'bad_request' });
  }
  expect(chat.recent(500)).toEqual([]);
  expect(ring.recent(500)).toEqual([]);
  expect(published).not.toHaveBeenCalled();
  const create = await fetch(address + '/api/personas', { method: 'POST', headers: HEADERS, body: JSON.stringify({ name: 'Socket fixture', enabled: false }) });
  expect(create.status).toBe(201);
  const { id } = await create.json() as { id: string };
  const content = 'Useful companion instructions.\n'.repeat(1500);
  const save = await fetch(address + `/api/personas/${id}/claudemd`, { method: 'PUT', headers: HEADERS, body: JSON.stringify({ content }) });
  expect(save.status).toBe(200);
  expect(await readFile(join(root, 'personas', id, 'CLAUDE.md'), 'utf8')).toBe(content);
});
