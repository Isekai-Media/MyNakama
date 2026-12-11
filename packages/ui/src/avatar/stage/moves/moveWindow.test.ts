// Finding 3 of the first companion test (2026-11-14): "a backflip came and went while the reply was still being
// spoken." A move asked in a reply, or played for an alert, lasts as long as the voice (the speech the stage already
// hands the mouth), or the minimum window with no speech; a one-shot shorter than the window repeats and never drops to
// its idle loop mid-window; it settles when the window ends. The fox's tracked files only.
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { obsPresenter } from '../presenters/obsPresenter.ts';
import { StageHost } from '../host/stageHost.ts';
import { MOVE_WINDOW_CEILING_S, MOVE_WINDOW_MIN_S, MoveWindow, SPEECH_PAUSE_S } from './moveWindow.ts';
import { V2Engine } from '../../companion/v2/engine.ts';
import { foxClips, foxSkeleton } from '../../companion/v2/testkit.ts';
import { seededRandom } from '../../companion/machine.ts';
import { plainObsStage } from '../worlds.testkit.ts';

const WORLD = plainObsStage();
const FPS = 60, DT = 1 / FPS;
const SPEAKING = { speaking: true, level: 0.5, live: true }, QUIET = { speaking: false, level: 0, live: false };
/** Settled: on its idle loop, or in its idle mix (the shipped fox's `cycle.idles` since package 1.1.0), which plays once nothing is asked. */
const IDLES = new Set((await foxClips()).man.cycle.idles ?? []);
const settled = (c: string | undefined) => c === 'stand' || IDLES.has(c ?? '');

describe('the move window (pure)', () => {
  const run = (w: MoveWindow, seconds: number, speaking: (t: number) => boolean) => {
    let t = 0;
    while (t < seconds && w.step(DT, speaking(t))) t += DT;
    return t;
  };
  it('no speech: the minimum window exactly', () => {
    expect(run(new MoveWindow(false), 60, () => false)).toBeCloseTo(MOVE_WINDOW_MIN_S, 1);
  });
  it('a 4 s speech under way when the move arrives: open until the speech ends, then a short pause more', () => {
    const t = run(new MoveWindow(true), 60, (s) => s < 4);
    expect(t).toBeGreaterThanOrEqual(4);
    expect(t).toBeLessThan(4 + SPEECH_PAUSE_S + 0.05);
  });
  it('speech that starts inside the window holds it open to its end; a pause between phrases is the same speech', () => {
    const t = run(new MoveWindow(false), 60, (s) => (s > 1 && s < 3) || (s > 3 + SPEECH_PAUSE_S / 2 && s < 6));
    expect(t).toBeGreaterThanOrEqual(6);
  });
  it('a short speech still gets the minimum window; a speech that never ends stops at the ceiling', () => {
    expect(run(new MoveWindow(true), 60, (s) => s < 0.5)).toBeCloseTo(MOVE_WINDOW_MIN_S, 1);
    expect(run(new MoveWindow(true), 120, () => true)).toBeCloseTo(MOVE_WINDOW_CEILING_S, 1);
  });
  it('the bounds: about 1 to 3 seconds at least', () => {
    expect(MOVE_WINDOW_MIN_S).toBeGreaterThanOrEqual(1);
    expect(MOVE_WINDOW_MIN_S).toBeLessThanOrEqual(3);
  });
});

const stage = async () => {
  const lines: string[] = [];
  const host = new StageHost(obsPresenter(WORLD), new THREE.Object3D(), { log: (_l: string, msg: string) => lines.push(msg) } as never);
  host.setEnergy('lively', 'everywhere');
  const { man, clips } = await foxClips();
  const e = new V2Engine(man, clips, await foxSkeleton(), { random: seededRandom(3) });
  host.attachEngine(e);
  host.layout({ widthPx: 1920, heightPx: 1080 });
  // Settled in its stand at the middle of the floor (a one-shot near the edge walks home first: the frame's own rule).
  const w = host.v2Frame!.walk!;
  host.v2Commands!.goTo(0, (w.z[0] + w.z[1]) / 2);
  for (let f = 0; f < 20 * FPS && e.going; f++) host.update(DT);
  for (let f = 0; f < FPS / 2; f++) host.update(DT);
  return { host, e, lines };
};
/** Frames of the run: the clip each frame, from now. */
const film = (host: StageHost, e: V2Engine, seconds: number, speakUntil = -1) => {
  const clips: string[] = [];
  for (let f = 0; f < seconds * FPS; f++) {
    host.speech(f * DT < speakUntil ? SPEAKING : QUIET);
    host.update(DT);
    clips.push(e.state.clip);
  }
  return clips;
};
/** The longest stretch of `clip` frames inside [from, to) seconds. */
const longest = (clips: string[], clip: string, from: number, to: number) => {
  let best = 0, run = 0;
  for (let f = Math.round(from * FPS); f < Math.min(clips.length, Math.round(to * FPS)); f++) { run = clips[f] === clip ? run + 1 : 0; best = Math.max(best, run); }
  return best;
};
const starts = (clips: string[], clip: string, to: number) => clips.slice(0, Math.round(to * FPS)).filter((c, i) => i > 0 && c === clip && clips[i - 1] !== clip).length;
const lastOf = (clips: string[], clip: string) => clips.lastIndexOf(clip) * DT;
/** When the clip first plays (a one-shot that would end outside the frame walks home first: the frame's own rule). */
const firstOf = (clips: string[], clip: string) => clips.indexOf(clip) * DT;
/** One state frame in the stand between two repeats is the hand-over (the next repeat is cut in on the next frame). */
const HANDOVER_FRAMES = 2;

describe('a move asked in a reply lasts as long as the voice (v2)', () => {
  it('a backflip during a 4 s speech repeats until the speech ends, never back in its stand mid-sentence, then settles', async () => {
    const { host, e } = await stage();
    host.speech(SPEAKING);
    expect(host.move({ cmd: 'move', action: 'backflip' }).outcome).toBe('accepted');
    const clips = film(host, e, 8, 4), first = firstOf(clips, 'backflip');
    expect(first).toBeGreaterThanOrEqual(0);
    expect(longest(clips, 'stand', first, 4)).toBeLessThanOrEqual(HANDOVER_FRAMES);
    expect(starts(clips, 'backflip', 4)).toBeGreaterThanOrEqual(3); // a 1 s clip, repeated after the first play
    expect(lastOf(clips, 'backflip')).toBeGreaterThanOrEqual(4);
    expect(settled(clips.at(-1))).toBe(true); // settled once the window ended
    expect(lastOf(clips, 'backflip')).toBeLessThan(4 + SPEECH_PAUSE_S + 1.2); // the flip under way finishes, no more
  });

  it('a move with no speech lasts the minimum window, repeating, then settles', async () => {
    const { host, e } = await stage();
    expect(host.move({ cmd: 'move', action: 'backflip' }).outcome).toBe('accepted');
    const clips = film(host, e, 8), first = firstOf(clips, 'backflip');
    expect(first).toBeGreaterThanOrEqual(0);
    expect(longest(clips, 'stand', first, first + MOVE_WINDOW_MIN_S - 0.1)).toBeLessThanOrEqual(HANDOVER_FRAMES);
    expect(starts(clips, 'backflip', 8)).toBeGreaterThanOrEqual(2); // repeats after the first play
    expect(lastOf(clips, 'backflip')).toBeGreaterThanOrEqual(first + MOVE_WINDOW_MIN_S - 0.1);
    expect(lastOf(clips, 'backflip')).toBeLessThan(first + MOVE_WINDOW_MIN_S + 1.2);
    expect(settled(clips.at(-1))).toBe(true);
  });

  it('a new move inside the window starts at once (never queued behind the old window)', async () => {
    const { host, e } = await stage();
    host.speech(SPEAKING);
    host.move({ cmd: 'move', action: 'backflip' });
    for (let f = 0; f < 10 * FPS && e.state.clip !== 'backflip'; f++) host.update(DT);
    film(host, e, 1.5, 10);
    expect(host.move({ cmd: 'move', action: 'spin' }).outcome).toBe('accepted');
    const clips = film(host, e, 3, 10);
    expect(clips.includes('spin')).toBe(true);
    expect(starts(clips, 'backflip', 3)).toBe(0);
  });

  it('a loop move (a posture) is not windowed: it plays as it always did', async () => {
    const { host, e } = await stage();
    host.move({ cmd: 'move', action: 'dance' });
    const clips = film(host, e, 6);
    expect(clips.at(-1)).toBe('dance');
  });
});

describe('a move played for an alert follows the same rule (v2)', () => {
  it('an alert with no speech: its reaction repeats through the minimum window, then settles', async () => {
    const { host, e } = await stage();
    expect(host.v2Commands!.alert('follow')).toEqual({ ok: true, reason: 'plays event follow' });
    const clips = film(host, e, 7);
    expect(longest(clips, 'stand', 0, MOVE_WINDOW_MIN_S - 0.1)).toBeLessThanOrEqual(HANDOVER_FRAMES);
    expect(lastOf(clips, 'event_follow')).toBeGreaterThanOrEqual(MOVE_WINDOW_MIN_S - 0.1);
    expect(clips.at(-1)).not.toBe('event_follow');
  });
  it('an alert spoken for 4 s: its reaction lasts until the speech ends', async () => {
    const { host, e } = await stage();
    host.speech(SPEAKING);
    host.v2Commands!.alert('follow');
    const clips = film(host, e, 8, 4);
    expect(longest(clips, 'stand', 0, 4)).toBeLessThanOrEqual(HANDOVER_FRAMES);
    expect(lastOf(clips, 'event_follow')).toBeGreaterThanOrEqual(4);
    expect(clips.at(-1)).not.toBe('event_follow');
  });
  it('an alert that cuts into its life on a walk: the dance repeats through its window, the walk it left is forgotten (finding 4)', async () => {
    const { host, e } = await stage();
    e.hold(false); // its life again: the tour walks the floor
    for (let f = 0; f < 60 * FPS && !(e.going && e.state.clip !== 'stand'); f++) host.update(DT);
    expect(e.going).toBe(true);
    host.v2Commands!.alert('raid');
    const clips = film(host, e, 7);
    // The raid's dance, in turn (package 1.1.0 names a list; its first, dance_tail_whirl, is 3 s): it covers the window,
    // played once or repeated, whatever its length (the old event_raid was 2.8 s and played twice).
    const { man } = await foxClips(), raid = man.alerts.reactions.raid!, dance = Array.isArray(raid) ? raid[0]! : raid;
    expect(clips[0]).toBe(dance);
    expect(clips.slice(0, Math.round(MOVE_WINDOW_MIN_S * FPS)).filter((c) => c === dance).length * DT).toBeGreaterThanOrEqual(MOVE_WINDOW_MIN_S - 0.1);
    expect(longest(clips, 'stand', 0, MOVE_WINDOW_MIN_S - 0.1)).toBeLessThanOrEqual(HANDOVER_FRAMES);
    expect(clips.slice(0, Math.round(MOVE_WINDOW_MIN_S * FPS)).some((c) => c.startsWith('turn_') || c === 'walk')).toBe(false);
  });
  // Finding 4 changed this pin on purpose: an event the manifest lacks plays the one named default (celebrations.ts), never silence.
  it('an event the companion has no reaction for plays the named default', async () => {
    const { host } = await stage();
    expect(host.v2Commands!.alert('hype_train')).toEqual({ ok: true, reason: 'plays event follow' });
  });
});
