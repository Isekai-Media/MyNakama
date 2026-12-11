// The idle canvas (C8): a v2 companion gets the governor and the small canvas a v1 companion always had. Before
// it, `StageHost.attachEngine` gave a v2 body no governor, so every companion shipped today was drawn on the whole canvas
// at full rate, standing or asleep (P1b: 16.5 % of a CPU and 502 MiB of VRAM on a 4K desktop). The real Fox on a
// 4K desktop stage, 300 px tall, under the default 60 cap; time is the test's own clock, and the loop below is the
// renderer's (a check after the governor's wait, a draw when the check asks for one).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { desktopPresenter, stubDesktopFeed } from '../presenters/desktopPresenter.ts';
import { StageHost } from './stageHost.ts';
import { V2Engine } from '../../companion/v2/engine.ts';
import { seededRandom } from '../../companion/machine.ts';
import { foxClips, foxSkeleton } from '../../companion/v2/testkit.ts';

const STAGE = { widthPx: 3840, heightPx: 2160 };
let now = 10_000;
beforeEach(() => { now = 10_000; vi.spyOn(performance, 'now').mockImplementation(() => now); });
afterEach(() => { vi.restoreAllMocks(); });

async function desk() {
  const host = new StageHost(desktopPresenter(stubDesktopFeed(STAGE)), new THREE.Object3D(), { log: () => undefined, random: seededRandom(3), heightPx: 300 } as never);
  host.setEnergy('calm', 'everywhere');
  const { man, clips } = await foxClips();
  const e = new V2Engine(man, clips, await foxSkeleton(), { random: seededRandom(5) });
  host.attachEngine(e);
  host.setFrameCap(60);
  host.layout(STAGE);
  e.hold(true); // its own life is held: the test says what it does
  return { host, e };
}
/** The renderer's loop for `seconds`: each check waits the governor's delay (a display frame at the least), updates, and draws if asked. */
function live(host: StageHost, seconds: number): { draws: number; checks: number } {
  let draws = 0, checks = 0, last = now;
  for (const end = now + seconds * 1000; now < end;) {
    const d = host.frameDelayMs(now);
    now += d === Infinity ? 1000 : Math.max(d, 1000 / 60);
    if (d === Infinity) continue;
    host.update((now - last) / 1000); last = now; checks++;
    if (host.needsDraw(now)) { host.drawn(); draws++; }
  }
  return { draws, checks };
}
/** Into a posture and settled there. */
function settle(host: StageHost, e: V2Engine, posture: string): void {
  expect(e.play(posture).ok).toBe(true);
  for (let i = 0; i < 60 * 12 && !(e.state.clip === posture && !e.underWay()); i++) { now += 1000 / 60; host.update(1 / 60); }
  expect(e.state.clip).toBe(posture);
  live(host, 4); // past the layout's wake and the pace's calm
}

describe('a v2 companion is governed', () => {
  it('the governor decides its frame rate from the moment it is placed', async () => {
    const { host } = await desk();
    expect(host.governs).toBe(true);
  });

  it('sitting, lying and asleep it is checked 12 times a second, not 60, and drawn only when it moved a whole pixel (rule 1: nothing moves a pixel between frames)', async () => {
    const { host, e } = await desk();
    const inner = host as unknown as { cover: { displacedPx: number }; governor: { stepPx: number } };
    for (const posture of ['sit', 'lie', 'sleep']) {
      settle(host, e, posture);
      // Check by check for 20 s: at rest it is checked every 5 beats of the 60 cap (12 a second); a quicker moment (a
      // tail's flick, a dream's twitch) is checked faster, and it is at rest most of the time.
      // On the desktop a rest check draws only once the body has moved a whole step (`stepPx`) since the last drawn frame,
      // not on every check (Neon's perf pass, kept on purpose, promise 4: a 0.05 px breath needs no frame). The step
      // between two drawn frames still stays under two pixels: at rest nothing moves faster than a step per check.
      let rest = 0, total = 0, restDraws = 0, last = now;
      for (const end = now + 20_000; now < end;) {
        const d = host.frameDelayMs(now), pace = host.v2Pace!, t0 = now;
        if (pace.mode === 'rest') { expect(pace.restFps, posture).toBe(12); expect(Math.abs(d - 5000 / 60), posture).toBeLessThan(1.5); }
        now += Math.max(d, 1000 / 60); host.update((now - last) / 1000); last = now;
        if (pace.mode === 'rest') {
          rest += now - t0;
          const moved = inner.cover.displacedPx;
          if (moved >= inner.governor.stepPx) expect(host.needsDraw(now), posture).toBe(true);
          if (host.needsDraw(now)) { restDraws++; expect(moved, posture).toBeLessThan(2 * inner.governor.stepPx); }
        }
        total += now - t0;
        if (host.needsDraw(now)) host.drawn();
      }
      expect(rest / total, posture).toBeGreaterThan(posture === 'sleep' ? 0.6 : 0.9);
      expect(restDraws / (rest / 1000), posture).toBeLessThanOrEqual(12.5);
      expect(restDraws / (rest / 1000), posture).toBeGreaterThan(1); // it still breathes on screen (about 4 to 5 a second)
    }
  }, 60_000);

  it('standing, its tail swings too fast to hide a lower rate: with no idle rate set it stays near full rate (a stream is not made worse)', async () => {
    const { host, e } = await desk();
    settle(host, e, 'stand');
    expect(live(host, 10).draws / 10).toBeGreaterThanOrEqual(40);
  }, 60_000);

  it('standing with the idle rate set to 15, it is drawn 15 times a second (a fidget in place, 30 at most); lifted, near full rate again', async () => {
    const { host, e } = await desk();
    expect(host.setIdleFps(15)).toBe(true);
    settle(host, e, 'stand');
    // Check by check for 20 s: on the stand loop it rests at 15 (4 beats of the 60 cap); nothing in place is checked faster than 30.
    let atRest = 0, at15 = 0, last = now;
    for (const end = now + 20_000; now < end;) {
      const d = host.frameDelayMs(now), pace = host.v2Pace!;
      expect(pace.mode).not.toBe('v2-move');
      expect(d).toBeGreaterThanOrEqual(33);
      // 15 while its tail swings; 12 in a moment calm enough for rule 1 (the lower of the two).
      if (pace.mode === 'rest') { atRest++; expect([12, 15]).toContain(pace.restFps); expect(Math.abs(d - (pace.restFps === 15 ? 4000 : 5000) / 60)).toBeLessThan(1.5); if (pace.restFps === 15) at15++; }
      now += d; host.update((now - last) / 1000); last = now;
      if (host.needsDraw(now)) host.drawn();
    }
    expect(atRest).toBeGreaterThan(60);
    expect(at15).toBeGreaterThan(atRest / 2);
    expect(host.setIdleFps(null)).toBe(true);
    live(host, 2);
    expect(live(host, 5).draws / 5).toBeGreaterThanOrEqual(40);
  }, 60_000);

  it('a refused idle rate changes nothing', async () => {
    const { host } = await desk();
    for (const bad of [0, -5, Number.NaN, Infinity]) expect(host.setIdleFps(bad)).toBe(false);
  });

  it('full rate the moment it moves: told to walk from a sit, the next second is drawn at the cap', async () => {
    const { host, e } = await desk();
    host.setIdleFps(15);
    settle(host, e, 'sit');
    expect(live(host, 3).draws / 3).toBeLessThanOrEqual(16);
    e.goTo({ x: 1.2, z: 0 });
    host.wake(now); // a command wakes the frames (the renderer's wakeFrames)
    expect(live(host, 1).draws).toBeGreaterThanOrEqual(55);
    // And with no wake at all (the body's own life starts a move): found at the next check. On the desk its rise from
    // the sit, a one-shot in place, is drawn at 30, and the walk at the cap; with no idle rate, all of it at the cap.
    settle(host, e, 'sit');
    e.goTo({ x: -1.2, z: 0 });
    expect(live(host, 2).draws).toBeGreaterThanOrEqual(85);
    host.setIdleFps(null);
    settle(host, e, 'sit');
    e.goTo({ x: 1.2, z: 0 });
    expect(live(host, 2).draws).toBeGreaterThanOrEqual(110);
  }, 60_000);

  it('full rate while it speaks, back to rest after', async () => {
    const { host, e } = await desk();
    settle(host, e, 'sit');
    host.speech({ speaking: true, level: 0.6, live: true });
    expect(live(host, 2).draws).toBeGreaterThanOrEqual(110);
    host.speech({ speaking: false, level: 0, live: true });
    live(host, 5);
    expect(live(host, 5).draws / 5).toBeLessThanOrEqual(16);
  }, 60_000);

  it('dormant (a fullscreen app has the screen) it is not checked and not drawn until woken', async () => {
    const { host, e } = await desk();
    settle(host, e, 'sit');
    host.setDormant(true);
    expect(host.frameDelayMs(now)).toBe(Infinity);
    expect(live(host, 3)).toEqual({ draws: 0, checks: 0 });
    host.setDormant(false); host.wake(now);
    expect(live(host, 1).draws).toBeGreaterThanOrEqual(55);
  }, 60_000);

  it('a check a fifth of a second late still plays a fifth of a second of the body (the engine takes at most a tenth a step)', async () => {
    const { host, e } = await desk();
    settle(host, e, 'sleep');
    const action = () => (e as unknown as { body: { animator: { action: { time: number; getClip(): { duration: number } } } } }).body.animator.action;
    const t0 = action().time, length = action().getClip().duration;
    now += 200; host.update(0.2);
    expect((action().time - t0 + length) % length).toBeCloseTo(0.2, 2);
  }, 60_000);

  it('the hit test answers on the body in stage pixels, and not beside it', async () => {
    const { host, e } = await desk();
    settle(host, e, 'sit');
    const r = host.region(STAGE)!;
    expect(host.hitTest(r.x + r.w / 2, r.y + r.h / 2)).toBe(true);
    expect(host.hitTest(40, 40)).toBe(false);
    expect(host.hitTest(STAGE.widthPx - 40, STAGE.heightPx / 2)).toBe(false);
  }, 60_000);
});

describe('a v2 companion gets the small canvas', () => {
  it('on a stage with nothing but the companion, the region is a small box round it, its shadow and its bubble', async () => {
    const { host, e } = await desk();
    settle(host, e, 'stand');
    const r = host.region(STAGE)!;
    expect(r).not.toBeNull();
    expect(r.w * r.h).toBeLessThan(STAGE.widthPx * STAGE.heightPx / 12); // P1b: 502 MiB of VRAM was the 4K canvas
    expect(r.w).toBeGreaterThanOrEqual(300);
    expect(r.h).toBeGreaterThanOrEqual(300);
    expect(r.x).toBeGreaterThanOrEqual(0); expect(r.y).toBeGreaterThanOrEqual(0);
    expect(r.x + r.w).toBeLessThanOrEqual(STAGE.widthPx); expect(r.y + r.h).toBeLessThanOrEqual(STAGE.heightPx);
    // The bubble's box is covered while it shows.
    const bubble = { minX: r.x + 40, maxX: r.x + 300, minY: Math.max(0, r.y - 260), maxY: r.y + 20 };
    host.showBubble(bubble);
    const withBubble = host.region(STAGE)!;
    expect(withBubble.y).toBeLessThanOrEqual(bubble.minY);
    expect(withBubble.y + withBubble.h).toBeGreaterThanOrEqual(r.y + r.h - 1);
  }, 60_000);

  it('the box keeps one size while it walks (no canvas is reallocated on the way), and follows the body', async () => {
    const { host, e } = await desk();
    settle(host, e, 'stand');
    const before = host.region(STAGE)!;
    e.goTo({ x: 1.5, z: 0 });
    const sizes = new Set<string>(); let moved = 0;
    for (let i = 0; i < 60 * 6; i++) { now += 1000 / 60; host.update(1 / 60); const r = host.region(STAGE)!; sizes.add(`${r.w}x${r.h}`); moved = Math.max(moved, Math.abs(r.x - before.x)); }
    expect(moved).toBeGreaterThan(100);
    expect(sizes.size).toBeLessThanOrEqual(2); // grown once at most, never shrunk
  }, 60_000);

  it('a jump keeps the small canvas (its own size in the air), and the ground size is the same after the landing', async () => {
    const { host, e } = await desk();
    settle(host, e, 'stand');
    const ground = host.region(STAGE)!;
    expect(e.play('jump').ok).toBe(true);
    let airborne = 0, nulls = 0;
    for (let i = 0; i < 60 * 8; i++) { now += 1000 / 60; host.update(1 / 60); if (!host.region(STAGE)) nulls++; if (e.underWay()?.airborne) airborne++; }
    expect(airborne).toBeGreaterThan(5);
    expect(nulls).toBe(0);
    settle(host, e, 'stand');
    const after = host.region(STAGE)!;
    // The crouch and the stretch at either end are on the ground and may grow it a little; the flight's height never does.
    expect(after.w - ground.w).toBeLessThanOrEqual(90);
    expect(after.h - ground.h).toBeLessThanOrEqual(90);
  }, 60_000);
});
