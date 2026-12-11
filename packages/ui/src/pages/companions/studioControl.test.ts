/** One dragon source in the studio: while an OBS source is live, every studio control goes to the daemon's relay (the
 *  OBS dragon), the readout and the reaction marks read the OBS dragon, and a voice audition stays the studio's own. */
import { describe, expect, it, vi } from 'vitest';
import { liveInObs, obsView, previewSpeaks, relayControls, studioControl } from './studioControl.ts';
import { NOTHING } from '../../lib/previewBridge.ts';
import type { PreviewBridge } from './usePreviewBridge.ts';

const preview = (): PreviewBridge => ({
  frame: { current: null }, can: { ...NOTHING, say: true, load: true }, onLoad: vi.fn(), play: vi.fn(), hour: vi.fn(), say: vi.fn(), showcase: vi.fn(),
  camera: vi.fn(), resetCamera: vi.fn(), shadow: vi.fn(), facecam: vi.fn(), dormant: vi.fn(), broadcastAudio: vi.fn(),
  readout: null, reaction: null, ready: true, loads: { model: { stage: 'model', state: 'done' } }, state: null, attempt: 0,
});
const r = (id: string, source: string) => ({ id, source, since: 0 });

describe('who is live', () => {
  it('live in OBS while an overlay renderer is connected; the preview and the presenter do not count', () => {
    expect(liveInObs([r('r1', 'preview')])).toBe(false);
    expect(liveInObs([r('r1', 'preview'), r('r2', 'presenter')])).toBe(false);
    expect(liveInObs([r('r1', 'preview'), r('r2', 'overlay')])).toBe(true);
  });
  // The header's count and its wording moved to the one connection state: liveConnections.test.ts.
});

describe('who speaks a broadcast reply (the spoken reply plays once)', () => {
  it('the preview speaks only while no OBS page is connected; the OBS dragon speaks otherwise', () => {
    expect(previewSpeaks([])).toBe(true);
    expect(previewSpeaks([r('r1', 'preview')])).toBe(true);
    expect(previewSpeaks([r('r1', 'preview'), r('r2', 'presenter'), r('r3', 'studio')])).toBe(true);
    expect(previewSpeaks([r('r1', 'preview'), r('r2', 'overlay')])).toBe(false);
  });
});

describe('the OBS dragon as the studio reads it', () => {
  it('the state, the reaction and the loads, read by the bridge’s own field rules', () => {
    const v = obsView({
      live: true, watching: true,
      state: { energy: 'calm', clip: 'stand_idle', idlePhase: null, reactions: { playing: null, pending: [], cooldownLeft: {}, dropped: 0, expired: 0 }, lastManeuver: null },
      reaction: { event: 'follow', variant: 'event_follow_peek', seq: 4 },
      loads: { model: { stage: 'model', state: 'done' }, stage: { stage: 'stage', state: 'nonsense' } },
    });
    expect(v.state?.clip).toBe('stand_idle');
    expect(v.reaction).toEqual({ event: 'follow', variant: 'event_follow_peek', seq: 4 });
    expect(v.loads).toEqual({ model: { stage: 'model', state: 'done' } });
  });

  it('nothing read, or a broken report, reads as nothing', () => {
    expect(obsView(null)).toEqual({ state: null, reaction: null, loads: {} });
    expect(obsView({ live: true, watching: true, state: { energy: 7 }, reaction: { event: 3 }, loads: {} })).toEqual({ state: null, reaction: null, loads: {} });
  });
});

describe('the studio’s controls', () => {
  it('with no OBS source the controls are the preview’s, unchanged', () => {
    const b = preview();
    const relay = vi.fn();
    const c = studioControl(b, false, obsView(null), relayControls(relay));
    c.play('wave');
    c.shadow(false);
    expect(b.play).toHaveBeenCalledWith('wave');
    expect(b.shadow).toHaveBeenCalledWith(false);
    expect(relay).not.toHaveBeenCalled();
    expect(c.can).toBe(b.can);
  });

  it('live in OBS, every control goes to the relay as one studio op, and none to the preview', () => {
    const b = preview();
    const relay = vi.fn();
    const c = studioControl(b, true, obsView(null), relayControls(relay));
    c.play('wave');
    c.hour(21);
    c.showcase(true);
    c.camera({ orbit: [0.1, 0] });
    c.resetCamera();
    c.shadow(false);
    c.facecam({ x: 1, y: 2, w: 300, h: 200 }, { w: 1920, h: 1080 });
    expect(relay.mock.calls.map((x) => x[0])).toEqual([
      { op: 'play', clip: 'wave' }, { op: 'hour', hour: 21 }, { op: 'showcase', on: true }, { op: 'camera', orbit: [0.1, 0] },
      { op: 'cameraReset' }, { op: 'shadow', on: false }, { op: 'facecamRect', rect: { x: 1, y: 2, w: 300, h: 200 }, canvasPx: { w: 1920, h: 1080 } },
    ]);
    for (const f of [b.play, b.hour, b.showcase, b.camera, b.resetCamera, b.shadow, b.facecam]) expect(f).not.toHaveBeenCalled();
  });

  it('live in OBS, a voice audition stays the studio’s own (never on stream)', () => {
    const b = preview();
    const relay = vi.fn();
    const c = studioControl(b, true, obsView(null), relayControls(relay));
    c.say('hello', { voice: 'azelma' });
    expect(b.say).toHaveBeenCalledWith('hello', { voice: 'azelma' });
    expect(relay).not.toHaveBeenCalled();
    expect(c.can.say).toBe(true);
  });

  it('live in OBS, the controls can act, and the readout, the reaction marks and the loads are the OBS dragon’s', () => {
    const obs = obsView({ live: true, watching: true, state: null, reaction: { event: 'raid', variant: 'event_raid_hype', seq: 2 }, loads: { stage: { stage: 'stage', state: 'done' } } });
    const c = studioControl(preview(), true, obs, relayControls(vi.fn()));
    expect([c.can.play, c.can.hour, c.can.showcase, c.can.camera, c.can.shadow, c.can.facecam, c.can.state]).toEqual([true, true, true, true, true, true, true]);
    expect(c.reaction).toEqual({ event: 'raid', variant: 'event_raid_hype', seq: 2 });
    expect(c.loads).toEqual({ model: { stage: 'model', state: 'done' }, stage: { stage: 'stage', state: 'done' } });
    expect(c.ready).toBe(true);
  });
});
