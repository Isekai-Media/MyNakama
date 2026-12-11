/** The studio's test requests: silent by default (S1), the maneuvers M1 allows. */
import { expect, it } from 'vitest';
import { SPEAK_TEST_LINES_DEFAULT, TEST_ALERTS, TEST_MANEUVERS, TEST_VIEWER, alertRequest } from './alerts.ts';

it('S1: the speak switch is off by default this wave', () => {
  expect(SPEAK_TEST_LINES_DEFAULT).toBe(false);
});

it('S1: a test alert carries speak false unless the switch is on, with its viewer, params and the auditioned voice', () => {
  const raid = TEST_ALERTS.find((a) => a.kind === 'raid')!;
  expect(alertRequest(raid, { speak: false })).toEqual({ user: TEST_VIEWER, params: { viewers: 42 }, speak: false });
  expect(alertRequest(raid, { speak: true, voice: { provider: 'local', voiceId: 'af_heart' } })).toEqual({ user: TEST_VIEWER, params: { viewers: 42 }, speak: true, voice: { provider: 'local', voiceId: 'af_heart' } });
});

it('the Mention test alert is the first button; the maneuvers are exactly the roll and the flip', () => {
  expect(TEST_ALERTS[0]).toMatchObject({ kind: 'mention', label: 'Mention' });
  expect(TEST_MANEUVERS.map((m) => [m.clip, m.label])).toEqual([['fly_roll', 'Roll'], ['fly_flip', 'Flip']]);
});

it('the First-time chatter alert has its own test button: a real alert, no params, no words of any message', () => {
  const first = TEST_ALERTS.find((x) => x.kind === 'first_chatter')!;
  expect(first).toMatchObject({ label: 'First chatter' });
  expect(alertRequest(first, { speak: false })).toEqual({ user: TEST_VIEWER, speak: false });
});
