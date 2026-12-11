// L1, the load emitter (the loading overlay card's frozen contract), on the renderer: the companion's model and its
// animations as they are built, and the stage on the first frame drawn with the companion and the world. Run with
// stand-in renderers (the renderer suites' way); D3's real clip coverage beside them.
import { describe, it, expect, vi } from 'vitest';
import { AvatarRenderer } from './renderer.ts';
import type { PreviewLoadReport } from '../../lib/previewBridge.ts';

type Private = {
  reportCompanionLoad(companion: unknown, clips: Array<{ name: string }>): void;
  reportStageLoad(): void;
  pollModelLoad(): void;
  reportLoad(r: PreviewLoadReport): void;
};
const proto = AvatarRenderer.prototype as unknown as Private;

function stand(extra: Record<string, unknown> = {}) {
  const got: PreviewLoadReport[] = [];
  const s = { loadSink: (r: PreviewLoadReport) => got.push(r), log: vi.fn(), reportLoad: proto.reportLoad, stageLoadReported: false, placedProps: new Map(), ...extra };
  return { s, got };
}

describe('the model and the animations', () => {
  it('the model is done, then one progress per card clip the model holds, then done; a missing clip is a warning', () => {
    const { s, got } = stand();
    const companion = { data: { id: 'd3', owns: { stand_idle: [], walk_forward: [], fly_roll: ['head'] } } };
    proto.reportCompanionLoad.call(s, companion, [{ name: 'stand_idle' }, { name: 'walk_forward' }]);
    expect(got).toEqual([
      { stage: 'model', state: 'done' },
      { stage: 'animations', state: 'progress', loaded: 1, total: 3, unit: 'clips' },
      { stage: 'animations', state: 'progress', loaded: 2, total: 3, unit: 'clips' },
      { stage: 'animations', state: 'done', loaded: 2, total: 3, unit: 'clips' },
    ]);
    expect(s.log).toHaveBeenCalledWith('warn', expect.stringContaining('fly_roll'));
  });
  it('the model waits for the blink atlases: done on the first update after they settle (loaded or failed), once', () => {
    const { s, got } = stand({ modelLoadPending: null });
    const blink = { settled: false };
    const companion = { data: { id: 'd3', owns: { stand_idle: [] } }, blinkLayer: blink };
    proto.reportCompanionLoad.call(s, companion, [{ name: 'stand_idle' }]);
    expect(got.some((r) => r.stage === 'model')).toBe(false); // the animations report as they are built; the model waits
    expect(got.at(-1)).toEqual({ stage: 'animations', state: 'done', loaded: 1, total: 1, unit: 'clips' });
    proto.pollModelLoad.call(s);
    expect(got.some((r) => r.stage === 'model')).toBe(false);
    blink.settled = true;
    proto.pollModelLoad.call(s);
    proto.pollModelLoad.call(s);
    expect(got.filter((r) => r.stage === 'model')).toEqual([{ stage: 'model', state: 'done' }]);
  });
  it('a companion with no blink (no material for it) is done at once', () => {
    const { s, got } = stand({ modelLoadPending: null });
    proto.reportCompanionLoad.call(s, { data: { id: 'x', owns: {} }, blinkLayer: null }, []);
    expect(got[0]).toEqual({ stage: 'model', state: 'done' });
  });
  it('no actor (a refused or missing card): the model is done and the animations failed, with why', () => {
    const { s, got } = stand();
    proto.reportCompanionLoad.call(s, null, [{ name: 'stand_idle' }]);
    expect(got).toEqual([{ stage: 'model', state: 'done' }, { stage: 'animations', state: 'failed', error: 'the creature card was refused or did not load' }]);
  });
  it('with no sink (the OBS source) nothing is reported and nothing is computed', () => {
    const { s } = stand({ loadSink: null });
    expect(() => proto.reportCompanionLoad.call(s, { data: null }, [])).not.toThrow();
  });
});

describe('the stage', () => {
  it('waits for the companion and for a world still loading; done once on the next drawn frame after', () => {
    const host = { companion: null as unknown, worldLoad: { state: 'loading' } as { state: string; error?: string } };
    const { s, got } = stand({ stageHost: host });
    proto.reportStageLoad.call(s);
    host.companion = {};
    proto.reportStageLoad.call(s);
    expect(got).toEqual([]);
    host.worldLoad = { state: 'ready' };
    proto.reportStageLoad.call(s);
    expect(got).toEqual([{ stage: 'stage', state: 'done' }]);
    expect(s.stageLoadReported).toBe(true);
  });
  it('a world without geometry (none) is no wait', () => {
    const { s, got } = stand({ stageHost: { companion: {}, worldLoad: { state: 'none' } } });
    proto.reportStageLoad.call(s);
    expect(got).toEqual([{ stage: 'stage', state: 'done' }]);
  });
  it('a world that cannot load: the stage failed, with the loader\'s reason', () => {
    const { s, got } = stand({ stageHost: { companion: null, worldLoad: { state: 'failed', error: 'HTTP 404' } } });
    proto.reportStageLoad.call(s);
    expect(got).toEqual([{ stage: 'stage', state: 'failed', error: 'HTTP 404' }]);
  });
});
