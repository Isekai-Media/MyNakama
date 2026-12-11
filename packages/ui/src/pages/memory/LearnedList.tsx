import { useCallback, useEffect, useState } from 'react';
import { Btn, Collapsible, ConfirmDialog, EmptyState } from '@nakama/kit';
import { forgetLearned, getLearned, startLearning, type LearnedView } from '../../api/secondBrain.ts';
import { pollWhileVisible } from './poll.ts';
import { learningNow, passViews } from './learnedView.ts';
import { FORGET, FORGET_TITLE, LEARNED_CORRECT, LEARNED_EMPTY, LEARNED_SUBTITLE, LEARNING, LEARN_BUTTON, forgetQuestion } from './secondBrainLabels.ts';

/**
 * Second brain → Memories → What I learned (a tab of the Memories card): the button that starts
 * a learning pass, and each pass's short summary with the notes it changed. A note the pass wrote can be forgotten
 * here; an About note is corrected in General above. It reads again on the Memory section's timer while visible.
 */
export function LearnedList() {
  const [view, setView] = useState<LearnedView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [forgetting, setForgetting] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const read = useCallback(async (signal?: AbortSignal) => {
    try { const v = await getLearned(signal); if (!signal?.aborted) { setView(v); setError(null); } } catch { if (!signal?.aborted) setError('What was learned could not be read.'); }
  }, []);
  useEffect(() => {
    const c = new AbortController();
    void read(c.signal);
    const stop = pollWhileVisible(document, () => read(c.signal));
    return () => { stop(); c.abort(); };
  }, [read]);

  const act = async (job: () => Promise<unknown>, failed: string) => {
    setBusy(true);
    try { await job(); await read(); } catch { setError(failed); } finally { setBusy(false); }
  };
  const passes = passViews(view);
  const learning = learningNow(view);

  return (
    <div className="flex flex-col gap-3 min-w-0" aria-busy={(!view && !error) || undefined}>
      <p className="text-caption text-ink-muted">{LEARNED_SUBTITLE}</p>
      {error && <p role="alert" className="text-caption text-action">{error}</p>}
      <span><Btn variant="primary" disabled={busy || learning} onClick={() => void act(startLearning, 'The learning pass could not start: is the notes index open?')}>{learning ? LEARNING : LEARN_BUTTON}</Btn></span>
      {view && passes.length === 0 && <EmptyState icon="clock" title="Nothing learned yet" body={LEARNED_EMPTY} />}
      <div className="flex flex-col gap-1 pt-2">
        {passes.map((p) => (
          <Collapsible key={p.key} id={`memory.learned.${p.key}`} title={p.headline}>
            <div className="flex flex-col gap-1">
              {p.says.map((s) => <p key={s} className="text-body text-ink">{s}</p>)}
              {p.items.map((i) => (
                <div key={`${i.op}-${i.path}`} className="flex items-center justify-between gap-2">
                  <span className="text-caption text-ink-muted font-mono break-all">{i.words}</span>
                  {i.forget && <Btn variant="secondary" disabled={busy} onClick={() => setForgetting(i.path)}>{FORGET}</Btn>}
                </div>
              ))}
              {p.notFiled.map((w) => <p key={w} className="text-caption text-ink-muted">{w}</p>)}
            </div>
          </Collapsible>
        ))}
      </div>
      {passes.length > 0 && <p className="text-caption text-ink-muted pt-1">{LEARNED_CORRECT}</p>}
      {forgetting && (
        <ConfirmDialog title={FORGET_TITLE} question={forgetQuestion(forgetting)} confirmLabel={FORGET} busy={busy}
          onConfirm={() => void act(async () => { await forgetLearned(forgetting); setForgetting(null); }, 'That note could not be forgotten.')} onCancel={() => setForgetting(null)} />
      )}
    </div>
  );
}
