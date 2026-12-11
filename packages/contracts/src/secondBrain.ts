/**
 * THE SECOND BRAIN's contract.
 *
 * Two writers, split by kind. The daemon writes the critical records (viewers, chat, sessions, logs) into
 * `nakama-memory.db`, as it always did. The Data Scientist owns the notes, the notebook and their index in the same
 * file: it writes them only as OPERATION LINES in its reply, and a gate inside the daemon checks each one and applies
 * it. The Data Scientist keeps no tools; the gate is its hand.
 *
 * Protected data: a record the daemon owns, and anything marked protected, is never deleted by an operation. Only
 * the user's own reset removes it.
 */

/** The default pillars of a fresh install: the groups notes are filed under. A pillar is the user's to rename or remove. */
export const DEFAULT_PILLARS = [
  { id: 'mind', title: 'Mind', about: 'What you think about and work on: interests, games, work, learning, opinions.' },
  { id: 'body', title: 'Body', about: 'How you are doing: health, energy, sleep, schedule.' },
  { id: 'soul', title: 'Soul', about: 'What matters to you: values, goals, mood, relationships, your community.' },
] as const;

/** The file at the top of the notes folder that lists the pillars. The user may edit it; it is read, never guessed. */
export const PILLARS_FILE = 'Pillars.md';

/** The two folders of Markdown the index covers. */
const NOTE_ROOTS = ['notes', 'notebook'] as const;
export type NoteRoot = (typeof NOTE_ROOTS)[number];

/** The word that starts an operation line in the Data Scientist's reply, the one that starts a query, and the one
 *  that starts its single line for the Brain. Anything else in the reply is ignored. */
export const OP_WORD = 'OP';
export const QUERY_WORD = 'QUERY';
export const SAY_WORD = 'SAY';
/** The most operation lines one reply may carry, and the characters kept of one note body. */
export const OPS_PER_REPLY_MAX = 12;
export const NOTE_BODY_MAX_CHARS = 6_000;
export const NOTE_LINE_MAX_CHARS = 600;
/** How deep a note may sit: `pillar/thread/thread/note`. */
export const NOTE_DEPTH_MAX = 4;
/** A folder or note name: lowercase letters, digits and hyphens, starting with a letter or a digit. */
export const NOTE_SEGMENT = /^[a-z0-9][a-z0-9-]{0,39}$/;

/** One operation, as the Data Scientist writes it after `OP ` on one line of JSON. `in` is the folder it acts in. */
export type NoteOp =
  | { do: 'folder'; in: NoteRoot; path: string; title?: string; about?: string }
  | { do: 'write'; in: NoteRoot; path: string; title: string; body: string; pillars?: Record<string, number>; tags?: string[]; kind?: string; links?: string[]; session?: string; viewers?: string[] }
  | { do: 'append'; in: NoteRoot; path: string; line: string }
  | { do: 'move'; in: NoteRoot; from: string; to: string }
  | { do: 'delete'; in: NoteRoot; path: string }
  /** A folder renamed, or deleted with everything in it (round 2, decision b). Never applied on arrival: the gate parks
   *  it as ONE pending operation that applies only when BOTH confirmations name its id (`PendingFolderOp`). */
  | { do: 'rename-folder'; in: NoteRoot; path: string; to: string }
  | { do: 'delete-folder'; in: NoteRoot; path: string }
  /** Read one note, or all of them, into the index again. */
  | { do: 'reindex'; in?: NoteRoot; path?: string }
  /** Remove one row of a table of the notes index by its id (a stale thread, a dead link). */
  | { do: 'forget'; table: string; id: number };
export type NoteOpName = NoteOp['do'];
export const NOTE_OP_NAMES: readonly NoteOpName[] = ['folder', 'write', 'append', 'move', 'delete', 'reindex', 'forget', 'rename-folder', 'delete-folder'];

/**
 * WHAT A NOTES JOB CAN DO, ONCE (acceptance 6). A live session showed
 * the Brain's book and the Data Scientist's disagreeing (the Brain asked for a note's delete "with a confirmation id";
 * only a folder change has one). Both books are written from this table, and a test reads both and the gate against it.
 * `held`: the gate parks it with an id for the two confirmations (the spoken yes through `notes_confirm`, and the app's
 * pop-up). Every other action is done when the job runs, and its result comes back to the Brain as a turn.
 */
interface NoteJobAction {
  op: NoteOpName; does: string; held: boolean;
  /** Held for the streamer's next spoken yes, with no id the Brain must say (`secondBrain/theYes.ts`, promise 3). */
  yes?: boolean;
  /** What of this action changes a note that is ALREADY there, for a job the streamer asked for: that part waits for the
   *  spoken yes too, while `does` (a new note) is done when the job runs. */
  changes?: string;
}
export const NOTE_JOB_ACTIONS: readonly NoteJobAction[] = [
  { op: 'folder', does: 'make a folder', held: false },
  { op: 'write', does: 'write a new note', held: false, changes: 'replace a note' },
  // An added line loses nothing the streamer wrote: done when the job runs (the notebook's add too).
  { op: 'append', does: 'add a line to a note in the notes', held: false, yes: false },
  { op: 'move', does: 'move a note (or rename it)', held: false, yes: true },
  { op: 'delete', does: 'delete a note', held: false, yes: true },
  { op: 'rename-folder', does: 'rename a folder', held: true },
  { op: 'delete-folder', does: 'delete a folder', held: true },
];
const orList = (words: readonly string[]): string => (words.length > 1 ? `${words.slice(0, -1).join(', ')} or ${words[words.length - 1]}` : words.join(''));
/** The actions a job does when it runs, and the ones held for two confirmations, in plain words. */
export const NOTE_JOB_DONE_WORDS = orList(NOTE_JOB_ACTIONS.filter((a) => !a.held && !a.yes).map((a) => a.does));
/** The actions held until the streamer's next spoken yes (a change, rename, move or delete of a note that is there), in plain words. */
export const NOTE_JOB_YES_WORDS = orList([...NOTE_JOB_ACTIONS.flatMap((a) => (a.changes ? [a.changes] : [])), ...NOTE_JOB_ACTIONS.filter((a) => a.yes).map((a) => a.does)]);
export const NOTE_JOB_HELD_WORDS = orList(NOTE_JOB_ACTIONS.filter((a) => a.held).map((a) => a.does));

/** The tables the Data Scientist owns: the notes index. Every other table of the file is the daemon's. */
export const NOTES_TABLES = ['notes', 'note_pillars', 'note_links', 'pillars', 'threads', 'notes_fts'] as const;

/** Why the gate refused an operation. Nakama's own words for each are in the daemon (`secondBrain/gate.ts`). */
export type OpRefusal =
  | 'not_an_operation' | 'bad_path' | 'too_deep' | 'outside' | 'no_such_note' | 'exists' | 'no_such_pillar'
  | 'protected' | 'protected_table' | 'notebook_needs_the_user' | 'pillar_needs_the_user' | 'too_long' | 'unavailable'
  /** Round 2: a pending folder operation's id that is not held, or has run out; one whose files changed since it was
   *  asked; a folder that is not there; a day note written at the wrong path; a folder change with no companion On. */
  | 'no_such_pending' | 'expired' | 'changed' | 'no_such_folder' | 'not_the_day_note' | 'needs_the_companion'
  /** A folder rename or delete is asked only on the user's own word: never by a timed pass or review. */
  | 'folder_needs_the_user'
  /** The Second brain tab: General's locked core, or a General path that is not one of the two About notes. */
  | 'locked'
  /** A fact about the streamer is filed only from the streamer's own word (a job the user asked for, or a learning
   *  pass's turn that read the streamer's own voice and nothing else). */
  | 'about_you_needs_the_user'
  /** Rulings 2 and F2: a fact about the companion is filed only from the streamer's voice (a job
   *  the user asked for, a learning pass's `mic` turn, or a timed pass that was shown nothing else). Chat, alerts,
   *  events, helper rows and the companion's own lines never write it. */
  | 'about_companion_needs_the_voice'
  /** The security read's F4 and F5: a learning pass's turn that read chat, alerts and the rest only adds. It appends,
   *  writes a note that is not there yet in a folder that is, or writes a viewer's note under soul/people. It never
   *  deletes, moves, replaces or makes a folder. */
  | 'stream_adds_only'
  /** The panel's Forget: only a note the learning pass wrote, never General or a protected note. */
  | 'not_learned'
  /** Promise 3: a job writes no note into the streamer's
   *  notebook; the Brain keeps it with its own rows, each on the streamer's spoken yes. */
  | 'notebook_by_its_rows'
  /** Promise 3: a note is deleted only for a job the streamer asked for, after their spoken yes. */
  | 'delete_needs_the_yes'
  /** A held note change whose note changed between the hold and the yes: refused, never applied over the newer text. */
  | 'note_changed'
  /** A note whose change waits for the streamer's spoken yes: a job the streamer did not ask for (a pass, a learning
   *  pass, the weekly review, a session's end) leaves it alone until the yes settles it, so the yes never meets a note
   *  that moved under it. */
  | 'held_for_the_yes'
  /** Ruling B: a note already in the notes is changed, added to or moved only for a job the
   *  streamer asked for, on their spoken yes. Any other job (a pass, a learning pass, the weekly review, a session's
   *  end) is refused it; it may still add a new note, and the two About notes keep their own rule. */
  | 'note_needs_the_yes';

export interface OpResult {
  op: NoteOpName | 'unknown';
  ok: boolean;
  /** Where it landed (`notes/mind/chess`), when it did. */
  path?: string;
  why?: OpRefusal;
  /** A folder rename or delete: parked, waiting for both confirmations. */
  pending?: PendingFolderOp;
  /** A note's change or delete: held, waiting for the streamer's next spoken yes (promise 3). */
  waits?: PendingNoteOp;
}

/** How long a held note change waits for the streamer's spoken yes before it is dropped. */
export const NOTE_YES_TTL_MS = 5 * 60_000;
/** ONE note change held for the streamer's next spoken yes (`secondBrain/theYes.ts`). A sentence that is not a yes
 *  drops it; a daemon restart drops it. */
export interface PendingNoteOp {
  id: string;
  root: NoteRoot;
  /** The note it changes (a move's `from`). */
  path: string;
  action: 'delete' | 'write' | 'append' | 'move';
  createdAt: number;
  expiresAt: number;
  /** The Data seat's operation line as the gate read it, applied as it is on the yes (a delete needs none). */
  change?: Record<string, unknown>;
  /** The change in one line, for the Brain to say back before it asks "are you sure". */
  said?: string;
  /** The note's text when it was held (sha-256): a note that changed since refuses the held change. */
  stamp?: string;
  /** The asked notes job that held it (the job runner's id): a yes heard while that job was on its way releases it. */
  ask?: number;
  /** The held changes of the same note, from an earlier ask, that this one replaced (one held change per note). */
  replaces?: string[];
  /** The record row the ask came from (the Brain's `notes_job` row), kept so the op log names it at the yes. */
  row?: string;
}

/** The named questions the index answers (the database chapter). `QUERY {"q":"search","words":"…"}`. `read` returns one
 *  note's own text; `path` is the note's path inside
 *  its folder, or its title; `in` absent tries the notes, then the notebook. */
export type NoteQuery =
  | { q: 'search'; words: string }
  | { q: 'pillar'; pillar: string; thread?: string }
  | { q: 'links'; kind: 'note' | 'session' | 'viewer'; target: string }
  | { q: 'recent' }
  | { q: 'tree' }
  | { q: 'read'; in?: NoteRoot; path: string };
export const NOTE_QUERY_NAMES = ['search', 'pillar', 'links', 'recent', 'tree', 'read'] as const;
/** The characters of the notes read in one job that reach the Data Scientist and the Brain (it fits a helper's result). */
export const NOTE_READ_MAX_CHARS = 2_400;
/** A read of a note that is not there: the plain words, never an invented body. */
export const NOTE_MISSING = "I don't have that note";

/** One note of the index, as a query answers it. */
export interface IndexedNote {
  root: NoteRoot;
  /** Inside its folder, forward slashes, with `.md`. */
  path: string;
  title: string;
  kind: string | null;
  pillar: string | null;
  thread: string | null;
  pillars: Record<string, number>;
  tags: string[];
  created: string | null;
  updated: string | null;
  protected: boolean;
  /** A few words around the match, for a search. */
  snippet?: string;
}

/** The Data Scientist's jobs. `learn` is the learning loop; `digest` is the
 *  session digest: a short summary of the session so far, saved as a record row. */
const JOB_KINDS = ['asked', 'pass', 'session-end', 'weekly', 'learn', 'digest'] as const;
export type JobKind = (typeof JOB_KINDS)[number];
/** The pass's default period, and the weekly review. The pass and the digest are timed by Settings (`dataCli`, read
 *  through `readDataCliTimers` in settings.ts); this is the pass's default there. */
export const PASS_EVERY_MS = 10 * 60_000;
/** A session digest is at most this long (checked before it is saved). */
export const DIGEST_MAX_CHARS = 600;
export const WEEKLY_EVERY_MS = 7 * 24 * 60 * 60_000;
/** Jobs that may wait at once; one more is refused, and the Brain is told. */
export const JOBS_WAITING_MAX = 8;

/** The Brain's row that hands the Data Scientist a notes job, and the data seat's call behind it. */
export const NOTES_JOB_ROW = 'notes_job';
export const NOTES_JOB_CALL = 'notes_job';

/** The books: one per CLI, in one shape, and a shared shelf that starts empty. Folder names under `spellbook/`. */
export const HELPER_BOOKS = { data: 'data-scientist', chat: 'chat' } as const;
export const SHARED_SHELF = 'shared';

/** `GET /api/second-brain/status`. */
export interface SecondBrainStatus {
  v: 1;
  /** The index can be written (the memory file is open and writable). */
  index: boolean;
  /** Full-text search runs on SQLite's own FTS5; false: the plain fallback. */
  fts: boolean;
  notes: number;
  pillars: Array<{ id: string; title: string; isDefault: boolean; notes: number }>;
  jobs: { waiting: number; running: JobKind | null; done: number; refused: number; lastPassAt: number | null; /** When the last learning pass landed. */ learnedAt?: number | null };
}

/** The user's reset (`POST /api/second-brain/reset`). `defaults` puts the default pillars back and removes nothing.
 *  `all` deletes what the companion has learned: the notes, their index and the record. */
export const RESET_SCOPES = ['defaults', 'all'] as const;
type ResetScope = (typeof RESET_SCOPES)[number];
/** The words the user types to confirm `all`. */
export const RESET_CONFIRM = 'DELETE ALL MY DATA';
export interface ResetRequest { scope: ResetScope; confirm?: string; includeNotebook?: boolean }
export interface ResetResult { scope: ResetScope; pillars: number; notesRemoved: number; recordRows: number; removedFromNotebook: number }

// ── ROUND 2: folders behind two confirmations, day notes ──

/** The Brain's row that carries the streamer's spoken yes to a pending folder operation, and its call on the data seat. */
export const NOTES_CONFIRM_ROW = 'notes_confirm';
export const NOTES_CONFIRM_CALL = 'notes_confirm';
/** How long a pending folder operation waits for its two confirmations before its id refuses. */
export const FOLDER_OP_TTL_MS = 5 * 60_000;
/** The most file names one pending operation lists (the count is always whole). */
export const PENDING_FILES_LISTED_MAX = 40;

export type FolderAction = 'rename' | 'delete';
/** Where a folder operation was asked from: the Data Scientist's job, or the app's Notebook tab. */
export type FolderOpFrom = 'data' | 'app';

/** ONE pending folder operation. It applies only when `spoken` and `popup` are both true; a second request for the
 *  same folder replaces it; a daemon restart drops it. */
export interface PendingFolderOp {
  id: string;
  root: NoteRoot;
  folder: string;
  action: FolderAction;
  /** The new path, for a rename. */
  to?: string;
  /** The files that go (a delete) or move (a rename), inside the folder's root, at most `PENDING_FILES_LISTED_MAX`. */
  files: string[];
  fileCount: number;
  from: FolderOpFrom;
  /** The record row a Data-seat folder change came from (the Brain's `notes_job` row); the app's own has none. */
  row?: string;
  createdAt: number;
  expiresAt: number;
  /** Confirmation 1: the streamer's spoken yes, carried by the Brain's `notes_confirm` row. */
  spoken: boolean;
  /** Confirmation 2: the app's pop-up, Yes clicked. */
  popup: boolean;
}

/** `POST /api/second-brain/folder`: the Notebook tab asks for a folder rename or delete. */
export interface FolderOpRequest { in: NoteRoot; path: string; action: FolderAction; to?: string }
/** A confirmation's answer: the operation as it stands, and whether it ran. */
export interface ConfirmResult { ok: boolean; applied: boolean; pending?: PendingFolderOp; result?: OpResult; why?: OpRefusal }

/** Day notes (decision: days consolidate): every session of one local date folds into ONE note, `<pillar>/days/<date>`. */
export const DAYS_THREAD = 'days';
export const DAY_NOTE_KIND = 'day';
/** The pillar day notes are filed under, while it exists; otherwise the first pillar. */
export const DAYS_PILLAR = 'soul';

// ── THE SECOND BRAIN TAB ──

/**
 * GENERAL: the class beside the pillars. It holds two kinds of thing:
 * - the LOCKED CORE: the spellbook (its chapters, the movements among them) and the protocol (how the Brain and its
 *   helper seats talk back to each other, and the markers that flag events). It is the daemon's own text, built from
 *   code at every read and never stored in the notes: no seat and no user can write it, and no route takes a write.
 * - the two ABOUT notes, living data: `general/about-you.md` (the streamer) and `general/about-companion.md` (the
 *   companion). The agents grow them through the gate, the user edits and clears them in the app. Only About
 *   companion's system description (who it is, from its own package) is locked, and it is never stored in the file.
 * Both About notes ride the Brain's brief as quoted facts, never as instructions; the locked core wins over them.
 */
export const GENERAL_FOLDER = 'general';
export const ABOUT_WHICH = ['you', 'companion'] as const;
export type AboutWhich = (typeof ABOUT_WHICH)[number];
/** Each About note's path inside the notes folder. */
export const ABOUT_NOTE_PATHS: Readonly<Record<AboutWhich, string>> = { you: 'general/about-you.md', companion: 'general/about-companion.md' };
/** Where a companion's About note waits while another companion is in use. */
export const ABOUT_COMPANIONS_FOLDER = 'general/companions';
/** The most characters of each About note the Brain's brief carries, and of the pillars map. */
export const ABOUT_BRIEF_MAX_CHARS = 1_200;
export const PILLARS_MAP_MAX_CHARS = 900;
/** The most threads the map names under one pillar. */
export const PILLARS_MAP_THREADS_MAX = 8;
/** The fence the Brain's brief carries General in. */
export const SECOND_BRAIN_BRIEF_TAG = 'second_brain';

/** One line of the locked protocol: its name and what it does, in Nakama's own words. */
export interface ProtocolEntry { name: string; what: string }

export interface AboutNoteView {
  which: AboutWhich;
  /** Inside the notes folder (`general/about-you.md`). */
  path: string;
  /** The living text, its header left out. Empty when nothing is known yet. */
  body: string;
  updated: string | null;
  /** Who wrote it last: `app`, `user` or `data-scientist`. */
  by: string | null;
}

/** `GET /api/second-brain/general`. The spellbook itself is the one served at `SPELLBOOK_ROUTE`; it is not copied here. */
export interface GeneralView {
  v: 1;
  core: {
    /** The protocol, built from the contracts' own words at every read. */
    protocol: ProtocolEntry[];
    /** The notebook's fixed rules (once part of About companion; they are the system's, not the companion's to grow). */
    rules: string[];
  };
  about: { you: AboutNoteView; companion: AboutNoteView & { system: string[] } };
  /** The pillars map exactly as the Brain's brief carries it, one line per pillar. */
  map: string[];
  /** Where the second brain lives on disk: the Nakama folder and the notes folder inside it. */
  home: { root: string; notes: string };
}

/** The most characters the user may keep in one About note. */
export const ABOUT_EDIT_MAX_CHARS = NOTE_BODY_MAX_CHARS;

// ── THE LEARNING LOOP ──

/** The Brain's row that starts a learning pass on the streamer's spoken ask, and the data seat's call behind it. */
export const NOTES_LEARN_ROW = 'notes_learn';
export const NOTES_LEARN_CALL = 'notes_learn';
/** The three starts (ruling b: any of them may grow About you, and only from `mic` rows). */
export const LEARN_STARTS = ['spoken', 'button', 'wind-down'] as const;
export type LearnStart = (typeof LEARN_STARTS)[number];
/**
 * Where a row of the record came from. Only `mic` is the streamer's own word. `companion` is what the companion said,
 * `helper` a helper or plugin CLI's result (no such row is recorded yet: it is named here for the security read).
 */
const ROW_SOURCES = ['mic', 'chat', 'event', 'companion', 'helper'] as const;
export type RowSource = (typeof ROW_SOURCES)[number];
/**
 * A learning pass's two turns: one over the streamer's own voice alone (it may grow both About notes), and one over
 * everything else (chat, alerts, every line of the companion, helper rows: it may grow neither, and it only adds).
 * The security read's F2: the companion's own spoken lines are no source of About companion,
 * since chat can shape what the companion says; they are read with the rest.
 */
export type LearnTurn = 'mic' | 'others';
/** The header word on every note a turn that read the stream wrote or added to (F4): such a note is data. */
export const STREAM_SOURCE = 'stream';
/** The passes "what I learned" keeps, newest first. */
export const LEARNED_KEPT_MAX = 12;

/** One thing a learning pass changed. `forget`: the panel may delete it (a note it wrote outside General). */
export interface LearnedItem { op: NoteOpName; path: string; from: LearnTurn; forget: boolean }
/** The Data seat's own tidy passes (the tidy skill): what they filed, moved or merged is listed beside the learning
 *  passes, so the streamer sees it afterwards (A3). */
export const TIDY_STARTS = ['pass', 'session-end', 'weekly'] as const;
export type TidyStart = (typeof TIDY_STARTS)[number];
/** One learning pass, or one tidy pass, as "what I learned" shows it. */
/** One operation a pass asked for that was not filed: what it was, where it aimed, and why (plain words). */
export interface NotFiled { op: string; path?: string; why: string }
export interface LearnedPass {
  at: number;
  start: LearnStart | TidyStart;
  /** The record's rows it read, and how many were the streamer's own voice. */
  rows: number;
  mic: number;
  items: LearnedItem[];
  /** The Data Scientist's short lines: what it learned. */
  says: string[];
  refused: number;
  /** A tidy pass: each operation the gate refused, in Nakama's own words for why (a refused op is
   *  never the silent end of a pass). Absent on a pass that had none, and on passes kept before it existed. */
  notFiled?: NotFiled[];
  /** Rows were left for the next pass (the pass reads a capped number of rows). */
  more: boolean;
}
/** `GET /api/second-brain/learned`. */
export interface LearnedView { v: 1; learnedAt: number | null; running: boolean; waiting: boolean; passes: LearnedPass[] }
/** `POST /api/second-brain/learn` answers with this. */
export interface LearnStarted { ok: boolean; started: boolean; why?: 'already' | 'off' | 'full' | 'nothing' }
