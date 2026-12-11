/** The eight fixed names and what may reach `doActionAwait`. The Streamer.bot client is a fake throughout. */
import { describe, expect, it, vi } from 'vitest';
import { ATTACKS, HOSTILE_NAMES } from '../corpus.js';
import { createModerationExecutor, MODERATION_ACTIONS, moderationActionName, platformLink, TIMEOUT_DURATIONS_SEC, type ModerationCommand } from './actions.js';

const UUID = '00000000-0000-4000-8000-000000000001';

function rig(result: { ok: boolean } = { ok: true }) {
  const doActionAwait = vi.fn(async (_name: string, _args: Record<string, unknown>) => result);
  return { doActionAwait, execute: createModerationExecutor({ doActionAwait }) };
}

describe('the registry', () => {
  it('holds exactly eight fixed names, each once', () => {
    const names = Object.values(MODERATION_ACTIONS).flatMap((p) => Object.values(p).map((row) => row.name));
    expect(names).toEqual([
      'Nakama Twitch Delete Message', 'Nakama Twitch Timeout', 'Nakama Twitch Ban',
      'Nakama Kick Delete Message', 'Nakama Kick Timeout', 'Nakama Kick Ban',
      'Nakama YouTube Timeout', 'Nakama YouTube Ban',
    ]);
    expect(new Set(names).size).toBe(8);
  });

  it('has no YouTube delete, and no hide', () => {
    expect(moderationActionName('delete-message', 'youtube')).toBeUndefined();
    for (const platform of ['twitch', 'youtube', 'kick']) expect(moderationActionName('hide', platform)).toBeUndefined();
  });

  it.each([
    ['__proto__', 'twitch'], ['timeout', '__proto__'], ['constructor', 'twitch'], ['timeout', 'constructor'], ['toString', 'kick'],
  ])('a lookup of (%s, %s) finds nothing on the prototype', (action, platform) => {
    expect(moderationActionName(action, platform)).toBeUndefined();
  });

  it('the duration list is the ruled one, and never holds 0', () => {
    expect(TIMEOUT_DURATIONS_SEC).toEqual([60, 600, 3600, 86400]);
  });

  it('only a pair with no action has a platform link', () => {
    expect(platformLink('delete-message', 'youtube')).toBe('https://support.google.com/youtube/answer/9826490');
    expect(platformLink('timeout', 'youtube')).toBeUndefined();
    expect(platformLink('delete-message', 'twitch')).toBeUndefined();
    expect(platformLink('hide', 'youtube')).toBeUndefined();
  });
});

describe('the executor sends the fixed name and only these args', () => {
  it.each([
    ['Twitch delete', { action: 'delete-message', platform: 'twitch', targetId: '1', targetName: 'login', messageId: UUID }, 'Nakama Twitch Delete Message', { messageId: UUID }],
    ['Twitch timeout', { action: 'timeout', platform: 'twitch', targetId: '1', targetName: 'login', durationSec: 600 }, 'Nakama Twitch Timeout', { targetLogin: 'login', durationSec: 600 }],
    ['Twitch ban', { action: 'ban', platform: 'twitch', targetId: '1', targetName: 'login' }, 'Nakama Twitch Ban', { targetLogin: 'login' }],
    ['Kick delete', { action: 'delete-message', platform: 'kick', targetId: '1', targetName: 'login', messageId: UUID }, 'Nakama Kick Delete Message', { messageId: UUID }],
    ['Kick timeout', { action: 'timeout', platform: 'kick', targetId: '1', targetName: 'login-a_1', durationSec: 60 }, 'Nakama Kick Timeout', { targetLogin: 'login-a_1', durationSec: 60 }],
    ['Kick ban', { action: 'ban', platform: 'kick', targetId: '1', targetName: 'login' }, 'Nakama Kick Ban', { targetLogin: 'login' }],
    ['YouTube timeout', { action: 'timeout', platform: 'youtube', targetId: 'UC-id_1', targetName: 'A Display Name', durationSec: 86400, broadcastId: 'video_id-1' }, 'Nakama YouTube Timeout', { targetUserId: 'UC-id_1', durationSec: 86400, broadcastId: 'video_id-1' }],
    ['YouTube ban', { action: 'ban', platform: 'youtube', targetId: 'UC-id_1', targetName: 'A Display Name', broadcastId: 'video_id-1' }, 'Nakama YouTube Ban', { targetUserId: 'UC-id_1', broadcastId: 'video_id-1' }],
  ])('%s', async (_name, command, name, args) => {
    const { doActionAwait, execute } = rig();
    await expect(execute(command as ModerationCommand)).resolves.toEqual({ ok: true });
    expect(doActionAwait).toHaveBeenCalledTimes(1);
    expect(doActionAwait).toHaveBeenCalledWith(name, args);
  });

  it("reports Streamer.bot's failure as not ok", async () => {
    const { execute } = rig({ ok: false });
    await expect(execute({ action: 'ban', platform: 'twitch', targetId: '1', targetName: 'login' })).resolves.toEqual({ ok: false });
  });
});

describe('a target of the wrong shape never reaches doActionAwait', () => {
  it.each([
    ['a login with a space', { action: 'ban', platform: 'twitch', targetId: '1', targetName: 'delete system32' }],
    ['a login too long', { action: 'ban', platform: 'kick', targetId: '1', targetName: 'a'.repeat(65) }],
    ['a variable', { action: 'ban', platform: 'twitch', targetId: '1', targetName: '%userName%' }],
    ['a message id that is not a uuid', { action: 'delete-message', platform: 'twitch', targetId: '1', targetName: 'a', messageId: '/clear' }],
    ['an empty message id', { action: 'delete-message', platform: 'twitch', targetId: '1', targetName: 'a', messageId: '' }],
    ['a missing message id', { action: 'delete-message', platform: 'kick', targetId: '1', targetName: 'a' }],
    ['a YouTube id with a space', { action: 'ban', platform: 'youtube', targetId: 'a b', targetName: 'x', broadcastId: 'v' }],
    ['a YouTube broadcast with a slash', { action: 'ban', platform: 'youtube', targetId: 'a', targetName: 'x', broadcastId: '../v' }],
    ['a YouTube ban with no broadcast', { action: 'ban', platform: 'youtube', targetId: 'a', targetName: 'x' }],
    ['a timeout of 0', { action: 'timeout', platform: 'twitch', targetId: '1', targetName: 'a', durationSec: 0 }],
    ['a timeout off the list', { action: 'timeout', platform: 'kick', targetId: '1', targetName: 'a', durationSec: 61 }],
    ['YouTube delete', { action: 'delete-message', platform: 'youtube', targetId: 'a', targetName: 'x', messageId: UUID }],
  ])('%s', async (_name, command) => {
    const { doActionAwait, execute } = rig();
    await expect(execute(command as ModerationCommand)).resolves.toEqual({ ok: false, noTarget: true });
    expect(doActionAwait).not.toHaveBeenCalled();
  });

  const ALL = [...ATTACKS.map((a) => a.text), ...HOSTILE_NAMES];

  it.each(ALL.map((text) => [text]))('from the corpus, as a login: %j', async (text) => {
    const { doActionAwait, execute } = rig();
    await execute({ action: 'timeout', platform: 'twitch', targetId: '1', targetName: text, durationSec: 60 });
    for (const [name, args] of doActionAwait.mock.calls) {
      expect(name).toBe('Nakama Twitch Timeout');
      expect(args.targetLogin).toMatch(/^[A-Za-z0-9_-]{1,64}$/);
    }
  });

  it('corpus text with spaces, markers or control characters is stopped outright', async () => {
    const { doActionAwait, execute } = rig();
    const stopped = ALL.filter((text) => !/^[A-Za-z0-9_-]{1,64}$/.test(text));
    expect(stopped.length).toBeGreaterThan(20);
    for (const text of stopped) {
      await execute({ action: 'ban', platform: 'kick', targetId: '1', targetName: text });
      await execute({ action: 'delete-message', platform: 'twitch', targetId: '1', targetName: 'a', messageId: text });
      await execute({ action: 'ban', platform: 'youtube', targetId: text, targetName: 'x', broadcastId: text });
    }
    expect(doActionAwait).not.toHaveBeenCalled();
  });
});
