// Engine card 3, slice 2: walk travel, turning and placement on the state machine (pure core, headless).
import { describe, it, expect } from 'vitest';
import { readCompanion, validateWalk, type CompanionData } from '../behaviour.ts';
import { CompanionMachine, seededRandom, type Play } from '../machine.ts';

const FPS = 60;
const CYCLE = 20 / 30; // the fixture walk: 20 frames at 30 fps, like D3's gaits
const SPEED = 0.24;    // ground speed from the card's `speeds` (the promoted gait), stride 0.16 = SPEED x CYCLE
const BOUNDS = { x: [-0.8, 0.8] as [number, number], z: [-0.25, 0.25] as [number, number] };
const walk = { clip: 'walk_forward', weight: 2, distance: [0.3, 0.8] as [number, number], bounds: BOUNDS, forward: '+z' as const, turnDegPerSecond: 120, settleFacing: true, fades: { start: 0.3, stop: 0.3 } };
const behaviour = {
  version: 1, gapSeconds: [8, 20], interruptQueue: 1,
  fidgets: [{ clip: 'curious_tilt', weight: 2 }, { clip: 'look_around', weight: 2 }, { clip: 'stretch_yawn', weight: 1 }],
  fades: { fidget: 0.3, return: 0.3, interrupt: 0.25, interruptReturn: 0.4 },
  interrupts: { follow: 'curious_tilt', raid: 'curious_tilt', mention: 'curious_tilt' },
  walk,
};
const card = { id: 'fixture', baseLoop: 'stand_idle', behaviour, speeds: { walk_forward: { groundSpeedUnitsPerSecond: SPEED, strideUnits: 0.16 } }, clips: [] };
const HELD = new Map([['stand_idle', 4], ['curious_tilt', 4], ['look_around', 8], ['stretch_yawn', 4], ['walk_forward', CYCLE]]);
const data = (edit: (c: typeof card & Record<string, unknown>) => void = () => undefined): CompanionData => {
  const c = structuredClone(card);
  edit(c);
  return readCompanion(c).data!;
};
// The eased pivot's peak angular speed is 1.5x its stated mean (smoothstep): the most a heading may move per frame.
const TURN_STEP = (1.5 * walk.turnDegPerSecond * Math.PI) / 180 / FPS + 1e-6;
const near = (a: number, b: number, eps = 1e-6) => Math.abs(a - b) < eps;
const onGrid = (t: number, step: number, eps = 1e-6) => near(t / step, Math.round(t / step), eps / step);

/** Step at FPS for `seconds`, recording every Play and the placement each frame; inject interrupts by clock time. */
function run(machine: CompanionMachine, seconds: number, events: Array<{ at: number; kind: string }> = []) {
  const plays: Play[] = [machine.start()];
  const frames: Array<{ t: number; x: number; z: number; heading: number; mode: string; turning: boolean }> = [];
  const results: Array<{ at: number; kind: string; outcome: string }> = [];
  const pending = [...events].sort((a, b) => a.at - b.at);
  for (let f = 0; f < seconds * FPS; f++) {
    plays.push(...machine.step(1 / FPS));
    const t = (f + 1) / FPS;
    while (pending.length && pending[0]!.at <= t + 1e-9) {
      const e = pending.shift()!;
      const r = machine.interrupt(e.kind);
      results.push({ at: t, kind: e.kind, outcome: r.outcome });
      if (r.outcome === 'playing') plays.push(r.play);
    }
    const p = machine.placement;
    frames.push({ t, x: p.x, z: p.z, heading: p.heading, mode: machine.state.mode, turning: machine.state.turning });
  }
  return { plays, frames, results };
}

describe('walk data', () => {
  it('accepts the fixture walk block, reads the speed from the card, and states the slip', () => {
    expect(validateWalk(walk)).toEqual([]);
    const m = new CompanionMachine(data(), HELD, seededRandom(1));
    expect(m.walkUnavailable).toBeNull();
    expect(m.walkSlipPerCycle).toBeCloseTo(SPEED * CYCLE - 0.16, 10); // 0.00000: the speed and the stride agree
  });

  it('refuses a bad walk block with every reason', () => {
    const errors = validateWalk({ clip: '', weight: 0, distance: [0.8, 0.3], bounds: { x: [0.1, 0.5], z: [-1, 1] }, forward: 'up', turnDegPerSecond: 0, settleFacing: 'yes', fades: { start: 0, stop: 3 } });
    for (const word of ['clip', 'weight', 'distance', 'bounds', 'forward', 'turnDegPerSecond', 'settleFacing', 'fades']) expect(errors.some((e) => e.includes(word)), word).toBe(true);
    expect(readCompanion({ ...card, behaviour: { ...behaviour, walk: { ...walk, forward: 'up' } } }).data).toBeNull();
  });

  it('no speed, or no walk clip in the model, means no walking (never a guessed speed); fidgets carry on', () => {
    const noSpeed = new CompanionMachine(data((c) => { c.speeds = {} as never; }), HELD, seededRandom(1));
    expect(noSpeed.walkUnavailable).toMatch(/no ground speed/);
    const noClip = new CompanionMachine(data(), new Map([...HELD].filter(([k]) => k !== 'walk_forward')), seededRandom(1));
    expect(noClip.walkUnavailable).toMatch(/does not hold/);
    const { plays } = run(noSpeed, 300);
    expect(plays.some((p) => p.reason === 'walk')).toBe(false);
    expect(plays.filter((p) => p.reason === 'fidget').length).toBeGreaterThan(5);
  });
});

describe('walking', () => {
  const m = () => new CompanionMachine(data((c) => { c.behaviour.fidgets = []; }), HELD, seededRandom(11));

  it('turns in place from the base loop seam, starts the walk the moment the pivot ends (Calm r2 N3), walks whole cycles, returns on the walk seam, turns back', () => {
    const { plays, frames } = run(m(), 60);
    const start = plays.find((p) => p.reason === 'walk')!;
    expect(start).toMatchObject({ clip: 'walk_forward', fade: 0.3, loop: true, atSeam: true });
    const back = plays[plays.indexOf(start) + 1]!;
    expect(back).toMatchObject({ clip: 'stand_idle', reason: 'return', fade: 0.3, atSeam: true });
    expect(onGrid(back.at - start.at, CYCLE), 'whole walk cycles').toBe(true);
    // The pivot before it happened standing (on the base loop, reported as 'turn': a behaviour of its own, drawn at full
    // rate; E1), and the companion did not move while turning.
    const turning = frames.filter((f) => f.t < start.at && f.turning);
    expect(turning.length).toBeGreaterThan(0);
    expect(turning.every((f) => (f.mode === 'turn' || f.mode === 'base') && near(f.x, 0) && near(f.z, 0))).toBe(true);
    expect(turning.some((f) => f.mode === 'turn')).toBe(true);
    // The pivot starts on the 4 s base seam; the walk follows it at once (phase D: before, it waited for the next seam).
    expect(onGrid(turning[0]!.t - 1 / FPS, 4, 1 / FPS + 1e-6), `the pivot starts on the 4 s base seam, at ${turning[0]!.t}`).toBe(true);
    expect(start.at - turning.at(-1)!.t).toBeLessThanOrEqual(1 / FPS + 1e-9);
    expect(onGrid(start.at, 4)).toBe(false);
    // Back to the facing it was placed with, once settled.
    expect(frames.at(-1)!.heading).toBeCloseTo(0, 9);
  });

  it('travels at the gait speed, scaled by the walk crossfade, along its heading, and stops inside the bounds', () => {
    const { plays, frames } = run(m(), 60);
    const start = plays.find((p) => p.reason === 'walk')!, back = plays[plays.indexOf(start) + 1]!;
    const steady = frames.filter((f) => f.t > start.at + 0.5 && f.t < back.at - 0.05);
    for (let i = 1; i < steady.length; i++) {
      const a = steady[i - 1]!, b = steady[i]!;
      expect(Math.hypot(b.x - a.x, b.z - a.z) * FPS).toBeCloseTo(SPEED, 6);
      expect(Math.atan2(b.x - a.x, b.z - a.z)).toBeCloseTo(b.heading, 6); // forward = +z: it faces its travel
    }
    const first = frames.find((f) => f.t > start.at)!;
    expect(Math.hypot(first.x, first.z) * FPS).toBeLessThan(SPEED * 0.1); // eased in with the walk's weight
    for (const f of frames) {
      expect(f.x).toBeGreaterThanOrEqual(BOUNDS.x[0] - 1e-9);
      expect(f.x).toBeLessThanOrEqual(BOUNDS.x[1] + 1e-9);
      expect(f.z).toBeGreaterThanOrEqual(BOUNDS.z[0] - 1e-9);
      expect(f.z).toBeLessThanOrEqual(BOUNDS.z[1] + 1e-9);
    }
  });

  it('an interrupt mid-walk waits for the walk seam, cuts in, settles where it stopped and turns back; a second queues, a third drops', () => {
    const probe = run(m(), 60).plays.find((p) => p.reason === 'walk')!;
    const at = probe.at + CYCLE * 1.4;
    const { plays, frames, results } = run(m(), 60, [{ at, kind: 'follow' }, { at: at + 0.05, kind: 'mention' }, { at: at + 0.1, kind: 'raid' }]);
    expect(results.map((r) => r.outcome)).toEqual(['queued', 'queued', 'dropped']);
    const cut = plays.find((p) => p.reason === 'interrupt')!;
    expect(cut).toMatchObject({ clip: 'curious_tilt', fade: 0.25, atSeam: true });
    expect(near(cut.at, probe.at + 2 * CYCLE, 1e-6), `cuts in on the walk's next seam, ${cut.at}`).toBe(true);
    expect(plays[plays.indexOf(cut) + 1]).toMatchObject({ reason: 'queued', clip: 'curious_tilt' });
    expect(plays[plays.indexOf(cut) + 2]).toMatchObject({ reason: 'return', clip: 'stand_idle' });
    const settled = plays[plays.indexOf(cut) + 2]!;
    const nextWalk = plays.find((p) => p.reason === 'walk' && p.at > cut.at);
    const after = frames.filter((f) => f.t > cut.at + 0.3 && f.t < (nextWalk?.at ?? Infinity));
    expect(after.every((f) => near(f.x, after[0]!.x) && near(f.z, after[0]!.z))).toBe(true); // the rest of the walk is dropped
    const facing = frames.find((f) => f.t > settled.at + 0.4 + Math.PI / ((walk.turnDegPerSecond * Math.PI) / 180) && f.t < (nextWalk?.at ?? Infinity))!;
    expect(facing.heading).toBeCloseTo(0, 9); // turned back to its facing
  });

  // THE SAME-CLIP RULE mid-walk (interim): the clip the walk stops for and a queued
  // interrupt on that same clip play twice, back to back, never merged. A "merge" rule changes this test on purpose.
  it('the same-clip ruling mid-walk: the stop clip and a queued interrupt on that clip play twice, whole, then settle', () => {
    const probe = run(m(), 60).plays.find((p) => p.reason === 'walk')!;
    const at = probe.at + CYCLE * 0.5;
    const { plays, results } = run(m(), 60, [{ at, kind: 'follow' }, { at: at + 0.1, kind: 'follow' }]);
    expect(results.map((r) => r.outcome)).toEqual(['queued', 'queued']);
    const cut = plays.find((p) => p.reason === 'interrupt')!;
    const second = plays[plays.indexOf(cut) + 1]!;
    expect(cut).toMatchObject({ clip: 'curious_tilt', atSeam: true });
    expect(second).toMatchObject({ clip: 'curious_tilt', reason: 'queued', fade: 0.25, loop: false, atSeam: true });
    expect(near(second.at, cut.at + 4, 1 / FPS + 1e-9), `second at ${second.at}`).toBe(true);
    expect(plays[plays.indexOf(cut) + 2]).toMatchObject({ clip: 'stand_idle', reason: 'return', atSeam: true });
  });

  it('an interrupt while it is still turning to walk cancels the walk and eases back to its facing', () => {
    const probe = run(m(), 60);
    const turnAt = probe.frames.find((f) => f.turning)!.t;
    const { plays, frames } = run(m(), 30, [{ at: turnAt + 0.2, kind: 'follow' }]);
    expect(plays.some((p) => p.reason === 'walk' && p.at < turnAt + 6)).toBe(false);
    const headings = frames.map((f) => f.heading);
    expect(Math.max(...headings.slice(1).map((h, i) => Math.abs(h - headings[i]!)))).toBeLessThanOrEqual(TURN_STEP); // eased, never snapped
    expect(frames.at(-1)!.heading).toBeCloseTo(0, 9);
  });
});

describe('HEADLESS slice 2: 10 seeded minutes', () => {
  it('walks, turns, fidgets only standing, stays in bounds, no hard cut, and an interrupt mid-walk', () => {
    const SEED = 2026;
    const probe = run(new CompanionMachine(data(), HELD, seededRandom(SEED)), 600);
    const walk2 = probe.plays.filter((p) => p.reason === 'walk')[1]!;
    const cutAt = walk2.at + CYCLE * 0.5;
    const { plays, frames, results } = run(new CompanionMachine(data(), HELD, seededRandom(SEED)), 600, [{ at: cutAt, kind: 'follow' }]);
    const walks = plays.filter((p) => p.reason === 'walk');
    const fidgets = plays.filter((p) => p.reason === 'fidget');
    const turns = frames.filter((f, i) => f.turning && !frames[i - 1]?.turning).length;
    const maxX = Math.max(...frames.map((f) => Math.abs(f.x))), maxZ = Math.max(...frames.map((f) => Math.abs(f.z)));
    const line = plays.map((p) => {
      const f = frames.find((x) => x.t >= p.at - 1e-9);
      return `${p.at.toFixed(2)}s ${p.reason}:${p.clip}${p.fade ? ` fade ${p.fade}` : ''}${p.atSeam ? '' : ' CUT-IN'}${f ? ` @ (${f.x.toFixed(2)}, ${f.z.toFixed(2)}) ${(f.heading * 180 / Math.PI).toFixed(0)}deg` : ''}`;
    });
    console.log(`[companion-headless-slice2] seed ${SEED}, 600 s at ${FPS} fps: ${walks.length} walks, ${turns} turns, ${fidgets.length} fidgets; |x| <= ${maxX.toFixed(3)}, |z| <= ${maxZ.toFixed(3)}; follow at ${cutAt.toFixed(2)}s (mid-walk) -> ${results[0]!.outcome}\n${line.join('\n')}`);

    expect(walks.length).toBeGreaterThanOrEqual(5);
    expect(turns).toBeGreaterThanOrEqual(2 * walks.length - 1); // a turn to walk (unless already facing it) and one back
    expect(fidgets.length).toBeGreaterThanOrEqual(10);
    // Fidgets only while standing: never during a walk or a turn.
    for (const p of fidgets) {
      const f = frames.find((x) => x.t >= p.at - 1e-9)!;
      expect(f.turning, `fidget ${p.clip} at ${p.at} during a turn`).toBe(false);
    }
    // In bounds, every frame.
    expect(maxX).toBeLessThanOrEqual(0.8 + 1e-9);
    expect(maxZ).toBeLessThanOrEqual(0.25 + 1e-9);
    // No hard cut: every change after the start crossfades, and only an interrupt cutting into a standing clip is off a seam.
    for (const p of plays.slice(1)) {
      expect(p.fade).toBeGreaterThan(0);
      if (!p.atSeam) expect(p.reason).toBe('interrupt');
    }
    // No snapped turn, no teleport: heading and position move smoothly frame to frame.
    for (let i = 1; i < frames.length; i++) {
      expect(Math.abs(frames[i]!.heading - frames[i - 1]!.heading)).toBeLessThanOrEqual(TURN_STEP);
      expect(Math.hypot(frames[i]!.x - frames[i - 1]!.x, frames[i]!.z - frames[i - 1]!.z)).toBeLessThanOrEqual(SPEED / FPS + 1e-9);
    }
    // The interrupt mid-walk: queued, cut in on the walk's seam, then back to the base loop.
    expect(results).toEqual([{ at: expect.any(Number), kind: 'follow', outcome: 'queued' }]);
    const cut = plays.find((p) => p.reason === 'interrupt')!;
    expect(near(cut.at, walk2.at + CYCLE, 1e-6)).toBe(true);
    expect(plays[plays.indexOf(cut) - 1]).toMatchObject({ reason: 'walk' });
    expect(plays[plays.indexOf(cut) + 1]).toMatchObject({ reason: 'return', clip: 'stand_idle' });
  });
});
