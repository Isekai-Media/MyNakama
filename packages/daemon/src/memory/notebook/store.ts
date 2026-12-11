/**
 * The notebook's ONE store (§ D1, § D3.7, § D3.8, § D4, § D6): no second writer of `<dataDir>/notebook` exists.
 * The door (voice) and the owner routes (the app) both write through here. The files are the truth; the index below
 * is a cache of the listing, rebuilt after every write, so the door's checks can run without a disk call.
 *
 * Every write runs in one serial queue: a draft in `<root>/.tmp/`, its link count checked, then one `rename` over the
 * target, then `confirmInside` (D8.14). Never `appendFile`, which follows links. Nothing here follows a link: the
 * listing skips links, junctions, dot-entries and names outside the rule, and keeps a hard-linked or oversize file
 * only as a SKIPPED entry, so a voice write onto it is `bad_name` and a read never sees it.
 */
import { randomUUID } from 'node:crypto';
import { lstat, mkdir, readFile, readdir, realpath, rename, rmdir, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { logger } from '../../core/logger.js';
import { isInside } from '../knowledge/paths.js';
import { foldNotePath, noteFileName, foldSegment, NOTEBOOK_DEPTH_MAX, type NoteExt } from './names.js';
import { confirmInside, linkCountOk, NotebookPathError, notebookPath, openNotebookRoot } from './path.js';
import { addEntry, renderNote, type NoteDraft } from './template.js';
import type { NotebookLog } from './voice.js';

/** D4. */
export const FILE_MAX_BYTES = 24 * 1024;
const FILES_MAX = 500;
const FOLDERS_MAX = 40;
const TOTAL_MAX_BYTES = 1024 * 1024;
/** A file placed by hand over this is skipped by reads and shown as "too big". */
const HAND_FILE_MAX_BYTES = 64 * 1024;
const DRAFTS = '.tmp';
const STATE_FILE = '.notebook.json';

export type Skipped = 'link' | 'too_big';
export interface Entry {
  /** The folded path without its extension: the one name the door, the routes and the page use. */
  path: string;
  ext: NoteExt;
  /** The relative path on disk, as listed (the listing's own spelling; a request's text is never joined on). */
  disk: string;
  bytes: number;
  updated: number;
  skipped?: Skipped;
}

export interface NotebookState { active: string | null; askBeforeKeeping: boolean }
type StoreRefusal = 'bad_name' | 'exists' | 'no_such_note' | 'full' | 'unavailable';
export class StoreError extends Error {
  constructor(readonly why: StoreRefusal) { super(why); }
}

const isErr = (e: unknown): e is NotebookPathError | StoreError => e instanceof NotebookPathError || e instanceof StoreError;
/** A file or folder gone between the listing and the look is a true absence, not a failed read. */
const isGone = (e: unknown): boolean => (e as NodeJS.ErrnoException | null)?.code === 'ENOENT';
const codeOf = (e: unknown): string => String((e as NodeJS.ErrnoException | null)?.code ?? 'unknown');

export class NotebookStore {
  private entries = new Map<string, Entry>();
  private folders = new Set<string>();
  private queue: Promise<unknown> = Promise.resolve();
  private stateCache: NotebookState = { active: null, askBeforeKeeping: true };

  /** Entries the last rescan could not read (EPERM, EBUSY, EIO…): each counts toward FILES_MAX, so the cap errs full. */
  private unread = 0;
  /** A folder the last rescan could not list: its contents are unknown, so no new file is allowed until one lists. */
  private unlisted = false;
  /** Paths already logged as unreadable, so a lasting failure is logged once, not on every write's rescan. */
  private warned = new Set<string>();

  constructor(readonly root: string, private readonly log: NotebookLog = logger) {}

  async open(): Promise<void> {
    await openNotebookRoot(this.root);
    await this.loadState();
    await this.rescan();
  }

  /** Run `job` after every write before it; the queue survives a failed job. */
  serial<T>(job: () => Promise<T>): Promise<T> {
    const run = this.queue.then(job, job);
    this.queue = run.catch(() => undefined);
    return run;
  }

  idle(): Promise<void> { return this.queue.then(() => undefined); }

  // ---- the listing ----

  async rescan(): Promise<void> {
    const entries = new Map<string, Entry>();
    const folders = new Set<string>();
    let unread = 0, unlisted = false;
    const failing = new Set<string>();
    // A failed read that is not an absence: logged once per path, and the listing errs toward full.
    const failed = (rel: string, err: unknown): void => {
      failing.add(rel);
      if (this.warned.has(rel)) return;
      this.warned.add(rel);
      this.log.warn({ event: 'notebook.unreadable', path: rel, code: codeOf(err) }, 'a notebook entry could not be read; it counts toward the file cap');
    };
    const walk = async (dirAbs: string, relParts: string[], relDisk: string): Promise<void> => {
      let names: string[];
      try { names = await readdir(dirAbs); } catch (err) {
        if (!isGone(err)) { unlisted = true; failed(relDisk || '.', err); }
        return;
      }
      for (const name of names) {
        if (name.startsWith('.')) continue;
        const abs = join(dirAbs, name);
        const relName = relDisk ? `${relDisk}/${name}` : name;
        let info: Awaited<ReturnType<typeof lstat>>;
        try { info = await lstat(abs); } catch (err) {
          if (!isGone(err)) { unread++; failed(relName, err); }
          continue;
        }
        if (info.isSymbolicLink()) continue;
        if (info.isDirectory()) {
          const seg = foldSegment(name);
          if (seg === null || relParts.length + 1 >= NOTEBOOK_DEPTH_MAX) continue;
          const rel = [...relParts, seg];
          folders.add(rel.join('/'));
          this.diskNames.set(rel.join('/'), name);
          await walk(abs, rel, relName);
          continue;
        }
        if (!info.isFile()) continue;
        const note = noteFileName(name);
        if (!note) continue;
        const path = [...relParts, note.stem].join('/');
        if (entries.has(path)) continue; // one stem names one file
        const disk = [...relParts.map((_, i) => this.diskFolder(relParts, i)), name].join('/');
        const skipped: Skipped | undefined = !linkCountOk(info) ? 'link' : info.size > HAND_FILE_MAX_BYTES ? 'too_big' : undefined;
        entries.set(path, { path, ext: note.ext, disk, bytes: info.size, updated: info.mtimeMs, ...(skipped ? { skipped } : {}) });
      }
    };
    this.diskNames.clear();
    await walk(this.root, [], '');
    this.entries = entries;
    this.folders = folders;
    this.unread = unread;
    this.unlisted = unlisted;
    for (const p of this.warned) if (!failing.has(p)) this.warned.delete(p); // read again: a new failure logs again
  }

  /** The on-disk spelling of each listed folder (a hand-made `Games` folds to `games`). */
  private diskNames = new Map<string, string>();
  private diskFolder(parts: string[], i: number): string {
    return this.diskNames.get(parts.slice(0, i + 1).join('/')) ?? parts[i]!;
  }

  list(): Entry[] { return [...this.entries.values()]; }
  folderList(): string[] { return [...this.folders]; }
  get(path: string): Entry | undefined { return this.entries.get(path); }
  hasFolder(path: string): boolean { return path === '' || this.folders.has(path); }

  usage(): { files: number; folders: number; bytes: number } {
    let bytes = 0;
    for (const e of this.entries.values()) bytes += e.bytes;
    return { files: this.entries.size, folders: this.folders.size, bytes };
  }

  /** The caps of D4 for a write of `bytes` to `path` (the file it replaces counted out of the total). */
  capsAllow(path: string, bytes: number): boolean {
    if (bytes > FILE_MAX_BYTES) return false;
    const old = this.entries.get(path);
    const use = this.usage();
    if (!old && (this.unlisted || use.files + this.unread + 1 > FILES_MAX)) return false;
    const parts = path.split('/').slice(0, -1);
    let newFolders = 0;
    for (let i = 1; i <= parts.length; i++) if (!this.folders.has(parts.slice(0, i).join('/'))) newFolders++;
    if (use.folders + newFolders > FOLDERS_MAX) return false;
    return use.bytes - (old?.bytes ?? 0) + bytes <= TOTAL_MAX_BYTES;
  }

  /** A new file refused while the last listing had a failed read: list once more (inside the caller's `serial` job)
   *  before the refusal stands, so a passing EBUSY or EIO never leaves the notebook stuck at full. It runs before the
   *  caller's own checks, so they read what the disk says now. A read that still fails is not logged again. */
  private async recheckIfStale(path: string, bytes: number): Promise<void> {
    if (this.capsAllow(path, bytes) || this.entries.has(path) || (this.unread === 0 && !this.unlisted)) return;
    await this.rescan();
  }

  // ---- reads ----

  /** A listed, unskipped file's text (a hand file over 64 KB is skipped). */
  async read(path: string): Promise<string> {
    const e = this.entries.get(path);
    if (!e || e.skipped) throw new StoreError('no_such_note');
    const abs = await notebookPath(this.root, path, { ext: e.ext, create: false });
    const info = await lstat(abs).catch(() => null);
    if (!info || !info.isFile() || !linkCountOk(info) || info.size > HAND_FILE_MAX_BYTES) throw new StoreError('no_such_note');
    return readFile(abs, 'utf8');
  }

  // ---- writes (always inside `serial`) ----

  /** Write the whole file by draft and rename. `path` is folded; `ext` is the file's own. */
  async put(path: string, ext: NoteExt, content: string): Promise<void> {
    const bytes = Buffer.byteLength(content, 'utf8');
    await this.recheckIfStale(path, bytes);
    const e = this.entries.get(path);
    if (e?.skipped) throw new StoreError('bad_name');
    if (e && e.ext !== ext) throw new StoreError('exists');
    if (!this.capsAllow(path, bytes)) throw new StoreError('full');
    const target = await notebookPath(this.root, path, { ext });
    const draft = await this.newDraft(content);
    try {
      const info = await lstat(draft);
      if (!linkCountOk(info)) throw new StoreError('unavailable');
      await rename(draft, target);
    } catch (err) {
      await unlink(draft).catch(() => undefined);
      throw err;
    }
    if (!(await confirmInside(this.root, target))) throw new StoreError('unavailable');
    await this.rescan();
  }

  /** A note the companion writes, in the ONE template (`template.ts`): a new note, or a change to one (`d.old`). */
  async putNote(path: string, ext: NoteExt, d: NoteDraft): Promise<void> {
    await this.put(path, ext, renderNote(d));
  }

  /** One dated entry added to a listed note, read and written inside the caller's `serial` job: under the template's
   *  Added section in a templated note, at the very end of an old one (never reshaped). */
  async addEntry(path: string, line: string): Promise<void> {
    const e = this.entries.get(path);
    if (!e || e.skipped) throw new StoreError('no_such_note');
    await this.put(path, e.ext, addEntry(await this.read(path), line));
  }

  /** A new draft in `<root>/.tmp/`(never a link: the folder is lstat-ed, the name is fresh and made with `wx`). */
  private async newDraft(content: string): Promise<string> {
    const drafts = join(this.root, DRAFTS);
    const dInfo = await lstat(drafts).catch(() => null);
    if (dInfo && (dInfo.isSymbolicLink() || !dInfo.isDirectory())) throw new StoreError('unavailable');
    if (!dInfo) await mkdir(drafts);
    const draft = join(drafts, randomUUID());
    await writeFile(draft, content, { flag: 'wx' });
    return draft;
  }

  /** Move one listed file to a new name (the companion switch only). The target is replaced. */
  async move(from: string, to: string): Promise<void> {
    await this.recheckIfStale(to, 0);
    const e = this.entries.get(from);
    if (!e || e.skipped) throw new StoreError('no_such_note');
    const src = await notebookPath(this.root, from, { ext: e.ext, create: false });
    const old = this.entries.get(to);
    if (old?.skipped) throw new StoreError('bad_name');
    if (!this.capsAllow(to, 0) && !old) throw new StoreError('full');
    const dst = await notebookPath(this.root, to, { ext: e.ext });
    await rename(src, dst);
    if (!(await confirmInside(this.root, dst))) throw new StoreError('unavailable');
    await this.rescan();
  }

  /** A real delete of one listed file. */
  async deleteFile(path: string): Promise<void> {
    const e = this.entries.get(path);
    if (!e) throw new StoreError('no_such_note');
    const abs = await this.listedAbs(e.disk);
    const info = await lstat(abs).catch(() => null);
    if (!info) throw new StoreError('no_such_note');
    await unlink(abs); // a link is removed as a link, never followed
    await this.rescan();
  }

  /** A real delete of one listed folder and everything in it; returns how many listed files went. */
  async deleteFolder(path: string): Promise<number> {
    if (!this.folders.has(path)) throw new StoreError('no_such_note');
    const files = this.list().filter((e) => e.path.startsWith(`${path}/`)).length;
    const abs = await this.listedAbs(path.split('/').map((_, i, a) => this.diskFolder(a, i)).join('/'));
    const realRoot = await realpath(this.root);
    const remove = async (p: string): Promise<void> => {
      const info = await lstat(p);
      if (info.isSymbolicLink()) { await unlink(p).catch(() => rmdir(p)); return; }
      if (info.isDirectory()) {
        const real = await realpath(p);
        if (!isInside(realRoot, real)) throw new StoreError('unavailable');
        for (const name of await readdir(p)) await remove(join(p, name));
        await rmdir(p);
        return;
      }
      await unlink(p);
    };
    await remove(abs);
    await this.rescan();
    return files;
  }

  /** The listed files inside one listed folder, by their notebook paths (a pending folder operation names them). */
  filesIn(path: string): string[] | null {
    if (!this.folders.has(path)) return null;
    return this.list().filter((e) => e.path.startsWith(`${path}/`)).map((e) => (e.ext === 'txt' ? `${e.path}.txt` : e.path)).sort();
  }

  /** Rename one listed folder (only after both confirmations, through the second brain's gate). The new
   *  path is folded by the caller; it must not be taken, and its parent is made inside the root. */
  async renameFolder(from: string, to: string): Promise<void> {
    if (!this.folders.has(from)) throw new StoreError('no_such_note');
    if (to === from || to.startsWith(`${from}/`)) throw new StoreError('bad_name');
    if (this.folders.has(to) || this.entries.has(to)) throw new StoreError('bad_name');
    const src = await this.listedAbs(from.split('/').map((_, i, a) => this.diskFolder(a, i)).join('/'));
    const info = await lstat(src).catch(() => null);
    if (!info || info.isSymbolicLink() || !info.isDirectory()) throw new StoreError('unavailable');
    const parts = to.split('/');
    const parent = parts.slice(0, -1);
    const dstParent = join(this.root, ...parent.map((_, i) => (this.folders.has(parent.slice(0, i + 1).join('/')) ? this.diskFolder(parent, i) : parent[i]!)));
    await mkdir(dstParent, { recursive: true });
    const realRoot = await realpath(this.root);
    const realParent = await realpath(dstParent);
    if (realParent !== realRoot && !isInside(realRoot, realParent)) throw new StoreError('unavailable');
    const dst = join(dstParent, parts[parts.length - 1]!);
    if (await lstat(dst).catch(() => null)) throw new StoreError('bad_name');
    await rename(src, dst);
    await this.rescan();
  }

  /** A listed path on disk, its real parent checked inside the real root. */
  private async listedAbs(disk: string): Promise<string> {
    const abs = join(this.root, ...disk.split('/'));
    if (!(await confirmParent(this.root, abs))) throw new StoreError('unavailable');
    return abs;
  }

  // ---- the owner's state: the active file and the ask switch, in a dot-file the listing never shows ----

  state(): NotebookState { return { ...this.stateCache }; }

  async setState(patch: Partial<NotebookState>): Promise<NotebookState> {
    const next = { ...this.stateCache, ...patch };
    const file = join(this.root, STATE_FILE);
    const info = await lstat(file).catch(() => null);
    if (info && (info.isSymbolicLink() || !info.isFile() || !linkCountOk(info))) throw new StoreError('unavailable');
    // The draft goes where the note drafts go, a fresh name made with `wx`, so a link planted anywhere is never
    // followed (review finding 6).
    const draft = await this.newDraft(JSON.stringify(next));
    try {
      await rename(draft, file);
    } catch (err) {
      await unlink(draft).catch(() => undefined);
      throw err;
    }
    this.stateCache = next;
    return this.state();
  }

  private async loadState(): Promise<void> {
    const file = join(this.root, STATE_FILE);
    const info = await lstat(file).catch(() => null);
    if (!info || info.isSymbolicLink() || !info.isFile() || info.size > 4096) return;
    try {
      const raw = JSON.parse(await readFile(file, 'utf8')) as Partial<NotebookState>;
      this.stateCache = {
        active: typeof raw.active === 'string' ? foldNotePath(raw.active) : null,
        askBeforeKeeping: raw.askBeforeKeeping !== false,
      };
    } catch { /* a broken state file is the default state */ }
  }
}

async function confirmParent(root: string, abs: string): Promise<boolean> {
  try {
    const realRoot = await realpath(root);
    const parent = await realpath(join(abs, '..'));
    return parent === realRoot || isInside(realRoot, parent);
  } catch {
    return false;
  }
}

/** A store refusal or a path refusal as the door's reason; anything else is the disk failing. */
export function refusalOf(err: unknown): StoreRefusal {
  return isErr(err) ? err.why : 'unavailable';
}
