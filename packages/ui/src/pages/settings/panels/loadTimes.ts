/**
 * The Load times readout's view (LT1, 2026-11-03): per source, the latest run's steps and total with its cold or warm
 * mark, and a few earlier totals to compare against. Pure: the panel renders what this returns.
 */
import type { LoadRunView, LoadTimelineSnapshot } from '../../../api/diagnostics.ts';
import type { LoadStepSource } from '../../../api/avatar.ts';

export const NOT_REPORTED = 'not reported by this build';
/** Earlier totals beside the latest run: enough to see a trend, short enough to read. */
export const EARLIER_RUNS_SHOWN = 5;

const SOURCES: ReadonlyArray<{ source: LoadStepSource; label: string }> = [
  { source: 'shell', label: 'The app window' },
  { source: 'daemon', label: 'The background daemon' },
  { source: 'overlay', label: 'The OBS overlay' },
  { source: 'studio', label: 'The companion preview' },
];

interface LoadRunLine {
  total: string;
  mark: 'cold' | 'warm' | null;
}
export interface LoadSourceView {
  source: LoadStepSource;
  label: string;
  latest: LoadRunDetails | null;
  earlier: LoadRunLine[];
  history: LoadRunDetails[];
  empty: string;
}

export interface LoadRunDetails extends LoadRunLine {
  label: string;
  started: string;
  steps: Array<{ step: string; time: string; start: string; end: string; detail: string }>;
}

const MS_PER_S = 1000;
const S_PER_MIN = 60;

export function formatMs(ms: number): string {
  if (ms < 1) return '<1 ms';
  if (ms < MS_PER_S) return `${Math.round(ms)} ms`;
  const s = ms / MS_PER_S;
  if (s < S_PER_MIN) return `${s.toFixed(1)} s`;
  return `${Math.floor(s / S_PER_MIN)} min ${Math.round(s % S_PER_MIN)} s`;
}

const line = (r: LoadRunView): LoadRunLine => ({ total: formatMs(r.totalMs), mark: r.cache });
const timestamp = (ms: number): string => {
  const date = new Date(ms);
  return Number.isFinite(date.getTime()) ? date.toISOString() : 'unavailable';
};
const details = (r: LoadRunView): LoadRunDetails => ({
  ...line(r),
  label: r.steps.some((s) => s.step.startsWith('voice.')) ? 'Voice worker' : 'Startup',
  started: timestamp(r.startEpochMs),
  steps: r.steps.map((s) => ({
    step: s.step, time: formatMs(s.durationMs),
    start: timestamp(s.startEpochMs), end: timestamp(s.startEpochMs + s.durationMs),
    detail: [s.detail?.bytes === undefined ? '' : `${s.detail.bytes} bytes`, s.detail?.cache ?? ''].filter(Boolean).join(' · '),
  })),
});

export function loadTimesView(snap: LoadTimelineSnapshot | null): LoadSourceView[] {
  return SOURCES.map(({ source, label }) => {
    const runs = snap?.sources?.[source] ?? [];
    const [latest, ...rest] = runs;
    return {
      source,
      label,
      latest: latest ? details(latest) : null,
      earlier: rest.slice(0, EARLIER_RUNS_SHOWN).map(line),
      history: rest.map(details),
      empty: NOT_REPORTED,
    };
  });
}
