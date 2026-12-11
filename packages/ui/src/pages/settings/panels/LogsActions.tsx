import { useState } from 'react';
import { Btn } from '@nakama/kit';
import type { BugReportWritten } from '@nakama/contracts/logs';
import { revealLogs, saveBugReport } from '../../../api/logs.ts';

/** Every word here is draft wording until the final public text is set. */
export const LOGS_WORDS = {
  open: 'Open logs folder',
  save: 'Save a bug report',
  ask: 'Is this a security problem?',
  askHint: 'One that could let someone else see or change things on your PC, your stream or your accounts.',
  yes: 'Yes, it is a security problem',
  no: 'No, a normal bug',
  cancel: 'Cancel',
  saving: 'Saving the bug report…',
  saved: 'The bug report is saved:',
  holdsTitle: 'What the file holds:',
  mayHold: 'Before you share it: the file may hold what you said to your companion and what it said back. Read it first.',
  cut: 'The oldest part of a long log was left out to keep the file small.',
  notPublic: 'Do not post it in a public issue.',
  openReport: 'Show the file',
  draft: 'These words are a draft.',
} as const;

/** What the saved report shows, in order: what it holds, the warning, then where to take it. */
export function reportLines(written: BugReportWritten): { holds: string[]; privateRoute: boolean; share: string; cut: boolean; draft: string } {
  return {
    holds: written.contents,
    privateRoute: written.share.kind === 'private-security',
    share: written.share.text,
    cut: written.cut,
    draft: LOGS_WORDS.draft,
  };
}

type Phase = { at: 'idle' } | { at: 'ask' } | { at: 'saving' } | { at: 'saved'; written: BugReportWritten } | { at: 'failed'; message: string };

/**
 * About's logs (on the daemon's logs routes): "Open logs folder", and "Save a bug report", which asks first
 * whether this is a security problem. The file is written on this PC only; nothing is sent. Before the user shares
 * it, the panel says what it holds and that it may hold conversation text; on a security problem it points at the
 * private route the daemon names (SECURITY.md), never at public issues.
 */
export function LogsActions({ show }: {
  /** Says a path from the data folder (lib/displayPath.ts through About's own helper), never the raw home path. */
  show: (path: string) => string;
}) {
  const [phase, setPhase] = useState<Phase>({ at: 'idle' });
  const save = async (security: boolean) => {
    setPhase({ at: 'saving' });
    try {
      setPhase({ at: 'saved', written: await saveBugReport(security) });
    } catch (err) {
      setPhase({ at: 'failed', message: err instanceof Error ? err.message : 'The bug report could not be saved.' });
    }
  };

  if (phase.at === 'ask') {
    return (
      <div data-bug-report="ask" className="flex flex-col gap-2">
        <p className="text-body text-ink">{LOGS_WORDS.ask}</p>
        <p className="text-caption text-ink-muted">{LOGS_WORDS.askHint}</p>
        <div className="flex flex-wrap gap-2">
          <Btn variant="secondary" size="sm" onClick={() => void save(true)}>{LOGS_WORDS.yes}</Btn>
          <Btn variant="secondary" size="sm" onClick={() => void save(false)}>{LOGS_WORDS.no}</Btn>
          <Btn variant="quiet" size="sm" onClick={() => setPhase({ at: 'idle' })}>{LOGS_WORDS.cancel}</Btn>
        </div>
      </div>
    );
  }
  if (phase.at === 'saving') return <p role="status" className="text-caption text-ink-muted">{LOGS_WORDS.saving}</p>;
  if (phase.at === 'saved') {
    const lines = reportLines(phase.written);
    return (
      <div data-bug-report="saved" className="flex flex-col gap-2">
        <p className="text-body text-ink">{LOGS_WORDS.saved}</p>
        <p className="text-caption text-ink-muted font-mono break-all">{show(phase.written.path)}</p>
        <p className="text-caption text-ink">{LOGS_WORDS.holdsTitle}</p>
        <ul className="list-disc pl-5 text-caption text-ink-muted">
          {lines.holds.map((line) => <li key={line}>{line}</li>)}
        </ul>
        {lines.cut && <p className="text-caption text-ink-muted">{LOGS_WORDS.cut}</p>}
        <p role="note" className="text-body text-attention">{LOGS_WORDS.mayHold}</p>
        {lines.privateRoute && <p className="text-body text-attention">{LOGS_WORDS.notPublic}</p>}
        <p className="text-body text-ink">{lines.share}</p>
        <div className="flex flex-wrap gap-2">
          <Btn variant="secondary" size="sm" onClick={() => void revealLogs('bug-reports')}>{LOGS_WORDS.openReport}</Btn>
          <Btn variant="quiet" size="sm" onClick={() => setPhase({ at: 'idle' })}>Done</Btn>
        </div>
        <p className="text-caption text-ink-muted">{lines.draft}</p>
      </div>
    );
  }
  return (
    <div data-logs-actions className="flex flex-col gap-2">
      {phase.at === 'failed' && <p role="alert" className="text-caption text-action">{phase.message}</p>}
      <div className="flex flex-wrap gap-2">
        <Btn variant="secondary" size="sm" onClick={() => void revealLogs('logs')}>{LOGS_WORDS.open}</Btn>
        <Btn variant="secondary" size="sm" onClick={() => setPhase({ at: 'ask' })}>{LOGS_WORDS.save}</Btn>
      </div>
    </div>
  );
}
