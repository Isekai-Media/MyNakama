/**
 * The streamer's long spoken line is kept whole (a defect: rows saved as 501 characters ending in "…").
 *
 * The REAL layer check sits behind POST /api/avatar/converse here, and the REAL recorder saves what the route
 * publishes. Two named caps, two jobs: `MIC_RECORD_MAX_CHARS` bounds the saved line, `MIC_PROMPT_MAX_CHARS` bounds
 * what the brain is sent. Chat's own `MAX_CHARS` is neither.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Fastify, { type FastifyInstance } from 'fastify';
import websocket from '@fastify/websocket';
const log = vi.hoisted(() => ({ info: vi.fn(), debug: vi.fn(), warn: vi.fn(), error: vi.fn() }));
vi.mock('../../core/logger.js', () => ({ logger: { ...log, child: () => log } }));
import { avatarRoutes } from './avatar.js';
import { AvatarHub } from '../../avatar/hub.js';
import { EventBus } from '../../core/eventBus.js';
import { MAX_CHARS } from '../../stream/chat/promptGuard.js';
import { check } from '../../security/layer/check.js';
import { MIC_PROMPT_MAX_CHARS, MIC_RECORD_MAX_CHARS, readSecurityLayerConfig } from '../../security/layer/contract.js';
import { SecurityLayerLog } from '../../security/layer/log.js';
import { MemoryDb } from '../../memory/record/store.js';
import { Recorder } from '../../memory/record/recorder.js';
import { StreamSessions } from '../../memory/record/session.js';

const MARKERS = ['<<SAY>>', '<<END>>', '<<SKIP>>'];
/** A spoken ramble of exactly `n` characters, with a marker the streamer happened to say near the end. */
function spokenLine(n: number): string {
  const tail = ' and that is the end of my thought <<END>> ok';
  const body = 'so I was saying that the dragon should fly over the lake '.repeat(Math.ceil(n / 50));
  return (body.slice(0, n - tail.length) + tail);
}

let app: FastifyInstance;
let dir: string;
let db: MemoryDb | undefined;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'nakama-mic-whole-test-')); });
afterEach(async () => {
  await app?.close();
  try { db?.close(); } catch { /* closed */ }
  db = undefined;
  rmSync(dir, { recursive: true, force: true });
});

async function serve(text: string, security: unknown = {}, logOf?: SecurityLayerLog) {
  const bus = new EventBus();
  db = MemoryDb.open({ path: join(dir, 'nakama-memory.db') });
  new Recorder({ bus, db, sessions: new StreamSessions({ bus, newId: () => 's1' }) });
  const converse = vi.fn(async (..._args: unknown[]) => ({ ok: true, reply: 'mm' }));
  app = Fastify();
  await app.register(websocket);
  await avatarRoutes(app, {
    hub: new AvatarHub({ bus: new EventBus() }), store: {} as never, bus,
    conversation: { converse } as never,
    securityLayer: { check, config: () => readSecurityLayerConfig(security), markers: () => MARKERS, ...(logOf ? { log: logOf } : {}) },
  });
  await app.ready();
  const res = await app.inject({ method: 'POST', url: '/api/avatar/converse', payload: { text } });
  const saved = () => db!.db.all<{ text: string }>("SELECT text FROM entries WHERE kind = 'mic'").map((r) => r.text);
  return { res, converse, saved };
}

describe('the two caps are two named things', () => {
  it('both sit far above chat’s cap, and the record’s is the larger', () => {
    expect(MIC_PROMPT_MAX_CHARS).toBeGreaterThan(MAX_CHARS * 4);
    expect(MIC_RECORD_MAX_CHARS).toBeGreaterThan(MIC_PROMPT_MAX_CHARS);
  });
});

describe('a spoken line longer than the old cut', () => {
  const line = spokenLine(1800);

  it('is saved and read back whole, its end included, still sanitised', async () => {
    const { res, saved } = await serve(line);
    expect(res.statusCode).toBe(200);
    const [text] = saved();
    expect(text).toHaveLength(line.length - '<<END>>'.length + '[marker]'.length);
    expect(text!.endsWith('the end of my thought [marker] ok')).toBe(true);
    expect(text).not.toContain('…');
    expect(text).not.toContain('<<END>>');
  });

  it('reaches the brain whole too', async () => {
    const { converse, saved } = await serve(line);
    const sent = converse.mock.calls[0]![0] as string;
    expect(sent).toBe(saved()[0]);
    expect(sent.endsWith('[marker] ok')).toBe(true);
  });
});

describe('a runaway transcript', () => {
  it('past the prompt cap: the brain’s copy is cut there, the saved line is whole', async () => {
    const line = spokenLine(MIC_PROMPT_MAX_CHARS + 1500);
    const { converse, saved } = await serve(line);
    const sent = converse.mock.calls[0]![0] as string;
    expect(sent).toHaveLength(MIC_PROMPT_MAX_CHARS + 1);
    expect(sent.endsWith('…')).toBe(true);
    expect(saved()[0]!.endsWith('[marker] ok')).toBe(true);
    expect(saved()[0]!.length).toBeGreaterThan(MIC_PROMPT_MAX_CHARS + 1400);
  });

  it('past the record cap: the saved line is cut there, with the mark that says so', async () => {
    const { saved } = await serve(spokenLine(MIC_RECORD_MAX_CHARS + 900));
    expect(saved()[0]).toHaveLength(MIC_RECORD_MAX_CHARS + 1);
    expect(saved()[0]!.endsWith('…')).toBe(true);
  });
});

describe('the streamer’s own lower limit is the brain’s, never the record’s', () => {
  it('a mic limit of 200 in Settings cuts the prompt at 200 and leaves the saved line whole', async () => {
    const line = spokenLine(900);
    const { converse, saved } = await serve(line, { mic: { maxChars: 200 } });
    expect((converse.mock.calls[0]![0] as string)).toHaveLength(201);
    expect(saved()[0]!.endsWith('[marker] ok')).toBe(true);
  });

  it('a held long line is saved whole while it waits', async () => {
    const line = spokenLine(1800);
    const { res, converse, saved } = await serve(line, { mic: { holdForReview: true } }, new SecurityLayerLog());
    expect(res.statusCode).toBe(202);
    expect(converse).not.toHaveBeenCalled();
    expect(saved()[0]!.endsWith('[marker] ok')).toBe(true);
  });
});

describe('chat is untouched', () => {
  it('a chat line over 500 characters is still cut at chat’s cap', () => {
    const d = check({ channel: 'chat', text: 'x'.repeat(900), sender: { role: 'viewer' }, markers: MARKERS }, readSecurityLayerConfig({}));
    expect(d).toEqual({ kind: 'allow', text: `${'x'.repeat(MAX_CHARS)}…` });
  });
});
