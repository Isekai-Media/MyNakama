// LT1 on the renderer (the load timer card): the first frame with the companion on stage ends the load, a stage world's
// geometry is timed until it is in (or failed), and the first scene with props ends the page's wait for it. Run with
// stand-ins (the renderer suites' way): each private hook on a plain object.
import { describe, it, expect } from 'vitest';
import { AvatarRenderer } from './renderer.ts';
import { LoadTimer, type LoadStepMessage } from '../loadTimer.ts';

type Private = {
  timeFirstFrame(t0: number): void;
  pollWorldStep(): void;
  openWorldStep(): void;
  endSceneWait(items: unknown[]): void;
};
const proto = AvatarRenderer.prototype as unknown as Private;

function stand(extra: Record<string, unknown> = {}) {
  const sent: LoadStepMessage[] = [];
  const steps = new LoadTimer({ source: 'overlay', run: 'r', origin: 0, now: () => performance.now() });
  steps.setSink((m) => { sent.push(m); return true; });
  steps.begin('load.total', 0);
  const s = { steps, firstFrameTimed: false, worldStepOpen: false, placedProps: new Map(), stageHost: null, ...extra };
  return { s, sent };
}

describe('the first frame', () => {
  it('waits for the companion on stage; then its draw is frame.first and the load is over, once', () => {
    const host = { companion: null as unknown };
    const { s, sent } = stand({ stageHost: host });
    proto.timeFirstFrame.call(s, performance.now());
    expect(sent).toEqual([]);
    host.companion = {};
    proto.timeFirstFrame.call(s, performance.now());
    proto.timeFirstFrame.call(s, performance.now());
    expect(sent.map((m) => m.step)).toEqual(['frame.first', 'load.total']);
    expect(sent[1]!.startEpochMs).toBe(0); // the page origin
  });
  it('with no stage: a placed companion prop', () => {
    const a = stand({ placedProps: new Map([['d3', { companion: {} }]]) });
    proto.timeFirstFrame.call(a.s, performance.now());
    expect(a.sent.map((m) => m.step)).toEqual(['frame.first', 'load.total']);
  });
});

describe('the stage world', () => {
  it('a world with geometry is timed from the manifest until it is in; nothing while it loads', () => {
    const host = { worldLoad: { state: 'loading' } as { state: string } };
    const { s, sent } = stand({ stageHost: host });
    proto.openWorldStep.call(s);
    proto.pollWorldStep.call(s);
    expect(sent).toEqual([]);
    host.worldLoad = { state: 'ready' };
    proto.pollWorldStep.call(s);
    proto.pollWorldStep.call(s);
    expect(sent.map((m) => m.step)).toEqual(['world.load']);
    expect(s.worldStepOpen).toBe(false);
  });
  it('a world with no geometry to load is not a step', () => {
    const { s, sent } = stand({ stageHost: { worldLoad: { state: 'none' } } });
    proto.openWorldStep.call(s);
    proto.pollWorldStep.call(s);
    expect(sent).toEqual([]);
    expect(s.worldStepOpen).toBe(false);
  });
});

describe('the scene wait', () => {
  it('ends on the first scene that carries props (begun by the page at the socket open), not on an empty one', () => {
    const { s, sent } = stand();
    s.steps.begin('scene.wait');
    proto.endSceneWait.call(s, []);
    expect(sent).toEqual([]);
    proto.endSceneWait.call(s, [{ id: 'd3' }]);
    expect(sent.map((m) => m.step)).toEqual(['scene.wait']);
  });
});

describe('with no timer (a renderer built before LT1)', () => {
  it('every hook is a no-op', () => {
    const s = { steps: undefined, firstFrameTimed: false, worldStepOpen: false, placedProps: new Map(), stageHost: { companion: {}, worldLoad: { state: 'loading' } } };
    expect(() => { proto.timeFirstFrame.call(s, 0); proto.openWorldStep.call(s); proto.pollWorldStep.call(s); proto.endSceneWait.call(s, [{}]); }).not.toThrow();
    expect(s.worldStepOpen).toBe(false);
  });
});
