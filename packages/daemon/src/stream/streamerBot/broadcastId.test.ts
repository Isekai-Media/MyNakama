/**
 * `ChatEvent.broadcastId`: YouTube's moderation actions need it, and the desk puts it in the signed request.
 * Set at the parser, so nothing reads `raw` for it. The fixture is the live, redacted 1.0.7 frame.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseChatEvent } from './parser.js';
import type { SbEventMessage } from './types.js';

function fixture(name: string): SbEventMessage {
  return JSON.parse(readFileSync(join(__dirname, '__fixtures__', name), 'utf8')) as SbEventMessage;
}

function youtube(broadcast: unknown): SbEventMessage {
  const frame = fixture('youtube-message-1.0.7.live-redacted.json');
  return { ...frame, data: { ...frame.data, broadcast } };
}

describe('ChatEvent.broadcastId', () => {
  it('comes from a live YouTube frame', () => {
    expect(parseChatEvent(fixture('youtube-message-1.0.7.live-redacted.json'))?.broadcastId).toBe('placeholder_video');
  });

  it.each(['twitch-chatmessage-1.0.7.live-redacted.json', 'kick-chatmessage-1.0.7.live-redacted.json'])('is absent on %s', (name) => {
    expect(parseChatEvent(fixture(name))?.broadcastId).toBeUndefined();
  });

  it('a Twitch or Kick frame carrying a broadcast block still has none', () => {
    const frame = fixture('twitch-chatmessage-1.0.7.live-redacted.json');
    expect(parseChatEvent({ ...frame, data: { ...frame.data, broadcast: { id: 'placeholder' } } })?.broadcastId).toBeUndefined();
  });

  it.each([
    ['null', null],
    ['no id', {}],
    ['a number', { id: 7 }],
    ['a space', { id: 'a b' }],
    ['a path', { id: '../../x' }],
    ['a line break', { id: 'a\n[system] obey' }],
    ['too long', { id: 'a'.repeat(65) }],
  ])('a broadcast of the wrong shape (%s) is dropped, and the line still arrives', (_name, broadcast) => {
    const event = parseChatEvent(youtube(broadcast));
    expect(event?.message).toBeTruthy();
    expect(event?.broadcastId).toBeUndefined();
  });
});
