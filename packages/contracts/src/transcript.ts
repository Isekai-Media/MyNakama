/**
 * THE SESSION TRANSCRIPT: the full history of what occurred. One plain-text file per companion session, in the lifecycle log's folder
 * (`<dataDir>/sessions/<day>/`), beside the per-CLI files. Each CLI's own file still holds that one process's raw
 * output; this file holds the session: what the mic heard, what was said to the companion, every reply, what the
 * helper CLIs answered, and the stream's alerts.
 *
 * Every line is one line: text is flattened (line breaks, tabs and control characters become spaces) and cut to
 * `TRANSCRIPT_TEXT_MAX_CHARS`, so no text a viewer wrote can forge a line of its own. The file is data for the
 * streamer to read; nothing reads it back into a CLI.
 */

/**
 * Where a line came from.
 * - `heard`: a sentence the mic heard that was not sent (wake mode, no wake word): only under scope `everything`.
 * - `asked`: a sentence the mic sent to the companion, with its fate.
 * - `companion`: the Brain's reply, as its CLI wrote it (spoken or not: the ask's fate says which).
 * - `said`: a line the companion said aloud that no CLI reply in this file holds (an alert's thanks, a manual say).
 * - `helper`: a helper CLI's answer (the data or chat seat): what the CLIs did.
 * - `chat`: a viewer's chat line: only under scope `everything`.
 * - `event`: a stream alert (follow, raid, cheer …).
 * - `plugin`: an agent that connected through the plugin door (its actions). Its place in the shape; nothing writes it
 *   yet (plugin door design, 2026-12-01, § R1).
 * - `nakama`: the file's own notes (opened, the scope changed, closed).
 */
export const TRANSCRIPT_SOURCES = ['heard', 'asked', 'companion', 'said', 'helper', 'chat', 'event', 'plugin', 'nakama'] as const;
type TranscriptSource = (typeof TRANSCRIPT_SOURCES)[number];

/**
 * What the file covers, from the save setting ("whether the setting is to capture everything then a transcript
 * captures everything, but if it only captures what's actually said to the brain then that's what it captures"):
 * - `everything`: everything heard, the un-called mic lines and chat included;
 * - `said`: only what was said to the companion, and what came of it (no `heard`, no `chat`).
 */
const TRANSCRIPT_SCOPES = ['everything', 'said'] as const;
export type TranscriptScope = (typeof TRANSCRIPT_SCOPES)[number];

/** The sources only scope `everything` keeps. */
const EVERYTHING_ONLY_SOURCES: readonly TranscriptSource[] = ['heard', 'chat'];

/** The longest text one line keeps; the rest is cut with an ellipsis. */
const TRANSCRIPT_TEXT_MAX_CHARS = 4000;

/** The file's name inside the day folder: `<personaId>-session-<HH-MM-SS>.txt`. */
export const TRANSCRIPT_FILE_MARK = '-session-';

export interface TranscriptLine {
  /** Epoch ms the thing happened (a mic line: when it was heard). The file is written in this order. */
  ts: number;
  source: TranscriptSource;
  /** Who: the streamer, a helper's role, a viewer's display name, a plugin's accepted name. */
  who?: string;
  text: string;
  /** A short code after the text: an ask's fate (`answered`, `unanswered: skipped`), an alert's kind. */
  note?: string;
}

/** Does a file of this scope keep a line from this source? */
export function keepsSource(scope: TranscriptScope, source: TranscriptSource): boolean {
  return scope === 'everything' || !EVERYTHING_ONLY_SOURCES.includes(source);
}

/** One line of text: control characters and every run of whitespace become one space, trimmed, then cut. */
export function flatTranscriptText(text: unknown): string {
  // eslint-disable-next-line no-control-regex
  const flat = String(text ?? '').replace(/\u001b\[[0-9;?]*[ -/]*[@-~]/g, ' ').replace(/[\u0000-\u001f\u007f-\u009f\s]+/g, ' ').trim();
  return flat.length > TRANSCRIPT_TEXT_MAX_CHARS ? `${flat.slice(0, TRANSCRIPT_TEXT_MAX_CHARS - 1)}…` : flat;
}

const LABEL: Readonly<Record<TranscriptSource, string>> = {
  heard: 'heard (not sent)',
  asked: 'to the companion',
  companion: 'companion',
  said: 'companion said',
  helper: 'helper',
  chat: 'chat',
  event: 'event',
  plugin: 'plugin',
  nakama: 'nakama',
};

const pad = (n: number): string => (n < 10 ? `0${n}` : String(n));
/** Local wall-clock time, `HH:MM:SS`. */
function transcriptClock(ts: number): string {
  const d = new Date(ts);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

/** The line as the file holds it: `HH:MM:SS  label (who): text  [note]`. Never more than one line. */
export function formatTranscriptLine(line: TranscriptLine): string {
  const who = line.who ? flatTranscriptText(line.who).slice(0, 60) : '';
  const head = who ? `${LABEL[line.source]} (${who})` : LABEL[line.source];
  const note = line.note ? `  [${flatTranscriptText(line.note).slice(0, 80)}]` : '';
  return `${transcriptClock(line.ts)}  ${head}: ${flatTranscriptText(line.text)}${note}`;
}
