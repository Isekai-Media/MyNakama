/**
 * `createNotebook`, the ONE factory (§ D7, frozen): the door for the conversation service's seat call, the
 * owner for the Notebook page's routes (`server/routes/notebook.ts`), the block for the turn, and the keeper for the
 * bus. The root is `<dataDir>/notebook`, resolved from the data-dir setting at `open()`.
 *
 * Wiring (§ D7 ruling (a)): one line in `daemon/src/index.ts` builds it and hands
 * the door to the seat call, the routes to the server and the keeper to the bus; one line in `server/http.ts` mounts
 * `notebookRoutes`.
 *
 * Additive to the frozen shape: `open()` and `idle()` on the notebook, and the optional
 * `knownNames` and `companion` sources of the options.
 */
import { join, resolve } from 'node:path';
import { copyLegacyNotebook } from './legacy.js';
import { foldNotePath, type NoteExt } from './names.js';
import { NotebookPathError } from './path.js';
import { turnState, type SpokenTurn } from './token.js';
import { keyed, fence, row } from './quote.js';
import { ABOUT_COMPANION, ABOUT_USER } from './seed.js';
import { NotebookStore, StoreError, type Entry, type NotebookState } from './store.js';
import { createKeeper, keepTimeFields, type Keeper, type ReminderRow } from './keeper.js';
import { VoiceDoor, type NotebookLog } from './voice.js';
import type { NotebookDoor } from './door.js';

export type { ReminderReport } from './keeper.js';
export { ABOUT_COMPANION, ABOUT_USER };

/** The block's caps (D5). */
const BLOCK_LISTING_ENTRIES = 40;
const BLOCK_LISTING_CHARS = 1_000;
const BLOCK_ACTIVE_CHARS = 6_000;
/** An owner read of a file. */
interface OwnerFile { path: string; ext: NoteExt; bytes: number; updated: number; skipped?: Entry['skipped']; text?: string }

export interface NotebookTree extends NotebookState {
  files: Array<Omit<Entry, 'disk'>>;
  folders: string[];
  reminders: ReminderRow[];
}

/** What the Notebook page does, as the owner. No owner call takes or mints a spoken turn. */
export interface NotebookOwner {
  tree(): Promise<NotebookTree>;
  read(path: unknown): Promise<OwnerFile>;
  write(path: unknown, text: string, ext?: NoteExt): Promise<void>;
  deleteFile(path: unknown): Promise<void>;
  deleteFolder(path: unknown): Promise<number>;
  /** The files a folder holds, and a folder renamed. Only the second brain's gate calls these, after both confirmations. */
  folderFiles(path: unknown): Promise<string[] | null>;
  renameFolder(from: unknown, to: unknown): Promise<void>;
  setActive(path: unknown): Promise<string | null>;
  askBeforeKeeping(): boolean;
  setAskBeforeKeeping(on: boolean): Promise<void>;
  dismissReminder(path: unknown): Promise<void>;
  /** The notebook's folder on disk, for "Show in the file manager" (opened, never sent to a page). */
  root(): Promise<string>;
  /** Read the folder again (a file placed by hand). */
  rescan(): Promise<void>;
  usage(): { files: number; folders: number; bytes: number };
}

export type Notebook = NotebookDoor & {
  owner: NotebookOwner;
  /** The notebook block for a SPOKEN turn only: '' without a live token (review finding 3, amended). */
  block(turn: SpokenTurn): string;
  keeper: Pick<Keeper, 'start' | 'stop' | 'tick'>;
  open(): Promise<void>;
  idle(): Promise<void>;
  dispose(): Promise<void>;
};

interface CreateNotebookOptions {
  dataDir: () => string;
  /** The notebook's folder (the notes-root: `<notes folder>/notebook`, the Brain's notes root). Read at every
   *  open; a different answer later reopens the notebook there. Absent: `<dataDir>/notebook`, as before. */
  root?: () => string;
  clock?: () => Date;
  log: NotebookLog;
  /** The viewer record's names, for "names a person" (D3.9). */
  knownNames?: () => Iterable<string>;
  /**
   * The Second brain tab: the two About pages left the notebook for the second brain's General
   * (`memory/secondBrain/general.ts`). Run inside the store's queue at every open, so a page copied in late (the old
   * `<dataDir>/notebook`) moves too; it answers how many files it moved, and the listing is read again when any did.
   */
  settleAbout?: () => Promise<{ moved: number }>;
}

const stripFront = (text: string): string => text.replace(/\r\n/g, '\n').replace(/^---\n[\s\S]*?\n---\n?/, '');
const bad = (): never => { throw new StoreError('bad_name'); };
const folded = (raw: unknown, folder = false): string => foldNotePath(raw, { folder }) ?? bad();

export function createNotebook(opts: CreateNotebookOptions): Notebook {
  const clock = opts.clock ?? (() => new Date());
  let store: NotebookStore | null = null;
  let opening: Promise<NotebookStore> | null = null;
  let activeText = '';
  let keeper: Keeper | null = null;
  let stopped = false;
  /** The folder the open store is for, and the bus the keeper was started on (a reopen starts it again). */
  let openedFor: string | null = null;
  let keeperBus: Parameters<Keeper['start']>[0] | null = null;
  const legacyRoot = (): string => join(opts.dataDir(), 'notebook');
  const rootNow = (): string => resolve(opts.root?.() ?? legacyRoot());

  const refreshActive = async (s: NotebookStore): Promise<void> => {
    const active = s.state().active;
    activeText = active && s.get(active) && !s.get(active)!.skipped ? stripFront(await s.read(active).catch(() => '')) : '';
  };
  const changed = async (): Promise<void> => {
    if (!store) return;
    await refreshActive(store);
    await keeper?.rescan();
  };

  const ready = (): Promise<NotebookStore> => {
    // The notes folder changed (Settings): the notebook follows it, from the next call on.
    if (opening && openedFor !== null && openedFor !== rootNow()) {
      keeper?.stop();
      opening = null; store = null; keeper = null; openedFor = null;
    }
    opening ??= (async () => {
      const root = rootNow();
      openedFor = root;
      if (opts.root && resolve(legacyRoot()) !== root) {
        const copied = await copyLegacyNotebook(legacyRoot(), root).catch(() => 0);
        if (copied) opts.log.info({ event: 'notebook.moved', copied }, 'the notebook was copied into the notes folder');
      }
      const s = new NotebookStore(root);
      await s.open();
      store = s;
      keeper = createKeeper({ store: s, clock, log: opts.log });
      await s.serial(async () => { if ((await opts.settleAbout?.().catch(() => null))?.moved) await s.rescan(); });
      await keeper.rescan();
      await refreshActive(s);
      if (keeperBus && !stopped) keeper.start(keeperBus);
      return s;
    })();
    // A failed open is tried again on the next call.
    opening.catch(() => { if (openedFor === rootNow()) { opening = null; openedFor = null; } });
    return opening;
  };

  const voice = new VoiceDoor({
    get store() { if (!store) throw new NotebookPathError('unavailable', 'the notebook is not open'); return store; },
    clock,
    log: opts.log,
    ask: () => store?.state().askBeforeKeeping !== false,
    knownNames: () => opts.knownNames?.() ?? [],
    time: { resolve: (at, now) => (keeper ? keeper.resolve(at, now) : 'no_clock') },
    changed,
  });
  const door = <A extends unknown[]>(fn: (...a: A) => Promise<import('./door.js').NotebookResult>) =>
    async (...a: A) => {
      try { await ready(); } catch { return { ok: false as const, why: 'unavailable' as const }; }
      return fn(...a);
    };

  const ownerWrite = async <T>(job: (s: NotebookStore) => Promise<T>): Promise<T> => {
    const s = await ready();
    const out = await s.serial(() => job(s));
    await changed();
    return out;
  };

  const owner: NotebookOwner = {
    async tree() {
      const s = await ready();
      // The Brain writes here with its own file tools: the page reads the folder as it is.
      await s.serial(() => s.rescan());
      await keeper?.rescan();
      const files = s.list().map(({ disk: _disk, ...e }) => e).sort((a, b) => a.path.localeCompare(b.path));
      return { files, folders: s.folderList().sort(), ...s.state(), reminders: keeper?.rows() ?? [] };
    },
    async read(path) {
      const s = await ready();
      const e = s.get(folded(path));
      if (!e) throw new StoreError('no_such_note');
      const { disk: _disk, ...meta } = e;
      return e.skipped ? meta : { ...meta, text: await s.read(e.path) };
    },
    async write(path, text, ext = 'md') {
      const p = folded(path);
      // The door's time fields stay as they were; any the owner's text brings are dropped (only the door sets a time).
      await ownerWrite(async (s) => {
        const old = s.get(p) && !s.get(p)!.skipped ? await s.read(p).catch(() => null) : null;
        await s.put(p, ext, ext === 'md' ? keepTimeFields(old, String(text)) : String(text));
      });
    },
    async deleteFile(path) {
      const p = folded(path);
      await ownerWrite(async (s) => {
        await s.deleteFile(p);
        if (s.state().active === p) await s.setState({ active: null });
      });
    },
    async deleteFolder(path) {
      const p = folded(path, true);
      if (p === '') bad();
      return ownerWrite(async (s) => {
        const n = await s.deleteFolder(p);
        const active = s.state().active;
        if (active && !s.get(active)) await s.setState({ active: null });
        return n;
      });
    },
    async folderFiles(path) {
      const p = foldNotePath(path, { folder: true });
      if (!p) return null;
      const s = await ready();
      await s.serial(() => s.rescan());
      return s.filesIn(p);
    },
    async renameFolder(from, to) {
      const a = folded(from, true), b = folded(to, true);
      if (a === '' || b === '') bad();
      await ownerWrite(async (s) => {
        await s.renameFolder(a, b);
        const active = s.state().active;
        if (active && active.startsWith(`${a}/`)) await s.setState({ active: `${b}${active.slice(a.length)}` });
      });
    },
    async setActive(path) {
      const p = path === null ? null : folded(path);
      return ownerWrite(async (s) => {
        if (p !== null && (!s.get(p) || s.get(p)!.skipped)) throw new StoreError('no_such_note');
        return (await s.setState({ active: p })).active;
      });
    },
    askBeforeKeeping: () => store?.state().askBeforeKeeping !== false,
    async setAskBeforeKeeping(on) {
      await ownerWrite((s) => s.setState({ askBeforeKeeping: on === true }));
    },
    async dismissReminder(path) {
      const p = folded(path);
      await ready();
      if (!keeper) throw new StoreError('unavailable');
      await keeper.dismiss(p);
    },
    async root() {
      return (await ready()).root;
    },
    async rescan() {
      await ownerWrite((s) => s.rescan());
    },
    usage: () => store?.usage() ?? { files: 0, folders: 0, bytes: 0 },
  };

  return {
    remember: door((t: SpokenTurn, w: string, r?: string) => voice.remember(t, w, r)),
    addToNote: door((t: SpokenTurn, w: string, r?: string) => voice.addToNote(t, w, r)),
    readNote: door((t, w) => voice.readNote(t, w)),
    listNotes: door((t, w) => voice.listNotes(t, w)),
    updateNote: door((t: SpokenTurn, w: string, r?: string) => voice.updateNote(t, w, r)),
    deleteNote: door((t: SpokenTurn, w: string) => voice.deleteNote(t, w)),
    owner,
    block(turn) {
      if (!store || !turnState(turn)) return '';
      const rows: string[] = [];
      let chars = 0;
      const listing = store.list().filter((e) => !e.skipped).sort((a, b) => b.updated - a.updated).slice(0, BLOCK_LISTING_ENTRIES);
      for (const e of listing) {
        const r = row(e.path);
        if (chars + r.length > BLOCK_LISTING_CHARS) break;
        rows.push(r);
        chars += r.length;
      }
      const active = store.state().active;
      if (active && activeText) {
        rows.push(keyed('active', active));
        let used = 0;
        for (const line of activeText.split('\n')) {
          if (used + line.length > BLOCK_ACTIVE_CHARS) { rows.push(row('(the rest is in the Notebook page)')); break; }
          rows.push(row(line));
          used += line.length + 1;
        }
      }
      return fence('companion_notebook', rows);
    },
    keeper: {
      // A stop (or dispose) before open has finished must not be followed by a start (review finding 5).
      start: (bus) => { stopped = false; keeperBus = bus; void ready().then(() => { if (!stopped) keeper?.start(bus); }); },
      stop: () => { stopped = true; keeper?.stop(); },
      tick: async () => { await keeper?.tick(); },
    },
    async open() { await ready(); },
    async idle() { if (store) await store.idle(); },
    async dispose() {
      stopped = true;
      keeper?.stop();
      voice.dispose();
      if (store) await store.idle();
    },
  };
}
