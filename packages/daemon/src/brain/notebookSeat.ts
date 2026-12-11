/**
 * THE NOTEBOOK ON THE BRAIN BUS: the one adapter between the companion's notebook (`daemon/src/notebook/`, its door
 * frozen on § D2) and the one brain. Three things, each handed to the place that needs it, so the
 * composition root wires the notebook in three lines and nothing else knows both sides:
 *
 * - `spec`: the `notebook` seat for `BrainBus.join`. Its four calls are the skill book's four memory rows
 *   (`remember`, `add_to_note`, `read_note`, `list_notes`); each hands the door the spoken turn's own token and the
 *   row's words, and answers with the door's own text. The door asks before keeping by itself (`asksFirst`), so
 *   Nakama does not ask twice. A call without a live token is the door's refusal, never a write.
 * - `dep`: the conversation service's `notebook` dep: the block and the clock. The token itself is minted, settled
 *   and ended by the conversation service with the notebook's own functions (only that file may name the mint: the
 *   notebook's boundary test), in the spoken turn and nowhere else.
 * - `reminders(conversation)`: the keeper's `ReminderBus`. A timed note is one turn of its own at the gate
 *   (`ConversationService.reminder`).
 *
 * Nothing here reads or writes a file, and nothing here is reachable from a chat mention or an alert: the bus refuses
 * a call from any source but the streamer's voice, and those turns hold no token.
 */
import { NOTEBOOK_SEAT } from '@nakama/contracts/skillBook';
import { answerText, atText, type NotebookDoor, type NotebookResult, type SpokenTurn } from '../memory/notebook/door.js';
import type { ReminderBus } from '../memory/notebook/keeper.js';
import type { ConversationService, ConversationServiceDeps } from '../avatar/conversation.js';
import type { SeatCall, SeatSpec } from './bus.js';

/**
 * AN ADD KEPT WITH NO ASK IS SAID ALOUD: that spoken line replaces the yes. The seat's
 * answer to a kept `add_to_note` is this one line, made here from the door's own result (never the model's words), and
 * the conversation speaks its sentence as the turn's reply, every time (`ConversationService`, `addedSaid`).
 */
const NOTE_ADDED_PREFIX = 'added: ';
const STAMP = /^(\d{4}-\d{2}-\d{2})(?: \d{4})?(?: \d+)?$/;
const day = (d: Date): string => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** The note as it is said: a stamped note of today is "today's note", another stamped one "the note of <date>", a
 *  named one "your <name> note" (its last part, dashes as spaces). */
function noteSaid(path: string, now: Date): string {
  const leaf = path.split('/').pop() ?? path;
  const stamp = STAMP.exec(leaf);
  if (stamp) return stamp[1] === day(now) ? "today's note" : `the note of ${stamp[1]}`;
  return `your ${leaf.replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim()} note`;
}

/** "Added to today's note: we'll be vibe coding as well." */
function addedSentence(path: string, text: string, now: Date): string {
  const line = text.replace(/\s+/g, ' ').trim();
  return `Added to ${noteSaid(path, now)}: ${line}${/[.!?]$/.test(line) ? '' : '.'}`;
}

/**
 * AN ADD HELD FOR THE YES IS ASKED ALOUD BY NAKAMA (phase B1). The door holds
 * an add the streamer's own sentence did not ask for (`memory/notebook/voice.ts`); the seat's answer then carries this line
 * after the door's own `asked:` line, made here from the door's result (never the model's words), and the conversation
 * speaks its question as the turn's reply, with no second prompt (`ConversationService`, `heldSaid`).
 */
const NOTE_HELD_PREFIX = 'held: ';

/** "Shall I add to your war dogs note: Play it on Friday at 9 PM?" A time note names its time. */
export function heldSentence(path: string, text: string, now: Date, remind?: string): string {
  const line = text.replace(/\s+/g, ' ').trim().replace(/[.!?]+$/, '');
  return `Shall I add to ${noteSaid(path, now)}${remind ? ` at ${atText(remind)}` : ''}: ${line}?`;
}

/** The place of a new note as it is said: its folders and name after the notebook's own `notes` or `reminders` root,
 *  dashes and underscores as spaces, "games, war dogs"; a stamped name is no place, so a stamped note in the root is "". */
function placeSaid(path: string): string {
  const parts = path.split('/').filter(Boolean);
  if (parts.length > 1 && (parts[0] === 'notes' || parts[0] === 'reminders')) parts.shift();
  if (parts.length && STAMP.test(parts[parts.length - 1]!)) parts.pop();
  return parts.map((p) => p.replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim()).filter(Boolean).join(', ');
}

/** A NEW NOTE HELD FOR THE YES IS ASKED ALOUD TOO: the sibling of
 *  `heldSentence` for `remember`. "Shall I keep a note in games, war dogs: Play it on Friday at 9 PM?"; a stamped note
 *  "Shall I keep a note: …?"; a time note "Shall I remind you at 21:00 on 2026-12-07: …?". */
export function heldNoteSentence(path: string, text: string, remind?: string): string {
  const line = text.replace(/\s+/g, ' ').trim().replace(/[.!?]+$/, '');
  if (remind) return `Shall I remind you at ${atText(remind)}: ${line}?`;
  const place = placeSaid(path);
  return `Shall I keep a note${place ? ` in ${place}` : ''}: ${line}?`;
}

/** The question to say when a seat's answer is a held add; null for any other answer. */
export function heldSaid(lines: readonly string[] | null | undefined): string | null {
  const held = lines?.find((l) => l.startsWith(NOTE_HELD_PREFIX));
  return held ? held.slice(NOTE_HELD_PREFIX.length).trim() || null : null;
}

/** The sentence to say when a seat's answer is a kept add; null for any other answer. */
export function addedSaid(lines: readonly string[] | null | undefined): string | null {
  const first = lines?.[0];
  return first?.startsWith(NOTE_ADDED_PREFIX) ? first.slice(NOTE_ADDED_PREFIX.length).trim() || null : null;
}

/** What this adapter needs of the notebook (`createNotebook`'s result has all of it). */
export type NotebookForBrain = NotebookDoor & { block(turn: SpokenTurn): string };

export function notebookSeat(notebook: NotebookForBrain, opts: { now?: () => Date } = {}): {
  spec: SeatSpec;
  dep: NonNullable<ConversationServiceDeps['notebook']>;
  reminders: (conversation: Pick<ConversationService, 'reminder'>) => ReminderBus;
} {
  // The companion's own spoken words of this answer ride as `reply` (the door's AMENDMENT 2): its second source.
  const through = (ask: (turn: SpokenTurn, words: string, reply?: string) => Promise<NotebookResult>) => async (call: SeatCall): Promise<string[]> =>
    answerText(await ask(call.turn as SpokenTurn, call.words, call.reply)).split('\n');
  const now = opts.now ?? (() => new Date());
  const added = async (call: SeatCall): Promise<string[]> => {
    const r = await notebook.addToNote(call.turn as SpokenTurn, call.words, call.reply);
    if (r.ok && r.entry === 'add_to_note' && 'kept' in r) return [`${NOTE_ADDED_PREFIX}${addedSentence(r.path, r.kept, now())}`];
    // Held for the yes: the door's own line first (the conversation reads the parked yes from it), then the question.
    if (r.ok && r.entry === 'add_to_note' && 'asked' in r) return [answerText(r), `${NOTE_HELD_PREFIX}${heldSentence(r.path, r.asked, now(), r.remind)}`];
    return answerText(r).split('\n');
  };
  // A new note held for the yes answers the same two lines as a held add: the door's `asked:` line, then the question.
  const remembered = async (call: SeatCall): Promise<string[]> => {
    const r = await notebook.remember(call.turn as SpokenTurn, call.words, call.reply);
    if (r.ok && r.entry === 'remember' && 'asked' in r) return [answerText(r), `${NOTE_HELD_PREFIX}${heldNoteSentence(r.path, r.asked, r.remind)}`];
    return answerText(r).split('\n');
  };
  return {
    spec: {
      id: NOTEBOOK_SEAT,
      source: 'data',
      asksFirst: true,
      calls: {
        remember: remembered,
        add_to_note: added,
        read_note: through((turn, words) => notebook.readNote(turn, words)),
        list_notes: through((turn, words) => notebook.listNotes(turn, words)),
        // AMENDMENT 3: the two changes of a note that exists, each asked first and done on the streamer's spoken yes.
        update_note: through((turn, words, reply) => notebook.updateNote(turn, words, reply)),
        delete_note: through((turn, words) => notebook.deleteNote(turn, words)),
      },
    },
    dep: {
      block: (turn) => notebook.block(turn as SpokenTurn),
      ...(opts.now ? { now: opts.now } : {}),
    },
    reminders: (conversation) => ({ post: (report) => conversation.reminder({ text: report.text, at: report.at }) }),
  };
}
