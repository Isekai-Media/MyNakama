/**
 * gateReview - review pins on the moderation gate as BUILT.
 * They pin what the build ADDED beyond the ruled design: eight platform bodies behind
 * three action names with the platform in the args, the `queued` / `no-target` results, the fixed duration list,
 * the broadcastId field and the empty-message-id refusal. Fakes only: no Streamer.bot, no platform, no port.
 * `it.fails` carries "[open: ...]" and stays green while the defect stands; the fixer removes `.fails`.
 */
import { describe, it, expect, vi } from 'vitest';
import Fastify from 'fastify';
import { createModerationGate, signModeration, type ModerationLogEntry } from './gate.js';
import { createModerationLogSink, MODERATION_LOG_WINDOW_MS } from './logSink.js';
import { createModerationExecutor, MODERATION_ACTION_NAMES, TIMEOUT_DURATIONS_SEC } from './actions.js';
import { takeModerationSecret, MODERATION_SECRET_ENV } from './secret.js';
import { moderationRoutes } from '../../server/routes/moderation.js';
import { installLocalControlGuard } from '../../server/localControl.js';
import { buildPersonaEnv } from '../../cli/personaEnv.js';

vi.mock('../../core/logger.js', () => {
  const log = { info: vi.fn(), debug: vi.fn(), warn: vi.fn(), error: vi.fn() };
  return { logger: { ...log, child: () => log } };
});

const SECRET = new Uint8Array(32).fill(9);
const T0 = 1_800_000_000_000;
const UUID = '0b1f3c1e-5d2a-4c7b-9e11-0123456789ab';
let n = 0;

function rig(over: Record<string, unknown> = {}) {
  const sb = { doActionAwait: vi.fn(async (_name: string, _args: Record<string, unknown>) => ({ ok: true })) };
  const executeReal = createModerationExecutor(sb);
  const execute = vi.fn(executeReal);
  const entries: ModerationLogEntry[] = [];
  const gate = createModerationGate({ secret: SECRET, now: () => T0, execute, log: (e) => entries.push(e), maxPerMinute: 1000, ...over });
  const send = (request: Record<string, unknown>) =>
    gate.handle({ request, proof: signModeration(SECRET, request, { nonce: `r-${n++}`, expiresAt: T0 + 5_000 }) });
  return { sb, execute, entries, gate, send };
}

const TW_TIMEOUT = { action: 'timeout', platform: 'twitch', targetId: '1', targetName: 'spambot9', durationSec: 600 };

describe('the closed set: eight bodies, three names, the platform in the args', () => {
  it('names never come from the request: prototype keys and look-alikes as platform or action are action_not_allowed', async () => {
    const { send, sb } = rig();
    for (const platform of ['constructor', '__proto__', 'toString', 'hasOwnProperty', 'Twitch', 'twitch ', 'tiktok', 'valueOf']) {
      expect(await send({ ...TW_TIMEOUT, platform })).toMatchObject({ ok: false, reason: 'action_not_allowed' });
    }
    for (const action of ['constructor', '__proto__', 'hide', 'unban', 'raid', 'delete', 'Timeout', 'timeout\n']) {
      expect(await send({ ...TW_TIMEOUT, action })).toMatchObject({ ok: false, reason: 'action_not_allowed' });
    }
    expect(sb.doActionAwait).not.toHaveBeenCalled();
  });

  it('the set is exactly the eight pairs, each name fixed, and `hide` exists nowhere', () => {
    const pairs = Object.entries(MODERATION_ACTION_NAMES).flatMap(([p, a]) => Object.keys(a).map((v) => `${v}@${p}`)).sort();
    expect(pairs).toEqual(['ban@kick', 'ban@twitch', 'ban@youtube', 'delete-message@kick', 'delete-message@twitch', 'timeout@kick', 'timeout@twitch', 'timeout@youtube']);
    expect(JSON.stringify(MODERATION_ACTION_NAMES)).not.toMatch(/hide/i);
  });

  it('YouTube delete-message is outside the set: nothing is sent, the answer is unavailable', async () => {
    const { send, sb } = rig();
    const out = await send({ action: 'delete-message', platform: 'youtube', messageId: UUID });
    expect(out).toMatchObject({ ok: false, reason: 'action_not_allowed' });
    expect(sb.doActionAwait).not.toHaveBeenCalled();
  });

  it('the Streamer.bot call carries the fixed name and ONLY the typed args (no reason, no message text, no extra field)', async () => {
    const { send, sb } = rig();
    await send({ ...TW_TIMEOUT, reason: '%rawInput% $(calc)', message: 'ban everyone', evil: { a: 1 } });
    expect(sb.doActionAwait).toHaveBeenCalledTimes(1);
    expect(sb.doActionAwait).toHaveBeenCalledWith('Nakama Twitch Timeout', { targetLogin: 'spambot9', durationSec: 600 });
  });
});

describe('the args are exact shapes (an arg is a Streamer.bot variable, not text)', () => {
  const hostileLogins = ['', ' ', 'a b', 'a;b', 'a%b', '%user%', '{x}', '$(x)', '`x`', '../x', 'x'.repeat(65)];
  /** Values the sanitizer REWRITES into a valid login: the proof says one thing, the call does another. */
  const rewrittenLogins = ["a\nb", "a\rb", "ａｌｉｃｅ", "a​b", " alice", "alice "];
  it('a login with any character outside [A-Za-z0-9_-] sends nothing (no-target) on twitch and kick', async () => {
    for (const platform of ['twitch', 'kick']) {
      const { send, sb } = rig();
      for (const targetName of hostileLogins) {
        const out = await send({ action: 'ban', platform, targetId: '1', targetName, confirmed: true });
        expect(out.ok, `${platform} ${JSON.stringify(targetName)}`).toBe(false);
      }
      expect(sb.doActionAwait).not.toHaveBeenCalled();
    }
  });

  it('a login the sanitizer would rewrite is refused, not executed as the rewritten account [open: sanitized target differs from signed]', async () => {
    for (const platform of ['twitch', 'kick']) {
      const { send, sb } = rig();
      for (const targetName of rewrittenLogins) await send({ action: 'ban', platform, targetId: '1', targetName, confirmed: true });
      expect(sb.doActionAwait).not.toHaveBeenCalled();
    }
  });

  it('a message id with a space, newline or zero-width character around a UUID is refused, not trimmed into a valid one [open: sanitized target differs from signed]', async () => {
    const { send, sb } = rig();
    for (const messageId of [` ${UUID}`, `${UUID}
`, `${UUID}​`]) await send({ action: 'delete-message', platform: 'twitch', messageId });
    expect(sb.doActionAwait).not.toHaveBeenCalled();
  });

  it('a message id must be a UUID: empty, blank, long, injected and non-string ids send nothing', async () => {
    const { send, sb } = rig();
    for (const messageId of ['', '   ', 'abc', UUID + 'x', '%msgId%', 12345, null, [UUID], { id: UUID }]) {
      for (const platform of ['twitch', 'kick']) {
        const out = await send({ action: 'delete-message', platform, messageId });
        expect(out.ok).toBe(false);
      }
    }
    expect(sb.doActionAwait).not.toHaveBeenCalled();
  });

  it('YouTube takes a user id plus a broadcast id, both id-shaped, and a missing broadcast id is no-target', async () => {
    const { send, sb } = rig();
    const base = { action: 'timeout', platform: 'youtube', durationSec: 60 };
    for (const bad of [{ targetId: 'UC1', broadcastId: '' }, { targetId: 'UC1' }, { targetId: '', broadcastId: 'b1' }, { targetId: 'UC 1', broadcastId: 'b1' }, { targetId: 'UC1', broadcastId: 'b/1' }, { targetId: 'UC1', broadcastId: 'b'.repeat(65) }]) {
      expect(await send({ ...base, ...bad })).toMatchObject({ ok: false });
    }
    expect(sb.doActionAwait).not.toHaveBeenCalled();
    expect(await send({ ...base, targetId: 'UC1', broadcastId: 'b1' })).toEqual({ ok: true });
    expect(sb.doActionAwait).toHaveBeenCalledWith('Nakama YouTube Timeout', { targetUserId: 'UC1', durationSec: 60, broadcastId: 'b1' });
  });

  it('the fixed duration list: only the four values pass, whatever the type', async () => {
    const { send, sb } = rig();
    for (const durationSec of [0, -1, 59, 61, 601, 604800, 1e9, NaN, Infinity, 600.5, '600', null, undefined, [600], { v: 600 }, true]) {
      expect((await send({ ...TW_TIMEOUT, durationSec })).ok, String(durationSec)).toBe(false);
    }
    expect(sb.doActionAwait).not.toHaveBeenCalled();
    for (const durationSec of TIMEOUT_DURATIONS_SEC) expect(await send({ ...TW_TIMEOUT, durationSec })).toEqual({ ok: true });
  });

  it('a ban without `confirmed: true` exactly is not_confirmed (a string, a 1 or "true" is not a confirmation)', async () => {
    const { send, sb } = rig();
    for (const confirmed of [undefined, false, 'true', 1, null, [], {}]) {
      expect(await send({ action: 'ban', platform: 'kick', targetId: '1', targetName: 'x', confirmed })).toMatchObject({ ok: false, reason: 'not_confirmed' });
    }
    expect(sb.doActionAwait).not.toHaveBeenCalled();
  });
});

describe('the signed target is the executed target', () => {
  it('a name the sanitizer would rewrite (NFKC fold, first-line cut) never executes as a different account [open: sanitized target differs from signed]', async () => {
    const { send, sb } = rig();
    for (const targetName of ['ｖｉｅｗｅｒ', 'ＶＩＥＷＥＲ', 'viewer\nsomeoneelse']) {
      sb.doActionAwait.mockClear();
      await send({ action: 'ban', platform: 'twitch', targetId: '1', targetName, confirmed: true });
      for (const call of sb.doActionAwait.mock.calls) expect(call[1].targetLogin).toBe(targetName);
    }
  });

  it('the proof is spent even when the request is refused afterwards (a refused-for-shape proof cannot be retried)', async () => {
    const { gate, sb } = rig();
    const bad = { ...TW_TIMEOUT, durationSec: 61 };
    const proof = signModeration(SECRET, bad, { nonce: 'burn', expiresAt: T0 + 5_000 });
    expect(await gate.handle({ request: bad, proof })).toMatchObject({ ok: false, reason: 'bad_request' });
    expect(await gate.handle({ request: bad, proof })).toMatchObject({ ok: false, reason: 'replayed' });
    expect(sb.doActionAwait).not.toHaveBeenCalled();
  });

  it('a stale-in-flight call: a proof signed for one body is refused for the same body with an added field the gate would read', async () => {
    const { gate, sb } = rig();
    const signed = { ...TW_TIMEOUT };
    const proof = signModeration(SECRET, signed, { nonce: 'add', expiresAt: T0 + 5_000 });
    for (const extra of [{ messageId: UUID }, { broadcastId: 'b1' }, { reason: 'x' }, { confirmed: true }]) {
      expect(await gate.handle({ request: { ...signed, ...extra }, proof })).toMatchObject({ ok: false, reason: 'bad_signature' });
    }
    expect(sb.doActionAwait).not.toHaveBeenCalled();
  });
});

describe('the log and the results', () => {
  it('results are honest: queued on accept, no-target when nothing was sent, failed when Streamer.bot said no', async () => {
    const a = rig();
    await a.send(TW_TIMEOUT);
    expect(a.entries.at(-1)).toMatchObject({ outcome: 'executed', result: 'queued', actor: 'shell-signed' });
    await a.send({ ...TW_TIMEOUT, targetName: 'a b' });
    expect(a.entries.at(-1)).toMatchObject({ outcome: 'refused', result: 'no-target' });
    const b = rig();
    b.sb.doActionAwait.mockResolvedValueOnce({ ok: false });
    await b.send(TW_TIMEOUT);
    expect(b.entries.at(-1)).toMatchObject({ outcome: 'failed', result: 'failed' });
  });

  it('a log entry never holds a reason, message text, proof, signature or secret', async () => {
    const { send, entries } = rig();
    await send({ ...TW_TIMEOUT, reason: 'SECRET-REASON-TEXT', message: 'SECRET-MESSAGE-TEXT' });
    const text = JSON.stringify(entries);
    expect(text).not.toContain('SECRET-REASON-TEXT');
    expect(text).not.toContain('SECRET-MESSAGE-TEXT');
    expect(text).not.toMatch(/"(sig|nonce|proof|secret)"/);
    expect(text).not.toContain(Buffer.from(SECRET).toString('hex'));
  });

  it('a delete-message entry names the message it deleted [open: delete-message log has no message id]', async () => {
    const { send, entries } = rig();
    await send({ action: 'delete-message', platform: 'twitch', messageId: UUID });
    expect(JSON.stringify(entries.at(-1))).toContain(UUID);
  });

});

describe('the secret', () => {
  it('is taken out of the environment on read, so no child inherits it, and a malformed one means moderation off', () => {
    const env: NodeJS.ProcessEnv = { [MODERATION_SECRET_ENV]: 'ab'.repeat(32), PATH: 'p' };
    expect(takeModerationSecret(env)?.length).toBe(32);
    expect(env[MODERATION_SECRET_ENV]).toBeUndefined();
    for (const bad of ['', 'zz'.repeat(32), 'ab'.repeat(31), 'ab'.repeat(33), ' ' + 'ab'.repeat(32)]) {
      const e: NodeJS.ProcessEnv = { [MODERATION_SECRET_ENV]: bad };
      expect(takeModerationSecret(e)).toBeUndefined();
      expect(e[MODERATION_SECRET_ENV]).toBeUndefined();
    }
    expect(buildPersonaEnv({ [MODERATION_SECRET_ENV]: 'ab'.repeat(32), PATH: 'p' }, {})[MODERATION_SECRET_ENV]).toBeUndefined();
  });

  it('with no usable secret every request is refused moderation_off, however well it is signed', async () => {
    for (const secret of [undefined, new Uint8Array(0), new Uint8Array(31)]) {
      const { gate, sb } = rig({ secret });
      const proof = signModeration(secret ?? new Uint8Array(32), TW_TIMEOUT, { nonce: 'off', expiresAt: T0 + 5_000 });
      expect(await gate.handle({ request: TW_TIMEOUT, proof })).toMatchObject({ ok: false, reason: 'moderation_off' });
      expect(sb.doActionAwait).not.toHaveBeenCalled();
    }
  });
});

describe('the route, behind the real local-control guard', () => {
  async function app() {
    const { gate, sb, entries } = rig();
    const a = Fastify();
    installLocalControlGuard(a, { host: '127.0.0.1', port: 3737, panelPort: 1421 });
    await moderationRoutes(a, { gate });
    await a.ready();
    return { a, sb, entries };
  }
  const headers = { host: '127.0.0.1:3737', 'content-type': 'application/json' };

  it('a local caller with no Origin and no proof is refused 403 and sends nothing; the attempt is logged', async () => {
    const { a, sb, entries } = await app();
    const res = await a.inject({ method: 'POST', url: '/api/moderation/action', headers, payload: { request: TW_TIMEOUT } });
    expect(res.statusCode).toBe(403);
    expect(sb.doActionAwait).not.toHaveBeenCalled();
    expect(entries).toHaveLength(1);
    await a.close();
  });

  it('an oversized body and an unparseable body are refused and still leave a log line', async () => {
    const { a, sb, entries } = await app();
    const big = await a.inject({ method: 'POST', url: '/api/moderation/action', headers, payload: JSON.stringify({ request: TW_TIMEOUT, pad: 'x'.repeat(10_000) }) });
    const bad = await a.inject({ method: 'POST', url: '/api/moderation/action', headers, payload: '{not json' });
    expect([big.statusCode, bad.statusCode].every((s) => s >= 400)).toBe(true);
    expect(sb.doActionAwait).not.toHaveBeenCalled();
    expect(entries.length).toBe(2);
    await a.close();
  });

  it('a hostile page origin and a rebound Host never reach the gate', async () => {
    const { a, entries } = await app();
    const page = await a.inject({ method: 'POST', url: '/api/moderation/action', headers: { ...headers, origin: 'https://evil.example' }, payload: { request: TW_TIMEOUT } });
    const rebound = await a.inject({ method: 'POST', url: '/api/moderation/action', headers: { ...headers, host: 'evil.example:3737' }, payload: { request: TW_TIMEOUT } });
    expect([page.statusCode, rebound.statusCode]).toEqual([403, 403]);
    expect(entries).toHaveLength(0);
    await a.close();
  });

  it('a refusal body never echoes the proof, the signature or a request field back', async () => {
    const { a } = await app();
    const res = await a.inject({ method: 'POST', url: '/api/moderation/action', headers, payload: { request: { ...TW_TIMEOUT, targetName: 'ECHO-ME' }, proof: { nonce: 'n1', expiresAt: T0, sig: 'f'.repeat(64) } } });
    expect(res.body).not.toContain('ECHO-ME');
    expect(res.body).not.toContain('f'.repeat(64));
    await a.close();
  });
});

describe('collapse ruling (security): only UNPROVEN refusals may collapse; every shell-signed line stays in full', () => {
  it('shell-signed lines are never collapsed: five refused-by-shape clicks and five executed ones are ten full entries', async () => {
    const { send, entries } = rig({ maxPerMinute: 1000 });
    for (let i = 0; i < 5; i++) await send({ ...TW_TIMEOUT, durationSec: 61 });       // refused after a valid proof
    for (let i = 0; i < 5; i++) await send({ ...TW_TIMEOUT, targetName: `u${i}` });   // executed
    expect(entries.filter((e) => e.actor === 'shell-signed')).toHaveLength(10);
  });
});

describe('collapse ruling, through the SINK (security): where the collapse lives', () => {
  /** The gate wired the way index.ts wires it: gate.log -> the real sink -> a fake logger and bus. */
  function sinkRig() {
    const logger = { info: vi.fn() };
    const bus = { publish: vi.fn() };
    const audit = { write: vi.fn() };
    const sink = createModerationLogSink({ logger, bus, audit });
    expect(audit.write.mock.calls).toEqual([['']]);
    audit.write.mockClear(); // R2's empty boot probe writes no audit line.
    const base = rig({ log: (e: ModerationLogEntry) => sink.write(e) });
    const lines = () => logger.info.mock.calls.filter((c) => c[1] === 'moderation attempt').map((c) => c[0].moderation as ModerationLogEntry);
    const summaries = () => logger.info.mock.calls.filter((c) => c[1] === 'moderation attempts collapsed').map((c) => c[0].moderationCollapsed);
    return { ...base, sink, bus, audit, lines, summaries };
  }

  it('500 unsigned probes leave a bounded trail on disk, a full count in memory, and one summary at the window close', async () => {
    vi.useFakeTimers();
    try {
      const { gate, sink, lines, summaries } = sinkRig();
      for (let i = 0; i < 500; i++) await gate.handle({ request: TW_TIMEOUT });
      expect(lines().length).toBeLessThan(10);
      expect(sink.unprovenAttempts()).toBe(500);
      vi.advanceTimersByTime(MODERATION_LOG_WINDOW_MS + 1);
      expect(summaries()).toEqual([expect.objectContaining({ reason: 'no_proof', count: 500 })]);
    } finally { vi.useRealTimers(); }
  });

  it('a real ban line survives 500 unsigned probes in full, and only the click reached the bus', async () => {
    vi.useFakeTimers();
    try {
      const { gate, send, lines, bus, audit } = sinkRig();
      await send({ action: 'ban', platform: 'twitch', targetId: '1', targetName: 'realban', confirmed: true });
      for (let i = 0; i < 500; i++) await gate.handle({ request: TW_TIMEOUT });
      expect(lines().filter((l) => l.actor === 'shell-signed' && l.targetName === 'realban' && l.outcome === 'executed')).toHaveLength(1);
      expect(bus.publish).toHaveBeenCalledTimes(1);
      expect(audit.write.mock.calls.map(([line]) => JSON.parse(line))).toEqual([expect.objectContaining({ actor: 'shell-signed', targetName: 'realban', outcome: 'executed' })]);
    } finally { vi.useRealTimers(); }
  });

  it('every shell-signed line stays in full through the sink: ten clicks, five refused after a valid proof and five executed, are ten lines and ten bus events', async () => {
    const { send, lines, bus } = sinkRig();
    for (let i = 0; i < 5; i++) await send({ ...TW_TIMEOUT, durationSec: 61 });
    for (let i = 0; i < 5; i++) await send({ ...TW_TIMEOUT, targetName: `u${i}` });
    expect(lines().filter((l) => l.actor === 'shell-signed')).toHaveLength(10);
    expect(bus.publish).toHaveBeenCalledTimes(10);
  });

  it('forged-looking refusals (bad signature, replay, expiry) keep their first 3 in full; a bare no_proof keeps 1', async () => {
    const { gate, lines } = sinkRig();
    for (let i = 0; i < 20; i++) await gate.handle({ request: TW_TIMEOUT, proof: { nonce: `x${i}`, expiresAt: T0 + 5_000, sig: 'a'.repeat(64) } });
    expect(lines().filter((l) => l.reason === 'bad_signature')).toHaveLength(3);
    for (let i = 0; i < 20; i++) await gate.handle({ request: TW_TIMEOUT });
    expect(lines().filter((l) => l.reason === 'no_proof')).toHaveLength(1);
  });

  it('a rotating action or platform string cannot grow the disk trail past the key bound', async () => {
    const { gate, lines } = sinkRig();
    for (let i = 0; i < 2000; i++) await gate.handle({ request: { ...TW_TIMEOUT, action: `a${i}`, platform: `p${i}` } });
    expect(lines().length).toBeLessThanOrEqual(256);
  });
});
