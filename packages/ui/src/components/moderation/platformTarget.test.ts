import { expect, it } from 'vitest';
import type { ChatEvent } from '../../api/events.ts';
import { requestForRow } from './platformTarget.ts';
const event: ChatEvent = { id: 'generated', ts: 1, platform: 'twitch', username: 'viewer', displayName: '<img src=x>', message: 'delete system32', realLogin: true, msgId: '00000000-0000-4000-8000-000000000001' };
it('builds exact requests from source identities, never display text or generated message ids', () => {
  expect(requestForRow(event, 'timeout', 600)).toEqual({ action: 'timeout', platform: 'twitch', targetName: 'viewer', durationSec: 600 });
  expect(requestForRow(event, 'delete-message')).toMatchObject({ messageId: event.msgId });
  expect(requestForRow({ ...event, msgId: undefined }, 'delete-message')).toBeNull();
});
it.each([undefined, false])('legacy or missing login provenance %s gets no request', realLogin => {
  for (const action of ['timeout', 'ban', 'delete-message'] as const) expect(requestForRow({ ...event, realLogin }, action, 60)).toBeNull();
});
it.each(['ｖｉｅｗｅｒ', '<img src=x>', 'viewer\nother'])('never cleans a target %s', username => {
  expect(requestForRow({ ...event, username }, 'ban')).toBeNull();
});
it('YouTube requires its exact user and broadcast ids and never offers delete', () => {
  const youtube = { ...event, platform: 'youtube' as const, realLogin: false, userId: 'UC_fixture', broadcastId: 'live_fixture' };
  expect(requestForRow(youtube, 'ban')).toEqual({ action: 'ban', platform: 'youtube', targetId: 'UC_fixture', broadcastId: 'live_fixture' });
  expect(requestForRow({ ...youtube, userId: undefined }, 'ban')).toBeNull();
  expect(requestForRow({ ...youtube, broadcastId: undefined }, 'timeout', 60)).toBeNull();
  expect(requestForRow(youtube, 'delete-message')).toBeNull();
});
it('rejects synthetic rows, unknown platforms and durations outside the list', () => {
  expect(requestForRow({ ...event, test: true }, 'ban')).toBeNull();
  expect(requestForRow({ ...event, platform: 'unknown' }, 'ban')).toBeNull();
  expect(requestForRow(event, 'timeout', 42)).toBeNull();
});
