/** The load timeline (LT1): steps validated field by field, kept per source in a bounded ring, one log line each. */
import { describe, expect, it } from 'vitest';
import { LoadTimeline, MAX_RUNS_PER_SOURCE, MAX_STEPS_PER_RUN, loadLine, parseLoadStep } from './loadTimeline.js';
import type { EvtLoadStep, LoadStepSource } from '../avatar/types.js';

const ALL: readonly LoadStepSource[] = ['overlay', 'studio', 'daemon', 'shell'];
const step = (over: Partial<EvtLoadStep> = {}): EvtLoadStep => ({
  v: 1, evt: 'loadStep', source: 'overlay', run: 'r1', step: 'model.fetch', startEpochMs: 1_000, durationMs: 250, ...over,
});
const timeline = () => {
  const lines: string[] = [];
  return { lines, t: new LoadTimeline({ log: (l) => lines.push(l) }) };
};

describe('parseLoadStep', () => {
  it.each(['delete system32', 'viewerName', 'viewer.message', 'voice.secret.load'])('refuses arbitrary text as a step: %s', (name) => {
    const { t, lines } = timeline();
    expect(t.ingest(step({ step: name }), ALL)).toBe(false);
    expect(lines).toEqual([]);
    expect(t.snapshot().sources.overlay).toEqual([]);
  });

  it('refuses a known step attributed to the wrong source', () => {
    expect(parseLoadStep(step({ source: 'shell' }), ALL)).toBeNull();
  });
  it('accepts the frozen LT1 shape and keeps only its fields', () => {
    const parsed = parseLoadStep({ ...step({ detail: { bytes: 2048, cache: 'warm' } }), extra: 'dropped' }, ALL);
    expect(parsed).toEqual(step({ detail: { bytes: 2048, cache: 'warm' } }));
  });

  it.each([
    ['a wrong version', { v: 2 }],
    ['a wrong event', { evt: 'log' }],
    ['an unknown source', { source: 'phone' }],
    ['an empty run', { run: '' }],
    ['a run with a path in it', { run: 'C:\\Users\\x' }],
    ['a step that is not dotted names', { step: 'model fetch' }],
    ['a step carrying a path', { step: 'props/d3/prop.glb' }],
    ['a negative duration', { durationMs: -1 }],
    ['an infinite duration', { durationMs: Number.POSITIVE_INFINITY }],
    ['a duration as text', { durationMs: '12' }],
    ['a start that is not a time', { startEpochMs: Number.NaN }],
    ['a detail that is not an object', { detail: 'big' }],
    ['negative bytes', { detail: { bytes: -5 } }],
    ['an unknown cache word', { detail: { cache: 'hot' } }],
  ])('refuses %s', (_name, over) => {
    expect(parseLoadStep({ ...step(), ...over }, ALL)).toBeNull();
  });

  it('refuses a source the caller may not speak for', () => {
    expect(parseLoadStep(step({ source: 'daemon' }), ['overlay', 'studio'])).toBeNull();
    expect(parseLoadStep(step({ source: 'studio' }), ['overlay', 'studio'])).not.toBeNull();
  });

  it('refuses what is not an object', () => {
    expect(parseLoadStep(null, ALL)).toBeNull();
    expect(parseLoadStep('loadStep', ALL)).toBeNull();
  });
});

describe('LoadTimeline', () => {
  it('keeps timing and persistence independent of a broken log sink', () => {
    let saved = 0;
    const t = new LoadTimeline({ log: () => { throw new Error('sink failed'); }, onChange: () => { saved++; } });
    expect(() => t.record(step())).not.toThrow();
    expect(saved).toBe(1);
    expect(t.snapshot().sources.overlay).toHaveLength(1);
  });

  it('never propagates a persistence notification failure', () => {
    const t = new LoadTimeline({ log: () => {}, onChange: () => { throw new Error('disk failed'); } });
    expect(() => t.ingest(step(), ALL)).not.toThrow();
  });
  it('logs one line per step: the source, the step and whole milliseconds only', () => {
    const { t, lines } = timeline();
    t.record(step({ durationMs: 1234.6, run: 'secret-run-id' }));
    expect(lines).toEqual(['[load] overlay model.fetch 1235 ms']);
    expect(loadLine(step({ source: 'shell', step: 'daemon.healthy', durationMs: 0.4 }))).toBe('[load] shell daemon.healthy 0 ms');
  });

  it('groups steps by run, newest run first, with the run span and its cache mark', () => {
    const { t } = timeline();
    t.record(step({ run: 'a', step: 'page.start', startEpochMs: 100, durationMs: 50 }));
    t.record(step({ run: 'a', step: 'model.fetch', startEpochMs: 150, durationMs: 300, detail: { cache: 'cold' } }));
    t.record(step({ run: 'b', step: 'page.start', startEpochMs: 900, durationMs: 20 }));
    const runs = t.snapshot().sources.overlay;
    expect(runs.map((r) => r.run)).toEqual(['b', 'a']);
    expect(runs[1]).toMatchObject({ run: 'a', startEpochMs: 100, totalMs: 350, cache: 'cold' });
    expect(runs[1]!.steps.map((s) => s.step)).toEqual(['page.start', 'model.fetch']);
    expect(runs[0]!.cache).toBeNull();
  });

  it('keeps the last 20 runs per source and evicts the oldest', () => {
    const { t } = timeline();
    for (let i = 0; i < MAX_RUNS_PER_SOURCE + 3; i++) t.record(step({ run: `r${i}` }));
    t.record(step({ source: 'shell', run: 's1', step: 'shell.setup' }));
    const snap = t.snapshot();
    expect(snap.sources.overlay).toHaveLength(MAX_RUNS_PER_SOURCE);
    expect(snap.sources.overlay.at(-1)!.run).toBe('r3');
    expect(snap.sources.shell).toHaveLength(1);
    expect(snap.sources.studio).toEqual([]);
  });

  it('bounds the steps of one run and does not log the dropped ones', () => {
    const { t, lines } = timeline();
    for (let i = 0; i < MAX_STEPS_PER_RUN + 5; i++) t.record(step({ step: `s.n${i}` }));
    expect(t.snapshot().sources.overlay[0]!.steps).toHaveLength(MAX_STEPS_PER_RUN);
    expect(lines).toHaveLength(MAX_STEPS_PER_RUN);
  });

  it('ingests only valid steps from an allowed source', () => {
    const { t } = timeline();
    expect(t.ingest(step(), ['overlay', 'studio'])).toBe(true);
    expect(t.ingest(step({ source: 'daemon' }), ['overlay', 'studio'])).toBe(false);
    expect(t.ingest({ evt: 'loadStep' }, ['overlay', 'studio'])).toBe(false);
    expect(t.snapshot().sources.overlay).toHaveLength(1);
  });

  it('restores saved runs behind the live ones, without logging them again', () => {
    const { t, lines } = timeline();
    t.record(step({ source: 'daemon', run: 'now', step: 'settings.load' }));
    const saved = new LoadTimeline({ log: () => {} });
    saved.record(step({ source: 'daemon', run: 'before', step: 'settings.load' }));
    t.restore(saved.snapshot());
    expect(t.snapshot().sources.daemon.map((r) => r.run)).toEqual(['now', 'before']);
    expect(lines).toHaveLength(1);
  });

  it('restores field by field: a saved run with a forged step is dropped', () => {
    const { t } = timeline();
    t.restore({ v: 1, sources: { daemon: [{ run: 'x', steps: [{ step: '../../etc', startEpochMs: 1, durationMs: 1 }] }] } });
    t.restore('not a snapshot');
    expect(t.snapshot().sources.daemon).toEqual([]);
  });

  it('tells a listener after each recorded step', () => {
    let changes = 0;
    const t = new LoadTimeline({ log: () => {}, onChange: () => { changes++; } });
    t.record(step());
    t.ingest({ bad: true }, ['overlay']);
    expect(changes).toBe(1);
  });
});
