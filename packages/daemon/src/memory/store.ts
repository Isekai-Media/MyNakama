/**
 * The second brain's store: plain Markdown notes under `<dataDir>/memory/`, one per subject, in a
 * descriptive tree, each with a small frontmatter, plus a generated `index.md`. ONE write API
 * (create, append, update, link) for everything that writes memory; every write updates the
 * full-text index and `index.md`. Notes that are already there (the first run's
 * `first-meeting.md`, older `people/*.md`) are adopted in place and never moved or rewritten by
 * opening. Nothing here talks to the network.
 *
 * Under the knowledge root (the Nakama Knowledge Root contract; `opts.root`) the notes live directly in the root, the
 * generated index is `Index.md`, every write is checked on the REAL folders (knowledge/paths.ts `ensureWritable`),
 * and every dot-folder (`.tmp`, `.obsidian`) is skipped: never read, indexed or searched. Without a root the store
 * keeps today's `<dataDir>/memory/`.
 */
import { mkdir, readFile, readdir, stat, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import matter from 'gray-matter';
import { atomicWriteFile } from '../core/atomicWrite.js';
import { slugify } from '../core/slugify.js';
import { ensureWritable } from './knowledge/paths.js';
import { markdownSafe } from './knowledge/markdownSafe.js';
import type { MemoryIndex } from './search.js';
import { MEMORY_CATEGORIES, categoryOf, firstLine, isMemoryCategory, noteLinks, ruleTags, type MemoryCategory } from './categorize.js';
import type { MemoryNote, MemoryNoteMeta } from '@nakama/contracts/memory';
export type { MemoryNoteMeta } from '@nakama/contracts/memory';

const MEMORY_DIR = 'memory';
export const MEMORY_SECTIONS = ['people', 'games', 'topics', 'health', 'work', 'log'] as const;
export type MemorySection = (typeof MEMORY_SECTIONS)[number];
const INDEX_FILE = 'index.md';
/** The generated index under the knowledge root (one index note at the root). */
const ROOT_INDEX_FILE = 'Index.md';
const NOTE_EXT = '.md';
const LINKS_HEADING = '## Links';
const SUBJECT_SLUG_MAX = 60;

/** A note at a path the daemon built (knowledge/paths.ts `knowledgeRel`): viewers, events, streams. */
interface CreateAt {
  title: string;
  category: MemoryCategory;
  tags?: string[];
  body?: string;
  at: Date;
}

interface MemoryStoreOptions {
  /** The knowledge root (a function: it can change during a session); absent = `<dataDir>/memory`. */
  root?: string | (() => string);
  /**
   * A second folder of notes the store SHOWS and never writes: the companion's notebook, beside the notes since the
   * 2026-11-23 layout. Its notes are listed, read and searched under `<prefix>/…`, each in the list its `kind` or its
   * folder inside the notebook names, and re-read by `refreshShown` since the notebook writes them
   * itself. Every write to such a path is refused: the notebook's notes are changed on the Notebook page.
   */
  shown?: { prefix: string; root: () => string };
}

interface CreateNote {
  section: MemorySection;
  /** Sub-folders inside the section (per-viewer, per-game): `['viewers', 'twitch']`. */
  sub?: string[];
  subject: string;
  body?: string;
  tags?: string[];
  at: Date;
}

const day = (at: Date) => at.toISOString().slice(0, 10);
const linkTarget = (path: string) => path.slice(0, -NOTE_EXT.length);

function badPath(message: string): Error {
  return Object.assign(new Error(message), { statusCode: 400 });
}

/** A note path inside the memory folder: relative, forward slashes, no `..`, ending in .md. */
export function checkNotePath(path: string): string {
  const parts = path.split('/');
  if (!path.endsWith(NOTE_EXT) || path.startsWith('/') || /[\\:\0]/.test(path) || parts.some((p) => !p || p === '.' || p === '..')) {
    throw badPath(`not a memory note: ${path}`);
  }
  return path;
}

const isoOf = (v: unknown): string | null => (v instanceof Date ? v.toISOString() : typeof v === 'string' ? v : null);

/** `filedAs`: the path the note's list is read from, when it is not the path it is listed under (a shown note). */
function parse(path: string, raw: string, filedAs = path): MemoryNote {
  const { data, content } = matter(raw);
  const heading = /^#\s+(.+)$/m.exec(content)?.[1]?.trim();
  const fallback = path.split('/').pop()!.slice(0, -NOTE_EXT.length).replace(/-/g, ' ');
  const title = typeof data.title === 'string' && data.title ? data.title : heading ?? fallback;
  const tags = Array.isArray(data.tags) ? data.tags.filter((t): t is string => typeof t === 'string') : [];
  const body = content.replace(/^\n+/, '');
  return {
    path,
    title,
    tags,
    updated: isoOf(data.updated),
    created: isoOf(data.created),
    category: categoryOf({ path: filedAs, title, tags, body, category: data.category, kind: data.kind }),
    links: noteLinks(body),
    firstLine: firstLine(body),
    body,
  };
}

function notFound(path: string): Error {
  return Object.assign(new Error(`no such memory note: ${path}`), { statusCode: 404 });
}

export class MemoryStore {
  private readonly legacyRoot: string;
  private readonly notes = new Map<string, MemoryNoteMeta>();
  private writes: Promise<unknown> = Promise.resolve();

  constructor(dataDir: string, private readonly index: MemoryIndex, private readonly opts: MemoryStoreOptions = {}) {
    this.legacyRoot = join(dataDir, MEMORY_DIR);
  }

  /** The folder the notes live in: the knowledge root, else `<dataDir>/memory`. */
  private get root(): string {
    const r = this.opts.root;
    return r === undefined ? this.legacyRoot : typeof r === 'function' ? r() : r;
  }

  private get underRoot(): boolean {
    return this.opts.root !== undefined;
  }

  private get indexFile(): string {
    return this.underRoot ? ROOT_INDEX_FILE : INDEX_FILE;
  }

  /** Make the tree, adopt every note already there (unchanged), build the index and index.md. */
  async open(): Promise<void> {
    for (const section of MEMORY_SECTIONS) await mkdir(join(this.root, section), { recursive: true });
    for (const path of await this.walk('')) {
      this.track(parse(path, await readFile(join(this.root, path), 'utf8')));
    }
    await this.readShown();
    await this.writeIndex();
  }

  /** The path inside the shown folder, when `path` is one of its notes; else null. */
  private shownRel(path: string): string | null {
    const prefix = this.opts.shown ? `${this.opts.shown.prefix}/` : null;
    return prefix && path.startsWith(prefix) ? path.slice(prefix.length) : null;
  }

  /** Read the shown folder again: what it holds now replaces what was listed from it. */
  private async readShown(): Promise<void> {
    const shown = this.opts.shown;
    if (!shown) return;
    for (const path of [...this.notes.keys()]) {
      if (this.shownRel(path) !== null) { this.notes.delete(path); this.index.remove(path); }
    }
    const base = shown.root();
    for (const rel of await this.walk('', base)) {
      const raw = await readFile(join(base, rel), 'utf8').catch(() => null);
      if (raw !== null) this.track(parse(`${shown.prefix}/${rel}`, raw, rel));
    }
  }

  /** The notebook writes its own files: the lists ask for this before they answer, so a note the companion just
   *  wrote is in its list without a restart. */
  refreshShown(): Promise<void> {
    return this.serialize(() => this.readShown());
  }

  private refuseShown(path: string): void {
    if (this.shownRel(path) !== null) throw badPath(`${path} is in the companion's notebook: change it on the Notebook page`);
  }

  list(): MemoryNoteMeta[] {
    return [...this.notes.values()].sort((a, b) => a.path.localeCompare(b.path));
  }

  async read(path: string): Promise<MemoryNote> {
    checkNotePath(path);
    const rel = this.shownRel(path);
    if (rel !== null) return parse(path, await readFile(join(this.opts.shown!.root(), rel), 'utf8'), rel);
    return parse(path, await readFile(join(this.root, path), 'utf8'));
  }

  /** Forget what was adopted and open again (the knowledge root changed under the store). */
  reopen(): Promise<void> {
    return this.serialize(async () => {
      for (const path of this.notes.keys()) this.index.remove(path);
      this.notes.clear();
      await this.open();
    });
  }

  /** Run `op` with every write held behind it (a path change copies the root meanwhile). */
  exclusive<T>(op: () => Promise<T>): Promise<T> {
    return this.serialize(op);
  }

  /** One note at a daemon-built path (knowledge/paths.ts `knowledgeRel`): an existing note is returned, never overwritten. */
  createAt(path: string, input: CreateAt): Promise<MemoryNote> {
    return this.serialize(async () => {
      checkNotePath(path);
      if (await this.exists(path)) return this.read(path);
      const data: Record<string, unknown> = { title: input.title, category: input.category };
      if (input.tags?.length) data.tags = input.tags;
      data.created = input.at.toISOString();
      data.updated = input.at.toISOString();
      await this.save(path, matter.stringify(input.body ? `${input.body.trim()}\n` : '', data));
      return this.read(path);
    });
  }

  /** One note per subject: an existing note is returned as it is, never overwritten. */
  create(input: CreateNote): Promise<MemoryNote> {
    return this.serialize(async () => {
      if (!(MEMORY_SECTIONS as readonly string[]).includes(input.section)) throw badPath(`no such memory section: ${input.section}`);
      const folders = [input.section, ...(input.sub ?? []).map((s) => slugify(s, { maxLength: SUBJECT_SLUG_MAX }))];
      const path = checkNotePath(`${[...folders, slugify(input.subject, { maxLength: SUBJECT_SLUG_MAX })].join('/')}${NOTE_EXT}`);
      if (await this.exists(path)) return this.read(path);
      const data: Record<string, unknown> = { title: input.subject, category: input.section };
      if (input.tags?.length) data.tags = input.tags;
      data.created = input.at.toISOString();
      data.updated = input.at.toISOString();
      await this.save(path, matter.stringify(input.body ? `${input.body.trim()}\n` : '', data));
      return this.read(path);
    });
  }

  /** A dated line at the end of the note. Every writer's line (the analyst's, the model's facts and summaries, the
   *  events) carries outside text, so it is made Markdown-safe here, once, for all of them (knowledge/markdownSafe.ts).
   *  The daemon's own wikilinks are written by `link`, never through here. */
  append(path: string, line: string, at: Date): Promise<MemoryNote> {
    return this.edit(path, (data, body) => {
      data.updated = at.toISOString();
      return `${body.replace(/\s*$/, '')}${body.trim() ? '\n' : ''}- ${day(at)}: ${markdownSafe(line.trim())}\n`;
    });
  }

  /** Changes only what it names. */
  update(path: string, change: { title?: string; tags?: string[]; body?: string }, at = new Date()): Promise<MemoryNote> {
    return this.edit(path, (data, body) => {
      if (change.title !== undefined) data.title = change.title;
      if (change.tags !== undefined) data.tags = change.tags;
      data.updated = at.toISOString();
      return change.body !== undefined ? `${change.body.trim()}\n` : body;
    });
  }

  /** The analyst's filing: a category: and a tags: line by rules (categorize.ts). A category the
   *  customer chose is kept. The note's text and its updated time are left alone. */
  classify(path: string, known: { names: readonly string[] }, _at: Date): Promise<MemoryNote> {
    return this.edit(path, (data, body) => {
      const note = parse(path, matter.stringify(body, data));
      if (data.categoryBy !== 'you' || !isMemoryCategory(data.category)) data.category = note.category;
      data.tags = ruleTags(note, known);
      return body;
    });
  }

  /** The customer's fix of a note's domain: kept on the note, and the analyst never overrides it. */
  setCategory(path: string, category: MemoryCategory, _at: Date): Promise<MemoryNote> {
    if (!isMemoryCategory(category)) return Promise.reject(badPath(`category must be one of ${MEMORY_CATEGORIES.join(', ')}`));
    return this.edit(path, (data, body) => {
      data.category = category;
      data.categoryBy = 'you';
      return body;
    });
  }

  /** The customer's delete: a real delete of their own file; the index and index.md forget it. */
  delete(path: string): Promise<void> {
    return this.serialize(async () => {
      checkNotePath(path);
      this.refuseShown(path);
      if (path === INDEX_FILE || path === ROOT_INDEX_FILE) throw badPath('index.md is generated: it is not a note');
      if (!(await this.exists(path))) throw notFound(path);
      await unlink(join(this.root, path));
      this.notes.delete(path);
      this.index.remove(path);
      await this.writeIndex();
    });
  }

  /**
   * A note the second brain's gate wrote or removed in the notes folder (`secondBrain/gate.ts`): read it again, or
   * forget it, so the lists and the search show it without a restart. The gate is the writer; this only looks.
   */
  adopt(path: string): Promise<void> {
    return this.serialize(async () => {
      checkNotePath(path);
      if (this.shownRel(path) !== null) { await this.readShown(); return; }
      const raw = await readFile(join(this.root, path), 'utf8').catch(() => null);
      if (raw === null) { this.notes.delete(path); this.index.remove(path); } else this.track(parse(path, raw));
      await this.writeIndex();
    });
  }

  /** The names the companion already knows (its people and games notes), for the rule tags. */
  knownNames(): string[] {
    return this.list().filter((n) => n.category === 'people' || n.category === 'games').map((n) => n.title);
  }

  /** A wikilink from one note to another, under "## Links", added once. */
  link(from: string, to: string): Promise<MemoryNote> {
    checkNotePath(to);
    return this.edit(from, (_data, body) => {
      const wikilink = `[[${linkTarget(to)}]]`;
      if (body.includes(wikilink)) return body;
      const base = body.replace(/\s*$/, '');
      return base.includes(LINKS_HEADING) ? `${base}\n- ${wikilink}\n` : `${base}\n\n${LINKS_HEADING}\n- ${wikilink}\n`;
    });
  }

  // ── internals ──────────────────────────────────────────────────────────────

  private edit(path: string, change: (data: Record<string, unknown>, body: string) => string): Promise<MemoryNote> {
    return this.serialize(async () => {
      checkNotePath(path);
      this.refuseShown(path);
      if (!(await this.exists(path))) throw notFound(path);
      const raw = await readFile(join(this.root, path), 'utf8');
      const { data, content } = matter(raw);
      const next = change(data as Record<string, unknown>, content);
      await this.save(path, matter.stringify(next, data));
      return this.read(path);
    });
  }

  private serialize<T>(op: () => Promise<T>): Promise<T> {
    const next = this.writes.then(op);
    this.writes = next.catch(() => undefined);
    return next;
  }

  private async save(path: string, text: string): Promise<void> {
    this.refuseShown(path);
    // Under the knowledge root every write is checked on the real folders (a junction never leads out of the root).
    const target = this.underRoot ? await ensureWritable(this.root, path) : join(this.root, path);
    await atomicWriteFile(target, text);
    this.track(parse(path, text));
    await this.writeIndex();
  }

  private track(note: MemoryNote): void {
    const { body: _body, ...meta } = note;
    this.notes.set(note.path, meta);
    this.index.upsert(note);
  }

  private async exists(path: string): Promise<boolean> {
    try {
      return (await stat(join(this.root, path))).isFile();
    } catch {
      return false;
    }
  }

  private async walk(rel: string, base = this.root): Promise<string[]> {
    const out: string[] = [];
    for (const entry of await readdir(join(base, rel), { withFileTypes: true }).catch(() => [])) {
      // A dot-entry (.tmp, .obsidian, the marker) is never knowledge; a link is never followed.
      if (entry.name.startsWith('.') || entry.isSymbolicLink()) continue;
      const path = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) out.push(...(await this.walk(path, base)));
      else if (entry.isFile() && entry.name.endsWith(NOTE_EXT) && path.toLowerCase() !== INDEX_FILE) out.push(path);
    }
    return out;
  }

  /** index.md: every note by its folder, as wikilinks (generated; never edited by hand). */
  private async writeIndex(): Promise<void> {
    const groups = new Map<string, MemoryNoteMeta[]>();
    // The index is the notes folder's own: a shown note lives in another folder, so it is not linked from here.
    for (const note of this.list().filter((n) => this.shownRel(n.path) === null)) {
      const folder = note.path.includes('/') ? note.path.split('/')[0]! : '';
      groups.set(folder, [...(groups.get(folder) ?? []), note]);
    }
    const lines = ['# Memories', '', 'What your companion remembers, in plain notes on this computer. This page is generated.', ''];
    for (const [folder, notes] of [...groups].sort(([a], [b]) => a.localeCompare(b))) {
      lines.push(`## ${folder || 'notes'}`, '');
      // A title is outside text (a viewer's display name): Markdown-safe like every body line (knowledge/markdownSafe.ts).
      for (const n of notes) lines.push(`- [[${linkTarget(n.path)}]] ${markdownSafe(n.title)}`);
      lines.push('');
    }
    await mkdir(this.root, { recursive: true });
    await writeFile(join(this.root, this.indexFile), lines.join('\n'), 'utf8');
  }
}
