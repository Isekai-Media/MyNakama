/**
 * `createSecondBrain`, the ONE factory of the second brain.
 * The composition root builds it once and hands each part to the place that needs it:
 *
 * - the Data Scientist's seat gets `ask` (the Brain's `notes_job` row) and the book's brief line for its role brief;
 * - the server gets the routes' reads and the reset (`server/routes/secondBrain.ts`);
 * - the bus tells it a stream ended.
 *
 * It adds no second system. The notes are the Memory Store's Markdown, the index is tables of the memory file the
 * recorder already keeps (`memory/record/schema.ts`), the books are written by the Brain's own spellbook writer, and the
 * Data Scientist is the data CLI the pool already runs.
 *
 * `start()`: the default pillars on a fresh install, the helpers' books and the shared shelf on disk, the index
 * brought level with the Markdown, and the one-minute tick that only ever ADDS a job.
 */
import { join } from 'node:path';
import { NOTES_CONFIRM_ROW, NOTE_YES_TTL_MS, type ConfirmResult, type FolderOpRequest, type JobKind, type NoteRoot, type OpResult, type PendingFolderOp, type PendingNoteOp, type ResetRequest, type ResetResult, type SecondBrainStatus } from '@nakama/contracts/secondBrain';
import { SPELLBOOK_SKILLS_DIR } from '../../brain/spellbookSkills.js';
import type { MemoryReader } from '../record/reader.js';
import type { MemoryDb } from '../record/store.js';
import { chatBook, dataScientistBook, helperBookBrief, writeHelperBooks, type HelperBookFolders } from './books.js';
import { heldOpLogFields, NotesGate, REFUSAL_WORDS, type NotebookFolders } from './gate.js';
import { PENDING_ID } from './pending.js';
import { Scientist, type ScientistDeps } from './jobs.js';
import { NotesIndex, type RebuildResult } from './notesIndex.js';
import { settlePillars } from './pillars.js';
import { resetSecondBrain } from './reset.js';
import { GeneralNotes } from './general.js';
import type { CompanionSeed } from '../notebook/seed.js';
import { saidYes } from '../notebook/checks.js';
import { registerSettler } from '../notebook/token.js';
import { doingOf } from './theYes.js';

export { Scientist } from './jobs.js';

/** How often the tick looks whether a timed job is due. The jobs' own periods are the contract's. */
export const TICK_MS = 60_000;
/** How long the notes stay unchanged before General's brief block is made again. */
const GENERAL_QUIET_MS = 400;
/**
 * How long a yes said before the change was said back stays good (60 s). The
 * streamer said it before hearing what the Data Scientist actually holds, so it stands only while it is fresh in the
 * conversation: a data turn lands in seconds live (the `1b5c5e90` run's job 4 took four), and past a minute he has moved
 * on. Checked when the yes is heard (the job must be running or next to run) and again when the job ends; past it the
 * change is said back and he is asked again.
 */
export const EARLY_YES_WAIT_MS = 60_000;

export interface SecondBrainDeps {
  dataDir: string;
  /** The notes and the notebook folders, read at every use (the Nakama folder can move). */
  roots: () => Record<NoteRoot, string>;
  /** The memory file's writer and reader now; null when the daemon runs with no memory store. */
  store: () => MemoryDb | null;
  reader: () => MemoryReader | null;
  /** One turn of the data CLI. */
  submit: (prompt: string) => Promise<{ ok: boolean; reply?: string; error?: string }>;
  /** One turn of the data seat's voice session, never shown a stream line (the security read's F3; `ScientistDeps`).
   *  Absent: no turn that may grow an About note is run. */
  submitVoice?: (prompt: string) => Promise<{ ok: boolean; reply?: string; error?: string }>;
  /** A companion is On. */
  isOn: () => boolean;
  /** The Data Scientist's hourly budget. */
  allow?: (kind: JobKind) => boolean;
  /** One line for the Brain's inbox, from the data seat. */
  report?: (report: { kind: string; key?: string; text: string }) => void;
  /** The return path: a job the Brain handed over comes back against its request (contracts/src/returnPath.ts). */
  result?: (replyTo: string, text: string) => boolean;
  markers?: () => { open?: string; close?: string; skip?: string } | undefined;
  /** A note was written, moved or removed by the gate: whatever lists the notes reads it again. */
  changed?: (root: NoteRoot, rel: string) => Promise<void> | void;
  /** The folders were emptied or refilled wholesale (the reset): whatever lists them reads them again. */
  reopened?: () => Promise<void> | void;
  log?: (fields: Record<string, unknown>, message: string) => void;
  now?: () => number;
  /** The notebook's own folder work, for a notebook folder's rename or delete. */
  notebookFolders?: NotebookFolders;
  /** A pending operation's id (tests). */
  pendingId?: () => string;
  /** Promise 3 (`theYes.ts`): how the streamer's mic sentences reach the held note changes. The default is the
   *  spoken-turn mint's own settler list (`memory/notebook/token.ts`), which only `ConversationService.converse` calls, with
   *  the daemon's own transcript of the mic. Tests hand in the mic. Returns the unhook. */
  hearMic?: (settle: (transcript: string) => string | null) => () => void;
  /** The Second brain tab: the Nakama folder (where it all lives) and the companion in use, for General. */
  home?: () => string;
  companion?: () => Promise<CompanionSeed | null>;
  /** The data CLI's two timers (Settings → General → Brain), in ms, 0 off, read at every tick. Absent: the pass's default. */
  timers?: ScientistDeps['timers'];
  /** Where the session digest is kept. Absent: no digest is written. */
  digest?: ScientistDeps['digest'];
}

/** Folder rename and delete behind two confirmations, as the server and the data seat reach them. */
interface FolderChanges {
  /** The Notebook tab asks. Refused while no companion is On: the spoken half needs it. */
  request(req: FolderOpRequest): Promise<OpResult>;
  pending(): PendingFolderOp[];
  /** Confirmation 2: the app's pop-up, Yes. */
  confirmPopup(id: string): Promise<ConfirmResult>;
  /** Confirmation 1: the Brain's `notes_confirm` row, from the streamer's voice only (the bus). Lines for the Brain. */
  confirmSpoken(words: string): Promise<string[]>;
  cancel(id: string): boolean;
}

/** What the Brain is told when a folder change is parked: facts only; its Notes chapter says what to do with them. */
function pendingReport(op: PendingFolderOp): string {
  const what = op.action === 'delete' ? `delete the ${op.root} folder "${op.folder}" and the ${op.fileCount} ${op.fileCount === 1 ? 'file' : 'files'} in it`
    : `rename the ${op.root} folder "${op.folder}" to "${op.to}" (${op.fileCount} ${op.fileCount === 1 ? 'file' : 'files'} move)`;
  const names = op.files.slice(0, 8).join(', ');
  return `a folder change waits for two confirmations, id ${op.id}: ${what}${names ? ` (${names}${op.fileCount > 8 ? ', …' : ''})` : ''}. ` +
    `It runs only after the streamer says yes out loud (the ${NOTES_CONFIRM_ROW} row with that id) and clicks Yes on the app's pop-up.`;
}

/** What a confirmation tells the Brain. */
function confirmLines(r: ConfirmResult): string[] {
  if (!r.ok && !r.pending) return [`not confirmed: ${REFUSAL_WORDS[r.why ?? 'no_such_pending']}`];
  if (r.applied && r.result?.ok) return [`done: ${r.result.op} ${r.result.path ?? ''}`.trim()];
  if (r.result && !r.result.ok) return [`not done: ${REFUSAL_WORDS[r.result.why ?? 'unavailable']}`];
  return [r.pending?.popup ? 'the yes is noted' : "the streamer's yes is noted: the change runs once Yes is clicked on the app's pop-up as well"];
}

export interface SecondBrain {
  index: NotesIndex;
  gate: NotesGate;
  scientist: Scientist;
  /** General: the two About notes and the brief's block (the Second brain tab). */
  general: GeneralNotes;
  /** The line a helper's role brief carries about its own spellbook. */
  bookBrief(seat: 'data' | 'chat'): string;
  start(): Promise<{ pillars: string[]; books: HelperBookFolders }>;
  stop(): void;
  status(): SecondBrainStatus;
  rebuild(): Promise<RebuildResult | null>;
  reset(request: ResetRequest): Promise<ResetResult>;
  folders: FolderChanges;
  /** Resolves once every job in flight and every yes's held changes have been applied (or refused). The yes applies
   *  them behind the job in flight, detached from the mic sentence that said it; this is the handle on that apply, so
   *  a check that "nothing changed" is read after the apply had its chance, never after a guessed sleep. */
  settled(): Promise<void>;
}

export function createSecondBrain(deps: SecondBrainDeps): SecondBrain {
  const index = new NotesIndex({ store: deps.store, roots: deps.roots, ...(deps.now ? { now: deps.now } : {}) });
  const general = new GeneralNotes({
    roots: deps.roots, home: deps.home ?? (() => deps.dataDir), companion: deps.companion, markers: deps.markers, log: deps.log,
    ...(deps.now ? { now: () => new Date(deps.now!()) } : {}),
    changed: async (rel) => { await index.indexFile('notes', rel); await deps.changed?.('notes', rel); },
  });
  // Every change of the notes makes General's brief block again (the map follows the folders, the About notes their
  // text), once the notes are quiet: after GENERAL_QUIET_MS with no change and with no job in flight. A read while the
  // gate renames a file over it would make that rename fail on Windows (EPERM on a file held open).
  let quiet: ReturnType<typeof setTimeout> | null = null;
  let stopped = false;
  const refreshWhenQuiet = (): void => {
    if (quiet) clearTimeout(quiet);
    if (stopped) return;
    quiet = setTimeout(() => { quiet = null; void scientist.idle().then(() => (stopped ? undefined : general.refresh())); }, GENERAL_QUIET_MS);
    quiet.unref?.();
  };
  const changed = async (root: NoteRoot, rel: string): Promise<void> => {
    await deps.changed?.(root, rel);
    if (root === 'notes') refreshWhenQuiet();
  };
  const gate = new NotesGate({
    roots: deps.roots, index, changed, log: deps.log, ...(deps.now ? { now: () => new Date(deps.now!()) } : {}),
    ...(deps.notebookFolders ? { notebookFolders: deps.notebookFolders } : {}), ...(deps.pendingId ? { pendingId: deps.pendingId } : {}),
    // The Brain hears of every parked change (the app's or its own job's), so it can ask "are you sure".
    onPending: (op) => deps.report?.({ kind: 'notes folder', key: `notes-folder-${op.id}`, text: pendingReport(op) }),
  });
  // ── Promise 3, the yes (`theYes.ts`): the streamer's next sentence, spoken or typed in the talk box, settles every
  // held note change. A yes applies them, one hand at a time behind any job in flight; anything else drops them. The line rides that turn.
  const noteOutcomes: Array<{ id: string; line: string; at: number }> = [];
  const nowMs = (): number => (deps.now ?? Date.now)();
  // Each yes's apply, kept until it lands, so `settled()` can await it. It runs exactly as before: detached from the mic.
  const applying = new Set<Promise<void>>();
  // THE EARLY YES, exactly this and no wider: a yes is kept for an asked
  // job's held change only when it is the FIRST minted sentence after that job was handed over (any sentence in between
  // spoils it), only for that ONE job (a yes after two fresh asks is kept for neither), only when the job is running or
  // next to run when the yes is heard, and only if the job ends within `EARLY_YES_WAIT_MS` of the yes. Any other
  // sentence after the yes lets it go. It settles at the job's end, after the job's result is built and before it is
  // told; the apply runs behind it. Only a minted turn reaches here: a heard-only sentence (wake on, not woken) goes to
  // the heard route and is never minted, so it neither keeps a yes nor spoils one.
  let early: { at: number; job: number } | null = null;
  /** The asked jobs a minted sentence has already followed: a later sentence is not the first after their ask. */
  let followed = new Set<number>();
  // When an asked job last ended: a yes soon after it, with nothing held, is told so plainly.
  let lastAskEnded: number | null = null;
  const heardMic = (transcript: string): string | null => {
    if (stopped) return null;
    const yes = saidYes(transcript);
    const onTheWay = scientist.askedInFlight();
    const fresh = onTheWay.filter((id) => !followed.has(id)); // this sentence is the first after their ask
    followed = new Set(onTheWay);
    early = null; // any sentence ends a yes kept before it
    const held = gate.takeHeldNotes();
    if (held.length) return settleHeld(held, yes);
    if (yes && fresh.length === 1 && scientist.nextUp(fresh[0]!)) {
      const job = fresh[0]!;
      early = { at: nowMs(), job };
      deps.log?.({ evt: 'secondbrain.note-yes-early', job }, "The streamer's spoken yes came right after a notes job was asked, while it was on its way: it is kept for that one job's held change.");
      return `the notes job's held change: yes heard while notes job ${job} is still on its way; the yes is kept for it, and its change is done if it lands within ${EARLY_YES_WAIT_MS / 1000} seconds. Do not send the job again`;
    }
    if (yes && fresh.length) deps.log?.({ evt: 'secondbrain.note-yes-not-kept', jobs: fresh, why: fresh.length > 1 ? 'more_than_one_ask' : 'not_next' }, 'A yes after a notes job was asked was not kept: the change will be said back and asked.');
    if (yes && !onTheWay.length && lastAskEnded !== null && nowMs() - lastAskEnded < NOTE_YES_TTL_MS) {
      deps.log?.({ evt: 'secondbrain.note-yes-none' }, "The streamer's spoken yes found no held note change.");
      return "the notes job's held change: yes heard, but no change waits for a yes, so nothing was changed";
    }
    return null;
  };
  /** A notes job the Brain handed over ended; a yes kept for it settles what it holds (the line rides its result). */
  const askEnded = (jobId: number, held: boolean): string | null => {
    lastAskEnded = nowMs();
    if (early?.job !== jobId) return null;
    const at = early.at;
    early = null;
    if (!held) return null;
    if (nowMs() - at > EARLY_YES_WAIT_MS) {
      deps.log?.({ evt: 'secondbrain.note-yes-early-expired', job: jobId }, 'A yes kept for a notes job ran out before the job held its change: the change waits for a new yes.');
      return null;
    }
    const mine = gate.takeHeldNotesOf(jobId);
    return mine.length ? settleHeld(mine, true) : null;
  };
  const settleHeld = (held: PendingNoteOp[], yes: boolean): string => {
    const paths = held.map((op) => `${op.root}/${op.path}`).join(', ');
    deps.log?.({ evt: yes ? 'secondbrain.note-yes' : 'secondbrain.note-no', ids: held.map((op) => op.id), paths },
      yes ? "The streamer's spoken yes settled the held note changes." : "The streamer's sentence was not a yes: the held note changes were dropped.");
    // A yes: each held change's note is checked NOW, before the line this turn carries is made, so a change that would
    // refuse (`note_changed`) is said as not done, with its reason, and never as being done. The first change of a note
    // decides for that note's later changes in the same yes (they are trusted on top of it when it applies).
    const changed = new Set<string>();
    const fit: typeof held = [];
    const checked = new Set<string>();
    if (yes) for (const op of held) {
      const at = `${op.root}/${op.path}`;
      if (!checked.has(at)) { checked.add(at); if (gate.heldNoteChanged(op)) changed.add(at); }
      if (!changed.has(at)) { fit.push(op); continue; }
      deps.log?.({ evt: 'secondbrain.op-refused', id: op.id, ...heldOpLogFields(op), why: 'note_changed' }, 'A held note change was refused: its note changed after it was held.');
    }
    const notDone = [...changed].map((at) => `not done for ${at}: ${REFUSAL_WORDS.note_changed}`);
    const line = yes ? `the notes job's held change: yes heard${fit.length ? `, ${fit.map(doingOf).join('; ')}` : ''}${notDone.length ? `; ${notDone.join('; ')}` : ''}`
      : `the notes job's held change: not done, that sentence was not a yes (${paths} stay as they are)`;
    for (const op of held) noteOutcomes.push({ id: op.id, line, at: nowMs() });
    noteOutcomes.splice(0, Math.max(0, noteOutcomes.length - 24));
    if (yes && fit.length) {
      const apply = scientist.idle().then(async () => {
        const failed: string[] = [];
        // A note an earlier change of this same yes changed is trusted: its new text is the yes's own.
        const touched = new Set<string>();
        for (const op of fit) {
          const at = `${op.root}/${op.path}`;
          const r = await gate.applyHeld(op, { trust: touched.has(at) });
          if (r.ok) touched.add(at);
          else failed.push(`${at} (${REFUSAL_WORDS[r.why ?? 'unavailable']})`);
        }
        if (failed.length) deps.report?.({ kind: 'notes job', key: `notes-yes-${fit[0]!.id}`, text: `the held change was not done for ${failed.join(', ')}` });
      });
      applying.add(apply);
      void apply.finally(() => applying.delete(apply)); // a failed apply still surfaces as it did, unhandled
    }
    return line;
  };
  const scientist = new Scientist({
    submit: deps.submit, ...(deps.submitVoice ? { submitVoice: deps.submitVoice } : {}), gate, index,
    record: () => deps.reader(),
    meta: { get: (key) => deps.store()?.meta(key) ?? null, set: (key, value) => deps.store()?.setMeta(key, value) },
    isOn: deps.isOn, allow: deps.allow, report: deps.report, result: deps.result, markers: deps.markers, now: deps.now, log: deps.log,
    askEnded, timers: deps.timers, digest: deps.digest,
  });
  let timer: ReturnType<typeof setInterval> | null = null;
  const unhear = (deps.hearMic ?? registerSettler)(heardMic);
  const folders: FolderChanges = {
    request: async (req) => {
      const name = req?.action === 'rename' ? 'rename-folder' : 'delete-folder';
      if (!deps.isOn()) return { op: name, ok: false, why: 'needs_the_companion' };
      return gate.requestFolder(req);
    },
    pending: () => gate.pendingOps(),
    confirmPopup: (id) => gate.confirm(id, 'popup'),
    confirmSpoken: async (words) => {
      const id = PENDING_ID.exec(String(words ?? '').toLowerCase())?.[1];
      // A held note change is settled by the mic itself, never by this row (`theYes.ts`): the row is told what was.
      const settled = id ? noteOutcomes.find((o) => o.id === id) : noteOutcomes.filter((o) => nowMs() - o.at < NOTE_YES_TTL_MS).at(-1);
      if (settled) return [settled.line];
      if (id && gate.holdsNote(id)) return ["not confirmed: a note's held change waits for the streamer's own spoken yes, which Nakama hears itself: ask them out loud, and write no row for it"];
      if (!id) return ['say the id of the folder change: none was given'];
      return confirmLines(await gate.confirm(id, 'spoken'));
    },
    cancel: (id) => gate.cancel(id),
  };
  return {
    index, gate, scientist, folders, general,
    bookBrief: (seat) => helperBookBrief(seat === 'data' ? dataScientistBook() : chatBook()),
    start: async () => {
      const pillars = await settlePillars(deps.roots().notes, new Date((deps.now ?? Date.now)()));
      for (const rel of pillars) await deps.changed?.('notes', rel);
      // General: the About notes move out of the notebook once, the absent ones are seeded, the brief block is made.
      await general.settle().catch((err: unknown) => deps.log?.({ evt: 'secondbrain.general-failed', err: err instanceof Error ? err.message : String(err) }, 'General did not settle.'));
      const books = await writeHelperBooks(join(deps.dataDir, SPELLBOOK_SKILLS_DIR));
      // The index is brought level behind the boot: a big notes folder never holds the daemon's start.
      void index.rebuild().then(
        (r) => { if (r) deps.log?.({ evt: 'secondbrain.index', ...r }, 'The notes index is level with the Markdown files.'); },
        (err: unknown) => deps.log?.({ evt: 'secondbrain.index-failed', err: err instanceof Error ? err.message : String(err) }, 'The notes index could not be rebuilt.'),
      );
      timer = setInterval(() => scientist.tick(), TICK_MS);
      timer.unref?.();
      return { pillars, books };
    },
    stop: () => { unhear(); if (timer) clearInterval(timer); timer = null; stopped = true; if (quiet) clearTimeout(quiet); quiet = null; scientist.stop(); },
    status: () => ({
      v: 1, index: index.ready(), fts: index.fts(), notes: index.count(),
      pillars: index.tree().pillars.map((p) => ({ id: p.id, title: p.title, isDefault: p.isDefault, notes: p.notes })),
      jobs: scientist.status(),
    }),
    rebuild: () => index.rebuild(),
    settled: async () => {
      await scientist.idle();
      while (applying.size) await Promise.allSettled([...applying]);
    },
    reset: async (request) => {
      await scientist.idle(); // a job in flight lands first; none starts during the reset (the companion is Off)
      const result = await resetSecondBrain({
        roots: deps.roots, index, store: deps.store,
        busy: () => (deps.isOn() ? 'turn your companion off first: a reset runs only while it is off' : null),
        changed: deps.reopened, ...(deps.now ? { now: () => new Date(deps.now!()) } : {}),
      }, request);
      await general.settle().catch(() => undefined); // the About notes come back as fresh seeds after an `all`
      return result;
    },
  };
}
