/** The studio's loading pipeline (2026-10-29: "load it in stages… once its done, it unlocks the studio"): the
 *  stages in order, each from its own real event, a failure named with what to retry, and the unlock condition. */
import { describe, expect, it } from 'vitest';
import { firstInteractionLine, loadPipeline, safeReason, type PipelineInput } from './loadPipeline.ts';
import { stagePreviewRuns } from './stagePreview.ts';
import { factsSnapshot } from '../../shell/moduleSnapshot.fixture.ts';
import type { ProfileSnapshotV2 } from '@nakama/contracts/modules';

/** The daemon's answer with the OBS overlay module running: live (the fixture has every module stopped). */
const onAir = (snap: ProfileSnapshotV2): ProfileSnapshotV2 => ({ ...snap, modules: snap.modules.map((m) => (m.id === 'obs-overlay' ? { ...m, state: 'running' } : m)) });

const input = (over: Partial<PipelineInput> = {}): PipelineInput => ({
  streamer: true,
  app: { done: false, error: null },
  preview: { ready: false, canLoad: false, loads: {} },
  ...over,
});
const status = (i: PipelineInput) => Object.fromEntries(loadPipeline(i).stages.map((s) => [s.id, s.status]));

describe('the stages', () => {
  it('are the app, the model, the animations and the stage, in that order, from the first paint', () => {
    const p = loadPipeline(input());
    expect(p.stages.map((s) => s.id)).toEqual(['app', 'model', 'animations', 'stage']);
    expect(p.stages.every((s) => s.label.length > 0)).toBe(true);
    expect(status(input())).toEqual({ app: 'loading', model: 'waiting', animations: 'waiting', stage: 'waiting' });
    expect(p.done).toBe(false);
  });

  it('a desk has no stage preview: the app is the whole pipeline', () => {
    expect(loadPipeline(input({ streamer: false })).stages.map((s) => s.id)).toEqual(['app']);
    expect(loadPipeline(input({ streamer: false, app: { done: true, error: null } })).done).toBe(true);
  });

  it('a set-up streamer off air: the OBS module is not running, so no preview stages; live, all four (fox-load round 2)', () => {
    const offAir = factsSnapshot({ streamerSetUp: true, streamingNow: false });
    const ids = (snap: ProfileSnapshotV2) => loadPipeline(input({ streamer: stagePreviewRuns(snap) })).stages.map((s) => s.id);
    expect(ids(offAir)).toEqual(['app']);
    expect(loadPipeline(input({ streamer: stagePreviewRuns(offAir), app: { done: true, error: null } })).done).toBe(true);
    expect(ids(onAir(factsSnapshot({ streamerSetUp: true, streamingNow: true })))).toEqual(['app', 'model', 'animations', 'stage']);
  });

  it('the first stage not yet complete is the one loading; a later one waits until it has a report', () => {
    const appDone = input({ app: { done: true, error: null }, preview: { ready: true, canLoad: true, loads: {} } });
    expect(status(appDone)).toEqual({ app: 'done', model: 'loading', animations: 'waiting', stage: 'waiting' });
    const modelDone = input({ app: { done: true, error: null }, preview: { ready: true, canLoad: true, loads: { model: { stage: 'model', state: 'done' } } } });
    expect(status(modelDone)).toEqual({ app: 'done', model: 'done', animations: 'loading', stage: 'waiting' });
  });

  it('a stage ticks on its own report even if an earlier one has not (truth, shown in order)', () => {
    const i = input({ app: { done: true, error: null }, preview: { ready: true, canLoad: true, loads: { animations: { stage: 'animations', state: 'done' } } } });
    expect(status(i)).toEqual({ app: 'done', model: 'loading', animations: 'done', stage: 'waiting' });
    expect(loadPipeline(i).done).toBe(false);
  });

  it('shows real progress: bytes for the model, clips counted for the animations', () => {
    const i = input({
      app: { done: true, error: null },
      preview: { ready: true, canLoad: true, loads: {
        model: { stage: 'model', state: 'progress', loaded: 12_400_000, total: 74_900_000, unit: 'bytes' },
        animations: { stage: 'animations', state: 'progress', loaded: 18, total: 42, unit: 'clips' },
      } },
    });
    const byId = Object.fromEntries(loadPipeline(i).stages.map((s) => [s.id, s]));
    expect(byId.model!.detail).toBe('11.8 of 71.4 MB');
    expect(byId.model!.fraction).toBeCloseTo(12.4 / 74.9, 3);
    expect(byId.animations!.status).toBe('loading');
    expect(byId.animations!.detail).toBe('18 of 42 clips');
    expect(loadPipeline(input({ app: { done: true, error: null }, preview: { ready: true, canLoad: true, loads: { model: { stage: 'model', state: 'progress', loaded: 2_097_152, unit: 'bytes' } } } })).stages[1]!.detail).toBe('2.0 MB');
  });
});

describe('failure', () => {
  it('names the failing stage and why, says what a retry reloads, and never unlocks', () => {
    const app = loadPipeline(input({ app: { done: false, error: 'could not read the companions' } }));
    expect(app.failed).toMatchObject({ id: 'app', status: 'failed', error: 'could not read the companions' });
    expect(app.retry).toBe('app');
    expect(app.done).toBe(false);
    const model = loadPipeline(input({ app: { done: true, error: null }, preview: { ready: true, canLoad: true, loads: { model: { stage: 'model', state: 'failed', error: 'prop.glb: 404' } } } }));
    expect(model.failed).toMatchObject({ id: 'model', error: 'prop.glb: 404' });
    expect(model.retry).toBe('preview');
    expect(model.done).toBe(false);
  });

  it('a failure without a reason still says it failed', () => {
    const p = loadPipeline(input({ app: { done: true, error: null }, preview: { ready: true, canLoad: true, loads: { stage: { stage: 'stage', state: 'failed' } } } }));
    expect(p.failed?.error).toMatch(/failed/i);
  });
});

describe('the unlock', () => {
  it('comes only when every stage is done (the stage stage is the first frame drawn: the preview is already playing)', () => {
    const loads = { model: { stage: 'model', state: 'done' }, animations: { stage: 'animations', state: 'done' } } as const;
    expect(loadPipeline(input({ app: { done: true, error: null }, preview: { ready: true, canLoad: true, loads } })).done).toBe(false);
    const all = { ...loads, stage: { stage: 'stage', state: 'done' } } as const;
    expect(loadPipeline(input({ app: { done: false, error: null }, preview: { ready: true, canLoad: true, loads: all } })).done).toBe(false);
    expect(loadPipeline(input({ app: { done: true, error: null }, preview: { ready: true, canLoad: true, loads: all } })).done).toBe(true);
  });

  it('an engine build that cannot report: once the preview says it is ready, its stages read "not reported" and the studio unlocks', () => {
    const before = loadPipeline(input({ app: { done: true, error: null } }));
    expect(before.done).toBe(false);
    const p = loadPipeline(input({ app: { done: true, error: null }, preview: { ready: true, canLoad: false, loads: {} } }));
    expect(p.stages.slice(1).map((s) => s.status)).toEqual(['unreported', 'unreported', 'unreported']);
    expect(p.done).toBe(true);
  });
});

describe('safeReason (what a failure may say on screen and in the log)', () => {
  it('keeps the plain words, and reduces a link or a path to its file name', () => {
    expect(safeReason('http://127.0.0.1:3737/avatar-assets/props/d3/prop.glb?token=abc123 returned 404')).toBe('prop.glb returned 404');
    expect(safeReason('C:\\Users\\someone\\.nakama\\library\\clips\\fly_roll.glb is missing')).toBe('fly_roll.glb is missing');
    expect(safeReason('/home/someone/.nakama/settings.json unreadable')).toBe('settings.json unreadable');
  });

  it('never repeats a secret: a token, key, password or bearer value is masked', () => {
    for (const raw of ['bad token=sk-live-123456', 'password: hunter2 rejected', 'Authorization: Bearer eyJhbGciOi.x.y', 'api_key=AKIA1234 denied']) {
      const out = safeReason(raw);
      expect(out).not.toMatch(/sk-live|hunter2|eyJhbG|AKIA1234/);
      expect(out).toContain('[hidden]');
    }
  });

  it('is short and single-line, with a plain fallback when nothing is left', () => {
    expect(safeReason('a\nb\tc')).toBe('a b c');
    expect(safeReason('x'.repeat(500)).length).toBeLessThanOrEqual(160);
    expect(safeReason('   ')).toBe('it failed without a reason');
  });

  it('is what a failed stage shows', () => {
    const p = loadPipeline(input({ app: { done: true, error: null }, preview: { ready: true, canLoad: true, loads: { model: { stage: 'model', state: 'failed', error: 'http://127.0.0.1:3737/x/prop.glb?token=t0k 404' } } } }));
    expect(p.failed?.error).toBe('prop.glb 404');
  });
});

describe('firstInteractionLine', () => {
  it('logs the open-to-unlock time and each stage from the open, in stage order', () => {
    expect(firstInteractionLine(5812.4, { app: 140, model: 3901, animations: 4600.2, stage: 5800 })).toBe(
      '[studio] ready to use in 5812 ms · app 140 · model 3901 · animations 4600 · stage 5800',
    );
    expect(firstInteractionLine(300, { app: 300 })).toBe('[studio] ready to use in 300 ms · app 300');
  });
});

describe('no companion installed (NAK-LOAD-001, 2026-11-02: an empty species list spun the model row forever)', () => {
  const ready = { ready: true, canLoad: true, loads: {} };
  it('the model stage fails at once, naming the package whose model file is missing, and a retry reads the companions again', () => {
    const p = loadPipeline(input({ app: { done: true, error: null }, preview: ready, companions: { installed: 0, missing: ['Baby dragon (D3)'] } }));
    expect(p.failed?.id).toBe('model');
    expect(p.failed?.error).toBe('No companion is installed: the model file of Baby dragon (D3) is missing');
    expect(p.retry).toBe('app');
    expect(p.done).toBe(false);
  });

  it('several missing packages are all named; none missing still says no companion is installed', () => {
    const two = loadPipeline(input({ app: { done: true, error: null }, preview: ready, companions: { installed: 0, missing: ['A', 'B'] } }));
    expect(two.failed?.error).toBe('No companion is installed: the model files of A and B are missing');
    const none = loadPipeline(input({ app: { done: true, error: null }, preview: ready, companions: { installed: 0, missing: [] } }));
    expect(none.failed?.error).toBe('No companion is installed');
  });

  it('an installed companion, an app still loading, or a desk raise nothing', () => {
    expect(loadPipeline(input({ app: { done: true, error: null }, preview: ready, companions: { installed: 1, missing: ['B'] } })).failed).toBeNull();
    expect(loadPipeline(input({ companions: { installed: 0, missing: [] } })).failed).toBeNull();
    expect(loadPipeline(input({ streamer: false, app: { done: true, error: null }, companions: { installed: 0, missing: [] } })).done).toBe(true);
  });
});

/** Port S8, Part B: the engine draws a manifest v2 companion too, so nothing tells the pipeline to skip the preview. */
describe('whatever companion is in use, the body is loaded and reported', () => {
  const app = { done: true, error: null };
  // Part A's input, which made the three preview stages read "arrives with the new engine": it is gone and does nothing.
  const partA = { bodyWithNewEngine: true } as object;

  it('the preview stages are waited on, with their own words', () => {
    const p = loadPipeline(input({ ...partA, app, preview: { ready: true, canLoad: true, loads: {} } }));
    expect(Object.fromEntries(p.stages.map((s) => [s.id, s.status]))).toEqual({ app: 'done', model: 'loading', animations: 'waiting', stage: 'waiting' });
    expect(p.stages.map((s) => s.detail)).toEqual([null, null, null, null]);
    expect(p.done).toBe(false);
  });

  it('a body that does not load is a failure with a Retry of the preview, never a silent unlock', () => {
    const failing = loadPipeline(input({ ...partA, app, preview: { ready: true, canLoad: true, loads: { model: { stage: 'model', state: 'failed', error: 'the companion did not load' } } } }));
    expect(failing.done).toBe(false);
    expect(failing.failed?.id).toBe('model');
    expect(failing.failed?.error).toBe('the companion did not load');
    expect(failing.retry).toBe('preview');
  });

  it('its real reports unlock the studio', () => {
    const loads = { model: { stage: 'model', state: 'done' }, animations: { stage: 'animations', state: 'done' }, stage: { stage: 'stage', state: 'done' } } as const;
    expect(loadPipeline(input({ ...partA, app, preview: { ready: true, canLoad: true, loads } })).done).toBe(true);
  });
});
