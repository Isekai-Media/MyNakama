import { Timeline, TimelineDay, TimelineEntry } from '@nakama/kit';
import type { RecordLine } from '../../api/record.ts';
import { timelineItems } from '../../adapters/memoryTimeline.ts';

export { NO_STREAM_DATE } from './memoryView.ts';

/**
 * Saved lines as one timeline, in the order given, with a divider per day. Every value from a line (who, the words)
 * is a text node: React escapes it, so markup in a viewer's message is shown as the characters they typed, and
 * nothing here ever makes a link.
 */
export function LinesTimeline({ rows, showDate, label }: { rows: readonly RecordLine[]; showDate: boolean; label: string }) {
  return (
    <Timeline label={label}>
      {timelineItems(rows, showDate).map((item) => (item.type === 'day'
        ? <TimelineDay key={item.key} label={item.label} />
        : <TimelineEntry key={item.key} {...item.entry} />))}
    </Timeline>
  );
}
