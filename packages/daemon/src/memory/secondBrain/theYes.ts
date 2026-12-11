/**
 * THE YES, STATED ONCE (docs/PROMISES.md, promise 3: "It remembers truthfully, and asks before it changes anything of
 * yours": notes deletes wait for the yes, and second brain changes ask first). Every
 * other file that holds a change for the yes points here.
 *
 * Why neither gate once held (two harness runs): `gate.ts` `apply` parked only `rename-folder`
 * and `delete-folder`, and ran every other operation at once. Its only check on an asked job was `root()`, which
 * refused the notebook to a job the streamer's voice did not START (`ctx.job !== 'asked'`), never to one whose change
 * the streamer had not said yes to. So `OP delete` ran the moment the Data seat wrote it (run 1), and an asked job's
 * `OP {"do":"append","in":"notebook"}` wrote the streamer's notebook with no yes (run 2). The notebook's own yes
 * (`memory/notebook/voice.ts` `settle`, `memory/notebook/checks.ts` `saidYes`) guarded only the Brain's notebook rows.
 *
 * Why a change once ran unasked (deletes and updates both wait for a confirming yes): `yesNeed` returned null for `write`, `append` and `move` in the notes, so an asked job's rewrite, added
 * line, rename or move ran when the job ran, and the streamer heard of it only afterwards.
 *
 * WHO STARTED IT decides (the data CLI may still change and aggregate the data to keep the second brain clean, but
 * whatever a user asks for goes through the second gate): the gate keys
 * on `ctx.job`, which the job runner sets and the Data seat never writes. A job the streamer asked for asks; a pass
 * (timed, learning, review, session end) tidies with no ask, inside the security limits, and its summary says what it
 * did (`jobs.ts`, "what I learned").
 */
import type { JobKind, NoteOpName, NoteRoot } from '@nakama/contracts/secondBrain';

export const YES_RULE = [
  'What needs a yes spoken or typed by the streamer: any delete of a note in the notes; any rewrite, rename or move of a note ',
  'already in the notes that the streamer asked for. What does not ask, so the notes still grow and stay tidy: a new ',
  'note the streamer asked for (and what that same job adds to it), a line the streamer asked to add to a note already ',
  'there, and the timed, learning and review ',
  'passes filing, re-filing and merging what they learned, which never delete and say afterwards what they did. A pass ',
  'leaves a note alone while a change to it waits for the yes, and never re-files the sentences the streamer just ',
  'asked a notes job to file: Nakama keeps those out of it. A held change whose note changed before the yes is ',
  'refused, never applied over the newer text, and the yes is told as not done for it. Who may grant it: only a ',
  'sentence spoken or typed by the streamer, the next one after the change was held, read by Nakama itself (`saidYes`). One early ',
  'yes counts: the FIRST minted sentence after one job was asked, heard while that job is running or next to run, for ',
  'that one job alone, if the job ends within `EARLY_YES_WAIT_MS` (60 s) of it; any sentence in between, or after it ',
  'before the job lands, spoils it, and a sentence the mic only heard (wake on, not woken) is never minted; never chat, ',
  'never a helper\'s report, never the Brain\'s own word. A sentence that is not a yes drops the change. ',
  'The Brain\'s jobs never change the streamer\'s notebook: only the notebook\'s own rows do (`notebook/voice.ts`). ',
  'There, a line the streamer adds to a note by their own sentence, spoken or typed, is kept at once, whatever "Ask before keeping" ',
  'reads, and Nakama says aloud what it added and to which note; a new note the streamer asks to keep waits for the yes ',
  'while "Ask before keeping" is on; with it off, it is kept at once when it is in their own words, with no note name, ',
  'time or person in it; a reminder, a line or note that names a person, a changed or deleted note, and anything the ',
  'companion offers on its own always wait for the yes. ',
  'Renaming or deleting a folder waits for two confirmations: the yes, spoken or typed, and the app\'s pop-up (`gate.ts`, `pending.ts`).',
].join('');

/**
 * THE B1 SWITCH: B1, "a job the streamer did not ask for never changes a note
 * already there", ships OFF until it is ruled on, so the passes file, append, move and merge as on 359d5e8d. Turning it
 * on is this one line, `on: true`, on that ruling. Read only by the B1 line in `yesNeed`; tests flip it in place.
 */
export const NOTES_B1: { on: boolean } = { on: false };

/** The operations that change a note already there (B1); a delete is held on its own line. */
const CHANGES_A_NOTE: ReadonlySet<NoteOpName> = new Set<NoteOpName>(['write', 'append', 'move']);

/**
 * What the yes asks of one Data-seat operation, before it is checked:
 * - `hold`: a delete of a note in the notes (only a job the streamer asked for may write one), or a job the streamer
 *   asked for that changes a note already there: a `write` over it, a `move` (a rename) of it. Held, with an id, until
 *   the streamer's next yes, spoken or typed. An `append` to it is not held: an added line loses
 *   nothing the streamer wrote, and the job's result says what was added.
 * - `refuse`: any note operation in the notebook. A notes job never writes the streamer's notebook: the Brain keeps it
 *   with its own rows (remember, add_to_note, update_note, delete_note), each behind the same yes, spoken or typed, and the "Ask
 *   before keeping" exception. One door to the notebook, so the exception holds by itself.
 * - `refuse` (ruling B, B1; ONLY while `NOTES_B1.on`, shipped off): a job the streamer did NOT ask for (a pass, a learning pass, the
 *   weekly review, a session's end) that changes a note already there: a `write` over it, an `append` to it, a `move`
 *   of it. Only the streamer's own ask, and their yes, changes a note they have; the gate names it `note_needs_the_yes`.
 *   The two About notes keep their own rule (`at.about`: `mayWriteAboutYou`, `mayWriteAboutCompanion`, the 11-28
 *   security ruling), and a delete is held above (then refused for such a job, `delete_needs_the_yes`).
 * - null: nothing more than the gate's own checks: a new note (`exists` false: no note at the path, or one this same
 *   job made), whoever files it, so the second brain still grows by itself (B3); with the switch off, a pass's own
 *   filing and tidying (its own checks keep it from deleting and from rewriting what the mic grew); a folder's rename
 *   or delete (its two confirmations); a reindex (it changes no note).
 *
 * OPTION A (every write to the notes waits for the yes, whatever the op): with `NOTES_B1.on`, the ONE line to change is
 * the B1 line below, marked `B1`: drop `at.exists === true && CHANGES_A_NOTE.has(name) &&` from it, and a job the
 * streamer did not ask for is refused every operation in the notes but the two About notes.
 *
 * `at.exists`: a note is already at the operation's target (a move's `from`); the gate reads it, never the Data seat.
 * `at.about`: the target is one of General's two About notes; the gate reads it from the path.
 */
export function yesNeed(op: { do?: unknown; in?: unknown }, at: { job?: JobKind; exists?: boolean; about?: boolean } = {}): 'hold' | 'refuse' | null {
  const name = op.do as NoteOpName, root = op.in as NoteRoot;
  if (root === 'notebook' && (name === 'write' || name === 'append' || name === 'folder' || name === 'move' || name === 'delete')) return 'refuse';
  if (root === 'notes' && name === 'delete') return 'hold';
  if (NOTES_B1.on && root === 'notes' && at.job !== undefined && at.job !== 'asked' && at.exists === true && CHANGES_A_NOTE.has(name) && !at.about) return 'refuse'; // B1
  // An append is not held: an added line loses nothing the streamer wrote.
  if (root === 'notes' && at.job === 'asked' && at.exists === true && (name === 'write' || name === 'move')) return 'hold';
  return null;
}

/** A held change in one line, for the Brain to say back before it asks "are you sure". */
export function saidOf(op: { do?: unknown; in?: unknown; path?: unknown; from?: unknown; to?: unknown; title?: unknown; body?: unknown; line?: unknown }): string {
  const s = (v: unknown, max: number): string => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '').slice(0, max);
  const at = `${s(op.in, 12)}/${s(op.do === 'move' ? op.from : op.path, 160)}`;
  switch (op.do) {
    case 'write': return `change ${at} to say: "${[s(op.title, 80), s(op.body, 160)].filter(Boolean).join(': ')}"`;
    case 'append': return `add to ${at} the line: "${s(op.line, 160)}"`;
    case 'move': return `move ${at} to ${s(op.in, 12)}/${s(op.to, 160)}`;
    default: return `delete ${at}`;
  }
}

/** What the settled turn says it is doing, one held change. */
export function doingOf(op: { action: string; root: string; path: string; change?: Record<string, unknown> }): string {
  const at = `${op.root}/${op.path}`;
  switch (op.action) {
    case 'write': return `changing ${at}`;
    case 'append': return `adding a line to ${at}`;
    case 'move': return `moving ${at} to ${op.root}/${String(op.change?.to ?? '')}`;
    default: return `deleting ${at}`;
  }
}
