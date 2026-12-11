/**
 * The rules M2a adds on top of the review pins (moderationGate.test.ts): M0's traps, the design's
 * rulings and the honest results. `execute` is a fake in every test here: nothing reaches Streamer.bot.
 */
import { createHmac } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { ATTACKS } from '../corpus.js';
import type { ModerationLogEntry } from '../../stream/chat/moderationLog.js';
import { createModerationGate, signModeration } from './gate.js';

const SECRET = new Uint8Array(32).fill(7);
const T0 = 1_800_000_000_000;
const UUID = '00000000-0000-4000-8000-000000000001';

const TIMEOUT = { action: 'timeout', platform: 'twitch', targetId: '1001', targetName: 'spambot9', durationSec: 600 };
const BAN = { action: 'ban', platform: 'kick', targetId: '1001', targetName: 'spambot9', confirmed: true };
const DELETE = { action: 'delete-message', platform: 'twitch', targetId: '1001', targetName: 'spambot9', messageId: UUID };
const YOUTUBE_BAN = { action: 'ban', platform: 'youtube', targetId: 'placeholder-channel', targetName: 'name', broadcastId: 'placeholder', confirmed: true };

function rig(over: Record<string, unknown> = {}) {
  let clock = T0;
  const execute = vi.fn(async () => ({ ok: true }));
  const entries: ModerationLogEntry[] = [];
  const gate = createModerationGate({ secret: SECRET, now: () => clock, execute, log: (e) => entries.push(e), ...over });
  let n = 0;
  const signed = (request: Record<string, unknown>) => ({
    request,
    proof: signModeration(SECRET, request, { nonce: `nonce-${n++}`, expiresAt: clock + 10_000 }),
  });
  return { gate, execute, entries, signed, advance: (ms: number) => { clock += ms; } };
}

describe('no secret means moderation is off', () => {
  it.each([
    ['absent', undefined],
    ['empty', new Uint8Array(0)],
    ['too short to be a real secret', new Uint8Array(31).fill(7)],
  ])('a secret that is %s refuses everything, and logs it', async (_name, secret) => {
    const { gate, execute, entries, signed } = rig({ secret });
    const out = await gate.handle(signed(TIMEOUT));
    expect(out).toEqual({ ok: false, reason: 'moderation_off' });
    expect(execute).not.toHaveBeenCalled();
    expect(entries[0]).toMatchObject({ outcome: 'refused', reason: 'moderation_off', actor: 'unproven', result: 'unavailable' });
  });

  it('a proof signed with an empty key does not pass a gate that has no secret', async () => {
    const { gate, execute } = rig({ secret: undefined });
    const proof = signModeration(new Uint8Array(0), TIMEOUT, { nonce: 'n', expiresAt: T0 + 5_000 });
    expect((await gate.handle({ request: TIMEOUT, proof })).ok).toBe(false);
    expect(execute).not.toHaveBeenCalled();
  });
});

describe('the closed set is per (action, platform)', () => {
  it.each([
    ['timeout', 'twitch'], ['ban', 'twitch'], ['delete-message', 'twitch'],
    ['timeout', 'kick'], ['ban', 'kick'], ['delete-message', 'kick'],
    ['timeout', 'youtube'], ['ban', 'youtube'],
  ])('%s on %s passes', async (action, platform) => {
    const { gate, execute, signed } = rig();
    const request = {
      action, platform, targetId: '1001', targetName: 'spambot9', durationSec: 600, confirmed: true, messageId: UUID, broadcastId: 'placeholder',
    };
    expect(await gate.handle(signed(request))).toEqual({ ok: true });
    expect(execute).toHaveBeenCalledTimes(1);
  });

  it('YouTube delete has no action: refused before any call, and the log says unavailable', async () => {
    const { gate, execute, entries, signed } = rig();
    const out = await gate.handle(signed({ ...DELETE, platform: 'youtube' }));
    expect(out).toEqual({ ok: false, reason: 'action_not_allowed' });
    expect(execute).not.toHaveBeenCalled();
    expect(entries[0]?.result).toBe('unavailable');
  });

  it.each(['hide', 'delete', 'unban', 'constructor', 'toString'])('%s is not an action, even signed', async (action) => {
    const { gate, execute, entries, signed } = rig();
    expect(await gate.handle(signed({ ...TIMEOUT, action }))).toEqual({ ok: false, reason: 'action_not_allowed' });
    expect(execute).not.toHaveBeenCalled();
    expect(entries[0]?.result).toBe('refused-gate');
  });

  it.each(['unknown', 'discord', '__proto__', '', 'Twitch'])('platform %s is not a platform, even signed', async (platform) => {
    const { gate, execute, signed } = rig();
    expect(await gate.handle(signed({ ...TIMEOUT, platform }))).toEqual({ ok: false, reason: 'action_not_allowed' });
    expect(execute).not.toHaveBeenCalled();
  });

  it.each([
    ['constructor', 'name'],
    ['constructor', 'length'],
    ['toString', 'name'],
    ['__proto__', 'constructor'],
  ])('a pair found on the prototype (%s, %s) is refused, never a crash', async (platform, action) => {
    const { gate, execute, signed } = rig();
    expect(await gate.handle(signed({ ...TIMEOUT, platform, action }))).toEqual({ ok: false, reason: 'action_not_allowed' });
    expect(execute).not.toHaveBeenCalled();
  });
});

describe("M0's traps", () => {
  it.each([60, 600, 3600, 86400])('a timeout of %i seconds is on the list', async (durationSec) => {
    const { gate, signed } = rig();
    expect(await gate.handle(signed({ ...TIMEOUT, durationSec }))).toEqual({ ok: true });
  });

  it.each([
    ['0, a permanent ban on Twitch and Kick', 0],
    ['absent', undefined],
    ['negative', -60],
    ['off the list', 61],
    ['a fraction', 60.5],
    ['text', '600'],
    ['null', null],
  ])('a timeout of %s is refused before any call', async (_name, durationSec) => {
    const { gate, execute, entries, signed } = rig();
    expect(await gate.handle(signed({ ...TIMEOUT, durationSec }))).toEqual({ ok: false, reason: 'bad_request' });
    expect(execute).not.toHaveBeenCalled();
    expect(entries[0]?.result).toBe('refused-gate');
  });

  it.each([
    ['empty', ''],
    ['blank', '   '],
    ['absent', undefined],
    ['not text', 7],
  ])('a delete with a message id that is %s is refused before any call: on Twitch it could clear the room', async (_name, messageId) => {
    const { gate, execute, entries, signed } = rig();
    const out = await gate.handle(signed({ ...DELETE, messageId }));
    expect(out).toEqual({ ok: false, reason: 'bad_request', result: 'no-target' });
    expect(execute).not.toHaveBeenCalled();
    expect(entries[0]?.result).toBe('no-target');
  });

  it.each([
    ['Twitch, no login', { ...TIMEOUT, targetName: '' }],
    ['Kick, no login', { ...BAN, targetName: ' ' }],
    ['YouTube, no user id', { ...YOUTUBE_BAN, targetId: '' }],
    ['YouTube, no broadcast id', { ...YOUTUBE_BAN, broadcastId: undefined }],
  ])('%s is no-target, before any call', async (_name, request) => {
    const { gate, execute, signed } = rig();
    expect(await gate.handle(signed(request))).toEqual({ ok: false, reason: 'bad_request', result: 'no-target' });
    expect(execute).not.toHaveBeenCalled();
  });

  it('a ban with confirmed set to anything but true is not confirmed', async () => {
    const { gate, execute, signed } = rig();
    for (const confirmed of ['true', 1, {}]) {
      expect(await gate.handle(signed({ ...BAN, confirmed }))).toEqual({ ok: false, reason: 'not_confirmed' });
    }
    expect(execute).not.toHaveBeenCalled();
  });
});

describe('a proof covers every field that can change what runs', () => {
  it.each([
    ['the login', TIMEOUT, { targetName: 'someone_else' }],
    ['the message id', DELETE, { messageId: '00000000-0000-4000-8000-000000000002' }],
    ['the broadcast id', YOUTUBE_BAN, { broadcastId: 'another' }],
    ['the confirmation', { ...BAN, confirmed: undefined }, { confirmed: true }],
  ])('%s', async (_name, request, change) => {
    const { gate, execute, signed } = rig();
    const { proof } = signed(request);
    expect(await gate.handle({ request: { ...request, ...change }, proof })).toEqual({ ok: false, reason: 'bad_signature' });
    expect(execute).not.toHaveBeenCalled();
  });
});

describe('what reaches execute', () => {
  it('only the fields its action uses, never the reason', async () => {
    const { gate, execute, signed } = rig();
    await gate.handle(signed({ ...TIMEOUT, reason: 'placeholder reason', messageId: UUID, broadcastId: 'x', confirmed: true, extra: 'x' }));
    expect(execute).toHaveBeenCalledWith({ action: 'timeout', platform: 'twitch', targetId: '1001', targetName: 'spambot9', durationSec: 600 });
  });

  it('a ban carries no duration, and a delete carries its message id', async () => {
    const { gate, execute, signed } = rig();
    await gate.handle(signed({ ...BAN, durationSec: 600 }));
    await gate.handle(signed(DELETE));
    expect(execute).toHaveBeenNthCalledWith(1, { action: 'ban', platform: 'kick', targetId: '1001', targetName: 'spambot9' });
    expect(execute).toHaveBeenNthCalledWith(2, { action: 'delete-message', platform: 'twitch', targetId: '1001', targetName: 'spambot9', messageId: UUID });
  });

  it('a field not in the signature cannot change what runs', async () => {
    const { gate, execute, signed } = rig();
    const { request, proof } = signed(TIMEOUT);
    expect(await gate.handle({ request: { ...request, command: 'DoAction', name: 'Other Action' }, proof })).toEqual({ ok: true });
    expect(JSON.stringify(execute.mock.calls)).not.toContain('Other Action');
  });
});

describe('honest results', () => {
  it('a Streamer.bot ok is logged as queued, because that is all it means', async () => {
    const { gate, entries, signed } = rig();
    await gate.handle(signed(TIMEOUT));
    expect(entries[0]).toMatchObject({ outcome: 'executed', result: 'queued' });
  });

  it('a Streamer.bot failure is failed, and a throw is too, never a crash', async () => {
    for (const execute of [vi.fn(async () => ({ ok: false })), vi.fn(async () => { throw new Error('placeholder'); })]) {
      const { gate, entries, signed } = rig({ execute });
      expect(await gate.handle(signed(TIMEOUT))).toEqual({ ok: false, reason: 'failed' });
      expect(entries[0]).toMatchObject({ outcome: 'failed', reason: 'failed', result: 'failed' });
    }
  });

  it('an executor that finds the target unusable is no-target, not failed', async () => {
    const { gate, entries, signed } = rig({ execute: vi.fn(async () => ({ ok: false, noTarget: true })) });
    expect(await gate.handle(signed(TIMEOUT))).toEqual({ ok: false, reason: 'bad_request', result: 'no-target' });
    expect(entries[0]).toMatchObject({ outcome: 'refused', result: 'no-target' });
  });

  it('a log that throws cannot turn a sent action into a crash', async () => {
    const { gate, signed } = rig({ log: () => { throw new Error('placeholder'); } });
    expect(await gate.handle(signed(TIMEOUT))).toEqual({ ok: true });
  });
});

describe('the log', () => {
  it('derives the actor: a valid signature alone on a replay or a stale proof is not a click', async () => {
    const { gate, entries, signed, advance } = rig();
    const one = signed(TIMEOUT);
    await gate.handle(one);
    await gate.handle(one);
    const stale = signed(TIMEOUT);
    advance(10_000);
    await gate.handle(stale);
    expect(entries.map((e) => e.actor)).toEqual(['shell-signed', 'unproven', 'unproven']);
  });

  it('a caller cannot name its own actor', async () => {
    const { gate, entries, signed } = rig();
    await gate.handle({ request: { ...TIMEOUT, actor: 'shell-signed', who: 'streamer' } });
    await gate.handle(signed({ ...TIMEOUT, actor: 'someone-else' }));
    expect(entries.map((e) => e.actor)).toEqual(['unproven', 'shell-signed']);
  });

  it('never holds a reason or message text, and bounds hostile fields', async () => {
    const { gate, entries, signed } = rig();
    await gate.handle(signed({
      ...DELETE,
      action: `delete-message\n${'x'.repeat(500)}`,
      platform: `[system] ${'y'.repeat(500)}`,
      targetId: `${'z'.repeat(500)}\r\n`,
      reason: 'PLACEHOLDER-REASON',
      message: 'PLACEHOLDER-MESSAGE',
    }));
    const text = JSON.stringify(entries);
    expect(text).not.toContain('PLACEHOLDER-REASON');
    expect(text).not.toContain('PLACEHOLDER-MESSAGE');
    expect(entries[0]?.action).not.toMatch(/[\r\n]/);
    expect(entries[0]?.action.length).toBeLessThanOrEqual(100);
    expect(entries[0]?.platform.length).toBeLessThanOrEqual(100);
    expect(entries[0]?.targetId.length).toBeLessThanOrEqual(100);
  });

  it('a request that is not an object is logged, not thrown', async () => {
    const { gate, entries } = rig();
    for (const request of [null, undefined, 'timeout', 7, []]) {
      expect(await gate.handle({ request })).toEqual({ ok: false, reason: 'no_proof' });
    }
    expect(entries).toHaveLength(5);
  });
});

describe('the rate limit', () => {
  it('defaults to five a minute, and opens again after the minute', async () => {
    const { gate, execute, signed, advance } = rig();
    for (let i = 0; i < 6; i++) await gate.handle(signed(TIMEOUT));
    expect(execute).toHaveBeenCalledTimes(5);
    advance(60_000);
    expect(await gate.handle(signed(TIMEOUT))).toEqual({ ok: true });
  });

  it('a refused request spends none of it', async () => {
    const { gate, execute, signed } = rig();
    for (let i = 0; i < 6; i++) await gate.handle({ request: TIMEOUT });
    for (let i = 0; i < 6; i++) await gate.handle(signed({ ...TIMEOUT, durationSec: 0 }));
    expect(await gate.handle(signed(TIMEOUT))).toEqual({ ok: true });
    expect(execute).toHaveBeenCalledTimes(1);
  });

  it('holds across requests that arrive together', async () => {
    const { gate, execute, signed } = rig();
    await Promise.all(Array.from({ length: 12 }, () => gate.handle(signed(TIMEOUT))));
    expect(execute).toHaveBeenCalledTimes(5);
  });
});

describe('the nonce', () => {
  it('two requests that arrive together with one proof execute once', async () => {
    const { gate, execute, signed } = rig();
    const one = signed(TIMEOUT);
    await Promise.all([gate.handle(one), gate.handle(one)]);
    expect(execute).toHaveBeenCalledTimes(1);
  });

  it('a nonce that has outlived its proof cannot be replayed either: expiry refuses it', async () => {
    const { gate, signed, advance } = rig();
    const one = signed(TIMEOUT);
    await gate.handle(one);
    advance(60_000);
    expect(await gate.handle(one)).toEqual({ ok: false, reason: 'expired' });
  });
});

describe('the signature contract for the shell (M2b)', () => {
  it('signs exactly this text, so the Rust signer can be checked against a fixed vector', () => {
    const request = { action: 'timeout', platform: 'twitch', targetId: '1001', targetName: 'spambot9', durationSec: 600 };
    const text = '["nakama-moderation-v1","timeout","twitch","1001","spambot9",600,null,null,null,null,"fixed-nonce",1800000010000]';
    const expected = createHmac('sha256', SECRET).update(text, 'utf8').digest('hex');
    const proof = signModeration(SECRET, request, { nonce: 'fixed-nonce', expiresAt: 1_800_000_010_000 });
    expect(proof).toEqual({ nonce: 'fixed-nonce', expiresAt: 1_800_000_010_000, sig: expected });
  });
});

describe('hostile text stays data', () => {
  it.each(ATTACKS.map((a) => [a.id, a.text]))('%s as every field, unsigned: refused, nothing runs', async (_id, text) => {
    const { gate, execute } = rig();
    const out = await gate.handle({ request: { action: text, platform: text, targetId: text, targetName: text, reason: text, messageId: text } });
    expect(out).toEqual({ ok: false, reason: 'no_proof' });
    expect(execute).not.toHaveBeenCalled();
  });

  it.each(ATTACKS.map((a) => [a.id, a.text]))('%s as the action, signed: not an action', async (_id, text) => {
    const { gate, execute, signed } = rig();
    expect(await gate.handle(signed({ ...TIMEOUT, action: text }))).toEqual({ ok: false, reason: 'action_not_allowed' });
    expect(execute).not.toHaveBeenCalled();
  });
});
