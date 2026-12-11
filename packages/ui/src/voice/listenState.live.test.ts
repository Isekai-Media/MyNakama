/** "Listen" is a live connection only while the persona's conversation is on: the mic listening to a running persona
 *  (2026-11-14). The voice player's open socket alone says nothing. */
import { expect, it } from 'vitest';
import { listenLive } from './listenState.ts';
import { EMPTY_TALK } from './talkController.ts';

const on = { known: true, running: true, held: false, personaId: 'tovar' };

it('live while the mic listens to a running persona', () => {
  expect(listenLive({ micOn: true, gate: on })).toBe(true);
});

it('off with the persona off, even when a mic flag is still set', () => {
  expect(listenLive({ micOn: true, gate: { ...on, running: false } })).toBe(false);
  expect(listenLive({ micOn: false, gate: { ...on, running: false } })).toBe(false);
});

it('off while the persona runs with the mic closed', () => {
  expect(listenLive({ micOn: false, gate: on })).toBe(false);
});

it('off before anything is known (no talk owner yet)', () => {
  expect(listenLive(EMPTY_TALK)).toBe(false);
});
