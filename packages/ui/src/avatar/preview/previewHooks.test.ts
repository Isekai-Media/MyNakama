// The studio hooks: the stage hooks call this page's own renderer and nothing else. Since one dragon source
// (its frozen contract 3) the control hooks the studio's ops call exist on the OBS source's
// overlay page too, so the studio drives the dragon OBS shows; the listen hooks (readout, engine state, load) stay on
// the preview (the OBS source relays them only while a studio watches: studioWatch.ts). The Studio's own canvas and
// the desktop presenter get none.
import { describe, it, expect, vi } from 'vitest';
import { animationLoad, EngineStateHub, LOAD_PROGRESS_MIN_MS, LoadHub, previewHooks, ReadoutHub, type EngineState } from './previewHooks.ts';
import type { PreviewLoadReport } from '../../lib/previewBridge.ts';
import { previewCan } from '../../pages/overlayPreview.ts';

const stage = () => ({ playClip: vi.fn(() => true), setPreviewHour: vi.fn(), showcase: vi.fn(() => true), goToSpot: vi.fn(() => true), flyTo: vi.fn(() => true), cameraMove: vi.fn(() => true), cameraReset: vi.fn(() => true) });

describe('previewHooks', () => {
  it('the OBS source (no preview flag) has the control hooks the studio ops call, and none of the listen hooks', () => {
    for (const search of ['?persona=d3', '?persona=d3&preview=0', '']) {
      const hooks = previewHooks(search, 'overlay', () => stage());
      // previewCan's `showcase` also needs the readout (the preview's), so it reads false here while the hook exists;
      // `shadow` and `facecam` come from useAvatarStage on every page, never from these hooks.
      expect(previewCan(hooks)).toMatchObject({ play: true, hour: true, say: false, showcase: false, spot: true, fly: true, camera: true, load: false, state: false });
      for (const k of ['playClip', 'setPreviewHour', 'showcase', 'goToSpot', 'flyTo', 'cameraMove', 'cameraReset'] as const) expect(typeof hooks[k]).toBe('function');
      expect(hooks.onReadout).toBeUndefined();
      expect(hooks.onEngineState).toBeUndefined();
      expect(hooks.onLoadProgress).toBeUndefined();
    }
  });

  it('the Studio canvas and the desktop presenter have none', () => {
    expect(previewHooks('?persona=d3&preview=1', 'studio', () => stage())).toEqual({});
    expect(previewHooks('?stage=desktop', 'overlay', () => stage())).toEqual({});
  });

  it('the preview (`?preview=1`) has both; can.play and can.hour light up', () => {
    const hooks = previewHooks('?persona=d3&preview=1', 'overlay', () => stage());
    expect(previewCan(hooks)).toMatchObject({ play: true, hour: true, showcase: true, spot: true, fly: true, camera: true });
    expect(typeof hooks.showcase).toBe('function');
    expect(typeof hooks.onReadout).toBe('function');
  });

  it('the OBS source runs a showcase only when the studio asks (contract 3 lists it); its readout stays the preview\'s', () => {
    const mine = stage();
    const hooks = previewHooks('?persona=d3', 'overlay', () => mine);
    expect(hooks.showcase!(true)).toBe(true);
    expect(mine.showcase).toHaveBeenCalledWith(true);
    expect(hooks.onReadout).toBeUndefined();
  });

  it('showcase reaches only this page’s renderer; a readout subscribed before the renderer exists still arrives (the page’s hub)', () => {
    let mine: ReturnType<typeof stage> | null = null;
    const hub = new ReadoutHub();
    const hooks = previewHooks('?preview=1', 'overlay', () => mine, hub);
    expect(hooks.showcase!(true)).toBe(false); // no renderer yet
    const cb = vi.fn();
    const off = hooks.onReadout!(cb);
    mine = stage();
    expect(hooks.showcase!(true)).toBe(true);
    expect(mine.showcase).toHaveBeenCalledWith(true);
    const r = { running: true, fps: 30, behavioursPerMinute: 12, workMsPerSecond: 4 };
    hub.emit(r);
    expect(cb).toHaveBeenCalledWith(r);
    off();
    hub.emit({ ...r, fps: 1 });
    expect(cb).toHaveBeenCalledTimes(1);
  });

  it('each hook calls only this page’s renderer, and reports a pick’s answer', () => {
    const mine = stage();
    const hooks = previewHooks('?preview=1', 'overlay', () => mine);
    expect(hooks.playClip!('tail_flick')).toBe(true);
    hooks.setPreviewHour!(22);
    hooks.setPreviewHour!(null);
    expect(mine.playClip).toHaveBeenCalledWith('tail_flick');
    expect(mine.setPreviewHour).toHaveBeenNthCalledWith(1, 22);
    expect(mine.setPreviewHour).toHaveBeenNthCalledWith(2, null);
  });

  it('C7: goToSpot exists on the preview and the OBS source, and reaches only this page’s renderer (spot and settle as sent)', () => {
    expect(previewHooks('?stage=desktop', 'overlay', () => stage()).goToSpot).toBeUndefined();
    expect(typeof previewHooks('?persona=d3', 'overlay', () => stage()).goToSpot).toBe('function');
    expect(previewHooks('?persona=d3&preview=1', 'studio', () => stage()).goToSpot).toBeUndefined();
    const mine = stage();
    const hooks = previewHooks('?preview=1', 'overlay', () => mine);
    hooks.goToSpot!('lookout_rock', 'perch');
    hooks.goToSpot!('branch');
    expect(mine.goToSpot).toHaveBeenNthCalledWith(1, 'lookout_rock', 'perch');
    expect(mine.goToSpot).toHaveBeenNthCalledWith(2, 'branch', undefined);
    expect(() => previewHooks('?preview=1', 'overlay', () => null).goToSpot!('lookout_rock', 'edge_sit')).not.toThrow();
  });

  it('before the renderer exists (or after it is gone) a pick is refused, never thrown', () => {
    const hooks = previewHooks('?preview=1', 'overlay', () => null);
    expect(hooks.playClip!('tail_flick')).toBe(false);
    expect(() => hooks.setPreviewHour!(5)).not.toThrow();
  });

  // Slice C (the fly op's frozen contract): the preview carries flyTo(x, height); it reaches this page's renderer only,
  // and answers in the renderer's own `preview fly` line (so the hook returns nothing).
  it('flyTo reaches only this page’s renderer, with the two numbers; the desktop presenter has none', () => {
    const mine = stage();
    const hooks = previewHooks('?preview=1', 'overlay', () => mine);
    expect(hooks.flyTo!(1.2, 0.8)).toBeUndefined();
    expect(mine.flyTo).toHaveBeenCalledWith(1.2, 0.8);
    expect(previewHooks('?stage=desktop', 'overlay', () => mine).flyTo).toBeUndefined();
  });

  // The studio camera (the studio camera's engine contract): the preview carries cameraMove and cameraReset; they
  // reach this page's renderer only and answer nothing (session only, never a broadcast); the live overlay has neither.
  it('cameraMove and cameraReset reach only this page’s renderer; the desktop presenter and the Studio canvas have neither', () => {
    const mine = stage();
    const hooks = previewHooks('?preview=1', 'overlay', () => mine);
    expect(hooks.cameraMove!({ orbit: [0.1, -0.2], pan: [5, 6], dolly: 1.1 })).toBeUndefined();
    expect(mine.cameraMove).toHaveBeenCalledWith({ orbit: [0.1, -0.2], pan: [5, 6], dolly: 1.1 });
    expect(hooks.cameraReset!()).toBeUndefined();
    expect(mine.cameraReset).toHaveBeenCalledTimes(1);
    for (const live of [previewHooks('?stage=desktop', 'overlay', () => mine), previewHooks('?preview=1', 'studio', () => mine)]) {
      expect(live.cameraMove).toBeUndefined();
      expect(live.cameraReset).toBeUndefined();
    }
  });
});

// R1, the engine state readout (the wave map's frozen contract): the preview page hears what the engine is doing, on
// change and at most 4 times a second; the live OBS source never builds it.
describe('R1: onEngineState', () => {
  const state = (over: Partial<EngineState> = {}): EngineState => ({
    energy: 'calm', clip: 'stand_idle', idlePhase: null,
    reactions: { playing: null, pending: [], cooldownLeft: { follow: 0 }, dropped: 0, expired: 0 },
    lastManeuver: null, ...over,
  });
  /** A hub on a hand clock with hand timers. */
  const rig = () => {
    let now = 1000;
    const timers: Array<{ at: number; fn: () => void } | null> = [];
    const hub = new EngineStateHub(() => now, (fn, ms) => timers.push({ at: now + ms, fn }) - 1, (id) => { timers[id as number] = null; });
    const advance = (ms: number) => {
      const end = now + ms;
      for (;;) {
        const due = timers.map((t, i) => [t, i] as const).filter(([t]) => t && t.at <= end).sort((a, b) => a[0]!.at - b[0]!.at)[0];
        if (!due) break;
        timers[due[1]] = null; now = due[0]!.at; due[0]!.fn();
      }
      now = end;
    };
    return { hub, advance };
  };

  it('exists on the preview only: the live overlay and the Studio canvas have none', () => {
    expect(previewHooks('?persona=d3', 'overlay', () => stage()).onEngineState).toBeUndefined();
    expect(previewHooks('?persona=d3&preview=1', 'studio', () => stage()).onEngineState).toBeUndefined();
    const engine = new EngineStateHub();
    const hooks = previewHooks('?persona=d3&preview=1', 'overlay', () => stage(), new ReadoutHub(), engine);
    const got: EngineState[] = [];
    const off = hooks.onEngineState!((s) => got.push(s));
    expect(engine.listening).toBe(true);
    engine.offer(state());
    expect(got).toEqual([state()]);
    off();
    expect(engine.listening).toBe(false);
  });

  it('emits on change only: the same state offered every frame is sent once', () => {
    const { hub, advance } = rig();
    const got: EngineState[] = [];
    hub.on((s) => got.push(s));
    for (let i = 0; i < 120; i++) { hub.offer(state()); advance(1000 / 60); }
    expect(got).toHaveLength(1);
  });

  it('at most 4 a second, and the latest state always arrives (a trailing send, even if no frame follows)', () => {
    const { hub, advance } = rig();
    const got: EngineState[] = [];
    hub.on((s) => got.push(s));
    for (let i = 0; i < 60; i++) { hub.offer(state({ clip: `clip_${i}` })); advance(1000 / 60); }
    expect(got.length).toBeLessThanOrEqual(5); // 4 a second: t 0, 250, 500, 750 and 1000 ms
    expect(got.length).toBeGreaterThanOrEqual(4);
    advance(300); // no more frames: the last change still comes
    expect(got.at(-1)!.clip).toBe('clip_59');
  });

  it('a change that reverts inside the window is not sent; a late subscriber hears the last state at once', () => {
    const { hub, advance } = rig();
    const got: EngineState[] = [];
    hub.on((s) => got.push(s));
    hub.offer(state());
    advance(50); hub.offer(state({ clip: 'walk_forward' }));
    advance(50); hub.offer(state());
    advance(500);
    expect(got).toHaveLength(1);
    const late: EngineState[] = [];
    hub.on((s) => late.push(s));
    expect(late).toEqual([state()]);
  });

  it('a cooldown counting down is a change once per whole second, not every frame', () => {
    const { hub, advance } = rig();
    const got: EngineState[] = [];
    hub.on((s) => got.push(s));
    for (let i = 0; i <= 60; i++) { hub.offer(state({ reactions: { playing: null, pending: [], cooldownLeft: { follow: 2 - i / 60 }, dropped: 0, expired: 0 } })); advance(1000 / 60); }
    advance(300);
    expect(got.length).toBeLessThanOrEqual(3);
    expect(got.at(-1)!.reactions.cooldownLeft.follow).toBe(1); // the exact value sent: finite seconds
  });

  it('a hub with nobody listening is not listening (the renderer then builds no state)', () => {
    expect(new EngineStateHub().listening).toBe(false);
  });
});

// L1, the load emitter (the loading overlay card's frozen contract): the preview page reports the model, the animations
// and the stage as they load; a late subscriber hears the latest per stage at once; each stage is done at most once.
describe('L1: onLoadProgress', () => {
  it('exists on the preview only (the OBS source and the Studio canvas never build it); can.load lights up', () => {
    expect(previewHooks('?persona=d3', 'overlay', () => stage()).onLoadProgress).toBeUndefined();
    expect(previewHooks('?persona=d3&preview=1', 'studio', () => stage()).onLoadProgress).toBeUndefined();
    const hooks = previewHooks('?persona=d3&preview=1', 'overlay', () => stage());
    expect(previewCan(hooks).load).toBe(true);
    expect(previewCan(hooks).state).toBe(true); // R1's engine readout lights up on the same page
  });

  it('reaches subscribers through the page hook, and stops on unsubscribe', () => {
    const loads = new LoadHub();
    const hooks = previewHooks('?persona=d3&preview=1', 'overlay', () => stage(), new ReadoutHub(), new EngineStateHub(), loads);
    const got: PreviewLoadReport[] = [];
    const off = hooks.onLoadProgress!((r) => got.push(r));
    loads.emit({ stage: 'model', state: 'progress', loaded: 10, total: 100, unit: 'bytes' });
    off();
    loads.emit({ stage: 'model', state: 'progress', loaded: 50, total: 100, unit: 'bytes' });
    expect(got).toEqual([{ stage: 'model', state: 'progress', loaded: 10, total: 100, unit: 'bytes' }]);
  });

  it('a late subscriber gets the latest report per stage at once, in the pipeline order', () => {
    const loads = new LoadHub();
    loads.emit({ stage: 'animations', state: 'progress', loaded: 3, total: 56, unit: 'clips' });
    loads.emit({ stage: 'model', state: 'progress', loaded: 10, unit: 'bytes' });
    loads.emit({ stage: 'model', state: 'done' });
    const got: PreviewLoadReport[] = [];
    loads.on((r) => got.push(r));
    expect(got).toEqual([{ stage: 'model', state: 'done' }, { stage: 'animations', state: 'progress', loaded: 3, total: 56, unit: 'clips' }]);
  });

  it('each stage is done (or failed) at most once: later reports for it are dropped', () => {
    const loads = new LoadHub();
    const got: PreviewLoadReport[] = [];
    loads.on((r) => got.push(r));
    loads.emit({ stage: 'stage', state: 'done' });
    loads.emit({ stage: 'stage', state: 'done' });
    loads.emit({ stage: 'stage', state: 'progress' });
    loads.emit({ stage: 'model', state: 'failed', error: 'HTTP 404' });
    loads.emit({ stage: 'model', state: 'done' });
    expect(got).toEqual([{ stage: 'stage', state: 'done' }, { stage: 'model', state: 'failed', error: 'HTTP 404' }]);
  });

  it('counts are finite and at least 0: a bad count is left out, never sent', () => {
    const { loads, advance } = loadRig();
    const got: PreviewLoadReport[] = [];
    loads.on((r) => got.push(r));
    loads.emit({ stage: 'model', state: 'progress', loaded: 5, total: Number.POSITIVE_INFINITY, unit: 'bytes' });
    advance(LOAD_PROGRESS_MIN_MS);
    loads.emit({ stage: 'model', state: 'progress', loaded: -1, total: 0, unit: 'bytes' });
    expect(got).toEqual([{ stage: 'model', state: 'progress', loaded: 5, unit: 'bytes' }, { stage: 'model', state: 'progress', total: 0, unit: 'bytes' }]);
  });

  // The follow-up (ruling, 2026-11-02): the app measured 1,007 `load` messages in one preview load, a progress
  // per chunk. Progress is throttled per stage as R1 is; done and failed pass at once and are never dropped.
  it('a burst of 1,000 progress reports over a second: at most 4 a second, and the last count is delivered', () => {
    const { loads, advance } = loadRig();
    const got: PreviewLoadReport[] = [];
    loads.on((r) => got.push(r));
    for (let i = 1; i <= 1000; i++) { loads.emit({ stage: 'model', state: 'progress', loaded: i * 1000, total: 1_000_000, unit: 'bytes' }); advance(1); }
    expect(got.length).toBeLessThanOrEqual(5); // t 0, 250, 500, 750 and the trailing one at 1000 ms
    advance(LOAD_PROGRESS_MIN_MS); // no more reports: the latest still comes
    expect(got.at(-1)).toEqual({ stage: 'model', state: 'progress', loaded: 1_000_000, total: 1_000_000, unit: 'bytes' });
    expect(got.length).toBeLessThanOrEqual(5);
  });

  it('done and failed pass at once (no wait, never dropped), and a pending progress for that stage is never sent after', () => {
    const { loads, advance } = loadRig();
    const got: PreviewLoadReport[] = [];
    loads.on((r) => got.push(r));
    loads.emit({ stage: 'model', state: 'progress', loaded: 1, unit: 'bytes' });
    loads.emit({ stage: 'model', state: 'progress', loaded: 2, unit: 'bytes' }); // inside the window: pending
    loads.emit({ stage: 'model', state: 'done' });
    loads.emit({ stage: 'stage', state: 'failed', error: 'HTTP 404' });
    advance(1000);
    expect(got).toEqual([{ stage: 'model', state: 'progress', loaded: 1, unit: 'bytes' }, { stage: 'model', state: 'done' }, { stage: 'stage', state: 'failed', error: 'HTTP 404' }]);
  });

  it('each stage has its own window: the animations\' first progress is not held by the model\'s', () => {
    const { loads } = loadRig();
    const got: PreviewLoadReport[] = [];
    loads.on((r) => got.push(r));
    loads.emit({ stage: 'model', state: 'progress', loaded: 1, unit: 'bytes' });
    loads.emit({ stage: 'animations', state: 'progress', loaded: 1, total: 56, unit: 'clips' });
    expect(got.map((r) => r.stage)).toEqual(['model', 'animations']);
  });
});

/** A load hub on a hand clock with hand timers (the R1 rig's way). */
function loadRig() {
  let now = 1000;
  const timers: Array<{ at: number; fn: () => void } | null> = [];
  const loads = new LoadHub(() => now, (fn, ms) => timers.push({ at: now + ms, fn }) - 1, (id) => { timers[id as number] = null; });
  const advance = (ms: number) => {
    const end = now + ms;
    for (;;) {
      const due = timers.map((t, i) => [t, i] as const).filter(([t]) => t && t.at <= end).sort((a, b) => a[0]!.at - b[0]!.at)[0];
      if (!due) break;
      timers[due[1]] = null; now = due[0]!.at; due[0]!.fn();
    }
    now = end;
  };
  return { loads, advance };
}

describe('L1: the animations stage, from the card and the model', () => {
  it('one progress per card clip the model holds, in card order, then done; a missing clip is a warning, not a failure', () => {
    const { reports, missing } = animationLoad(['stand_idle', 'walk_forward', 'fly_roll', 'sleep'], ['sleep', 'stand_idle', 'walk_forward', 'extra']);
    expect(reports).toEqual([
      { stage: 'animations', state: 'progress', loaded: 1, total: 4, unit: 'clips' },
      { stage: 'animations', state: 'progress', loaded: 2, total: 4, unit: 'clips' },
      { stage: 'animations', state: 'progress', loaded: 3, total: 4, unit: 'clips' },
      { stage: 'animations', state: 'done', loaded: 3, total: 4, unit: 'clips' },
    ]);
    expect(missing).toEqual(['fly_roll']);
  });
  it('a card with no clip rows is done at once with 0 of 0', () => {
    expect(animationLoad([], ['a']).reports).toEqual([{ stage: 'animations', state: 'done', loaded: 0, total: 0, unit: 'clips' }]);
  });
});
