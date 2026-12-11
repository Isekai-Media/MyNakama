/**
 * THE GATE (build points 2, 3 and 5): the Data Scientist's hand. The Data Scientist is a
 * helper with no tools; what it wants done to the notes it writes as operation lines, and this gate, inside the
 * daemon, checks each one and applies it. Nothing the Data Scientist writes is ever run as a command, a path or SQL:
 * an operation is one of nine named shapes, and anything else is refused.
 *
 * A folder rename or delete (`rename-folder`, `delete-folder`) is never applied on arrival. The gate parks
 * it in its pending store (`pending.ts`), from the Data Scientist's job or from the app's Notebook tab alike, and
 * applies it only when BOTH confirmations name its id: the streamer's spoken yes (the Brain's `notes_confirm` row)
 * and the app's pop-up. One gate, one store, one apply.
 *
 * Promise 3 (`theYes.ts`, the rule stated once): a note's delete, and an asked job's change, rewrite, rename or move of
 * a note already there, is held in a store of the same shape until the streamer's next spoken yes; a held change whose
 * note changed since refuses (`note_changed`). A note operation in the notebook is refused back to the Brain's rows.
 *
 * What the gate holds to, whatever the operation says:
 * - A path is lowercase segments of letters, digits and hyphens (`NOTE_SEGMENT`), at most `NOTE_DEPTH_MAX` deep, never
 *   a device name, and it is written only after the REAL folders are checked (`ensureWritable`): a link or junction
 *   inside the folder never leads out of it.
 * - A note in the notes folder sits under a pillar that exists. A new pillar is made only for a job the user asked
 *   for, or the weekly review.
 * - The notebook is the user's own: it is written only for a job the user's own voice started.
 * - PROTECTED DATA: a note marked `protected: true`, the notebook's two seeded pages, and
 *   every table of the record the daemon owns are never deleted, moved or overwritten here. The refusal is logged
 *   and told back; only the user's reset removes them (`reset.ts`).
 * - Text that goes into a note is made Markdown-safe line by line. A link to another note is made by Nakama from the
 *   operation's `links`, and only to a note the index holds.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { mkdir, readFile, rename, stat, unlink } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import matter from 'gray-matter';
import {
  DAY_NOTE_KIND, DAYS_THREAD, NOTES_TABLES, NOTE_BODY_MAX_CHARS, NOTE_DEPTH_MAX, NOTE_LINE_MAX_CHARS, NOTE_OP_NAMES, NOTE_SEGMENT,
  GENERAL_FOLDER, PENDING_FILES_LISTED_MAX, PILLARS_FILE, STREAM_SOURCE,
  type AboutWhich, type ConfirmResult, type FolderAction, type FolderOpFrom, type FolderOpRequest, type JobKind, type NoteOp, type NoteOpName, type NoteRoot,
  type LearnTurn, type OpRefusal, type OpResult, type PendingFolderOp, type PendingNoteOp, NOTE_YES_TTL_MS,
} from '@nakama/contracts/secondBrain';
import { atomicWriteFile } from '../../core/atomicWrite.js';
import { DEVICE_NAME, ensureWritable } from '../knowledge/paths.js';
import { markdownSafe } from '../knowledge/markdownSafe.js';
import type { NotesIndex } from './notesIndex.js';
import { COMPANIONS_FOLDER } from '../notebook/seed.js';
import { foldNotePath } from '../notebook/names.js';
import { FolderError, exists, filesUnder, moveFolder, removeFolder, retitlePillar } from './folders.js';
import { PendingStore, type ConfirmHalf } from './pending.js';
import { addPillar, readPillars, removePillarLine, renamePillarLine } from './pillars.js';
import { aboutOf } from './general.js';
import { saidOf, yesNeed } from './theYes.js';

/** The notebook's two seeded pages (`memory/notebook/seed.ts`): the user's and the companion's own, never the Data Scientist's to remove. */
const NOTEBOOK_SEEDS = new Set(['about-user.md', 'about-companion.md']);
const WRITTEN_BY = 'data-scientist';
/** The jobs that may change About you: only one the streamer's own voice started. */
const ABOUT_YOU_JOBS: ReadonlySet<JobKind> = new Set<JobKind>(['asked']);

/**
 * May this operation's job change About you? A job the streamer asked for; (ruling b, the learning loop) a
 * learning pass's `mic` turn, the turn shown the streamer's own sentences and nothing else, whichever of the three
 * starts began the pass; or (shape A, 2026-11-29) a ten-minute pass shown only the streamer's own word
 * (`voiceOnly`, set by the job runner from the rows it showed). A turn or pass that carried chat, alerts, a helper's
 * report or the companion's own lines never can. The same rule as About companion; the book says it in the same words.
 */
export function mayWriteAboutYou(ctx: GateContext): boolean {
  return ABOUT_YOU_JOBS.has(ctx.job)
    || (ctx.job === 'learn' && ctx.turn === 'mic')
    || (ctx.job === 'pass' && ctx.voiceOnly === true);
}

/**
 * May this operation's job change About companion? The security read's F2, ruling: it grows from
 * the streamer's voice only, what they say to and about the companion. A job the streamer asked for; a learning pass's
 * `mic` turn; or a ten-minute pass that was shown only the streamer's own word (`voiceOnly`, set by the job runner from
 * the rows it showed, never by the Data Scientist). The companion's own lines never write it (chat can shape them),
 * and neither do chat, alerts, events or helper rows: a turn that was shown any of them is refused.
 */
export function mayWriteAboutCompanion(ctx: GateContext): boolean {
  return ABOUT_YOU_JOBS.has(ctx.job)
    || (ctx.job === 'learn' && ctx.turn === 'mic')
    || (ctx.job === 'pass' && ctx.voiceOnly === true);
}

/** A learning pass's turn that read chat, alerts and the rest (F4, F5): it only adds, and what it touches says so. */
const fromStream = (ctx: GateContext): boolean => ctx.job === 'learn' && ctx.turn === 'others';
/** A viewer's own note (`soul/people/NAME`): the one place the stream turn may write over a note that is there. */
const isPeopleNote = (parts: readonly string[]): boolean => parts.length === 3 && parts[0] === 'soul' && parts[1] === 'people';
/** The `source` a note's header names, or undefined (no header, or one that does not parse). */
const headerSource = (text: string): unknown => { try { return (matter(text).data as Record<string, unknown>).source; } catch { return undefined; } };

/** Nakama's own words for each refusal: what the Data Scientist and the Brain are told. */
export const REFUSAL_WORDS: Record<OpRefusal, string> = {
  not_an_operation: 'that is not one of the operations',
  bad_path: 'the path is not lowercase names of letters, digits and hyphens',
  too_deep: 'the path is too deep',
  outside: 'the path leads outside the notes',
  no_such_note: 'there is no such note',
  exists: 'a note is already there',
  no_such_pillar: 'the first folder is not a pillar',
  protected: 'it is protected: only the user can remove or replace it',
  protected_table: 'that table is the record the daemon keeps: it is never changed here',
  notebook_needs_the_user: "the notebook is the user's: it is changed only when the user asks",
  pillar_needs_the_user: 'a new pillar is made when the user asks, or at the weekly review',
  too_long: 'the text is too long',
  unavailable: 'the notes cannot be written right now',
  no_such_pending: 'no folder change is waiting under that id',
  expired: 'that folder change waited too long and was dropped: ask for it again',
  changed: 'the folder changed after it was asked about: nothing was done, ask for it again',
  no_such_folder: 'there is no such folder',
  not_the_day_note: "a session folds into its own day's note, at the path Nakama named",
  needs_the_companion: 'a folder is renamed or deleted only while your companion is on, since it asks you out loud first',
  folder_needs_the_user: 'a folder is renamed or deleted only when the user asks',
  locked: "that is General's locked core: only the two About notes there can change, and only in place",
  about_you_needs_the_user: 'About you holds what the streamer said themselves: it is changed only for a job the streamer asked for, or from the streamer\'s own voice',
  about_companion_needs_the_voice: 'About companion holds what the streamer said to and about the companion: it is never changed from chat, alerts, a helper\'s report or the companion\'s own lines',
  stream_adds_only: 'a turn that read chat and alerts only adds: append a line, write a new note in a folder that is there, or a viewer\'s note under soul/people; never delete, move, replace or make a folder',
  not_learned: 'only a note the learning pass wrote can be forgotten here',
  notebook_by_its_rows: "the notebook is the streamer's: a notes job never writes there. The Brain keeps it with its own notebook rows (remember, add_to_note, update_note, delete_note), each on the streamer's spoken yes",
  delete_needs_the_yes: 'a note is deleted only for a job the streamer asked for, and only after their spoken yes',
  note_changed: 'the note changed after the streamer was asked about it: nothing was done, ask for it again',
  held_for_the_yes: "a change to that note waits for the streamer's spoken yes: it is left alone until the yes settles it",
  note_needs_the_yes: "that note is already there: only a job the streamer asked for changes it, on their spoken yes. A pass may file a new note instead",
};

interface GateContext {
  /** The job the operation came from. */
  job: JobKind;
  /** A session-end job: the one day note this session folds into (`<pillar>/days/<local date>.md`). */
  dayNote?: string;
  /** A learning pass: which of its turns the operation came from. Only `mic` may grow the About notes; `others` only
   *  adds (`fromStream`). */
  turn?: LearnTurn;
  /** A ten-minute pass whose window held only the streamer's own word, and whose notes were only the tree's names and
   *  the two About notes (F1, F2). Set by the job runner alone. */
  voiceOnly?: boolean;
  /** The streamer's own word for this change is already given: their click in the app (Forget), or the spoken yes that
   *  settled a held delete (`theYes.ts`). Set by the daemon alone, never from a Data-seat line. */
  confirmed?: boolean;
  /** The notes this same job has made (`<rel>.md`), filled by the gate: a line added to one of them is still the new
   *  note, never a change that asks. The job runner hands one set to every operation of a job. */
  made?: Set<string>;
  /** An asked job's id (the job runner's): what it holds is marked with it, and replaces an earlier ask's hold. */
  askId?: number;
  /** The record row the operation came from: the Brain's row the job answers (`notes_job`, a learning ask). Set by the
   *  job runner alone, from its own job; absent when the job has none (a timed pass, a session end, a weekly review). */
  row?: string;
  /** Why there is no row, when the caller knows better than "<job> job" (the app's Forget click). */
  noRow?: string;
}

/** A target the op log may name: a path the gate's own check accepts, so it is a note's name, never a sentence. */
const loggedPath = (raw: unknown): string => { try { return pathSegments(raw).join('/'); } catch { return 'not_a_path'; } };

/**
 * THE FIELDS OF EVERY `secondbrain.op` AND `secondbrain.op-refused` LINE: the id of the record
 * row the op came from, and the op's kind and target, never the said text itself. `row` is the source row, or null
 * with `source` saying plainly that the job has none; `op` is the kind; the target is `root` and `path`, `from` and
 * `to` for a move, `to` for a folder rename, `table` for a forget. Never a body, a line, a title, the job's words or
 * anything said: what was said is in the record under its own rules.
 */
function opLogFields(op: Record<string, unknown>, kind: string, from: { job: JobKind; row?: string | null; noRow?: string }): Record<string, unknown> {
  const source = from.row ? { row: from.row } : { row: null, source: from.noRow ?? `${from.job} job: no source row` };
  const target: Record<string, unknown> = isRoot(op.in) ? { root: op.in } : {};
  if (kind === 'move') { target.from = loggedPath(op.from); target.to = loggedPath(op.to); }
  else if (op.path !== undefined) target.path = loggedPath(op.path);
  if (kind === 'rename-folder' && op.to !== undefined) target.to = loggedPath(op.to);
  if (typeof op.table === 'string' && (NOTES_TABLES as readonly string[]).includes(op.table)) target.table = op.table;
  return { ...source, job: from.job, op: kind, ...target };
}

/** A folder change's fields: its root, folder and new name, and its row (the app's own request has none). By who: `by`. */
const folderLogFields = (op: PendingFolderOp, kind: NoteOpName): Record<string, unknown> =>
  opLogFields({ in: op.root, path: op.folder, ...(op.to ? { to: op.to } : {}) }, kind, { job: 'asked', row: op.row ?? null, ...(op.from === 'app' ? { noRow: "the streamer's folder request in the app: no record row" } : {}) });

/** The same fields for a held change: its own row, kept from the ask that held it to the yes that settles it. */
export const heldOpLogFields = (op: PendingNoteOp): Record<string, unknown> =>
  opLogFields(op.action === 'move' ? { in: op.root, from: op.path, to: op.change?.to } : { in: op.root, path: op.path }, op.action, { job: 'asked', row: op.row ?? null });

/** The notebook's own folder work (`NotebookOwner`): the notebook's names and its disk names are its store's. */
export interface NotebookFolders {
  files(path: string): Promise<string[] | null>;
  remove(path: string): Promise<number>;
  rename(from: string, to: string): Promise<void>;
}

interface GateDeps {
  /** The two folders, read at every operation. */
  roots: () => Record<NoteRoot, string>;
  index: NotesIndex;
  /** A file was written, moved or removed: the lists that show it read it again. */
  changed?: (root: NoteRoot, rel: string) => Promise<void> | void;
  now?: () => Date;
  log?: (fields: Record<string, unknown>, message: string) => void;
  /** The notebook's folder work; absent, a notebook folder cannot be renamed or deleted. */
  notebookFolders?: NotebookFolders;
  /** A folder operation was parked: the Brain is told to ask "are you sure", the app shows its pop-up. */
  onPending?: (op: PendingFolderOp) => void;
  /** A pending operation's id (tests). */
  pendingId?: () => string;
}

class Refused extends Error {
  constructor(readonly why: OpRefusal) { super(why); }
}
const refuse = (why: OpRefusal): never => { throw new Refused(why); };

const isRoot = (v: unknown): v is NoteRoot => v === 'notes' || v === 'notebook';
const str = (v: unknown): string => (typeof v === 'string' ? v : '');

/** A path the operation wrote, as checked segments. A trailing `.md` is the note's own and is dropped. */
function pathSegments(raw: unknown): string[] {
  const path = str(raw).trim().replace(/\.md$/i, '');
  if (!path || path.length > 240) refuse('bad_path');
  const parts = path.split('/');
  if (parts.length > NOTE_DEPTH_MAX) refuse('too_deep');
  for (const part of parts) if (!NOTE_SEGMENT.test(part) || DEVICE_NAME.test(part)) refuse('bad_path');
  return parts;
}

/** A note's text as one stamp: a held change refuses when it differs at the yes. */
const stampOf = (text: string): string => createHash('sha256').update(text).digest('hex');

const safeLines =(text: string, max: number): string => text.replace(/\r\n/g, '\n').slice(0, max).split('\n').map((line) => markdownSafe(line).replace(/\s+$/, '')).join('\n').trim();

export class NotesGate {
  constructor(private readonly deps: GateDeps) {}

  private now(): Date { return (this.deps.now ?? (() => new Date()))(); }

  /** Check one operation and apply it. Never throws: a refusal is a result, with its reason. */
  async apply(raw: unknown, ctx: GateContext): Promise<OpResult> {
    const op = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
    const name = (NOTE_OP_NAMES as readonly string[]).includes(str(op.do)) ? (op.do as NoteOpName) : 'unknown';
    try {
      // A table named by any operation is checked first: nothing here ever reaches a table of the daemon's record.
      if (typeof op.table === 'string' && !(NOTES_TABLES as readonly string[]).includes(op.table)) refuse('protected_table');
      if (name === 'unknown') refuse('not_an_operation');
      // A note whose change waits for the yes is left alone by every job the streamer did not ask for, until the yes
      // settles it: a pass that re-filed it first would make the yes refuse (`note_changed`).
      if (ctx.job !== 'asked' && !ctx.confirmed && this.touchesHeld(op, name)) refuse('held_for_the_yes');
      // Promise 3, the yes (`theYes.ts`): the notebook is the Brain's rows', and a delete, or an asked change of a note
      // that is there, waits for the yes. Whether a note is there is read here, never taken from the Data seat.
      const target = await this.target(op, name);
      const need = yesNeed(op, { job: ctx.job, exists: target !== null && !ctx.made?.has(target), about: target !== null && aboutOf(target) !== null });
      // Ruling B, B1: in the notes a refusal is a note already there that only the streamer's ask and yes may change.
      if (need === 'refuse') refuse(op.in === 'notes' ? 'note_needs_the_yes' : ctx.job === 'asked' ? 'notebook_by_its_rows' : 'notebook_needs_the_user');
      if (need === 'hold' && !ctx.confirmed) {
        if (ctx.job !== 'asked') refuse('delete_needs_the_yes');
        const waits = await this.hold(op, name as PendingNoteOp['action'], ctx.askId, ctx.row);
        return { op: name, ok: true, path: `${waits.root}/${waits.path}.md`, waits };
      }
      if (name === 'rename-folder' || name === 'delete-folder') {
        // Never applied on arrival: parked for both confirmations, and only on the user's own word.
        if (ctx.job !== 'asked') refuse('folder_needs_the_user');
        const pending = await this.park({ in: op.in, path: op.path, action: name === 'rename-folder' ? 'rename' : 'delete', to: op.to }, 'data', ctx.row);
        return { op: name, ok: true, path: `${pending.root}/${pending.folder}`, pending };
      }
      const path = await this.run(op as unknown as NoteOp, ctx);
      // A note this job made new stays new for the rest of the job.
      if (name === 'write' && ctx.made && path?.startsWith('notes/') && (target === null || ctx.made.has(target))) ctx.made.add(path.slice('notes/'.length));
      this.deps.log?.({ evt: 'secondbrain.op', ...opLogFields(op, name, ctx) }, 'The gate applied one operation of the Data Scientist.');
      return { op: name, ok: true, ...(path ? { path } : {}) };
    } catch (err) {
      const why: OpRefusal = err instanceof Refused ? err.why : err instanceof FolderError ? err.why
        : (err as { code?: string }).code === 'KNOWLEDGE_OUTSIDE' ? 'outside'
        : /protected/.test(err instanceof Error ? err.message : '') ? 'protected' : 'unavailable';
      // An unexpected failure names its code, never its message (a message can quote what it failed on).
      this.deps.log?.({ evt: 'secondbrain.op-refused', ...opLogFields(op, name, ctx), why, ...(why === 'unavailable' ? { err: (err as { code?: string }).code ?? (err instanceof Error ? err.name : 'unknown') } : {}) },
        'The gate refused one operation of the Data Scientist.');
      return { op: name, ok: false, why };
    }
  }

  // ── Folder rename and delete, behind two confirmations (rulings 1 to 5) ──

  private heldStore: PendingStore | null = null;
  /** The pending store, made on first use (the deps are set by then). */
  private get held(): PendingStore {
    return (this.heldStore ??= new PendingStore<PendingFolderOp>({ now: () => this.now().getTime(), ...(this.deps.pendingId ? { id: this.deps.pendingId } : {}),
      same: (a, b) => a.root === b.root && a.folder === b.folder }));
  }

  // ── PROMISE 3: a note's delete, held for the streamer's next spoken yes (`theYes.ts`) ──

  private notesStore: PendingStore<PendingNoteOp> | null = null;
  private get heldNotes(): PendingStore<PendingNoteOp> {
    return (this.notesStore ??= new PendingStore<PendingNoteOp>({ now: () => this.now().getTime(), ttlMs: NOTE_YES_TTL_MS,
      ...(this.deps.pendingId ? { id: this.deps.pendingId } : {}), same: (a, b) => a.root === b.root && a.path === b.path && a.action === b.action }));
  }

  /** The note in the notes an operation would change (`<rel>.md`), when one is there; null for anything else. */
  private async target(op: Record<string, unknown>, name: NoteOpName | 'unknown'): Promise<string | null> {
    if (op.in !== 'notes' || (name !== 'write' && name !== 'append' && name !== 'move')) return null;
    try {
      const rel = `${pathSegments(name === 'move' ? op.from : op.path).join('/')}.md`;
      return (await this.read('notes', rel)) === null ? null : rel;
    } catch { return null; }
  }

  /** Check a held change as the run would, then hold it with the note's text stamped. Nothing on disk changes here. */
  private async hold(op: Record<string, unknown>, action: PendingNoteOp['action'], ask?: number, row?: string): Promise<PendingNoteOp> {
    if (!isRoot(op.in)) refuse('bad_path');
    const root = op.in as NoteRoot;
    const parts = pathSegments(action === 'move' ? op.from : op.path);
    if (action === 'move') {
      const to = pathSegments(op.to);
      if (root === 'notes' && (to[0] === GENERAL_FOLDER || parts[0] === GENERAL_FOLDER)) refuse('locked');
      await this.underPillar(root, to);
      if ((await this.read(root, `${to.join('/')}.md`)) !== null) refuse('exists');
    } else if (!this.general(root, parts, { job: 'asked' }) && action === 'write') await this.underPillar(root, parts);
    if (action === 'write' && (!markdownSafe(str(op.title)).trim() || !safeLines(str(op.body), NOTE_BODY_MAX_CHARS))) refuse('not_an_operation');
    if (action === 'append' && !markdownSafe(str(op.line)).trim()) refuse('not_an_operation');
    const rel = `${parts.join('/')}.md`;
    const old = await this.read(root, rel);
    if (old === null) return refuse('no_such_note');
    if (action !== 'append' && this.isProtected(root, rel, old)) refuse('protected');
    // One held change per note per ask: an ask that holds a change of a note an
    // earlier ask still holds replaces it, said and logged, so one yes settles the one change the streamer heard last.
    const path = parts.join('/');
    const older = this.heldNotes.list().filter((h) => h.root === root && h.path === path && (ask === undefined || h.ask !== ask));
    for (const h of older) this.heldNotes.drop(h.id);
    const waits = this.heldNotes.park({ root, path, action, said: saidOf(op), stamp: stampOf(old),
      ...(action === 'delete' ? {} : { change: { ...op } }), ...(ask !== undefined ? { ask } : {}), ...(row ? { row } : {}),
      ...(older.length ? { replaces: older.map((h) => h.id) } : {}) });
    this.deps.log?.({ evt: 'secondbrain.note-held', id: waits.id, root, path: waits.path, action, ...(ask !== undefined ? { ask } : {}) }, "A note's change waits for the streamer's spoken yes.");
    if (older.length) this.deps.log?.({ evt: 'secondbrain.note-replaced', ids: older.map((h) => h.id), by: waits.id, root, path }, "A held note change was replaced by a newer ask's change of the same note.");
    return waits;
  }

  /** Would this operation write, add to, move (from or to) or delete a note whose change waits for the yes? */
  private touchesHeld(op: Record<string, unknown>, name: NoteOpName | 'unknown'): boolean {
    if (!isRoot(op.in) || (name !== 'write' && name !== 'append' && name !== 'move' && name !== 'delete')) return false;
    const held = this.heldNotes.list().filter((h) => h.root === op.in);
    if (!held.length) return false;
    const aimed = (name === 'move' ? [op.from, op.to] : [op.path]).flatMap((p) => { try { return [pathSegments(p).join('/')]; } catch { return []; } });
    return held.some((h) => aimed.includes(h.path));
  }

  /**
   * The yes's own check, before its line is said: has this held change's note changed since it was held? The same
   * stamp `applyHeld` checks, read at once (the mic's settler cannot wait), so a change that will refuse is never told
   * to the streamer as being done.
   */
  heldNoteChanged(op: PendingNoteOp): boolean {
    if (!op.stamp) return false;
    try { return stampOf(readFileSync(join(this.base(op.root), ...`${op.path}.md`.split('/')), 'utf8')) !== op.stamp; } catch { return true; }
  }

  /** Every note change still held for the yes, taken out of the store: the streamer's next sentence settles them all. */
  takeHeldNotes(): PendingNoteOp[] { return this.heldNotes.take(); }

  /** The note changes one asked job holds, taken out of the store (a yes heard while that job was on its way). */
  takeHeldNotesOf(ask: number): PendingNoteOp[] {
    const mine = this.heldNotes.list().filter((h) => h.ask === ask);
    for (const h of mine) this.heldNotes.drop(h.id);
    return mine;
  }

  /** A note change is held under this id (the Brain's `notes_confirm` row names one: it is told the yes is the mic's). */
  holdsNote(id: string): boolean { return this.heldNotes.lookup(String(id ?? '')).ok; }

  /**
   * The yes was heard: one held change is applied, its note checked again first. A note whose text is not what it was
   * when the change was held refuses (`note_changed`), unless `trust`: an earlier change of the same yes changed it.
   */
  async applyHeld(op: PendingNoteOp, opts: { trust?: boolean } = {}): Promise<OpResult> {
    if (op.stamp && !opts.trust) {
      const now = await this.read(op.root, `${op.path}.md`).catch(() => null);
      if (now === null || stampOf(now) !== op.stamp) {
        this.deps.log?.({ evt: 'secondbrain.op-refused', id: op.id, ...heldOpLogFields(op), why: 'note_changed' }, 'A held note change was refused: its note changed after it was held.');
        return { op: op.action, ok: false, why: 'note_changed' };
      }
    }
    return this.apply(op.change ?? { do: op.action, in: op.root, path: op.path }, { job: 'asked', confirmed: true, ...(op.row ? { row: op.row } : {}) });
  }

  /** The Notebook tab asks for a folder change. The route checks the companion is On first (the spoken half needs it). */
  async requestFolder(req: FolderOpRequest): Promise<OpResult> {
    const name: NoteOpName = req?.action === 'rename' ? 'rename-folder' : 'delete-folder';
    try {
      if (req?.action !== 'rename' && req?.action !== 'delete') refuse('not_an_operation');
      const pending = await this.park({ in: req.in, path: req.path, action: req.action, to: req.to }, 'app');
      return { op: name, ok: true, path: `${pending.root}/${pending.folder}`, pending };
    } catch (err) {
      const why: OpRefusal = err instanceof Refused ? err.why : err instanceof FolderError ? err.why : 'unavailable';
      this.deps.log?.({ evt: 'secondbrain.folder-refused', op: name, from: 'app', why }, 'The gate refused a folder change the app asked for.');
      return { op: name, ok: false, why };
    }
  }

  /** Every folder change waiting for its confirmations (the app's pop-up reads this). */
  pendingOps(): PendingFolderOp[] { return this.held.list(); }

  /** Cancel drops the pending operation: its id refuses from now on. */
  cancel(id: string): boolean {
    const dropped = this.held.drop(String(id ?? ''));
    if (dropped) this.deps.log?.({ evt: 'secondbrain.folder-cancelled', id }, 'A pending folder change was cancelled.');
    return dropped;
  }

  /**
   * One confirmation. `spoken` comes ONLY from the Brain's `notes_confirm` row (the bus runs a seat call only from the
   * streamer's voice); `popup` ONLY from the app's confirm route. The operation applies when both have named its id,
   * in either order. An unknown or expired id refuses.
   */
  async confirm(id: string, half: ConfirmHalf): Promise<ConfirmResult> {
    const given = this.held.give(String(id ?? ''), half);
    if (!given.ok) return { ok: false, applied: false, why: given.why };
    const op = given.op;
    this.deps.log?.({ evt: 'secondbrain.folder-confirm', id: op.id, half, spoken: op.spoken, popup: op.popup }, 'One confirmation of a folder change was given.');
    if (!(op.spoken && op.popup)) return { ok: true, applied: false, pending: op };
    this.held.drop(op.id);
    const name: NoteOpName = op.action === 'rename' ? 'rename-folder' : 'delete-folder';
    try {
      const path = await this.applyFolder(op);
      this.deps.log?.({ evt: 'secondbrain.op', ...folderLogFields(op, name), by: op.from, files: op.fileCount }, 'The gate applied a folder change after both confirmations.');
      return { ok: true, applied: true, pending: op, result: { op: name, ok: true, path } };
    } catch (err) {
      const why: OpRefusal = err instanceof Refused ? err.why : err instanceof FolderError ? err.why
        : (err as { code?: string }).code === 'KNOWLEDGE_OUTSIDE' ? 'outside' : 'unavailable';
      this.deps.log?.({ evt: 'secondbrain.op-refused', ...folderLogFields(op, name), by: op.from, why }, 'A confirmed folder change could not be applied.');
      return { ok: false, applied: false, pending: op, result: { op: name, ok: false, why }, why };
    }
  }

  /** Check a folder change and park it. Nothing on disk changes here. */
  private async park(raw: { in: unknown; path: unknown; action: FolderAction; to?: unknown }, from: FolderOpFrom, row?: string): Promise<PendingFolderOp> {
    if (!isRoot(raw.in)) refuse('bad_path');
    const root = raw.in as NoteRoot;
    const { folder, to, files } = root === 'notes' ? await this.checkNotesFolder(raw) : await this.checkNotebookFolder(raw);
    const op = this.held.park({ root, folder, action: raw.action, ...(to ? { to } : {}), files: files.slice(0, PENDING_FILES_LISTED_MAX), fileCount: files.length, from, ...(row ? { row } : {}), spoken: false, popup: false });
    this.deps.log?.({ evt: 'secondbrain.folder-pending', id: op.id, root, folder, action: op.action, files: op.fileCount, from }, 'A folder change is waiting for its two confirmations.');
    this.deps.onPending?.(op);
    return op;
  }

  /** A notes folder: checked segments, a folder that is there, and no protected note inside but the folder's own page. */
  private async checkNotesFolder(raw: { path: unknown; action: FolderAction; to?: unknown }): Promise<{ folder: string; to?: string; files: string[] }> {
    const parts = pathSegments(raw.path);
    if (parts[0] === GENERAL_FOLDER) refuse('locked');
    const folder = parts.join('/');
    const base = this.base('notes');
    const files = await filesUnder(base, folder);
    const own = `${folder}/${parts[parts.length - 1]}.md`;
    for (const rel of files.filter((f) => f.endsWith('.md') && f !== own)) {
      if (this.isProtected('notes', rel, await this.read('notes', rel))) refuse('protected');
    }
    if (parts.length === 1 && !(await readPillars(base)).some((p) => p.id === parts[0])) refuse('no_such_pillar');
    if (raw.action === 'delete') return { folder, files };
    const target = pathSegments(raw.to);
    if (target[0] === GENERAL_FOLDER) refuse('locked');
    // A pillar is renamed to another pillar name; a thread stays inside a pillar.
    if ((parts.length === 1) !== (target.length === 1)) refuse('bad_path');
    if (target.length > 1) await this.underPillar('notes', target);
    const to = target.join('/');
    if (to === folder || to.startsWith(`${folder}/`)) refuse('bad_path');
    if (await exists(base, to)) refuse('exists');
    return { folder, to, files };
  }

  /** A notebook folder: the notebook's own name rule and its store's listing; the companions' folder is the app's. */
  private async checkNotebookFolder(raw: { path: unknown; action: FolderAction; to?: unknown }): Promise<{ folder: string; to?: string; files: string[] }> {
    const folders = this.deps.notebookFolders;
    if (!folders) return refuse('unavailable');
    const folder = foldNotePath(raw.path, { folder: true });
    if (!folder) return refuse('bad_path');
    if (folder === COMPANIONS_FOLDER || folder.startsWith(`${COMPANIONS_FOLDER}/`)) refuse('protected');
    const files = await folders.files(folder);
    if (files === null) return refuse('no_such_folder');
    if (raw.action === 'delete') return { folder, files };
    const to = foldNotePath(raw.to, { folder: true });
    if (!to) return refuse('bad_path');
    if (to === COMPANIONS_FOLDER || to.startsWith(`${COMPANIONS_FOLDER}/`)) refuse('protected');
    if (to === folder || to.startsWith(`${folder}/`)) refuse('bad_path');
    if ((await folders.files(to)) !== null) refuse('exists');
    return { folder, to, files };
  }

  /** Both halves given: the files are listed again (anything new or gone refuses), then the change is made. */
  private async applyFolder(op: PendingFolderOp): Promise<string> {
    const at = this.now();
    const same = (now: readonly string[]): boolean => now.length === op.fileCount && now.slice(0, PENDING_FILES_LISTED_MAX).every((f, i) => f === op.files[i]);
    if (op.root === 'notebook') {
      const folders = this.deps.notebookFolders;
      if (!folders) return refuse('unavailable');
      const now = await folders.files(op.folder);
      if (now === null) return refuse('no_such_folder');
      if (!same(now)) refuse('changed');
      if (op.action === 'delete') await folders.remove(op.folder);
      else await folders.rename(op.folder, op.to!);
      await this.deps.changed?.('notebook', op.folder);
      return `notebook/${op.action === 'delete' ? op.folder : op.to}`;
    }
    const base = this.base('notes');
    const now = await filesUnder(base, op.folder);
    if (!same(now)) refuse('changed');
    const notes = now.filter((f) => f.endsWith('.md'));
    const pillar = op.folder.split('/').length === 1;
    if (op.action === 'delete') {
      await removeFolder(base, op.folder);
      for (const rel of notes) { this.deps.index.forget('notes', rel, { gone: true }); await this.deps.changed?.('notes', rel); }
      if (pillar) await removePillarLine(base, op.folder, at);
      await this.deps.index.syncStructure();
      return `notes/${op.folder}`;
    }
    const to = op.to!;
    // The new parent is made and checked on the real folders; the folder itself must not be there yet.
    const parentAbs = to.includes('/') ? dirname(await ensureWritable(base, to)) : base;
    await moveFolder(base, op.folder, to, join(parentAbs, to.split('/').pop()!));
    const oldLeaf = op.folder.split('/').pop()!, newLeaf = to.split('/').pop()!;
    // The folder's own page follows its folder's new name.
    if (oldLeaf !== newLeaf && (await this.read('notes', `${to}/${oldLeaf}.md`)) !== null && (await this.read('notes', `${to}/${newLeaf}.md`)) === null) {
      await rename(join(base, ...to.split('/'), `${oldLeaf}.md`), join(base, ...to.split('/'), `${newLeaf}.md`));
    }
    if (pillar) await renamePillarLine(base, op.folder, { id: to, title: newLeaf.replace(/-/g, ' ').replace(/^\w/, (c) => c.toUpperCase()) }, at);
    const oldPillar = op.folder.split('/')[0]!, newPillar = to.split('/')[0]!;
    for (const rel of notes) { this.deps.index.forget('notes', rel, { gone: true }); await this.deps.changed?.('notes', rel); }
    for (const rel of (await filesUnder(base, to)).filter((f) => f.endsWith('.md'))) {
      await retitlePillar(join(base, ...rel.split('/')), newPillar, oldPillar);
      await this.landed('notes', rel);
    }
    await this.deps.index.syncStructure();
    return `notes/${to}`;
  }

  /**
   * General's paths (the Second brain tab): only the two About notes, only in place, and each only from the streamer's
   * own word (`mayWriteAboutYou`, `mayWriteAboutCompanion`). Null: the path is not General's. Every other General path is the locked core: refused.
   */
  private general(root: NoteRoot, parts: readonly string[], ctx: GateContext): AboutWhich | null {
    if (root !== 'notes' || parts[0] !== GENERAL_FOLDER) return null;
    const which = aboutOf(`${parts.join('/')}.md`);
    if (!which) return refuse('locked');
    if (which === 'you' && !mayWriteAboutYou(ctx)) refuse('about_you_needs_the_user');
    if (which === 'companion' && !mayWriteAboutCompanion(ctx)) refuse('about_companion_needs_the_voice');
    return which;
  }

  /**
   * The panel's Forget ("what I learned": the streamer deletes what a learning pass filed). The route passes only a
   * path the learned list holds; this checks it again: a note of the notes folder, never General, never protected.
   */
  async forgetLearned(path: string): Promise<OpResult> {
    try {
      if (pathSegments(path)[0] === GENERAL_FOLDER) refuse('not_learned');
    } catch (err) {
      return { op: 'delete', ok: false, why: err instanceof Refused ? err.why : 'bad_path' };
    }
    // The streamer's own click is the user's word: the delete runs as a job the user asked for.
    return this.apply({ do: 'delete', in: 'notes', path }, { job: 'asked', confirmed: true, noRow: "the streamer's Forget click in the app: no record row" });
  }

  private root(op: { in?: unknown }, ctx: GateContext): NoteRoot {
    if (!isRoot(op.in)) refuse('bad_path');
    if (op.in === 'notebook' && ctx.job !== 'asked') refuse('notebook_needs_the_user');
    return op.in as NoteRoot;
  }

  private base(root: NoteRoot): string { return this.deps.roots()[root]; }

  /** In the notes folder the first segment is a pillar that exists. */
  private async underPillar(root: NoteRoot, parts: readonly string[]): Promise<void> {
    if (root !== 'notes') return;
    if (parts.length < 2) refuse('no_such_pillar'); // a note sits inside a pillar, never beside them
    if (!(await readPillars(this.base(root))).some((p) => p.id === parts[0])) refuse('no_such_pillar');
  }

  /** One note's text as it is on disk (a session-end job folds into its day note), or null. */
  async noteText(root: NoteRoot, rel: string): Promise<string | null> {
    try { return await this.read(root, `${pathSegments(rel).join('/')}.md`); } catch { return null; }
  }

  private async read(root: NoteRoot, rel: string): Promise<string | null> {
    const info = await stat(join(this.base(root), ...rel.split('/'))).catch(() => null);
    return info?.isFile() ? readFile(join(this.base(root), ...rel.split('/')), 'utf8') : null;
  }

  /** A note the Data Scientist may not remove, move or replace: marked in its own header, in the index, or a seed. */
  private isProtected(root: NoteRoot, rel: string, raw: string | null): boolean {
    if (root === 'notebook' && NOTEBOOK_SEEDS.has(rel)) return true;
    if (root === 'notes' && rel === PILLARS_FILE) return true;
    if (this.deps.index.get(root, rel)?.protected) return true;
    if (raw === null) return false;
    try { return (matter(raw).data as Record<string, unknown>).protected === true; } catch { return false; }
  }

  private async save(root: NoteRoot, rel: string, text: string): Promise<void> {
    await atomicWriteFile(await ensureWritable(this.base(root), rel), text);
    await this.landed(root, rel);
  }

  private async landed(root: NoteRoot, rel: string): Promise<void> {
    await this.deps.index.indexFile(root, rel);
    await this.deps.changed?.(root, rel);
  }

  private async run(op: NoteOp, ctx: GateContext): Promise<string | undefined> {
    const at = this.now();
    switch (op.do) {
      case 'folder': {
        if (fromStream(ctx)) refuse('stream_adds_only'); // a folder from the stream would name a thread in the brief's map (F4)
        const root = this.root(op, ctx);
        const parts = pathSegments(op.path);
        if (root === 'notes' && parts[0] === GENERAL_FOLDER) refuse('locked'); // General is no pillar and holds no folder of a seat's
        const leaf = parts[parts.length - 1]!;
        const title = markdownSafe(str(op.title)).trim().slice(0, 80) || leaf.replace(/-/g, ' ').replace(/^\w/, (c) => c.toUpperCase());
        const about = markdownSafe(str(op.about)).trim().slice(0, NOTE_LINE_MAX_CHARS);
        if (root === 'notes' && parts.length === 1) {
          // A new pillar: its folder, its own page and its line of `Pillars.md`.
          if (ctx.job !== 'asked' && ctx.job !== 'weekly') refuse('pillar_needs_the_user');
          const page = await addPillar(this.base(root), { id: leaf, title }, about, at);
          await this.landed(root, page);
          await this.landed(root, PILLARS_FILE);
        } else {
          await this.underPillar(root, parts);
          // The folder's own page says what it is for, so the folder shows in the notes list and in the index.
          const rel = `${parts.join('/')}/${leaf}.md`;
          if ((await this.read(root, rel)) === null) {
            const header: Record<string, unknown> = { title, kind: root === 'notes' ? 'thread' : 'folder', written_by: WRITTEN_BY, created: at.toISOString(), updated: at.toISOString() };
            if (root === 'notes') header.pillar = parts[0];
            await this.save(root, rel, matter.stringify(`# ${title}\n\n${about || 'Notes filed here.'}\n`, header));
          }
        }
        await this.deps.index.syncStructure();
        return `${root}/${parts.join('/')}`;
      }
      case 'write': {
        const root = this.root(op, ctx);
        const parts = pathSegments(op.path);
        const about = this.general(root, parts, ctx);
        if (!about) await this.underPillar(root, parts);
        const rel = `${parts.join('/')}.md`;
        // Days consolidate: a session folds into the ONE note of its local date, never a note of its own.
        const isDay = str(op.kind).trim().toLowerCase() === DAY_NOTE_KIND || (root === 'notes' && parts[1] === DAYS_THREAD);
        if (ctx.dayNote && isDay && rel !== ctx.dayNote) refuse('not_the_day_note');
        const old = await this.read(root, rel);
        if (this.isProtected(root, rel, old)) refuse('protected');
        // F4, F5: the stream turn writes a note that is not there yet, in a folder that is (no new thread), or over a
        // viewer's note that the stream itself made: a people note the mic turn wrote is the streamer's, never replaced.
        const oldFromStream = old !== null && headerSource(old) === STREAM_SOURCE;
        if (fromStream(ctx) && !(isPeopleNote(parts) && (old === null || oldFromStream))) {
          if (old !== null) refuse('stream_adds_only');
          if (parts.length > 2 && !(await exists(this.base(root), parts.slice(0, -1).join('/')))) refuse('stream_adds_only');
        }
        const title = markdownSafe(str(op.title)).trim().slice(0, 120);
        const body = safeLines(str(op.body), NOTE_BODY_MAX_CHARS);
        if (!title || !body) refuse('not_an_operation');
        let created = at.toISOString();
        if (old !== null) { try { const c = (matter(old).data as Record<string, unknown>).created; if (c instanceof Date) created = c.toISOString(); else if (typeof c === 'string' && c) created = c; } catch { /* a new header */ } }
        const header: Record<string, unknown> = { title, kind: markdownSafe(str(op.kind)).trim().toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 24) || 'note' };
        if (isDay) header.kind = DAY_NOTE_KIND;
        if (about) {
          // An About note keeps its own header words: what it is, and whose companion it belongs to (the switch reads it).
          header.kind = 'about';
          header.type = 'about';
          header.about = about;
          if (old !== null) { try { const c = (matter(old).data as Record<string, unknown>).companion; if (typeof c === 'string' && c) header.companion = c; } catch { /* a new header */ } }
        } else if (root === 'notes') {
          header.pillar = parts[0];
          const known = new Set((await readPillars(this.base(root))).map((p) => p.id));
          const weights: Record<string, number> = {};
          for (const [pillar, w] of Object.entries(op.pillars && typeof op.pillars === 'object' ? op.pillars : {}).slice(0, 8)) {
            const n = Number(w);
            if (known.has(pillar) && Number.isFinite(n) && n > 0) weights[pillar] = Math.min(1, Math.round(n * 100) / 100);
          }
          if (Object.keys(weights).length) header.pillars = weights;
        }
        const tags = (Array.isArray(op.tags) ? op.tags : []).filter((t): t is string => typeof t === 'string').map((t) => t.toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 32)).filter(Boolean).slice(0, 12);
        if (tags.length) header.tags = tags;
        // What the note was made from: the session's own id and viewers' names, kept as plain header values.
        const session = str(op.session).replace(/[^A-Za-z0-9_.:-]/g, '').slice(0, 64);
        if (session) header.session = session;
        if (isDay && old !== null) {
          // A day note keeps every session folded into it, so the day links back to each of its streams.
          let had: unknown[] = [];
          try { const d = matter(old).data as Record<string, unknown>; had = [d.session, ...(Array.isArray(d.sessions) ? d.sessions : [])]; } catch { /* a new header */ }
          const all = [...had, session].filter((v): v is string => typeof v === 'string' && v !== '').filter((v, i, a) => a.indexOf(v) === i).slice(-24);
          if (all.length) { delete header.session; header.sessions = all; }
        } else if (isDay && session) { delete header.session; header.sessions = [session]; }
        const viewers = (Array.isArray(op.viewers) ? op.viewers : []).filter((v): v is string => typeof v === 'string').map((v) => v.toLowerCase().replace(/[^a-z0-9_]/g, '').slice(0, 40)).filter(Boolean).slice(0, 24);
        if (viewers.length) header.viewers = viewers;
        header.written_by = WRITTEN_BY;
        // F4: what chat, alerts and the rest shaped is data, and stays so through a later rewrite (a ten-minute pass, the
        // weekly review, a mic turn); only a job the streamer asked for rewrites the note as theirs.
        if (fromStream(ctx) || (oldFromStream && ctx.job !== 'asked')) header.source = STREAM_SOURCE;
        header.created = created;
        header.updated = at.toISOString();
        // A link is Nakama's own line, and only to a note the index holds.
        const links: string[] = [];
        for (const raw of (Array.isArray(op.links) ? op.links : []).slice(0, 12)) {
          let target: string[];
          try { target = pathSegments(raw); } catch { continue; }
          const to = `${target.join('/')}.md`;
          if (to !== rel && this.deps.index.get(root, to) && !links.includes(to)) links.push(to);
        }
        const linked = links.length ? `\n\n## Links\n${links.map((to) => `- [[${to.slice(0, -3)}]]`).join('\n')}` : '';
        await this.save(root, rel, matter.stringify(`# ${title}\n\n${body}${linked}\n`, header));
        return `${root}/${rel}`;
      }
      case 'append': {
        const root = this.root(op, ctx);
        const parts = pathSegments(op.path);
        this.general(root, parts, ctx);
        const rel = `${parts.join('/')}.md`;
        const old = await this.read(root, rel);
        if (old === null) refuse('no_such_note');
        const line = markdownSafe(str(op.line)).trim().slice(0, NOTE_LINE_MAX_CHARS);
        if (!line) refuse('not_an_operation');
        const { data, content } = matter(old!);
        (data as Record<string, unknown>).updated = at.toISOString();
        if (fromStream(ctx)) (data as Record<string, unknown>).source = STREAM_SOURCE; // F4: a line the stream added marks the note
        await this.save(root, rel, matter.stringify(`${content.replace(/\s*$/, '')}\n- ${at.toISOString().slice(0, 10)}: ${line}\n`, data));
        return `${root}/${rel}`;
      }
      case 'move': {
        if (fromStream(ctx)) refuse('stream_adds_only');
        const root = this.root(op, ctx);
        const to = pathSegments(op.to);
        // Nothing moves into General or out of it: the two About notes keep their names.
        if (root === 'notes' && (to[0] === GENERAL_FOLDER || pathSegments(op.from)[0] === GENERAL_FOLDER)) refuse('locked');
        await this.underPillar(root, to);
        const fromRel = `${pathSegments(op.from).join('/')}.md`, toRel = `${to.join('/')}.md`;
        const old = await this.read(root, fromRel);
        if (old === null) refuse('no_such_note');
        if (this.isProtected(root, fromRel, old)) refuse('protected');
        if ((await this.read(root, toRel)) !== null) refuse('exists');
        const target = await ensureWritable(this.base(root), toRel);
        await mkdir(dirname(target), { recursive: true });
        await rename(join(this.base(root), ...fromRel.split('/')), target);
        this.deps.index.forget(root, fromRel, { gone: true });
        await this.deps.changed?.(root, fromRel);
        await this.landed(root, toRel);
        return `${root}/${toRel}`;
      }
      case 'delete': {
        if (fromStream(ctx)) refuse('stream_adds_only');
        const root = this.root(op, ctx);
        const parts = pathSegments(op.path);
        this.general(root, parts, ctx);
        const rel = `${parts.join('/')}.md`;
        const old = await this.read(root, rel);
        if (old === null) refuse('no_such_note');
        if (this.isProtected(root, rel, old)) refuse('protected');
        // The real folder is checked before the file is removed, as before a write.
        await unlink(await ensureWritable(this.base(root), rel));
        this.deps.index.forget(root, rel, { gone: true });
        await this.deps.changed?.(root, rel);
        return `${root}/${rel}`;
      }
      case 'reindex': {
        if (op.path === undefined) { if (!(await this.deps.index.rebuild())) refuse('unavailable'); return undefined; }
        if (!isRoot(op.in)) refuse('bad_path');
        const rel = `${pathSegments(op.path).join('/')}.md`;
        if ((await this.deps.index.indexFile(op.in as NoteRoot, rel)) === 'off') refuse('unavailable');
        return `${op.in}/${rel}`;
      }
      case 'forget': {
        if (fromStream(ctx)) refuse('stream_adds_only');
        const table = str(op.table);
        // A note's own row goes with its file (`delete`); the search table follows the note.
        if (table !== 'note_pillars' && table !== 'note_links' && table !== 'pillars' && table !== 'threads') refuse('not_an_operation');
        if (!Number.isInteger(op.id) || !this.deps.index.forgetRow(table as 'threads', op.id)) refuse('no_such_note');
        return undefined;
      }
      default:
        return refuse('not_an_operation');
    }
  }
}
