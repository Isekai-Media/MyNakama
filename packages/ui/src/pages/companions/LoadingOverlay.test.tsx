/** The loading overlay: the stages in order, each with its state and its progress, a failure named with a Retry, and
 *  once the pipeline is done it fades and lets every click through. */
import { describe, expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';
import { LoadingOverlay, loadingWords } from './LoadingOverlay.tsx';
import { loadPipeline, type PipelineInput } from './loadPipeline.ts';
import { STAGE_SILENCE_BUDGET_MS, freshTally, nextWatch, overBudget, tallyFailure, tallyFor, tallyRetry, watchKey } from './stageBudget.ts';

function elements(node: any): ReactElement<any>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!node || typeof node !== 'object') return [];
  if (typeof node.type === 'function') return elements(node.type(node.props));
  return [node, ...elements(node.props?.children)];
}
const text = (node: any): string => (typeof node === 'string' || typeof node === 'number' ? String(node) : Array.isArray(node) ? node.map(text).join('') : node?.props ? text(node.props.children) : '');
const base: PipelineInput = { streamer: true, app: { done: true, error: null }, preview: { ready: true, canLoad: true, loads: {} } };
const render = (i: PipelineInput, onRetry = vi.fn()) => elements(LoadingOverlay({ pipeline: loadPipeline(i), onRetry }));
const root = (nodes: ReactElement<any>[]) => nodes.find((n) => n.props?.['data-loading'] !== undefined)!;
const rows = (nodes: ReactElement<any>[]) => nodes.filter((n) => n.type === 'li');

it('lists the stages in order, each with its state, the current one with its progress', () => {
  const nodes = render({ ...base, preview: { ...base.preview, loads: { model: { stage: 'model', state: 'progress', loaded: 1_048_576, total: 4_194_304, unit: 'bytes' } } } });
  expect(rows(nodes).map((r) => r.props['data-stage'])).toEqual(['app', 'model', 'animations', 'stage']);
  expect(rows(nodes).map((r) => r.props['data-status'])).toEqual(['done', 'loading', 'waiting', 'waiting']);
  expect(text(rows(nodes)[1])).toContain('1.0 of 4.0 MB');
  expect(nodes.some((n) => n.props?.role === 'progressbar' && n.props['aria-valuenow'] === 25)).toBe(true);
  expect(root(nodes).props['aria-busy']).toBe(true);
});

it('a failure names the stage and why, and Retry is offered', () => {
  const onRetry = vi.fn();
  const nodes = render({ ...base, preview: { ...base.preview, loads: { model: { stage: 'model', state: 'failed', error: 'prop.glb 404' } } } }, onRetry);
  expect(nodes.some((n) => n.props?.role === 'alert' && text(n).includes('The model') && text(n).includes('prop.glb 404'))).toBe(true);
  nodes.find((n) => n.type === 'button' && text(n) === 'Retry')!.props.onClick();
  expect(onRetry).toHaveBeenCalledWith('preview');
});

it('a failure with a way out shows it inside the failure, under the Retry; with no failure it is not shown', () => {
  const failing = { ...base, preview: { ...base.preview, loads: { model: { stage: 'model', state: 'failed', error: 'the companion did not load' } } } } as PipelineInput;
  const escape = <select aria-label="Your companions" />;
  const nodes = elements(LoadingOverlay({ pipeline: loadPipeline(failing), onRetry: vi.fn(), escape }));
  const alert = elements(nodes.find((n) => n.props?.role === 'alert'));
  expect(alert.some((n) => n.type === 'select' && n.props['aria-label'] === 'Your companions')).toBe(true);
  expect(alert.some((n) => n.type === 'p' && text(n) === 'Or use another companion:')).toBe(true);
  expect(alert.findIndex((n) => n.type === 'select')).toBeGreaterThan(alert.findIndex((n) => n.type === 'button'));
  expect(render(failing).some((n) => n.type === 'select' || text(n) === 'Or use another companion:')).toBe(false);
  expect(elements(LoadingOverlay({ pipeline: loadPipeline(base), onRetry: vi.fn(), escape })).some((n) => n.type === 'select')).toBe(false);
});

it('a stage this engine build cannot report says so plainly', () => {
  const nodes = render({ ...base, preview: { ready: true, canLoad: false, loads: {} } });
  expect(text(rows(nodes)[1])).toMatch(/not reported/i);
});

it('done: the overlay fades, lets clicks through and leaves the reading order', () => {
  const all = { model: { stage: 'model', state: 'done' }, animations: { stage: 'animations', state: 'done' }, stage: { stage: 'stage', state: 'done' } } as const;
  const r = root(render({ ...base, preview: { ...base.preview, loads: all } }));
  expect(r.props['aria-hidden']).toBe(true);
  expect(r.props.className).toContain('pointer-events-none');
  expect(r.props.className).toContain('opacity-0');
  const onFaded = vi.fn();
  const faded = root(elements(LoadingOverlay({ pipeline: loadPipeline({ ...base, preview: { ...base.preview, loads: all } }), onRetry: vi.fn(), onFaded })));
  const self = {};
  faded.props.onTransitionEnd({ target: {}, currentTarget: self });
  expect(onFaded).not.toHaveBeenCalled();
  faded.props.onTransitionEnd({ target: self, currentTarget: self });
  expect(onFaded).toHaveBeenCalledTimes(1);
  expect(root(render(base)).props.onTransitionEnd).toBeUndefined();
});

it('a Retry is said: "Trying again…" while the new attempt runs, and a second failure of the same stage says so', () => {
  const failingModel = (error: string) => loadPipeline({ ...base, preview: { ...base.preview, loads: { model: { stage: 'model', state: 'failed', error } } } });
  const model = failingModel('the model file was not found').failed!;
  let t = tallyFailure(freshTally('dragon'), 'dragon', 'model', 'the model file was not found', 0);
  expect(loadingWords(undefined, null)).toEqual({ sub: 'The studio opens when every stage is done.', again: null });
  expect(loadingWords(t, model).again).toBeNull();
  t = tallyRetry(t, 'dragon');
  expect(loadingWords(t, null).sub).toBe('Trying again…');
  const loading = elements(LoadingOverlay({ pipeline: loadPipeline(base), onRetry: vi.fn(), tally: t }));
  expect(loading.some((n) => n.type === 'p' && n.props.children === 'Trying again…')).toBe(true);
  t = tallyFailure(t, 'dragon', 'model', 'the model file was not found', 1);
  const nodes = elements(LoadingOverlay({ pipeline: failingModel('the model file was not found'), onRetry: vi.fn(), tally: t }));
  const alert = text(nodes.find((n) => n.props?.role === 'alert'));
  expect(alert).toContain('could not load: the model file was not found');
  expect(alert).toContain('Tried 2 times, and it failed the same way each time.');
});

it('"the same way" only for the same reason: a second failure of the stage for another reason names the tries alone', () => {
  let t = tallyFailure(freshTally('dragon'), 'dragon', 'model', 'did not report in 60 s', 0);
  t = tallyFailure(tallyRetry(t, 'dragon'), 'dragon', 'model', 'prop.glb 404', 1);
  const failed = loadPipeline({ ...base, preview: { ...base.preview, loads: { model: { stage: 'model', state: 'failed', error: 'prop.glb 404' } } } }).failed!;
  expect(loadingWords(t, failed).again).toBe('Tried 2 times.');
});

it("review case: a dragon model failure, one Retry, then a switch to the fox whose first load fails: the fox's failure stands alone", () => {
  let t = tallyFailure(freshTally('dragon'), 'dragon', 'model', 'prop.glb 404', 0);
  t = tallyFailure(tallyRetry(t, 'dragon'), 'dragon', 'model', 'prop.glb 404', 1);
  const fox = loadPipeline({ ...base, preview: { ...base.preview, loads: { model: { stage: 'model', state: 'failed', error: 'prop.glb 404' } } } });
  expect(loadingWords(tallyFor(t, 'fox'), null).sub).toBe('The studio opens when every stage is done.');
  t = tallyFailure(t, 'fox', 'model', 'prop.glb 404', 2);
  const alert = text(elements(LoadingOverlay({ pipeline: fox, onRetry: vi.fn(), tally: t })).find((n) => n.props?.role === 'alert'));
  expect(alert).toContain('could not load: prop.glb 404');
  expect(alert).not.toContain('Tried');
});

it('review case: an app failure, a Retry, then a model failure: a different stage, so no tries are named', () => {
  let t = tallyFailure(freshTally('dragon'), 'dragon', 'app', 'could not read the companion', 0);
  t = tallyFailure(tallyRetry(t, 'dragon'), 'dragon', 'model', 'prop.glb 404', 1);
  const model = loadPipeline({ ...base, preview: { ...base.preview, loads: { model: { stage: 'model', state: 'failed', error: 'prop.glb 404' } } } });
  const alert = text(elements(LoadingOverlay({ pipeline: model, onRetry: vi.fn(), tally: t })).find((n) => n.props?.role === 'alert'));
  expect(alert).not.toContain('Tried');
  expect(alert).not.toContain('the same way');
});

// A companion that will not load hands the user back to one that works, in plain sight and in one click, outside
// the failure box, so it is there through a Retry too (the picker alone is easy to miss).
describe('the way back', () => {
  const loading: PipelineInput = { ...base, preview: { ...base.preview, loads: { model: { stage: 'model', state: 'progress', loaded: 1_048_576, total: 4_194_304, unit: 'bytes' } } } };
  const wayBackButtons = (nodes: ReactElement<any>[]) => nodes.filter((n) => n.type === 'button' && text(n) === 'Use Dragon instead');
  const timedOut = () => {
    const p = loadPipeline(loading);
    const watch = nextWatch({ key: null, since: 0 }, watchKey(p), 1000);
    return overBudget(p, watch, 1000 + STAGE_SILENCE_BUDGET_MS + 1);
  };

  it('a timeout offers it: one button naming the last companion that loaded, outside the failure box, and one click takes it', () => {
    const onUse = vi.fn();
    const pipeline = timedOut();
    expect(pipeline.failed?.error).toBe('did not report in 60 s');
    const nodes = elements(LoadingOverlay({ pipeline, onRetry: vi.fn(), wayBack: { name: 'Dragon', lastGood: true, onUse } }));
    expect(wayBackButtons(nodes)).toHaveLength(1);
    expect(wayBackButtons(elements(nodes.find((n) => n.props?.role === 'alert')))).toHaveLength(0);
    expect(nodes.some((n) => text(n) === 'Dragon loaded fine last time.')).toBe(true);
    wayBackButtons(nodes)[0]!.props.onClick();
    expect(onUse).toHaveBeenCalledTimes(1);
  });

  it('a failure offers it too, and so does the Retry that follows it while it loads again', () => {
    const failing = { ...base, preview: { ...base.preview, loads: { model: { stage: 'model', state: 'failed', error: 'the companion did not load' } } } } as PipelineInput;
    const wayBack = { name: 'Dragon', lastGood: false, onUse: vi.fn() };
    expect(wayBackButtons(elements(LoadingOverlay({ pipeline: loadPipeline(failing), onRetry: vi.fn(), wayBack })))).toHaveLength(1);
    const retrying = elements(LoadingOverlay({ pipeline: loadPipeline(loading), onRetry: vi.fn(), wayBack }));
    expect(retrying.some((n) => n.props?.role === 'alert')).toBe(false);
    expect(wayBackButtons(retrying)).toHaveLength(1);
    expect(retrying.some((n) => text(n) === 'Dragon loaded fine last time.')).toBe(false);
  });

  it('without one, nothing is offered; a tall card scrolls inside the window instead of running off it', () => {
    const nodes = elements(LoadingOverlay({ pipeline: timedOut(), onRetry: vi.fn() }));
    expect(nodes.some((n) => n.type === 'button' && /instead/.test(text(n)))).toBe(false);
    const card = nodes.find((n) => n.props?.['data-loading-card'] !== undefined)!;
    expect(card.props.className).toContain('overflow-y-auto');
    expect(card.props.className).toContain('max-h-');
  });
});
