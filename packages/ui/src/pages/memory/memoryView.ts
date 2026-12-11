/** The Memory section's words and its one piece of list logic; the components draw them. */
import type { RecordLine, RecordStatus } from '../../api/record.ts';
import { formatBytes } from '../settings/panels/knowledgeView.ts';
import { displayPath, type PathBases } from '../../lib/displayPath.ts';

// The kind words and the marks are the timeline adapter's; they are named here too so the section reads one place.
export { KIND_LABEL, TEST_MARK as TEST_TAG, HIDDEN_MARK as HIDDEN_TAG, NO_STREAM_DATE } from '../../adapters/memoryTimeline.ts';
const STORE_OFF = 'The memory store is not running, so nothing is being saved.';
const SAVING_IS_OFF = 'saving is off (Settings, Notes folder)';
const NOTHING_SAVED ='Nothing has been saved yet.';
export const READ_FAILED = 'Memory could not be read; it is tried again while this page is open.';
/** The lines said while no session ran (Sessions: a session runs from Start to Stop, desktop or streamer). */
export const OUTSIDE_STREAM = 'Lines said outside a session';
export const WRITE_PAGE = 'Write this session as a page';
export const WRITING_PAGE = 'Writing the page';
export const PAGE_FAILED = 'The page could not be written.';
export const PAGE_SAFE_TO_DELETE = 'It is safe to delete: it is made again each time you ask.';
export const pageWrittenLine = (w: { path: string; lines: number }): string => `Written, ${w.lines} ${w.lines === 1 ? 'line' : 'lines'}, to ${w.path}.`;
/** The fresh rows the page keeps for its open lists; older ones are read again from the file when a list opens. */
export const FRESH_MAX = 1000;

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

/** The header line: where the file is (said from the Nakama folder or the data folder, never the home folder), how big,
 *  how many rows, the last save, and what is waiting. Before the bases load, the file is its name alone. */
export function headerText(status: RecordStatus, bases: PathBases = {}): string {
  if (!status.on) return STORE_OFF;
  const parts = [
    displayPath(status.path, bases),
    formatBytes(status.bytes),
    plural(status.rows, 'row', 'rows'),
    status.lastSavedAt === null ? NOTHING_SAVED : `last saved ${new Date(status.lastSavedAt).toLocaleString()}`,
    plural(status.waiting, 'line waiting', 'lines waiting'),
  ];
  if (status.saving === false) parts.push(SAVING_IS_OFF);
  if (status.failed) parts.push(plural(status.failed, 'write failed', 'writes failed'));
  if (status.dropped) parts.push(plural(status.dropped, 'waiting line dropped', 'waiting lines dropped'));
  return parts.join(' · ');
}

/**
 * An open list with the rows saved since: a fresh row joins only when the list's end has been reached (else the next
 * page will bring it), only when it belongs to the list, and never twice.
 */
export function mergeFresh(
  loaded: readonly RecordLine[], fresh: readonly RecordLine[],
  opts: { atEnd: boolean; belongs: (row: RecordLine) => boolean; newestFirst?: boolean },
): RecordLine[] {
  if (!opts.atEnd) return [...loaded];
  const have = new Set(loaded.map((r) => r.id));
  const added = fresh.filter((r) => opts.belongs(r) && !have.has(r.id));
  return opts.newestFirst ? [...added.reverse(), ...loaded] : [...loaded, ...added];
}
