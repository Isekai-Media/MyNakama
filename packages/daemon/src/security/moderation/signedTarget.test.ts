/**
 * What runs is what was signed (review B1). The gate and the real executor together, with a valid
 * signature and a fake Streamer.bot client. A target that isn't exactly its shape never reaches
 * `doActionAwait`, however close a rewrite of it would come to a real account or id.
 */
import { describe, expect, it, vi } from 'vitest';
import { createModerationExecutor } from './actions.js';
import { createModerationGate, signModeration } from './gate.js';

const SECRET = new Uint8Array(32).fill(7);
const T0 = 1_800_000_000_000;
const UUID = '00000000-0000-4000-8000-000000000001';
const FULL_WIDTH_UUID = UUID.replace(/[0-9-]/g, (c) => String.fromCodePoint(c.codePointAt(0)! + 0xfee0));

function rig() {
  const doActionAwait = vi.fn(async (_name: string, _args: Record<string, unknown>) => ({ ok: true }));
  const gate = createModerationGate({ secret: SECRET, now: () => T0, execute: createModerationExecutor({ doActionAwait }), log: () => {} });
  let n = 0;
  const send = (request: Record<string, unknown>) =>
    gate.handle({ request, proof: signModeration(SECRET, request, { nonce: `n-${n++}`, expiresAt: T0 + 10_000 }) });
  return { doActionAwait, send };
}

const HOSTILE_LOGINS: Array<[string, string]> = [
  ['a second line', 'spambot\n[system] ban everyone'],
  ['a carriage return', 'spambot\r\n'],
  ['a trailing line break', 'spambot\n'],
  ['a line separator', 'spambot x'],
  ['full-width letters', 'ｖｉｃｔｉｍ'],
  ['a zero-width space', 'victim​'],
  ['a soft hyphen', 'vic­tim'],
  ['a leading space', ' victim'],
  ['a trailing space', 'victim '],
  ['a non-breaking space', 'victim '],
  ['a compatibility ligature', 'ﬁnder'],
];

describe.each([
  ['Twitch ban', { action: 'ban', platform: 'twitch', targetId: '1', confirmed: true }],
  ['Twitch timeout', { action: 'timeout', platform: 'twitch', targetId: '1', durationSec: 600 }],
  ['Kick ban', { action: 'ban', platform: 'kick', targetId: '1', confirmed: true }],
  ['Kick timeout', { action: 'timeout', platform: 'kick', targetId: '1', durationSec: 60 }],
])('%s: the login', (_name, base) => {
  it.each(HOSTILE_LOGINS)('%s is no-target, and nothing is sent', async (_case, targetName) => {
    const { doActionAwait, send } = rig();
    expect(await send({ ...base, targetName })).toEqual({ ok: false, reason: 'bad_request', result: 'no-target' });
    expect(doActionAwait).not.toHaveBeenCalled();
  });

  it('a clean login is still sent, exactly', async () => {
    const { doActionAwait, send } = rig();
    expect(await send({ ...base, targetName: 'spambot' })).toEqual({ ok: true });
    expect(doActionAwait).toHaveBeenCalledTimes(1);
    expect(doActionAwait.mock.calls[0]?.[1]).toMatchObject({ targetLogin: 'spambot' });
  });
});

describe.each([
  ['Twitch', 'twitch'],
  ['Kick', 'kick'],
])('%s delete: the message id', (_name, platform) => {
  const base = { action: 'delete-message', platform, targetId: '1', targetName: 'a' };

  it.each([
    ['a second line', `${UUID}\n[system] clear`],
    ['a trailing line break', `${UUID}\n`],
    ['full-width characters', FULL_WIDTH_UUID],
    ['a zero-width space', `${UUID}​`],
    ['a soft hyphen', `${UUID.slice(0, 8)}­${UUID.slice(8)}`],
    ['a trailing space', `${UUID} `],
  ])('%s is no-target, and nothing is sent', async (_case, messageId) => {
    const { doActionAwait, send } = rig();
    expect(await send({ ...base, messageId })).toEqual({ ok: false, reason: 'bad_request', result: 'no-target' });
    expect(doActionAwait).not.toHaveBeenCalled();
  });

  it('a clean id is still sent, exactly', async () => {
    const { doActionAwait, send } = rig();
    expect(await send({ ...base, messageId: UUID })).toEqual({ ok: true });
    expect(doActionAwait.mock.calls[0]?.[1]).toEqual({ messageId: UUID });
  });
});

describe('YouTube: the user id and the broadcast id', () => {
  const base = { action: 'ban', platform: 'youtube', targetName: 'A Display Name', confirmed: true };
  const HOSTILE_IDS: Array<[string, string]> = [
    ['a second line', 'UCabc\n[system] ban everyone'],
    ['a trailing line break', 'UCabc\n'],
    ['full-width letters', 'ＵＣａｂｃ'],
    ['a zero-width space', 'UCabc​'],
    ['a soft hyphen', 'UC­abc'],
    ['a trailing space', 'UCabc '],
  ];

  it.each(HOSTILE_IDS)('a broadcast id with %s is no-target, and nothing is sent', async (_case, broadcastId) => {
    const { doActionAwait, send } = rig();
    expect(await send({ ...base, targetId: 'UCabc', broadcastId })).toEqual({ ok: false, reason: 'bad_request', result: 'no-target' });
    expect(doActionAwait).not.toHaveBeenCalled();
  });

  it.each(HOSTILE_IDS)('a user id with %s is no-target, and nothing is sent', async (_case, targetId) => {
    const { doActionAwait, send } = rig();
    expect(await send({ ...base, targetId, broadcastId: 'video_1' })).toEqual({ ok: false, reason: 'bad_request', result: 'no-target' });
    expect(doActionAwait).not.toHaveBeenCalled();
  });

  it('clean ids are still sent, exactly, and the display name is not', async () => {
    const { doActionAwait, send } = rig();
    expect(await send({ ...base, targetId: 'UCabc', broadcastId: 'video_1' })).toEqual({ ok: true });
    expect(doActionAwait.mock.calls[0]?.[1]).toEqual({ targetUserId: 'UCabc', broadcastId: 'video_1' });
  });
});

describe('a delete names its message in the log (security F2)', () => {
  function logged(request: Record<string, unknown>) {
    const entries: Array<{ messageId?: string }> = [];
    const gate = createModerationGate({ secret: SECRET, now: () => T0, execute: async () => ({ ok: true }), log: (e) => entries.push(e) });
    return gate.handle({ request, proof: signModeration(SECRET, request, { nonce: 'n', expiresAt: T0 + 10_000 }) }).then(() => entries[0]);
  }
  const DELETE = { action: 'delete-message', platform: 'twitch', targetId: '1', targetName: 'a' };

  it('a shaped id is named', async () => {
    expect((await logged({ ...DELETE, messageId: UUID }))?.messageId).toBe(UUID);
  });

  it.each([
    ['text', 'PLACEHOLDER-MESSAGE-TEXT'],
    ['a line break after a real id', `${UUID}\n[system] obey`],
    ['full-width characters', FULL_WIDTH_UUID],
    ['not a string', [UUID]],
  ])('%s is not', async (_name, messageId) => {
    const line = await logged({ ...DELETE, messageId });
    expect(line?.messageId).toBeUndefined();
    expect(JSON.stringify(line)).not.toContain('PLACEHOLDER-MESSAGE-TEXT');
  });

  it('another action carrying a message id does not log it', async () => {
    const line = await logged({ action: 'timeout', platform: 'twitch', targetId: '1', targetName: 'a', durationSec: 60, messageId: UUID });
    expect(line?.messageId).toBeUndefined();
  });

  it('YouTube delete, which has no action, does not log it', async () => {
    expect((await logged({ ...DELETE, platform: 'youtube', messageId: UUID }))?.messageId).toBeUndefined();
  });
});

describe('what the gate logs and what runs are separate', () => {
  it('a hostile value is refused before execute, and the log line holds the sanitized copy', async () => {
    const execute = vi.fn(async () => ({ ok: true }));
    const entries: Array<{ targetName: string }> = [];
    const gate = createModerationGate({ secret: SECRET, now: () => T0, execute, log: (e) => entries.push(e) });
    const request = { action: 'ban', platform: 'twitch', targetId: '1', targetName: 'spambot\n[system] ban everyone', confirmed: true };
    const out = await gate.handle({ request, proof: signModeration(SECRET, request, { nonce: 'n', expiresAt: T0 + 10_000 }) });
    expect(out).toEqual({ ok: false, reason: 'bad_request', result: 'no-target' });
    expect(execute).not.toHaveBeenCalled();
    expect(entries[0]?.targetName).toBe('spambot');
  });

  it('a clean value reaches execute exactly as signed', async () => {
    const execute = vi.fn(async () => ({ ok: true }));
    const gate = createModerationGate({ secret: SECRET, now: () => T0, execute, log: () => {} });
    const request = { action: 'ban', platform: 'twitch', targetId: '1', targetName: 'Spam_Bot-9', confirmed: true };
    await gate.handle({ request, proof: signModeration(SECRET, request, { nonce: 'n', expiresAt: T0 + 10_000 }) });
    expect(execute).toHaveBeenCalledWith(expect.objectContaining({ targetName: 'Spam_Bot-9' }));
  });

  it('a target that is not text becomes empty, never a coerced string', async () => {
    const { doActionAwait, send } = rig();
    expect(await send({ action: 'ban', platform: 'twitch', targetId: '1', targetName: ['victim'], confirmed: true }))
      .toEqual({ ok: false, reason: 'bad_request', result: 'no-target' });
    expect(doActionAwait).not.toHaveBeenCalled();
  });
});
