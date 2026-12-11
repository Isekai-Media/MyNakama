import { useState, type ReactNode } from 'react';
import { Btn, Card, Tabs, tabId, tabPanelId } from '@nakama/kit';
import { revealSecondBrain } from '../../api/secondBrain.ts';
import { LearnedList } from './LearnedList.tsx';
import { LEARNED_TITLE, MEMORIES_SUBTITLE, MEMORIES_TITLE, OPEN_FOLDER } from './secondBrainLabels.ts';

export type MemoriesTab = 'learned' | 'pillars' | 'days';
/** The card's tabs, in their set order. */
export const MEMORIES_TABS: ReadonlyArray<{ id: MemoriesTab; label: string }> = [
  { id: 'learned', label: LEARNED_TITLE },
  { id: 'pillars', label: 'Pillars' },
  { id: 'days', label: 'Days' },
];
const TABS_ID = 'memory-memories';
const OPEN_FAILED = 'The folder could not be opened.';

/**
 * Second brain → Memories: one card in place of the old "Where it lives" block and the
 * three cards below General. Its header opens the memories folder; inside, tabs switch between What I learned, the
 * Pillars and the Days. The pillars and days views come from the Second brain tab, which reads the notes.
 */
export function MemoriesCard({ pillars, days, loading }: { pillars: ReactNode; days: ReactNode; loading: boolean }) {
  const [tab, setTab] = useState<MemoriesTab>('learned');
  const [error, setError] = useState<string | null>(null);
  const open = <Btn variant="secondary" onClick={() => void revealSecondBrain().then(() => setError(null), () => setError(OPEN_FAILED))}>{OPEN_FOLDER}</Btn>;
  const notes = tab === 'pillars' ? pillars : days;
  return (
    <Card id="memory.notes.memories" icon="layers" title={MEMORIES_TITLE} subtitle={MEMORIES_SUBTITLE} aside={open}>
      {error && <p role="alert" className="text-caption text-action">{error}</p>}
      <Tabs label={MEMORIES_TITLE} items={MEMORIES_TABS} active={tab} onPick={setTab} fill idPrefix={TABS_ID} />
      <div role="tabpanel" id={tabPanelId(TABS_ID)} aria-labelledby={tabId(TABS_ID, tab)} className="flex flex-col gap-1 min-w-0">
        {tab === 'learned' ? <LearnedList /> : loading ? <p className="text-caption text-ink-muted">Reading the notes…</p> : notes}
      </div>
    </Card>
  );
}
