import { useState, type ReactNode } from 'react';
import { Btn, Card, EmptyState, FilterChips, type IconName } from '@nakama/kit';
import type { RecordLine, RecordPage } from '../../api/record.ts';
import { byKind, kindChips, type KindFilter } from '../../adapters/memoryTimeline.ts';
import { LinesTimeline } from './MemoryLines.tsx';
import { READ_FAILED, mergeFresh } from './memoryView.ts';
import { usePaged } from './usePaged.ts';

/**
 * The reading pane: one list of saved lines as a timeline (a stream's, oldest first; a viewer's, newest first, each
 * with its stream), the rows saved since joining it, a kind filter over what is held, and the next page on asking.
 */
export function LinesCard({ id, icon, title, subtitle, read, fresh, belongs, newestFirst, listKey, action, className = '' }: {
  /** The card's fold is remembered under this id (the kit's Card). */
  id?: string;
  icon: IconName;
  title: string;
  subtitle?: string;
  /** What can be done with this list as a whole (a stream's page button). */
  action?: ReactNode;
  read: (last: RecordLine | undefined, signal: AbortSignal) => Promise<RecordPage<RecordLine>>;
  fresh: readonly RecordLine[];
  belongs: (row: RecordLine) => boolean;
  newestFirst: boolean;
  listKey: string;
  className?: string;
}) {
  const list = usePaged(read, listKey);
  const [kind, setKind] = useState<KindFilter>('all');
  // A stream's fresh rows join at its end; a viewer's list is newest first, so they join at the top at once.
  const rows = mergeFresh(list.rows, fresh, { atEnd: newestFirst || !list.more, belongs, newestFirst });
  const chips = kindChips(rows);
  const shown = byKind(rows, chips.some((c) => c.id === kind) ? kind : 'all');
  return (
    <Card
      id={id}
      icon={icon}
      title={title}
      subtitle={subtitle}
      loading={!list.loaded}
      className={className}
      actions={list.more && list.rows.length > 0 ? <Btn variant="secondary" onClick={list.next}>{newestFirst ? 'Older lines' : 'More lines'}</Btn> : undefined}
    >
      {action}
      {list.failed && rows.length > 0 && <p role="alert" className="text-caption text-action">{READ_FAILED}</p>}
      {rows.length > 1 && <FilterChips label="Show" chips={chips} value={kind} onPick={setKind} />}
      {rows.length === 0
        ? (list.failed
          ? <EmptyState icon="clock" title="Waiting for the memory file" body="The lines show here once Nakama can read the file again." />
          : <EmptyState icon="chat" title="No lines" body="What is said and what happens is saved here as it happens." />)
        : <LinesTimeline rows={shown} showDate={newestFirst} label={title} />}
    </Card>
  );
}
