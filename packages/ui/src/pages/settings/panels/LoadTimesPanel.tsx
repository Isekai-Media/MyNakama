import { useCallback, useEffect, useState } from 'react';
import { getLoadTimeline } from '../../../api/diagnostics.ts';
import { Btn, Card, DataTable } from '@nakama/kit';
import { loadTimesView, type LoadSourceView, type LoadRunDetails } from './loadTimes.ts';

const COLUMNS = ['Step', 'Start (UTC)', 'End (UTC)', 'Duration', 'Transfer'] as const;

export const LOAD_TIMES_SENTENCE = 'How long each part of Nakama took to start the last time it did, so you can see it getting faster.';
export const LOAD_TIMES_FAILED = 'The load times could not be read; try again in a moment.';

interface ListProps {
  view: LoadSourceView[];
  failed: boolean;
  busy: boolean;
  onRefresh: () => void;
}

/** One run's steps, as the kit's DataTable under the run's name and start. */
function RunSteps({ run }: { run: LoadRunDetails }) {
  return (
    <DataTable
      label={`${run.label} steps`}
      caption={`${run.label} · ${run.started}`}
      columns={COLUMNS}
      rows={run.steps.map((step, i) => ({ key: `${step.step}-${i}`, cells: [step.step, step.start, step.end, step.time, step.detail || '—'] }))}
    />
  );
}

/** The readout itself (no hooks): one block per source, the latest run's steps, then earlier totals. */
export function LoadTimesList({ view, failed, busy, onRefresh }: ListProps) {
  return (
    <Card icon="clock" title="Load times" subtitle={LOAD_TIMES_SENTENCE} actions={<Btn variant="secondary" disabled={busy} onClick={onRefresh}>Read again</Btn>}>
      <p className="text-caption text-ink-muted">Completed steps only; missing steps are unmeasured, still running or failed. Durations can overlap, so do not add them together. Cold and warm describe asset transfers, not a cold computer start.</p>
      {failed && <p role="alert" className="text-caption text-action">{LOAD_TIMES_FAILED}</p>}
      {view.map((s) => (
        <section key={s.source} aria-label={s.label} className="flex flex-col gap-1">
          <h3 className="flex flex-wrap gap-2 items-baseline">
            <span className="text-body font-medium text-ink">{s.label}</span>
            {s.latest && <span className="text-body text-ink-muted">{s.latest.total}</span>}
            {s.latest?.mark && <span className="text-caption text-ink-muted">{s.latest.mark}</span>}
          </h3>
          {s.latest === null ? (
            <p className="text-caption text-ink-muted">{s.empty}</p>
          ) : (
            <RunSteps run={s.latest} />
          )}
          {s.earlier.length > 0 && (
            <p className="text-caption text-ink-muted">Before: {s.earlier.map((r) => (r.mark ? `${r.total} ${r.mark}` : r.total)).join(', ')}</p>
          )}
          {s.history.length > 0 && <details className="text-caption text-ink">
            <summary className="cursor-pointer">Earlier runs ({s.history.length})</summary>
            {s.history.map((run, i) => <details key={`${run.started}-${i}`} className="mt-2">
              <summary className="cursor-pointer">{run.label} · {run.started} · {run.total}</summary>
              <RunSteps run={run} />
            </details>)}
          </details>}
        </section>
      ))}
    </Card>
  );
}

/** Settings → Load times: reads the daemon's load timeline on open and on "Read again". */
export function LoadTimesPanel() {
  const [view, setView] = useState<LoadSourceView[]>(() => loadTimesView(null));
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);

  const read = useCallback((signal?: AbortSignal) => {
    setBusy(true);
    getLoadTimeline(signal)
      .then((snap) => { setView(loadTimesView(snap)); setFailed(false); })
      .catch((err: unknown) => { if (!signal?.aborted) setFailed(Boolean(err)); })
      .finally(() => { if (!signal?.aborted) setBusy(false); });
  }, []);

  useEffect(() => {
    const ctrl = new AbortController();
    read(ctrl.signal);
    return () => ctrl.abort();
  }, [read]);

  return <LoadTimesList view={view} failed={failed} busy={busy} onRefresh={() => read()} />;
}
