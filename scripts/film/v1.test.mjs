// The V1 state-machine film's driver and counts (lib/v1.mjs): what each step sends, how it ends on the overlay's own
// telemetry, and the shot's counts. Pure: no browser, no daemon.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { V1Driver, V1_SHOTS, v1Counts, v1Paths, UNDER_60_MS } from './lib/v1.mjs';

const clip = (t, name, reason = 'interrupt') => ({ t, level: 'debug', msg: `companion ${reason} → '${name}' (fade 0.25s, cut in)` });
const line = (t, msg, level = 'info') => ({ t, level, msg });

test('every shot sends, in order, what it says; the story ends with its recovery', () => {
  const shot = { energy: 'lively', size: 1, recoveryS: 2, story: [{ id: 'a', settings: { energy: 'idle' }, timeoutS: 5 }, { id: 'b', wait: { seconds: 3 }, timeoutS: 5 }] };
  const d = new V1Driver(shot);
  assert.deepEqual(d.tick([], 1), { settings: { energy: 'idle' } });
  assert.deepEqual(d.tick([], 2), {}); // the settings step is sent: the wait begins (nothing to send)
  assert.deepEqual(d.tick([], 3), {});
  assert.deepEqual(d.tick([], 5), {}); // waited: the story is over, the recovery begins
  assert.deepEqual(d.tick([], 6), {});
  assert.deepEqual(d.tick([], 7), { done: true });
  assert.deepEqual(d.steps.map((s) => s.outcome), ['sent', 'waited']);
});

test('an alert lands on the first event (or react) clip after it, with the startle when it woke first; else it is dropped at its timeout', () => {
  const shot = { recoveryS: 0, story: [{ id: 'follow', alert: 'follow', timeoutS: 10, motion: true }, { id: 'cheer', alert: 'cheer', timeoutS: 3, motion: true }] };
  const d = new V1Driver(shot);
  assert.deepEqual(d.tick([], 1), { alert: 'follow' });
  const lines = [clip(2, 'startle_up', 'startle'), clip(3.5, 'event_follow_shy_return')];
  assert.deepEqual(d.tick(lines, 4), { alert: 'cheer' });
  assert.deepEqual(d.steps[0].landed, { clip: 'event_follow_shy_return', reason: 'interrupt', after: 2.5, startle: true });
  assert.deepEqual(d.tick(lines, 6), {});
  d.tick(lines, 7);
  assert.equal(d.steps[1].outcome, 'dropped');
});

test('a maneuver ends on its refusal with the reason, or once its clip has played and moved on', () => {
  const shot = { recoveryS: 0, story: [{ id: 'roll', maneuver: 'fly_roll', timeoutS: 60, motion: true }, { id: 'flip', maneuver: 'fly_flip', timeoutS: 60, motion: true }] };
  const d = new V1Driver(shot);
  assert.deepEqual(d.tick([], 1), { maneuver: 'fly_roll' });
  const lines = [line(1.1, "stage: maneuver 'fly_roll' admitted"), clip(2, 'stand_to_hover', 'takeoff'), clip(5, 'fly_roll', 'maneuver')];
  assert.deepEqual(d.tick(lines, 6), {}); // still rolling
  lines.push(clip(7, 'fly_forward', 'maneuver'));
  assert.deepEqual(d.tick(lines, 8), { maneuver: 'fly_flip' });
  assert.equal(d.steps[0].outcome, 'played');
  lines.push(line(8.1, "stage: maneuver 'fly_flip' refused (busy)", 'warn'));
  d.tick(lines, 9);
  assert.equal(d.steps[1].outcome, 'refused (busy)');
});

test('a pick ends when its clip is seen; a down-to-the-ground ends settled on the stand; a wait for a clip already in force settles on quiet', () => {
  const shot = { recoveryS: 0, story: [V1_SHOTS.interrupts.story[0], { id: 'walk', pick: 'walk_forward', until: { clip: 'walk_forward' }, timeoutS: 25 }, { id: 'stand', wait: { clip: 'walk_forward', quietS: 2 }, timeoutS: 30 }] };
  const d = new V1Driver(shot);
  assert.deepEqual(d.tick([], 1), { spot: { spot: 'ground' } });
  const lines = [clip(10, 'hover_to_stand', 'land'), clip(11, 'stand_idle', 'stand')];
  assert.deepEqual(d.tick(lines, 12), {}); // not quiet for 2 s yet
  assert.deepEqual(d.tick(lines, 13), { pick: 'walk_forward' });
  lines.push(clip(14, 'walk_forward', 'walk'));
  assert.deepEqual(d.tick(lines, 15), {}); // the walk seen: the next step (a wait) begins
  assert.equal(d.steps[1].outcome, 'seen');
  assert.equal(d.steps[2].before, 'walk_forward');
  d.tick(lines, 17);
  assert.equal(d.steps[2].outcome, 'settled');
});

test('the counts: interrupts landed of fired, maneuvers admitted and played of asked, frames under 60 fps inside motion steps only', () => {
  const steps = [
    { id: 'a', alert: 'follow', outcome: 'landed', landed: { clip: 'event_follow_x', startle: true }, motion: true, sentAt: 0, endedAt: 1 },
    { id: 'b', alert: 'cheer', outcome: 'dropped', motion: true, sentAt: 2, endedAt: 3 },
    { id: 'c', maneuver: 'fly_roll', answer: 'admitted', outcome: 'played', motion: true, sentAt: 4, endedAt: 5 },
    { id: 'd', maneuver: 'fly_flip', answer: 'no-room', outcome: 'refused (no-room)', motion: true, sentAt: 6, endedAt: 6 },
    { id: 'rest', wait: { seconds: 5 }, outcome: 'waited', motion: false, sentAt: 7, endedAt: 12 },
  ];
  // 60 fps through the motion steps but one long hold (0.1 s) at 4.5; a slow rest (2 fps) is not counted.
  const frames = [];
  for (let t = 0; t <= 6; t += 1 / 60) if (t < 4.5 || t > 4.6) frames.push(t);
  for (let t = 7; t <= 12; t += 0.5) frames.push(t);
  const c = v1Counts(steps, frames);
  assert.deepEqual(c.interrupts, { fired: 2, landed: 1, startled: 1 });
  assert.deepEqual(c.maneuvers, { asked: 2, ok: 1, played: 1, refused: ['fly_flip: no-room'] });
  assert.equal(c.frames.under60, 1);
  assert.ok(c.frames.worstMs > 100 && c.frames.worstMs < 120);
  assert.ok(UNDER_60_MS > 1000 / 60 && UNDER_60_MS < 1000 / 30);
});

test('the shots and their files: the three V1 shots, Roll and Flip at the 0.5 size, files named by shot and round', () => {
  assert.deepEqual(Object.keys(V1_SHOTS), ['idle-startle', 'interrupts', 'maneuvers']);
  assert.equal(V1_SHOTS.maneuvers.size, 0.5);
  assert.equal(V1_SHOTS['idle-startle'].energy, 'idle');
  assert.match(v1Paths('C:/v1', 'maneuvers', 1).video, /v1-maneuvers-r1\.mp4$/);
});
