/**
 * The audit has its own file (review R1). Fastify's request logging writes to the general log on every route,
 * so the sink's ceiling can't stop a flood rotating a real ban out of it. Everything here is real but the
 * Streamer.bot client: the route, the gate, the sink, a pino logger, and rotating files on disk.
 */
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Fastify, { type FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ModerationLogEntry } from '../../stream/chat/moderationLog.js';
import { RotatingLogFile, logDir } from '../../core/logFile.js';
import { dayKey, parseLogFileName } from '../../core/logFileName.js';
import { createLogger } from '../../core/logger.js';
import { installLocalControlGuard } from '../../server/localControl.js';
import { moderationRoutes } from '../../server/routes/moderation.js';
import { createModerationExecutor } from './actions.js';
import { createModerationGate, signModeration } from './gate.js';
import {
  createModerationAuditFile,
  createModerationLogSink,
  MODERATION_AUDIT_DIR_NAME,
  MODERATION_AUDIT_MAX_BYTES,
  MODERATION_AUDIT_MAX_FILES,
} from './logSink.js';

const HOST = '127.0.0.1:3737';
const SECRET = new Uint8Array(32).fill(7);
const T0 = 1_800_000_000_000;
const BAN = { action: 'ban', platform: 'twitch', targetId: '1', targetName: 'realban', confirmed: true };
const QUIET = { write: () => true };

let root: string;
let app: FastifyInstance | undefined;

beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'nakama-stream-audit-')); });
afterEach(async () => {
  await app?.close();
  app = undefined;
  rmSync(root, { recursive: true, force: true });
});

function readLines(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true })
    .filter((f) => f.isFile())
    .flatMap((f) => readFileSync(join(dir, f.name), 'utf8').split('\n').filter(Boolean));
}

/** The daemon's shape in miniature: a small general log, the audit in a folder inside it. */
async function rig() {
  const generalDir = join(root, 'logs');
  const auditDir = join(generalDir, MODERATION_AUDIT_DIR_NAME);
  const logger = createLogger({ level: 'info', console: QUIET, file: new RotatingLogFile({ dir: generalDir, maxBytes: 4_096, maxFiles: 2 }) });
  const audit = new RotatingLogFile({ dir: auditDir });
  const bus = { publish: vi.fn() };
  const doActionAwait = vi.fn(async (_name: string, _args: Record<string, unknown>) => ({ ok: true }));
  const sink = createModerationLogSink({ logger, bus, audit });
  const gate = createModerationGate({ secret: SECRET, now: () => T0, execute: createModerationExecutor({ doActionAwait }), log: sink.write });
  // Request logging on, as `server/http.ts` has it: this is what writes past the sink.
  app = Fastify({ loggerInstance: logger as unknown as FastifyInstance['log'] });
  installLocalControlGuard(app, { host: '127.0.0.1', port: 3737 });
  await moderationRoutes(app, { gate });
  app.get('/api/health', async () => ({ ok: true }));
  let nonce = 0;
  const post = (payload: object) => app!.inject({ method: 'POST', url: '/api/moderation/action', headers: { host: HOST }, payload });
  const signed = (request: object) => ({ request, proof: signModeration(SECRET, request, { nonce: `n-${nonce++}`, expiresAt: T0 + 10_000 }) });
  return { generalDir, auditDir, doActionAwait, post, signed };
}

describe('a flood cannot rotate a real ban out of the audit', () => {
  it('after a flood through the real route rotates the general log away, the ban is still in the audit, alone', async () => {
    const { generalDir, auditDir, doActionAwait, post, signed } = await rig();

    expect((await post(signed(BAN))).json()).toEqual({ ok: true, result: 'queued' });
    expect(readLines(generalDir).join('\n')).toContain('realban');

    for (let i = 0; i < 300; i++) await post({ request: { ...BAN, targetName: `probe${i}` } });
    for (let i = 0; i < 100; i++) await app!.inject({ method: 'GET', url: '/api/health', headers: { host: HOST } });

    // The general log really did lose it: without this, the pin would prove nothing.
    expect(readLines(generalDir).join('\n')).not.toContain('realban');

    const audit = readLines(auditDir).map((line) => JSON.parse(line) as ModerationLogEntry);
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({ actor: 'shell-signed', outcome: 'executed', result: 'queued', action: 'ban', platform: 'twitch', targetName: 'realban' });
    expect(doActionAwait).toHaveBeenCalledTimes(1);
  });

  it('the audit holds no unproven line, whatever the refusal', async () => {
    const { auditDir, post, signed } = await rig();
    const replayed = signed(BAN);
    await post(replayed);
    await post(replayed);
    await post({ request: BAN });
    await post({ request: BAN, proof: { nonce: 'forged', expiresAt: T0 + 5_000, sig: 'a'.repeat(64) } });
    await post({ request: BAN, proof: signModeration(SECRET, BAN, { nonce: 'stale', expiresAt: T0 - 1 }) });
    const audit = readLines(auditDir).map((line) => JSON.parse(line) as ModerationLogEntry);
    expect(audit).toHaveLength(1);
    expect(audit.every((line) => line.actor === 'shell-signed')).toBe(true);
  });

  it('a click refused after a valid proof is in the audit too, in full and uncollapsed', async () => {
    const { auditDir, post, signed } = await rig();
    for (let i = 0; i < 20; i++) await post(signed({ ...BAN, confirmed: false }));
    const audit = readLines(auditDir).map((line) => JSON.parse(line) as ModerationLogEntry);
    expect(audit).toHaveLength(20);
    expect(audit.every((line) => line.reason === 'not_confirmed' && line.actor === 'shell-signed')).toBe(true);
  });

  it('the audit holds no secret, proof or signature', async () => {
    const { auditDir, post, signed } = await rig();
    const body = signed(BAN);
    await post(body);
    const text = readLines(auditDir).join('\n');
    expect(text).not.toContain(body.proof.sig);
    expect(text).not.toContain(body.proof.nonce);
    expect(text).not.toContain(Buffer.from(SECRET).toString('hex'));
  });
});

describe('the audit file', () => {
  it('sits in a folder of its own under the daemon log folder, with its named size and count', () => {
    const env = { NAKAMA_DATA_DIR: root };
    const file = createModerationAuditFile(env);
    file.write('{"line":1}\n');
    const dir = join(logDir(env), MODERATION_AUDIT_DIR_NAME);
    expect(MODERATION_AUDIT_DIR_NAME).toBe('moderation');
    expect(readLines(dir)).toEqual(['{"line":1}']);
    expect(readdirSync(logDir(env))).toEqual([MODERATION_AUDIT_DIR_NAME]);
  });

  it('its named size is where a busy day starts a new part', () => {
    const file = createModerationAuditFile({ NAKAMA_DATA_DIR: root });
    const dir = join(logDir({ NAKAMA_DATA_DIR: root }), MODERATION_AUDIT_DIR_NAME);
    const line = `${'x'.repeat(MODERATION_AUDIT_MAX_BYTES - 1)}\n`;
    file.write(line);
    expect(readdirSync(dir)).toHaveLength(1);
    file.write(line);
    expect(readdirSync(dir)).toHaveLength(2);
  });

  describe('retention: one file per local day with a click, the last 365 kept', () => {
    const DAY_MS = 24 * 60 * 60 * 1000;
    const START = new Date(2026, 0, 1, 12).getTime();

    /** Clicks on `days` different local days, through the file the daemon really builds. */
    function clickOnDays(days: number): string[] {
      vi.useFakeTimers({ toFake: ['Date'] });
      try {
        const file = createModerationAuditFile({ NAKAMA_DATA_DIR: root });
        for (let day = 0; day < days; day++) {
          vi.setSystemTime(START + day * DAY_MS);
          file.write('{"click":true}\n');
        }
      } finally {
        vi.useRealTimers();
      }
      return readdirSync(join(logDir({ NAKAMA_DATA_DIR: root }), MODERATION_AUDIT_DIR_NAME)).sort();
    }

    it('the named count is the ruled one', () => {
      expect(MODERATION_AUDIT_MAX_FILES).toBe(365);
    });

    it("more than 10 days with a click keep more than 10 files: the class's default doesn't decide this", () => {
      expect(clickOnDays(12)).toHaveLength(12);
    });

    it('past 365 days the oldest go first, and the last 365 stay', () => {
      const files = clickOnDays(370);
      expect(files).toHaveLength(365);
      const kept = files.map((name) => parseLogFileName(name)?.day);
      expect(kept[0]).toBe(dayKey(new Date(START + 5 * DAY_MS)));
      expect(kept.at(-1)).toBe(dayKey(new Date(START + 369 * DAY_MS)));
    });
  });

  it("the general log's pruning leaves the audit's folder alone", () => {
    const generalDir = join(root, 'logs');
    const audit = new RotatingLogFile({ dir: join(generalDir, MODERATION_AUDIT_DIR_NAME) });
    audit.write('{"kept":true}\n');
    const general = new RotatingLogFile({ dir: generalDir, maxBytes: 16, maxFiles: 1 });
    for (let i = 0; i < 20; i++) general.write('0123456789abcdef\n');
    expect(readLines(join(generalDir, MODERATION_AUDIT_DIR_NAME))).toEqual(['{"kept":true}']);
  });
});
