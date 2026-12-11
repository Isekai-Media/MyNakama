import { afterEach, expect, it, vi } from 'vitest';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync, readdirSync, readFileSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Fastify from 'fastify';
import { RotatingLogFile } from '../../core/logFile.js';
import { createModerationAuditFile, createModerationLogSink } from './logSink.js';
import { createModerationGate, signModeration } from './gate.js';
import { MODERATION_SECRET_ENV, takeModerationSecret } from './secret.js';
import { moderationRoutes } from '../../server/routes/moderation.js';
import { logger } from '../../core/logger.js';

const secret = new Uint8Array(32).fill(7);
const request = { action: 'ban', platform: 'twitch', targetName: 'spambot9', targetId: '1001', confirmed: true };
const scratch = () => {
  const dir = join(tmpdir(), 'nakama-m2b', randomUUID());
  mkdirSync(dir, { recursive: true });
  return dir;
};
afterEach(() => vi.restoreAllMocks());

it('wrong-shape secret logs the named warning without its value and is removed', () => {
  const info = vi.spyOn(logger, 'info').mockImplementation(() => {});
  const env = { [MODERATION_SECRET_ENV]: 'malformed-private-fixture' };
  expect(takeModerationSecret(env)).toBeUndefined();
  expect(info).toHaveBeenCalledWith('moderation off: secret has the wrong shape');
  expect(JSON.stringify(info.mock.calls)).not.toContain('malformed-private-fixture');
  expect(env[MODERATION_SECRET_ENV]).toBeUndefined();
});

it('consumption removes the real process env before a child inherits it', () => {
  const previous = process.env[MODERATION_SECRET_ENV];
  try {
    process.env[MODERATION_SECRET_ENV] = '07'.repeat(32);
    expect(takeModerationSecret(process.env)?.length).toBe(32);
    const child = spawnSync(process.execPath, ['-e', 'process.stdout.write(String(Object.hasOwn(process.env,"NAKAMA_MODERATION_SECRET")))'], { encoding: 'utf8', timeout: 5000 });
    expect(child.status).toBe(0);
    expect(child.stdout).toBe('false');
  } finally {
    if (previous === undefined) delete process.env[MODERATION_SECRET_ENV];
    else process.env[MODERATION_SECRET_ENV] = previous;
  }
});

it('the real rotating destination exposes a sticky failure while preserving write return values', () => {
  vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  const file = join(scratch(), 'file');
  writeFileSync(file, 'occupied');
  const audit = new RotatingLogFile({ dir: file });
  expect(audit.isDisabled()).toBe(false);
  expect(audit.write('first\n')).toBe(true);
  expect(audit.isDisabled()).toBe(true);
  unlinkSync(file);
  mkdirSync(file);
  expect(audit.write('second\n')).toBe(true);
  expect(audit.isDisabled()).toBe(true);
  expect(readdirSync(file)).toEqual([]);
});

it('audit failure is readable after a reload, warns once without a target, and leaves the action result intact', async () => {
  vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  const file = join(scratch(), 'file');
  writeFileSync(file, 'occupied');
  const log = { info: vi.fn(), warn: vi.fn() };
  const sink = createModerationLogSink({ logger: log, bus: { publish: vi.fn() }, audit: new RotatingLogFile({ dir: file }) });
  const execute = vi.fn(async () => ({ ok: true }));
  const gate = createModerationGate({ secret, execute, log: sink.write, auditDown: sink.auditDown });
  const app = Fastify();
  await moderationRoutes(app, { gate });
  try {
    expect((await app.inject('/api/moderation/status')).json()).toMatchObject({ enabled: true, auditDown: true });
    for (let i = 0; i < 2; i++) {
      const proof = signModeration(secret, request, { nonce: `audit-${i}`, expiresAt: Date.now() + 10000 });
      const response = await app.inject({ method: 'POST', url: '/api/moderation/action', payload: { request, proof } });
      expect(response.json()).toEqual({ ok: true, result: 'queued' });
    }
    expect(execute).toHaveBeenCalledTimes(2);
    for (let i = 0; i < 2; i++) expect((await app.inject('/api/moderation/status')).json()).toMatchObject({ enabled: true, auditDown: true });
    expect(log.warn).toHaveBeenCalledTimes(1);
    expect(log.warn).toHaveBeenCalledWith({ type: 'moderation.audit_down' }, 'audit off: bans are not recorded');
    expect(JSON.stringify(log.warn.mock.calls)).not.toContain('spambot9');
  } finally { await app.close(); }
});

it('general log off does not disable a real audit', () => {
  const dir = scratch();
  const audit = createModerationAuditFile({ NAKAMA_DATA_DIR: dir, NAKAMA_LOG_FILE: 'off' });
  audit.write('audit-fixture\n');
  expect(audit.isDisabled()).toBe(false);
  const folder = join(dir, 'logs', 'moderation');
  expect(readdirSync(folder)).toHaveLength(1);
  expect(readFileSync(join(folder, readdirSync(folder)[0]!), 'utf8')).toBe('audit-fixture\n');
});
