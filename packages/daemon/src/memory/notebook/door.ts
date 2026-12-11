/**
 * The notebook's door: the FROZEN contract (§ D2, AMENDMENT 1). The four skill-book rows
 * (`remember`, `add_to_note`, `read_note`, `list_notes`) call this and nothing else. The implementation is
 * `voice.ts`; the factory that builds it is `index.ts` (`createNotebook`). A change here is an
 * amendment.
 *
 * AMENDMENT 2 (the notebook in one turn): the write entries take an optional
 * `reply`, the companion's own spoken words of this answer (the seat call's `reply`, set by the conversation service
 * from the text it spoke, never from the row's words), so a note may carry the companion's suggestion; such a note is
 * always asked first and kept only on the streamer's next spoken yes. The ask line tells the companion it has asked.
 *
 * AMENDMENT 3 (the companion changes only the notebook's notes): two more entries, `updateNote` (the note's text replaced) and
 * `deleteNote`. Each is ALWAYS asked first and runs only on the streamer's next spoken yes, whoever's words they are.
 * The notebook's two seeded pages and the companions' folder are `protected`.
 */
import { keyed, fence, row } from './quote.js';

export { mintSpokenTurn, settledLine, endSpokenTurn, type SpokenTurn } from './token.js';
import type { SpokenTurn } from './token.js';

export type NotebookRefusal =
  | 'not_spoken_turn'   // no token, a forged object, or an ended or expired token
  | 'turn_spent'        // this turn already wrote once
  | 'reads_spent'       // this turn already read or listed 3 times
  | 'no_cue'            // a write, and the streamer's own words hold no keep-cue (D3)
  | 'empty' | 'too_long'
  | 'not_in_transcript' // a write whose text is not the streamer's own (D3)
  | 'bad_name'          // the path breaks the safe-name rule (D1), or names a link
  | 'exists'            // `remember` on a file that exists (use add_to_note)
  | 'no_such_note'      // `add_to_note` or `read_note` on a file that does not exist; `list_notes` on a missing folder
  | 'no_time_cue' | 'bad_time' // a time note: no time word in the transcript; a time in the past or more than 30 days ahead
  | 'no_clock'          // a time note while the keeper is not running (D10): refused out loud in the log
  | 'full'              // a count or size cap (D4)
  | 'rate'              // over the per-hour cap
  | 'protected'         // an update or delete of a seeded page or the companions' folder (AMENDMENT 3)
  | 'unavailable';      // the root is refused (a link), or the disk failed

export type NotebookResult =
  | { ok: true; entry: 'remember' | 'add_to_note'; path: string; kept: string; remind?: string }
  /** Ask before keeping (D3.9): nothing is written yet; the companion says what it would keep. */
  | { ok: true; entry: 'remember' | 'add_to_note'; path: string; asked: string; remind?: string }
  /** AMENDMENT 3: an update or a delete waits for the streamer's spoken yes; `asked` is the new text ('' for a delete). */
  | { ok: true; entry: 'update_note'; path: string; asked: string }
  | { ok: true; entry: 'delete_note'; path: string; asked: string }
  | { ok: true; entry: 'read_note'; path: string; text: string; cut: boolean }
  | { ok: true; entry: 'list_notes'; folder: string; items: ReadonlyArray<{ path: string; kind: 'file' | 'folder'; bytes?: number; updated?: string }>; more: number }
  | { ok: false; why: NotebookRefusal };

export interface NotebookDoor {
  remember(turn: SpokenTurn, words: string, reply?: string): Promise<NotebookResult>;
  addToNote(turn: SpokenTurn, words: string, reply?: string): Promise<NotebookResult>;
  readNote(turn: SpokenTurn, words: string): Promise<NotebookResult>;
  listNotes(turn: SpokenTurn, words: string): Promise<NotebookResult>;
  /** AMENDMENT 3: `[folder/name] TEXT`, the note's text replaced on the streamer's spoken yes. */
  updateNote(turn: SpokenTurn, words: string, reply?: string): Promise<NotebookResult>;
  /** AMENDMENT 3: `folder/name`, the note deleted on the streamer's spoken yes. */
  deleteNote(turn: SpokenTurn, words: string): Promise<NotebookResult>;
}

/** `2026-11-14T18:00:00-08:00` as `18:00 on 2026-11-14`: the local time the door stored, read from its own text. */
export function atText(remind: string): string {
  const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/.exec(remind);
  return m ? `${m[2]} on ${m[1]}` : remind;
}

/** Any result as the seat's answer to the brain: a read or list is one `<notebook_answer>` fence of quoted lines; a
 *  write is one plain line. A refusal is never an error to speak: the brain just says it could not keep it. */
export function answerText(r: NotebookResult): string {
  if (!r.ok) return `not kept: ${r.why.replace(/_/g, ' ')}`;
  if (r.entry === 'read_note') {
    return fence('notebook_answer', [keyed('path', r.path), ...r.text.split(/\r?\n/).map(row)]);
  }
  if (r.entry === 'list_notes') {
    const rows = [keyed('folder', r.folder || '(the notebook)'), ...r.items.map((i) => keyed(i.path, i.kind))];
    if (r.more > 0) rows.push(row(`${r.more} more`));
    return fence('notebook_answer', rows);
  }
  if (r.entry === 'delete_note' || r.entry === 'update_note') return r.entry === 'delete_note'
    ? `asked: the streamer's next spoken yes deletes ${r.path}; ask them "are you sure", then say nothing more about it`
    : `asked: the streamer's next spoken yes replaces the text of ${r.path} with ${JSON.stringify(r.asked)}; you have asked, so say nothing more about it`;
  // The ask names the note and, for a time note, its time, so the yes confirms both (review findings 1 and 2).
  const when = r.remind ? ` at ${atText(r.remind)}` : '';
  // AMENDMENT 2: the companion has already asked aloud, so the line says so (the walk's second "awaiting your yes").
  if ('asked' in r) return `asked: the streamer's next spoken yes keeps ${JSON.stringify(r.asked)} in ${r.path}${when}; you have asked, so say nothing more about it`;
  return `kept: ${r.path}${when}`;
}
