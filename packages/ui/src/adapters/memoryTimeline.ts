/**
 * Adapter: the memory file's saved lines, streams and viewers (`@nakama/contracts/memory`, read through
 * `api/record.ts`) as the kit's Timeline, ListRow and FilterChips props. Pure: the screen reads the daemon and passes
 * the rows in. Everything shown comes from a field the api gives; nothing is guessed.
 */
import type { IconName, TimelineSpeaker, Tone } from '@nakama/kit';
import { PLATFORM_NAMES } from '@nakama/contracts/chatRecord';
import type { RecordLine, RecordLineKind, RecordSession, RecordStatus, RecordViewer } from '../api/record.ts';

/** A line's kind in words (the Memory section's one name for each). */
export const KIND_LABEL: Record<RecordLineKind, string> = { mic: 'mic', chat: 'chat', mention: 'mention', event: 'event', reply: 'companion reply' };
const KIND_ICON: Record<RecordLineKind, IconName> = { mic: 'mic', chat: 'chat', mention: 'bell', event: 'star', reply: 'sparkle' };
/** Colour marks only a mention (the companion was named); every other kind is told by its words and icon. */
const KIND_TONE: Record<RecordLineKind, Tone> = { mic: 'idle', chat: 'idle', mention: 'active', event: 'idle', reply: 'idle' };

export const TEST_MARK = 'test';
export const HIDDEN_MARK = 'hidden';
/** What the session column says for a line said outside any session (Sessions; the constant keeps its name). */
export const NO_STREAM_DATE = 'no session';
/** Who said a line of each kind: the companion's reply, or a person (the user's mic, a viewer's chat or
 *  mention). An event (a follow, a raid) is neither, and keeps the plain ink. */
const KIND_SPEAKER: Record<RecordLineKind, TimelineSpeaker | undefined> = { mic: 'person', chat: 'person', mention: 'person', event: undefined, reply: 'companion' };

interface TimelineEntryProps {
  time: string;
  dateTime: string;
  who: string;
  kind: { label: string; icon: IconName; tone: Tone };
  text: string;
  marks: string[];
  stream?: string;
  speaker?: TimelineSpeaker;
}

type TimelineItem =
  | { type: 'day'; key: string; label: string }
  | { type: 'entry'; key: string; entry: TimelineEntryProps };

const dayKey = (ms: number): string => { const d = new Date(ms); return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`; };
const dayLabel = (ms: number): string => new Date(ms).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });

/** One saved line as a timeline entry. `withStream` names its session (a viewer's lines cross sessions). */
export function timelineEntry(row: RecordLine, withStream: boolean): TimelineEntryProps {
  const at = new Date(row.ts);
  const marks = [...(row.test ? [TEST_MARK] : []), ...(row.hidden ? [HIDDEN_MARK] : [])];
  return {
    time: at.toLocaleTimeString(),
    dateTime: at.toISOString(),
    who: row.who,
    kind: { label: KIND_LABEL[row.kind], icon: KIND_ICON[row.kind], tone: KIND_TONE[row.kind] },
    text: row.text,
    marks,
    ...(withStream ? { stream: row.sessionStartedAt === null ? NO_STREAM_DATE : `session of ${new Date(row.sessionStartedAt).toLocaleDateString()}` } : {}),
    ...(KIND_SPEAKER[row.kind] ? { speaker: KIND_SPEAKER[row.kind] } : {}),
  };
}

/** The lines in the order given, with a divider before the first line of each day. */
export function timelineItems(rows: readonly RecordLine[], withStream: boolean): TimelineItem[] {
  const out: TimelineItem[] = [];
  let day = '';
  for (const row of rows) {
    const k = dayKey(row.ts);
    if (k !== day) { day = k; out.push({ type: 'day', key: `d${row.id}`, label: dayLabel(row.ts) }); }
    out.push({ type: 'entry', key: String(row.id), entry: timelineEntry(row, withStream) });
  }
  return out;
}

/** The kind filter: everything, or one kind; a kind shows a chip only once a line of it is held. */
export type KindFilter = 'all' | RecordLineKind;
const KIND_ORDER: readonly RecordLineKind[] = ['chat', 'mention', 'reply', 'mic', 'event'];

export function kindChips(rows: readonly RecordLine[]): Array<{ id: KindFilter; label: string; count: number }> {
  const count = (k: RecordLineKind) => rows.filter((r) => r.kind === k).length;
  return [
    { id: 'all', label: 'Everything', count: rows.length },
    ...KIND_ORDER.filter((k) => count(k) > 0).map((k) => ({ id: k, label: KIND_LABEL[k], count: count(k) })),
  ];
}

export const byKind = (rows: readonly RecordLine[], kind: KindFilter): RecordLine[] => (kind === 'all' ? [...rows] : rows.filter((r) => r.kind === kind));

const when = (ms: number): string => new Date(ms).toLocaleString();
const minutes = (ms: number): string => { const m = Math.max(1, Math.round(ms / 60_000)); return m < 120 ? `${m} min` : `${Math.round(m / 60)} h`; };

/** A session's name: when it ran (and how long), or that it is still running. */
export function streamTitle(s: RecordSession): string {
  return `${when(s.startedAt)}${s.endedAt === null ? ' · running' : ` to ${when(s.endedAt)}`}`;
}

/** A session's facts on one line: where it was live (or not live), its title and game, how long it ran. */
export function streamDetail(s: RecordSession): string {
  return [
    s.source === 'persona-on' ? 'not live' : s.platforms.join(', '),
    s.title,
    s.game,
    s.endedAt === null ? null : minutes(s.endedAt - s.startedAt),
  ].filter(Boolean).join(' · ');
}

export const streamState = (s: RecordSession): { tone: Tone; label: string } | undefined =>
  (s.endedAt === null ? { tone: 'ok', label: 'Running' } : undefined);

/** A viewer's facts on one line. */
export function viewerDetail(v: RecordViewer): string {
  return `${PLATFORM_NAMES[v.platform] ?? v.platform} · ${v.lineCount} ${v.lineCount === 1 ? 'line' : 'lines'} · last seen ${when(v.lastSeen)}`;
}

/** The memory file's state as a pill: saving, saving off, read only, or not running; before its first answer, reading
 *  (or waiting, when the daemon did not answer). */
/**
 * The header's save-location chip (test round 2026-11-23, F8): where the notes and the memory file are kept, and
 * whether that is the default folder or the person's own. `say` turns the folder into shown words
 * (`lib/displayPath.ts` `displayPlace`), so no home folder is ever shown. The dot is the memory file's state.
 */
export function saveLocation(
  folder: { root: string; isDefault: boolean; fallback?: boolean } | null,
  status: RecordStatus | null,
  failed: boolean,
  say: (path: string) => string,
): { label: string; place: string; tag?: string; tone: Tone } {
  const tone = storePill(status, failed).tone;
  if (!folder) return { label: 'Saved in', place: failed ? 'not known' : '…', tone };
  if (folder.fallback) return { label: 'Saved in', place: say(folder.root), tag: 'Fallback folder', tone: 'warning' };
  return { label: 'Saved in', place: say(folder.root), tag: folder.isDefault ? 'Default' : 'Your folder', tone };
}

export function storePill(status: RecordStatus | null, failed = false): { tone: Tone; label: string } {
  if (status === null) return failed ? { tone: 'idle', label: 'Waiting' } : { tone: 'loading', label: 'Reading' };
  if (!status.on) return { tone: 'idle', label: 'Not running' };
  if (status.state === 'read-only') return { tone: 'warning', label: 'Read only' };
  if (status.saving === false) return { tone: 'idle', label: 'Saving off' };
  return { tone: 'ok', label: 'Saving' };
}
