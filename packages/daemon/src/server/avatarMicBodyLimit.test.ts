/**
 * The record cap is one the transport delivers (a long line was once cut short): `MIC_RECORD_MAX_CHARS` is derived from
 * the control port's body limit, and a worst-case line at the cap (three UTF-8 bytes a character) is accepted and
 * published whole by the PRODUCTION server, not a default `Fastify()`.
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { buildServer, type HttpServerOptions } from './http.js';
import { CONTROL_BODY_LIMIT_BYTES } from './controlBodyLimit.js';
import { EventBus } from '../core/eventBus.js';
import type { MicSentenceEvent } from '../core/events.js';
import { AlertRing } from '../stream/alerts/ring.js';
import { ChatStore } from '../stream/chat/store.js';
import { PersonaStore } from '../personas/store.js';
import { SettingsStore } from '../settings/store.js';
import { defaultSettings } from '../settings/defaults.js';
import { MIC_BODY_ENVELOPE_BYTES, MIC_RECORD_MAX_CHARS } from '../security/layer/contract.js';

vi.mock('../cli/pty/client.js', () => ({ spawnPtyProcess: () => { throw Error('No CLI in HTTP tests'); } }));

const HEADERS = { host: '127.0.0.1:3749', 'content-type': 'application/json' };
/** The fullest voice override the Studio sends beside the text. */
const VOICE = { provider: 'local', voiceId: 'v'.repeat(200), rate: 1.25, pitch: 0.95, volume: 0.8, fx: 'f'.repeat(200) };
let app: FastifyInstance;
let root: string;
let ring: AlertRing;
let sentences: MicSentenceEvent[];

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'nakama-mic-body-limit-'));
  const initial = { ...defaultSettings(), dataDir: root, port: 3749 };
  const bus = new EventBus();
  sentences = [];
  bus.subscribe((e) => { if (e.type === 'mic.sentence') sentences.push(e); });
  ring = new AlertRing(bus);
  const personas = new PersonaStore({ personasDir: join(root, 'personas'), defaults: () => ({ cooldowns: initial.defaultCooldowns }) });
  app = await buildServer({
    host: '127.0.0.1', port: 3749, settings: new SettingsStore(initial), personas, personasDir: join(root, 'personas'), bus,
    chat: new ChatStore({ sessionsDir: join(root, 'sessions') }),
    alertRing: ring, sbConnected: () => false, sbState: () => 'disconnected',
    platformsRead: {}, moderationGate: { handle: async () => ({ ok: false, reason: 'moderation_off' }) },
    manager: { applyConfigChange: async () => {}, save: async () => ({ needsRestart: false }), snapshot: () => [], get: () => null, activeForRoles: () => null, list: () => [] },
    dispatcher: { getBotUsernames: () => [], setBotUsernames: () => {} }, applySbConnection: () => {}, beforeShutdown: () => {},
    avatarHub: { setAudioOutput: () => {}, sayBusy: () => ({ speaking: false, queued: 0 }) }, thoughtDirector: {}, cliPool: {}, entitlement: {},
    conversation: { converse: async () => ({ ok: true, reply: 'mm' }) },
    streamDir: join(root, 'stream'), voiceService: { stop: async () => {} },
  } as unknown as HttpServerOptions);
});

afterEach(async () => {
  await app?.close();
  ring?.stop();
  await rm(root, { recursive: true, force: true });
});

it('the cap is derived from the body limit: three bytes a character plus the envelope, to the character', () => {
  expect(MIC_RECORD_MAX_CHARS).toBe(Math.floor((CONTROL_BODY_LIMIT_BYTES - MIC_BODY_ENVELOPE_BYTES) / 3));
  expect(Buffer.byteLength(JSON.stringify({ text: '', voice: VOICE }))).toBeLessThanOrEqual(MIC_BODY_ENVELOPE_BYTES);
});

it('a worst-case multibyte line at the cap is accepted by the production server and published whole', async () => {
  const text = '中'.repeat(MIC_RECORD_MAX_CHARS);
  const body = JSON.stringify({ text, voice: VOICE });
  expect(Buffer.byteLength(body)).toBeLessThanOrEqual(CONTROL_BODY_LIMIT_BYTES);
  const res = await app.inject({ method: 'POST', url: '/api/avatar/converse', headers: HEADERS, payload: body });
  expect(res.statusCode).toBe(200);
  expect(sentences).toHaveLength(1);
  expect(sentences[0]!.text).toBe(text);
});

it('a request past the body limit is refused by the transport and nothing is published (the stated limit)', async () => {
  const body = JSON.stringify({ text: '中'.repeat(Math.ceil(CONTROL_BODY_LIMIT_BYTES / 3) + 1) });
  const res = await app.inject({ method: 'POST', url: '/api/avatar/converse', headers: HEADERS, payload: body });
  expect(res.statusCode).toBe(413);
  expect(sentences).toEqual([]);
});
