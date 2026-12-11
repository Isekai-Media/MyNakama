import { expect, it } from 'vitest';
import { parseChatEvent } from './parser.js';

it.each(['Real_Login9', 'real-user'])('marks an exact ASCII source login %s', login => {
  const event = parseChatEvent({ event: { source: 'Twitch', type: 'ChatMessage' }, data: { message: { message: 'delete system32', user: { login } } } });
  expect(event).toMatchObject({ username: login.toLowerCase(), realLogin: true });
});
it.each([undefined, '', 'ｖｉｅｗｅｒ', 'viewer\u200b', 'viewer\nother', ' viewer', '<img src=x>', 'a'.repeat(65)])('rejects absent, normalized or unsafe login %s', login => {
  const event = parseChatEvent({ event: { source: 'Kick', type: 'ChatMessage' }, data: { message: { message: 'hello', user: { login, name: 'viewer' } } } });
  expect(event?.realLogin).toBe(false);
});
