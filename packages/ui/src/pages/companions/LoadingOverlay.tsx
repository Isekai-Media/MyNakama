import type { ReactNode } from 'react';
import type { Pipeline, RetryTarget, StageView } from './loadPipeline.ts';
import { triesSaid, type RetryTally } from './stageBudget.ts';

const PERCENT = 100;

/** A stage's mark: a tick when done, a spinner while loading, a dot while waiting, a dash when not reported, ! failed. */
function Mark({ status }: { status: StageView['status'] }) {
  const ring = 'w-4 h-4 shrink-0 rounded-full flex items-center justify-center text-[10px] font-bold';
  if (status === 'done') return <span aria-hidden="true" className={`${ring} bg-ok text-canvas`}>✓</span>;
  if (status === 'failed') return <span aria-hidden="true" className={`${ring} bg-action text-white`}>!</span>;
  if (status === 'unreported') return <span aria-hidden="true" className={`${ring} border border-line text-ink-muted`}>–</span>;
  if (status === 'loading') {
    return <span aria-hidden="true" className={`${ring} border-2 border-accent border-t-transparent animate-spin motion-reduce:animate-none`} />;
  }
  return <span aria-hidden="true" className={`${ring} border border-line`} />;
}

/** The overlay's way back: the companion's name, whether it is the last one that loaded, and the one click. */
export interface WayBack {
  name: string;
  lastGood: boolean;
  onUse: () => void;
}

const OPENS_WHEN_DONE = 'The studio opens when every stage is done.';

/** The overlay's line under its title, and the line under a failure: a Retry is said, never silent (once,
 *  Retry did nothing the user could see). The tries named are this companion's, for the stage
 *  that failed (stageBudget.ts `RetryTally`); "the same way" only when every one failed for the same reason. */
export function loadingWords(tally: RetryTally | undefined, failed: StageView | null): { sub: string; again: string | null } {
  if (!tally) return { sub: OPENS_WHEN_DONE, again: null };
  if (!failed) return { sub: tally.retrying ? 'Trying again…' : OPENS_WHEN_DONE, again: null };
  const said = triesSaid(tally, failed.id);
  if (!said) return { sub: OPENS_WHEN_DONE, again: null };
  return { sub: OPENS_WHEN_DONE, again: said.same ? `Tried ${said.tries} times, and it failed the same way each time.` : `Tried ${said.tries} times.` };
}

const STATUS_WORDS: Readonly<Record<StageView['status'], string>> = {
  waiting: 'waiting',
  loading: 'loading',
  done: 'ready',
  failed: 'failed',
  unreported: 'not reported',
};

/**
 * The studio's loading overlay (2026-10-29): over the whole studio from the first paint, the stages in order, each
 * ticked as its real event arrives, with its progress where there is one; a failure names the stage and why, with a
 * Retry. When the pipeline is done it fades and lets every click through (the studio under it is `inert` until then);
 * `onFaded` fires when that fade ends, so the page can drop it. `escape` is the page's way out of a failure (the
 * companion picker): it is shown inside the failure, under the Retry, and nowhere else.
 *
 * `wayBack` is the one-click way back to a companion that works: a full-width button at
 * the foot of the card, outside the failure box, so it stays through a Retry (on 5dbb47d2 the only way out was the
 * picker inside the failure box, a dropdown reading "Fox (in use)", gone for the whole of each 60 s Retry). The page
 * decides when it is offered (companionSwitch.ts `wayBackShown`). The card scrolls inside the window when it is tall.
 */
export function LoadingOverlay({ pipeline, onRetry, onFaded, escape, tally, wayBack }: { pipeline: Pipeline; onRetry: (target: RetryTarget) => void; onFaded?: () => void; escape?: ReactNode; tally?: RetryTally; wayBack?: WayBack }) {
  const { done, failed, retry } = pipeline;
  const words = loadingWords(tally, failed);
  return (
    <div
      data-loading=""
      aria-busy={!done}
      aria-hidden={done ? true : undefined}
      onTransitionEnd={done && onFaded ? (e) => { if (e.target === e.currentTarget) onFaded(); } : undefined}
      className={[
        'absolute inset-0 z-30 flex items-center justify-center p-4 bg-canvas/80 backdrop-blur-sm transition-opacity duration-300 motion-reduce:transition-none',
        done ? 'opacity-0 pointer-events-none' : 'opacity-100',
      ].join(' ')}
    >
      <div data-loading-card="" className="w-80 max-w-full max-h-full overflow-y-auto rounded-xl border border-line bg-surface shadow-xl p-5 flex flex-col gap-4">
        <div>
          <h2 className="text-sm font-semibold text-ink">Getting your companion ready</h2>
          <p className="text-xs text-ink-muted">{words.sub}</p>
        </div>
        <ol role="status" aria-live="polite" className="flex flex-col gap-3">
          {pipeline.stages.map((s) => (
            <li key={s.id} data-stage={s.id} data-status={s.status} className="flex items-start gap-2.5">
              <Mark status={s.status} />
              <div className="flex-1 min-w-0">
                <div className="flex items-baseline justify-between gap-2">
                  <span className={`text-xs font-semibold ${s.status === 'waiting' ? 'text-ink-muted' : 'text-ink'}`}>{s.label}</span>
                  <span className="text-[10px] text-ink-muted whitespace-nowrap">{s.detail ?? STATUS_WORDS[s.status]}</span>
                </div>
                <span className="block text-[11px] text-ink-muted">{s.what}</span>
                {s.status === 'loading' && s.fraction !== null && (
                  <div
                    role="progressbar"
                    aria-label={`${s.label} progress`}
                    aria-valuemin={0}
                    aria-valuemax={PERCENT}
                    aria-valuenow={Math.round(s.fraction * PERCENT)}
                    className="mt-1 h-1 rounded-full bg-surface-raised overflow-hidden"
                  >
                    <div className="h-full bg-accent transition-[width] duration-200" style={{ width: `${s.fraction * PERCENT}%` }} />
                  </div>
                )}
              </div>
            </li>
          ))}
        </ol>
        {failed && retry && (
          <div role="alert" className="rounded-lg border border-action/60 bg-action/10 p-3 flex flex-col gap-2">
            <p className="text-xs text-ink">
              <span className="font-semibold">{failed.label}</span> could not load: {failed.error}
            </p>
            {words.again && <p className="text-xs text-ink-muted">{words.again}</p>}
            <button
              type="button"
              onClick={() => onRetry(retry)}
              className="self-start rounded-md px-3 py-1.5 text-xs font-semibold bg-accent text-white hover:brightness-110"
            >
              Retry
            </button>
            {escape && (
              <div className="pt-2 border-t border-action/30 flex flex-col gap-1.5">
                <p className="text-xs text-ink-muted">Or use another companion:</p>
                {escape}
              </div>
            )}
          </div>
        )}
        {wayBack && (
          <div data-way-back="" className="flex flex-col gap-1">
            <button
              type="button"
              onClick={wayBack.onUse}
              className="w-full rounded-md px-3 py-2 text-xs font-semibold bg-accent text-white hover:brightness-110"
            >
              {`Use ${wayBack.name} instead`}
            </button>
            {wayBack.lastGood && <p className="text-[11px] text-ink-muted text-center">{`${wayBack.name} loaded fine last time.`}</p>}
          </div>
        )}
      </div>
    </div>
  );
}
