/** The overlay as the studio's preview: it acts only through the stage's local hooks, and says which ones exist. */
import { afterEach, describe, expect, it, vi } from 'vitest';

// Run the hook's effect at once (the page's only React use here), so useOverlayPreview is exercised without a renderer.
vi.mock('react', async (original) => ({ ...(await original<typeof import('react')>()), useEffect: (effect: () => unknown) => { effect(); } }));

import { actOnPreview, forwardEngineState, forwardLoad, forwardReactions, forwardReadouts, previewCan, useOverlayPreview } from './overlayPreview.ts';
import type { PreviewEngineState } from '../lib/previewBridge.ts';

describe('tracked local audition receiver', () => {
  afterEach(() => vi.unstubAllGlobals());
  function fixture(previewSay: NonNullable<Parameters<typeof useOverlayPreview>[0]['previewSay']>) {
    const parent = { postMessage: vi.fn() };
    let receive!: (event: any) => void;
    vi.stubGlobal('window', { parent, addEventListener: (_: string, fn: any) => { receive = fn; }, removeEventListener() {} });
    useOverlayPreview({ previewSay }, true);
    const session = parent.postMessage.mock.calls[0]![0].auditionSession;
    const send = (data: object, source: unknown = parent, origin = 'https://studio.invalid') => receive({ source, origin, data: { channel: PREVIEW_CHANNEL, ...data } });
    send({ op: 'hello' });
    return { parent, send, session, done: () => parent.postMessage.mock.calls.filter(call => call[0].op === 'auditionSettled') };
  }
  it('acknowledges actual promise settlement with the request identity and selected voice', async () => {
    let finish!: () => void;
    const speak = vi.fn(() => new Promise<void>(resolve => { finish = resolve; })); const f = fixture(speak);
    f.send({ op: 'audition', session: f.session, request: 1, text: 'sample', voice: { voice: 'marius' } });
    expect(speak).toHaveBeenCalledWith('sample', { voice: 'marius' }); expect(f.done()).toHaveLength(0);
    finish(); await Promise.resolve(); await Promise.resolve();
    expect(f.done()).toEqual([[{ channel: PREVIEW_CHANNEL, op: 'auditionSettled', session: f.session, request: 1, outcome: 'settled' }, 'https://studio.invalid']]);
  });
  it('ignores wrong source/origin/session, duplicates, old requests and legacy say without replay', async () => {
    const speak = vi.fn(async () => {}); const f = fixture(speak);
    const message = { op: 'audition', session: f.session, request: 2, text: 'sample', voice: {} };
    f.send(message, {}); f.send(message, undefined, 'https://evil.invalid');
    f.send({ ...message, session: 'old-session' }); f.send({ op: 'say', text: 'untracked', voice: {} });
    expect(speak).not.toHaveBeenCalled(); f.send(message); f.send(message); f.send({ ...message, request: 1 });
    await Promise.resolve(); expect(speak).toHaveBeenCalledTimes(1); expect(f.done()).toHaveLength(1);
  });
  it.each(['rejection', 'throw', 'void'] as const)('distinguishes real rejected lifetime from %s uncertainty', async outcome => {
    const f = fixture(() => { if (outcome === 'throw') throw new Error('unknown'); if (outcome === 'void') return; return Promise.reject(new Error('cancelled')); });
    f.send({ op: 'audition', session: f.session, request: 1, text: 'sample', voice: {} });
    await Promise.resolve(); await Promise.resolve();
    expect(f.done()[0]![0].outcome).toBe(outcome === 'rejection' ? 'settled' : 'uncertain');
  });
});
import { PREVIEW_CHANNEL, type PreviewLoadReport, type PreviewReaction } from '../lib/previewBridge.ts';

describe('previewCan', () => {
  it('today the stage can say a sample; play and the hour wait on the engine hooks', () => {
    expect(previewCan({ previewSay: () => undefined, setBroadcastAudio: () => undefined })).toEqual({ play: false, hour: false, say: true, showcase: false, spot: false, fly: false, camera: false, load: false, state: false, shadow: false, facecam: false });
  });

  it('a stage that offers playClip and setPreviewHour lights those up', () => {
    expect(previewCan({ playClip: () => true, setPreviewHour: () => undefined })).toEqual({ play: true, hour: true, say: false, showcase: false, spot: false, fly: false, camera: false, load: false, state: false, shadow: false, facecam: false });
    expect(previewCan({ showcase: () => true, onReadout: () => () => undefined }).showcase).toBe(true);
  });
});

describe('actOnPreview', () => {
  it('plays and sets the hour locally, but refuses untracked legacy speech', () => {
    const stage = { playClip: vi.fn(), setPreviewHour: vi.fn(), previewSay: vi.fn() };
    actOnPreview(stage, { channel: PREVIEW_CHANNEL, op: 'play', clip: 'tail_flick' });
    actOnPreview(stage, { channel: PREVIEW_CHANNEL, op: 'hour', hour: 22 });
    actOnPreview(stage, { channel: PREVIEW_CHANNEL, op: 'say', text: 'hi', voice: { provider: 'local', voice: 'af_heart', rate: 1.5 } });
    expect(stage.playClip).toHaveBeenCalledWith('tail_flick');
    expect(stage.setPreviewHour).toHaveBeenCalledWith(22);
    expect(stage.previewSay).not.toHaveBeenCalled();
  });

  it('turns the showcase on and off through its hook', () => {
    const stage = { showcase: vi.fn(() => true) };
    actOnPreview(stage, { channel: PREVIEW_CHANNEL, op: 'showcase', on: true });
    actOnPreview(stage, { channel: PREVIEW_CHANNEL, op: 'showcase', on: false });
    expect(stage.showcase.mock.calls).toEqual([[true], [false]]);
  });

  it('forwards each readout to the studio as a readout message, and stops when asked', () => {
    let emit: (r: unknown) => void = () => undefined;
    const off = vi.fn();
    const posted: unknown[] = [];
    const stop = forwardReadouts({ onReadout: (cb) => { emit = cb as never; return off; } }, (m) => posted.push(m));
    emit({ running: true, fps: 30, behavioursPerMinute: 18, workMsPerSecond: 12 });
    expect(posted).toEqual([{ channel: PREVIEW_CHANNEL, op: 'readout', running: true, fps: 30, behavioursPerMinute: 18, workMsPerSecond: 12 }]);
    stop();
    expect(off).toHaveBeenCalled();
    expect(forwardReadouts({}, () => undefined)).toBeTypeOf('function');
  });

  it('forwards each load report to the studio, says it can report, and stops when asked', () => {
    let emit: (r: PreviewLoadReport) => void = () => undefined;
    const off = vi.fn();
    const posted: unknown[] = [];
    const stage = { onLoadProgress: (cb: (r: PreviewLoadReport) => void) => { emit = cb; return off; } };
    expect(previewCan(stage).load).toBe(true);
    const stop = forwardLoad(stage, (m) => posted.push(m));
    emit({ stage: 'model', state: 'progress', loaded: 10, total: 20, unit: 'bytes' });
    emit({ stage: 'model', state: 'done' });
    expect(posted).toEqual([
      { channel: PREVIEW_CHANNEL, op: 'load', stage: 'model', state: 'progress', loaded: 10, total: 20, unit: 'bytes' },
      { channel: PREVIEW_CHANNEL, op: 'load', stage: 'model', state: 'done' },
    ]);
    stop();
    expect(off).toHaveBeenCalled();
    expect(forwardLoad({}, () => undefined)).toBeTypeOf('function');
  });

  it('R1: forwards each engine state to the studio as a state message, says it can report, and stops when asked', () => {
    let emit: (s: PreviewEngineState) => void = () => undefined;
    const off = vi.fn();
    const posted: unknown[] = [];
    const stage = { onEngineState: (cb: (s: PreviewEngineState) => void) => { emit = cb; return off; } };
    expect(previewCan(stage).state).toBe(true);
    expect(previewCan({}).state).toBe(false);
    const stop = forwardEngineState(stage, (m) => posted.push(m));
    const state: PreviewEngineState = {
      energy: 'idle', clip: 'sleep_curl', idlePhase: 'sleep',
      reactions: { playing: null, pending: [], cooldownLeft: { follow: 2 }, dropped: 0, expired: 1 },
      lastManeuver: { clip: 'fly_roll', ok: false, reason: 'busy' },
    };
    emit(state);
    expect(posted).toEqual([{ channel: PREVIEW_CHANNEL, op: 'state', ...state }]);
    stop();
    expect(off).toHaveBeenCalled();
    expect(forwardEngineState({}, () => undefined)).toBeTypeOf('function');
  });

  it('forwards each reaction the stage plays to the studio (the event and its variant), and stops when asked', () => {
    let emit: (r: PreviewReaction) => void = () => undefined;
    const off = vi.fn();
    const posted: unknown[] = [];
    const stop = forwardReactions({ onReaction: (cb) => { emit = cb; return off; } }, (m) => posted.push(m));
    emit({ event: 'raid', variant: 'event_raid_greet_the_room' });
    expect(posted).toEqual([{ channel: PREVIEW_CHANNEL, op: 'reaction', event: 'raid', variant: 'event_raid_greet_the_room' }]);
    stop();
    expect(off).toHaveBeenCalled();
    expect(forwardReactions({}, () => undefined)).toBeTypeOf('function');
  });

  it('a message for a hook the stage lacks does nothing', () => {
    expect(() => actOnPreview({}, { channel: PREVIEW_CHANNEL, op: 'play', clip: 'tail_flick' })).not.toThrow();
    expect(() => actOnPreview({}, { channel: PREVIEW_CHANNEL, op: 'spot', spot: 'lookout', settle: 'perch' })).not.toThrow();
  });

  it('routes a spot op to goToSpot with its settle, and none when the studio gave none (C7)', () => {
    const stage = { goToSpot: vi.fn() };
    actOnPreview(stage, { channel: PREVIEW_CHANNEL, op: 'spot', spot: 'lookout', settle: 'perch' });
    actOnPreview(stage, { channel: PREVIEW_CHANNEL, op: 'spot', spot: 'peek', settle: 'edge_sit' });
    actOnPreview(stage, { channel: PREVIEW_CHANNEL, op: 'spot', spot: 'nap' });
    expect(stage.goToSpot.mock.calls).toEqual([['lookout', 'perch'], ['peek', 'edge_sit'], ['nap', undefined]]);
  });

  it('can.spot lights up only for a stage with goToSpot', () => {
    expect(previewCan({ goToSpot: () => undefined }).spot).toBe(true);
    expect(previewCan({}).spot).toBe(false);
  });

  it('routes a fly op to flyTo with its two numbers, and does nothing on a stage without it', () => {
    const stage = { flyTo: vi.fn() };
    actOnPreview(stage, { channel: PREVIEW_CHANNEL, op: 'fly', x: -3, height: 2.5 });
    actOnPreview(stage, { channel: PREVIEW_CHANNEL, op: 'fly', x: 4, height: 0 });
    expect(stage.flyTo.mock.calls).toEqual([[-3, 2.5], [4, 0]]);
    expect(() => actOnPreview({}, { channel: PREVIEW_CHANNEL, op: 'fly', x: 1, height: 1 })).not.toThrow();
  });

  it('passes an optional depth z through to flyTo, and calls it with two numbers when z is absent', () => {
    const stage = { flyTo: vi.fn() };
    actOnPreview(stage, { channel: PREVIEW_CHANNEL, op: 'fly', x: -3, height: 2.5, z: 6 });
    actOnPreview(stage, { channel: PREVIEW_CHANNEL, op: 'fly', x: 1, height: 0, z: 0 });
    actOnPreview(stage, { channel: PREVIEW_CHANNEL, op: 'fly', x: 4, height: 1 });
    expect(stage.flyTo.mock.calls).toEqual([[-3, 2.5, 6], [1, 0, 0], [4, 1]]);
    expect(stage.flyTo.mock.calls[2]).toHaveLength(2);
  });

  it('can.fly follows the flyTo hook', () => {
    expect(previewCan({ flyTo: () => undefined }).fly).toBe(true);
    expect(previewCan({ goToSpot: () => undefined }).fly).toBe(false);
    expect(previewCan({}).fly).toBe(false);
  });
});

describe('useOverlayPreview carries flyTo through to the page', () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  it('answers ready with can.fly and flies on a fly message from the studio', () => {
    const parent = { postMessage: vi.fn() };
    let onMessage: (e: { source: unknown; data: unknown }) => void = () => undefined;
    vi.stubGlobal('window', {
      parent,
      addEventListener: (type: string, fn: typeof onMessage) => { if (type === 'message') onMessage = fn; },
      removeEventListener: () => undefined,
    });
    const flyTo = vi.fn();
    useOverlayPreview({ flyTo }, true);
    expect(parent.postMessage).toHaveBeenCalledWith(expect.objectContaining({ op: 'ready', can: expect.objectContaining({ fly: true }) }), '*');
    onMessage({ source: parent, data: { channel: PREVIEW_CHANNEL, op: 'fly', x: 1.5, height: 3 } });
    onMessage({ source: parent, data: { channel: PREVIEW_CHANNEL, op: 'fly', x: 1.5, height: -1 } });
    onMessage({ source: {}, data: { channel: PREVIEW_CHANNEL, op: 'fly', x: 9, height: 9 } });
    expect(flyTo.mock.calls).toEqual([[1.5, 3]]);
  });

  it('flies through depth on a fly with z, and ignores a fly whose z is bad', () => {
    const parent = { postMessage: vi.fn() };
    let onMessage: (e: { source: unknown; data: unknown }) => void = () => undefined;
    vi.stubGlobal('window', {
      parent,
      addEventListener: (type: string, fn: typeof onMessage) => { if (type === 'message') onMessage = fn; },
      removeEventListener: () => undefined,
    });
    const flyTo = vi.fn();
    useOverlayPreview({ flyTo }, true);
    onMessage({ source: parent, data: { channel: PREVIEW_CHANNEL, op: 'fly', x: 1.5, height: 3, z: -2 } });
    for (const z of [Number.NaN, Number.POSITIVE_INFINITY, 'far', null]) onMessage({ source: parent, data: { channel: PREVIEW_CHANNEL, op: 'fly', x: 1, height: 1, z } });
    onMessage({ source: parent, data: { channel: PREVIEW_CHANNEL, op: 'fly', x: 0, height: 2 } });
    expect(flyTo.mock.calls).toEqual([[1.5, 3, -2], [0, 2]]);
  });
});

describe('the camera ops reach only the stage-local camera hooks', () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  it('routes a move to cameraMove with only the parts it carries, and a reset to cameraReset', () => {
    const stage = { cameraMove: vi.fn(), cameraReset: vi.fn() };
    actOnPreview(stage, { channel: PREVIEW_CHANNEL, op: 'camera', orbit: [0.1, -0.2] });
    actOnPreview(stage, { channel: PREVIEW_CHANNEL, op: 'camera', pan: [4, 5], dolly: 1.1 });
    actOnPreview(stage, { channel: PREVIEW_CHANNEL, op: 'cameraReset' });
    expect(stage.cameraMove.mock.calls).toEqual([[{ orbit: [0.1, -0.2] }], [{ pan: [4, 5], dolly: 1.1 }]]);
    expect(stage.cameraReset).toHaveBeenCalledTimes(1);
    expect(() => actOnPreview({}, { channel: PREVIEW_CHANNEL, op: 'camera', dolly: 2 })).not.toThrow();
    expect(() => actOnPreview({}, { channel: PREVIEW_CHANNEL, op: 'cameraReset' })).not.toThrow();
  });

  it('can.camera needs both the move and the reset', () => {
    expect(previewCan({ cameraMove: () => undefined, cameraReset: () => undefined }).camera).toBe(true);
    expect(previewCan({ cameraMove: () => undefined }).camera).toBe(false);
    expect(previewCan({ cameraReset: () => undefined }).camera).toBe(false);
  });

  it('the page answers can.camera and moves the camera on a well-formed message from its parent only', () => {
    const parent = { postMessage: vi.fn() };
    let onMessage: (e: { source: unknown; data: unknown }) => void = () => undefined;
    vi.stubGlobal('window', {
      parent,
      addEventListener: (type: string, fn: typeof onMessage) => { if (type === 'message') onMessage = fn; },
      removeEventListener: () => undefined,
    });
    const cameraMove = vi.fn();
    const cameraReset = vi.fn();
    useOverlayPreview({ cameraMove, cameraReset }, true);
    expect(parent.postMessage).toHaveBeenCalledWith(expect.objectContaining({ op: 'ready', can: expect.objectContaining({ camera: true }) }), '*');
    onMessage({ source: parent, data: { channel: PREVIEW_CHANNEL, op: 'camera', orbit: [0.5, 0] } });
    onMessage({ source: parent, data: { channel: PREVIEW_CHANNEL, op: 'camera', dolly: 0 } });
    onMessage({ source: {}, data: { channel: PREVIEW_CHANNEL, op: 'camera', orbit: [1, 1] } });
    onMessage({ source: parent, data: { channel: PREVIEW_CHANNEL, op: 'cameraReset' } });
    expect(cameraMove.mock.calls).toEqual([[{ orbit: [0.5, 0] }]]);
    expect(cameraReset).toHaveBeenCalledTimes(1);
  });
});

describe('the stage shadow', () => {
  it('can.shadow follows the stage hook, and a shadow op reaches setStageShadow only', () => {
    expect(previewCan({}).shadow).toBe(false);
    const stage = { setStageShadow: vi.fn() };
    expect(previewCan(stage).shadow).toBe(true);
    actOnPreview(stage, { channel: PREVIEW_CHANNEL, op: 'shadow', on: false });
    actOnPreview(stage, { channel: PREVIEW_CHANNEL, op: 'shadow', on: true });
    expect(stage.setStageShadow.mock.calls).toEqual([[false], [true]]);
    expect(() => actOnPreview({}, { channel: PREVIEW_CHANNEL, op: 'shadow', on: false })).not.toThrow();
  });

  it('the page carries setStageShadow through to the studio messages', () => {
    const parent = { postMessage: vi.fn() };
    let onMessage: (e: { source: unknown; data: unknown }) => void = () => undefined;
    vi.stubGlobal('window', {
      parent,
      addEventListener: (type: string, fn: typeof onMessage) => { if (type === 'message') onMessage = fn; },
      removeEventListener: () => undefined,
    });
    const setStageShadow = vi.fn();
    useOverlayPreview({ setStageShadow }, true);
    expect(parent.postMessage).toHaveBeenCalledWith(expect.objectContaining({ op: 'ready', can: expect.objectContaining({ shadow: true }) }), '*');
    onMessage({ source: parent, data: { channel: PREVIEW_CHANNEL, op: 'shadow', on: false } });
    expect(setStageShadow).toHaveBeenCalledWith(false);
    vi.unstubAllGlobals();
  });
});

describe('the face-cam frame', () => {
  it('can.facecam follows the stage hook, and a facecamRect op reaches setFacecamRect with its canvas', () => {
    expect(previewCan({}).facecam).toBe(false);
    const stage = { setFacecamRect: vi.fn() };
    expect(previewCan(stage).facecam).toBe(true);
    const canvasPx = { w: 1920, h: 1080 };
    actOnPreview(stage, { channel: PREVIEW_CHANNEL, op: 'facecamRect', rect: { x: 1, y: 2, w: 300, h: 200 }, canvasPx });
    actOnPreview(stage, { channel: PREVIEW_CHANNEL, op: 'facecamRect', rect: null, canvasPx });
    expect(stage.setFacecamRect.mock.calls).toEqual([[{ x: 1, y: 2, w: 300, h: 200 }, canvasPx], [null, canvasPx]]);
  });
});

describe('dormant (one dragon source)', () => {
  it('the studio rests its own preview through setDormant, and wakes it', () => {
    const stage = { setDormant: vi.fn() };
    actOnPreview(stage, { channel: PREVIEW_CHANNEL, op: 'dormant', on: true });
    actOnPreview(stage, { channel: PREVIEW_CHANNEL, op: 'dormant', on: false });
    expect(stage.setDormant.mock.calls).toEqual([[true], [false]]);
  });
});

describe('broadcastAudio (the spoken reply plays once)', () => {
  it('the studio tells its preview whether to speak broadcast replies, through setBroadcastAudio', () => {
    const stage = { setBroadcastAudio: vi.fn() };
    actOnPreview(stage, { channel: PREVIEW_CHANNEL, op: 'broadcastAudio', on: true });
    actOnPreview(stage, { channel: PREVIEW_CHANNEL, op: 'broadcastAudio', on: false });
    expect(stage.setBroadcastAudio.mock.calls).toEqual([[true], [false]]);
  });
});
