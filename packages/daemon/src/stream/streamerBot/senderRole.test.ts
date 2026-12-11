/**
 * The sender role read from the captured payloads (security layer B1). Twitch and Kick carry
 * Streamer.bot's numeric `role` (1 viewer, 2 VIP, 3 moderator, 4 broadcaster) and a subscribed
 * boolean; YouTube carries `isOwner` / `isModerator` / `isSponsor`. Only integers and booleans
 * are read; a free string, a missing field or a name never raises trust (absent = `unknown`).
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseChatEvent } from './parser.js';
import type { SbEventMessage } from './types.js';

function fixture(name: string): SbEventMessage & { data: Record<string, any> } {
  return JSON.parse(readFileSync(new URL(`./__fixtures__/${name}`, import.meta.url), 'utf8'));
}
const twitch = () => fixture('twitch-chatmessage-1.0.7.live-redacted.json');
const kick = () => fixture('kick-chatmessage-1.0.7.live-redacted.json');
const youtube = () => fixture('youtube-message-1.0.7.live-redacted.json');
const roleOf = (raw: SbEventMessage) => parseChatEvent(raw)?.senderRole;

describe('the captured payloads as they are', () => {
  it('Twitch role 4 (broadcaster badge) is the streamer', () => expect(roleOf(twitch())).toBe('streamer'));
  it('Kick role 4, subscribed, is the streamer', () => expect(roleOf(kick())).toBe('streamer'));
  it('YouTube isOwner is the streamer', () => expect(roleOf(youtube())).toBe('streamer'));
});

describe('Twitch and Kick: the numeric role and the subscribed boolean', () => {
  const cases: Array<[string, Record<string, unknown>, string]> = [
    ['moderator', { role: 3 }, 'moderator'],
    ['subscribed viewer', { role: 1, sub: true }, 'subscriber'],
    ['subscribed VIP', { role: 2, sub: true }, 'subscriber'],
    ['plain viewer', { role: 1, sub: false }, 'viewer'],
    ['VIP', { role: 2, sub: false }, 'viewer'],
    ['subscribed moderator stays moderator', { role: 3, sub: true }, 'moderator'],
    ['no role, not subscribed', { role: undefined, sub: false }, 'viewer'],
    ['no role, no subscribed field', { role: undefined, sub: undefined }, 'unknown'],
    ['role as a string', { role: '4', sub: undefined }, 'unknown'],
    ['role as a word', { role: 'Broadcaster', sub: undefined }, 'unknown'],
    ['role out of range', { role: 99, sub: undefined }, 'unknown'],
    ['role as a fraction', { role: 4.5, sub: undefined }, 'unknown'],
    ['subscribed as a string', { role: undefined, sub: 'true' }, 'unknown'],
  ];
  it.each(cases)('Twitch: %s', (_l, c, want) => {
    const raw = twitch();
    raw.data.user.role = c.role;
    raw.data.user.subscribed = c.sub;
    expect(roleOf(raw)).toBe(want);
  });
  it.each(cases)('Kick: %s', (_l, c, want) => {
    const raw = kick();
    raw.data.user.role = c.role;
    raw.data.user.isSubscribed = c.sub;
    expect(roleOf(raw)).toBe(want);
  });
});

describe('YouTube: the three booleans', () => {
  const cases: Array<[string, Record<string, unknown>, string]> = [
    ['moderator', { isOwner: false, isModerator: true, isSponsor: false }, 'moderator'],
    ['member', { isOwner: false, isModerator: false, isSponsor: true }, 'subscriber'],
    ['viewer', { isOwner: false, isModerator: false, isSponsor: false }, 'viewer'],
    ['owner as a string', { isOwner: 'true', isModerator: false, isSponsor: false }, 'unknown'],
    ['no flags', { isOwner: undefined, isModerator: undefined, isSponsor: undefined }, 'unknown'],
  ];
  it.each(cases)('%s', (_l, flags, want) => {
    const raw = youtube();
    Object.assign(raw.data.user, flags);
    expect(roleOf(raw)).toBe(want);
  });
});

describe('a name never makes the streamer', () => {
  it('a Twitch viewer named exactly like the broadcaster stays a viewer', () => {
    const raw = twitch();
    raw.data.user.role = 1;
    raw.data.user.login = raw.data.broadcaster.login;
    raw.data.user.name = raw.data.broadcaster.name;
    raw.data.user.id = raw.data.broadcaster.id;
    expect(roleOf(raw)).toBe('viewer');
  });
  it('a YouTube viewer named like the channel stays a viewer', () => {
    const raw = youtube();
    Object.assign(raw.data.user, { isOwner: false, name: 'Placeholder Viewer' });
    expect(roleOf(raw)).toBe('viewer');
  });
});
