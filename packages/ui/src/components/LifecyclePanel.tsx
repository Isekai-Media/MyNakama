import { useEffect, useState } from 'react';
import { SidePanel, loadSectionOpen, saveSectionOpen } from '@nakama/kit';
import { fetchLifecycle } from '../api/lifecycle.ts';
import type { LifecycleEntry, LifecycleKind } from '../api/events.ts';
import { useLifecycle } from '../store/lifecycle.ts';

const KIND_COLOR: Record<LifecycleKind, string> = {
  spawn_requested: 'text-ink-muted',
  spawn_resolved: 'text-ink-muted',
  spawn_started: 'text-ok',
  spawn_failed: 'text-action',
  first_output: 'text-accent-2',
  stop_requested: 'text-ink-muted',
  exited: 'text-attention',
  transcript_opened: 'text-ink-muted',
  transcript_closed: 'text-ink-muted',
  config_updated: 'text-ink-muted',
  filter_skip: 'text-ink-muted',
  filter_match: 'text-accent',
  chat_injected: 'text-accent-2',
  reply_drafted: 'text-ok',
  reply_skipped: 'text-attention',
};

/** The panel's fold is remembered per viewer under this id (the kit's section store). */
const LIFECYCLE_SECTION = 'cli.lifecycle';

/**
 * The persona's lifecycle log beside its terminal, in the kit's `SidePanel`: it folds away to the right edge with one
 * button (2026-11-23: "a button that kind of just collapses it all the way to the right side … give a little
 * bit more space to the UI"), and the page remembers how it was left.
 */
export function LifecyclePanel({ personaId }: { personaId: string }) {
  const [open, setOpen] = useState(loadSectionOpen(LIFECYCLE_SECTION));
  const toggle = (next: boolean) => { saveSectionOpen(LIFECYCLE_SECTION, next); setOpen(next); };
  const entries = useLifecycle((s) => s.byId[personaId] ?? null);
  const transcriptPath = useLifecycle((s) => s.transcriptByPersona[personaId] ?? null);
  const setMany = useLifecycle((s) => s.set);
  const [error, setError] = useState<string | null>(null);
  const [sessionPath, setSessionPath] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();
    fetchLifecycle(personaId, controller.signal)
      .then((res) => {
        if (cancelled) return;
        if (res) { setMany(personaId, res.entries, res.transcriptPath); setSessionPath(res.sessionTranscriptPath ?? null); }
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : 'lifecycle fetch failed');
      });
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [personaId, setMany]);

  return (
    <SidePanel title="Lifecycle log" aside={`${entries?.length ?? 0} events`} open={open} onToggle={toggle}>

      {sessionPath && (
        <div className="px-4 py-2 border-b border-line text-[11px] font-mono break-all shrink-0">
          <span className="text-ink-muted">session transcript: </span>
          <span className="text-ink" title={sessionPath}>
            {sessionPath}
          </span>
        </div>
      )}
      {transcriptPath && (
        <div className="px-4 py-2 border-b border-line text-[11px] font-mono break-all shrink-0">
          <span className="text-ink-muted">{sessionPath ? "this CLI's output: " : 'transcript: '}</span>
          <span className="text-ink" title={transcriptPath}>
            {transcriptPath}
          </span>
        </div>
      )}

      <div className="flex-1 min-h-0 overflow-auto">
        {error && (
          <p className="px-4 py-3 text-xs text-action font-mono break-all">{error}</p>
        )}
        {entries === null && !error ? (
          <p className="px-4 py-3 text-xs text-ink-muted">Loading…</p>
        ) : entries && entries.length === 0 ? (
          <p className="px-4 py-3 text-xs text-ink-muted">
            No lifecycle events yet. Hit Start to spawn the CLI.
          </p>
        ) : (
          <ul>
            {entries?.map((e, i) => (
              <LifecycleRow key={`${e.ts}-${i}`} entry={e} />
            ))}
          </ul>
        )}
      </div>
    </SidePanel>
  );
}

function LifecycleRow({ entry }: { entry: LifecycleEntry }) {
  const [expanded, setExpanded] = useState(false);
  const hasDetail = entry.detail && Object.keys(entry.detail).length > 0;
  const time = new Date(entry.ts).toLocaleTimeString();

  return (
    <li className="px-4 py-2 border-b border-line/60 text-xs flex flex-col gap-1">
      <button
        type="button"
        onClick={() => hasDetail && setExpanded((v) => !v)}
        className={`flex items-baseline gap-2 text-left ${hasDetail ? 'cursor-pointer' : 'cursor-default'}`}
      >
        <span className="text-[10px] text-ink-muted font-mono shrink-0">{time}</span>
        <span className={`font-mono uppercase text-[10px] tracking-wider shrink-0 ${KIND_COLOR[entry.kind]}`}>
          {entry.kind.replace(/_/g, ' ')}
        </span>
        <span className="text-ink break-all">{entry.message}</span>
        {hasDetail && (
          <span className="text-ink-muted ml-auto shrink-0 text-[10px]">
            {expanded ? '−' : '+'}
          </span>
        )}
      </button>
      {expanded && hasDetail && (
        <pre className="text-[10px] text-ink-muted font-mono whitespace-pre-wrap break-all bg-canvas border border-line rounded-md p-2 mt-1 max-h-40 overflow-auto">
{JSON.stringify(entry.detail, null, 2)}
        </pre>
      )}
    </li>
  );
}
