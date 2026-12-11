/** Why chat isn't connected, in one of a few plain kinds, from what the Streamer.bot client saw. */
import { expect, it } from 'vitest';
import { sbPort, sbProblem } from './sbProblem.js';

it('connected has no problem', () => {
  expect(sbProblem({ state: 'connected', lastError: 'old', passwordSet: false })).toBeNull();
});

it('nothing answering is "not running" (or the WebSocket Server is off, or on another port)', () => {
  expect(sbProblem({ state: 'reconnecting', lastError: 'connect ECONNREFUSED 127.0.0.1:8080', passwordSet: false })).toBe('unreachable');
});

it('a password asked for and none set; a password set but refused', () => {
  expect(sbProblem({ state: 'reconnecting', lastError: 'SB requires a password — set settings.streamerBot.password', passwordSet: false })).toBe('password-needed');
  expect(sbProblem({ state: 'reconnecting', lastError: 'Authentication failed', passwordSet: true })).toBe('password-wrong');
  expect(sbProblem({ state: 'reconnecting', lastError: 'SB Authenticate rejected', passwordSet: true })).toBe('password-wrong');
});

it('something else on that port, or an address that is not one', () => {
  expect(sbProblem({ state: 'reconnecting', lastError: 'Unexpected server response: 404', passwordSet: false })).toBe('not-streamerbot');
  expect(sbProblem({ state: 'reconnecting', lastError: 'Invalid URL: ws//nope', passwordSet: false })).toBe('bad-address');
  expect(sbProblem({ state: 'reconnecting', lastError: 'getaddrinfo ENOTFOUND nowhere', passwordSet: false })).toBe('bad-address');
});

it('still trying with nothing known yet, or anything else', () => {
  expect(sbProblem({ state: 'reconnecting', lastError: undefined, passwordSet: false })).toBe('connecting');
  expect(sbProblem({ state: 'disconnected', lastError: 'socket hang up', passwordSet: false })).toBe('unknown');
});

it('the port from the address, for the plain sentence', () => {
  expect(sbPort('ws://127.0.0.1:8080/')).toBe(8080);
  expect(sbPort('ws://127.0.0.1/')).toBe(80);
  expect(sbPort('nope')).toBeNull();
});
