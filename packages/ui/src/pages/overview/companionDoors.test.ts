/** The Overview's rules around the companion: the chat helper only while streaming, and Open chat's target. */
import { describe, expect, it } from 'vitest';
import { helperShown, openChatTarget, startTarget } from './companionDoors.ts';

it('shows the chat CLI helper only while streaming now is on; the Brain and the Data Scientist always', () => {
  expect(helperShown('chat', false)).toBe(false);
  expect(helperShown('chat', true)).toBe(true);
  for (const role of ['brain', 'data']) for (const now of [false, true]) expect(helperShown(role, now)).toBe(true);
});

it('opens the CLI page of the persona that is running, else the one the card holds, else nothing', () => {
  const order = ['tovar', 'brisa'];
  expect(openChatTarget(order, { brisa: { state: 'running' } }, 'tovar')).toBe('/personas/brisa/cli');
  expect(openChatTarget(order, { brisa: { state: 'spawning' } }, 'tovar')).toBe('/personas/tovar/cli');
  expect(openChatTarget(order, {}, 'tovar')).toBe('/personas/tovar/cli');
  expect(openChatTarget(order, {}, null)).toBeNull();
  expect(openChatTarget(['a b'], {}, 'a b')).toBe('/personas/a%20b/cli');
});

describe('the big Start starts the default persona', () => {
  const order = ['tovar', 'brisa', 'marlo'];
  const byId = Object.fromEntries(order.map((id) => [id, { id, displayName: id, enabled: id === 'tovar' }]));

  it('with several personas, the default is the one started, not the first nor the one left on', () => {
    expect(startTarget(order, byId, {}, null, 'brisa')).toBe('brisa');
    expect(startTarget(order, byId, { tovar: { state: 'stopped' } }, null, 'marlo')).toBe('marlo');
  });

  it('with none marked, the first one made is used: the daemon resolves it, and the card takes its answer', () => {
    // The route answers the first created when none is stored (A2, as G ruled); the list's order is creation order.
    expect(startTarget(order, byId, {}, null, 'tovar')).toBe('tovar');
    // Before the daemon answers, or when the read failed, the card keeps its old rule rather than holding nothing.
    expect(startTarget(order, byId, {}, null, undefined)).toBe('tovar');
    expect(startTarget(order, byId, {}, null, null)).toBe('tovar');
  });

  it('a persona that runs is the one the control holds (its Stop), and a pick on the card still wins', () => {
    expect(startTarget(order, byId, { marlo: { state: 'running' } }, null, 'brisa')).toBe('marlo');
    expect(startTarget(order, byId, { marlo: { state: 'spawning' } }, null, 'brisa')).toBe('marlo');
    expect(startTarget(order, byId, {}, 'marlo', 'brisa')).toBe('marlo');
  });

  it('a default that is gone from the list is passed over', () => {
    expect(startTarget(order, byId, {}, null, 'pell')).toBe('tovar');
    expect(startTarget([], {}, {}, null, 'pell')).toBeNull();
  });
});
