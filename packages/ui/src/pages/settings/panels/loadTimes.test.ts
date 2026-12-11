/** The Load times readout's view: the latest run per source, its cold or warm mark, earlier totals, and the empty word. */
import { expect, it } from 'vitest';
import { formatMs, loadTimesView, NOT_REPORTED, EARLIER_RUNS_SHOWN } from './loadTimes.ts';
import type { LoadTimelineSnapshot } from '../../../api/diagnostics.ts';

const empty = (): LoadTimelineSnapshot => ({ v: 1, sources: { overlay: [], studio: [], daemon: [], shell: [] } });
const run = (id: string, totalMs: number, cache: 'cold' | 'warm' | null = null) => ({
  run: id, startEpochMs: 1_000, totalMs, cache,
  steps: [{ step: 'settings.load', startEpochMs: 1_000, durationMs: 12.4 }, { step: 'server.listen', startEpochMs: 1_020, durationMs: totalMs - 20 }],
});

it('lists every source in a fixed order, the app first, each with a plain label', () => {
  const view = loadTimesView(empty());
  expect(view.map((v) => v.source)).toEqual(['shell', 'daemon', 'overlay', 'studio']);
  for (const v of view) expect(v.label).toMatch(/^The /);
});

it('says "not reported by this build" for a source that sent nothing', () => {
  const view = loadTimesView(empty());
  expect(view.every((v) => v.latest === null && v.empty === NOT_REPORTED)).toBe(true);
  expect(NOT_REPORTED).toBe('not reported by this build');
});

it('shows the latest run with its steps in order, its total and its mark', () => {
  const snap = empty();
  snap.sources.overlay = [run('b', 900, 'warm'), run('a', 4_200, 'cold')];
  const overlay = loadTimesView(snap).find((v) => v.source === 'overlay')!;
  expect(overlay.latest).toMatchObject({ total: '900 ms', mark: 'warm' });
  expect(overlay.latest!.steps).toMatchObject([{ step: 'settings.load', time: '12 ms' }, { step: 'server.listen', time: '880 ms' }]);
  expect(overlay.earlier).toEqual([{ total: '4.2 s', mark: 'cold' }]);
});

it('keeps only a few earlier totals', () => {
  const snap = empty();
  snap.sources.daemon = Array.from({ length: 20 }, (_, i) => run(`r${i}`, 1_000 + i));
  expect(loadTimesView(snap).find((v) => v.source === 'daemon')!.earlier).toHaveLength(EARLIER_RUNS_SHOWN);
});

it('reads a missing snapshot (the daemon is older than the readout) as nothing reported', () => {
  expect(loadTimesView(null).every((v) => v.latest === null)).toBe(true);
  expect(loadTimesView({ v: 1, sources: {} } as unknown as LoadTimelineSnapshot).every((v) => v.latest === null)).toBe(true);
});

it('formats milliseconds plainly', () => {
  expect(formatMs(0.3)).toBe('<1 ms');
  expect(formatMs(842.5)).toBe('843 ms');
  expect(formatMs(12_340)).toBe('12.3 s');
  expect(formatMs(125_000)).toBe('2 min 5 s');
});

it('keeps boot details available after a voice worker run and exposes exact endpoints', () => {
  const snap = empty();
  snap.sources.daemon = [
    { ...run('voice', 5300), steps: [{ step: 'voice.pocket.load', startEpochMs: 2000, durationMs: 5300 }] },
    run('boot', 900),
  ];
  const daemon = loadTimesView(snap).find((v) => v.source === 'daemon')!;
  expect(daemon.latest).toMatchObject({ label: 'Voice worker', started: '1970-01-01T00:00:01.000Z' });
  expect(daemon.latest!.steps[0]).toMatchObject({ start: '1970-01-01T00:00:02.000Z', end: '1970-01-01T00:00:07.300Z' });
  expect(daemon.history[0]).toMatchObject({ label: 'Startup', steps: [{ step: 'settings.load' }, { step: 'server.listen' }] });
});

it('offers every retained earlier run with per-step bytes and cache evidence', () => {
  const snap = empty();
  snap.sources.overlay = Array.from({ length: 20 }, (_, i) => ({ ...run(`r${i}`, 900), steps: [
    { step: 'model.fetch', startEpochMs: 1000, durationMs: 250, detail: { bytes: 87563816, cache: 'cold' as const } },
  ] }));
  const view = loadTimesView(snap).find((v) => v.source === 'overlay')!;
  expect(view.history).toHaveLength(19);
  expect(view.latest!.steps[0]).toMatchObject({ detail: '87563816 bytes · cold' });
});
