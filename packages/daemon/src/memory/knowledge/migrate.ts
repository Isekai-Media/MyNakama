/**
 * Moving knowledge into a root (the Nakama Knowledge Root contract): the one-time COPY of the app-private knowledge, and
 * the copy behind a path change. Nothing is ever moved or deleted at the source, nothing already in the target is
 * overwritten, nothing under a dot-folder (or behind a link) is read, and every target name is built by the one path
 * builder (memory/knowledge/paths.ts): a legacy file name is kept only when it already follows the rule.
 */
import { copyFile, lstat, readFile, readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import matter from 'gray-matter';
import { atomicWriteFile } from '../../core/atomicWrite.js';
import { KNOWLEDGE_FOLDERS, SEGMENT, DEVICE_NAME, dateName, ensureWritable, idName, knowledgeRel, platformName, slugName, viewerId, type Name } from './paths.js';
import { ROOT_FIRST_MEETING_FILE } from '../../onboarding/firstMeeting.js';
import type { ChangeMode } from '@nakama/contracts/memory';
export type { ChangeMode } from '@nakama/contracts/memory';

const NOTE_EXT = '.md';
/** The store's generated index: at the top of a notes folder, and of a whole Nakama folder under `memories/notes`. */
const INDEX_NAMES = new Set(['index.md', 'memories/notes/index.md']);
/** The note "Move" leaves in the old root, pointing at the new one. */
export const MOVED_NOTE = 'MOVED.md';
const PERSONA_MEMORY = slugName('memory');
const LEGACY_SUMMARY = 'SUMMARY.md';

export const CHANGE_MODES: readonly ChangeMode[] = ['move', 'copy', 'fresh'];

interface MigrationCounts {
  notes: number;
  firstMeeting: number;
  viewers: number;
  merged: number;
  streams: number;
  personaMemory: number;
  skipped: number;
}

const exists = (p: string) => stat(p).then(() => true, () => false);

/** Every .md under `dir` (relative, forward slashes), never under a dot-entry, never through a link. */
async function walkNotes(dir: string, rel = ''): Promise<string[]> {
  const out: string[] = [];
  for (const entry of await readdir(join(dir, rel), { withFileTypes: true }).catch(() => [])) {
    if (entry.name.startsWith('.') || entry.isSymbolicLink()) continue;
    const path = rel ? `${rel}/${entry.name}` : entry.name;
    if (entry.isDirectory()) out.push(...(await walkNotes(dir, path)));
    else if (entry.isFile() && entry.name.endsWith(NOTE_EXT)) out.push(path);
  }
  return out;
}

/** How many notes a root holds (dot-folders and the generated index excluded). */
export async function countNotes(root: string): Promise<number> {
  return (await walkNotes(root)).filter((p) => !INDEX_NAMES.has(p.toLowerCase())).length;
}

/** Write `text` at `rel` under `root` unless a note is already there; true when written. */
async function place(root: string, rel: string, text: string | Buffer): Promise<boolean> {
  const target = join(root, ...rel.split('/'));
  if (await exists(target)) return false;
  await atomicWriteFile(await ensureWritable(root, rel), typeof text === 'string' ? text : text.toString('utf8'));
  return true;
}

/** A legacy memory note's place under the root: its folder must be a knowledge folder and every name follow the rule,
 *  else it is renamed by the rule (a hash of its old path). */
function legacyNoteRel(rel: string): string | null {
  const parts = rel.slice(0, -NOTE_EXT.length).split('/');
  const folder = parts[0]!;
  if (!(KNOWLEDGE_FOLDERS as readonly string[]).includes(folder) || parts.length < 2) return null;
  const subs = parts.slice(1, -1);
  const file = parts.at(-1)!;
  const okName = (s: string) => SEGMENT.test(s) && !DEVICE_NAME.test(s);
  const safeSubs = subs.every(okName) ? (subs as Name[]) : [];
  const name = okName(file) && safeSubs.length === subs.length ? (file as Name) : idName('n', rel);
  return knowledgeRel([folder as never, ...safeSubs], name);
}

/**
 * The one-time copy of `<dataDir>`'s knowledge into `root` (the contract's "what moves" table). The caller logs ONE line
 * and sets `knowledge.migratedAt`; the old files stay where they are.
 */
export async function migrateOnce({ dataDir, root }: { dataDir: string; root: string }): Promise<MigrationCounts> {
  const counts: MigrationCounts = { notes: 0, firstMeeting: 0, viewers: 0, merged: 0, streams: 0, personaMemory: 0, skipped: 0 };
  const count = (ok: boolean, key: keyof MigrationCounts) => { if (ok) counts[key]++; else counts.skipped++; };

  // Viewers first, so the analyst's by-name notes can merge into them.
  const viewersDir = join(dataDir, 'viewers');
  const byDisplay = new Map<string, string>(); // `${platform}\0${display lower}` → target rel
  for (const rel of await walkNotes(viewersDir)) {
    const parts = rel.split('/');
    if (parts.length !== 2) continue;
    const platform = platformName(parts[0]);
    const key = parts[1]!.slice(0, -NOTE_EXT.length);
    const note = matter(await readFile(join(viewersDir, ...parts), 'utf8'));
    const display = typeof note.data.display === 'string' ? note.data.display : '';
    const data = { ...note.data, type: 'viewer', category: 'people', platform, viewer_id: key, ...(display ? { aliases: [display] } : {}) };
    const target = knowledgeRel(['viewers', platform], viewerId(platform, key));
    count(await place(root, target, matter.stringify(note.content, data)), 'viewers');
    if (display) byDisplay.set(`${platform}\0${display.toLowerCase()}`, target);
  }

  const memoryDir = join(dataDir, 'memory');
  for (const rel of await walkNotes(memoryDir)) {
    if (INDEX_NAMES.has(rel.toLowerCase())) continue; // generated by the store
    const source = join(memoryDir, ...rel.split('/'));
    if (rel === 'first-meeting.md') {
      count(await place(root, ROOT_FIRST_MEETING_FILE, await readFile(source, 'utf8')), 'firstMeeting');
      continue;
    }
    const viewer = /^people\/viewers\/([^/]+)\/([^/]+)\.md$/.exec(rel);
    if (viewer) {
      const platform = platformName(viewer[1]);
      const note = matter(await readFile(source, 'utf8'));
      const title = typeof note.data.title === 'string' ? note.data.title : viewer[2]!;
      const into = byDisplay.get(`${platform}\0${title.toLowerCase()}`);
      if (into) {
        const target = join(root, ...into.split('/'));
        const merged = matter(await readFile(target, 'utf8'));
        await atomicWriteFile(await ensureWritable(root, into), matter.stringify(`${merged.content.replace(/\s*$/, '')}\n\n## Migrated notes\n${note.content.trim()}\n`, merged.data));
        counts.merged++;
      } else {
        const target = knowledgeRel(['viewers', platform], idName('n', platform, viewer[2]!));
        count(await place(root, target, matter.stringify(note.content, { ...note.data, category: 'people', migrated: 'by-name' })), 'viewers');
      }
      continue;
    }
    const target = legacyNoteRel(rel);
    if (!target) { counts.skipped++; continue; }
    count(await place(root, target, await readFile(source, 'utf8')), 'notes');
  }

  const summary = join(dataDir, 'stream', LEGACY_SUMMARY);
  const info = await lstat(summary).catch(() => null);
  if (info?.isFile()) {
    const day = dateName(info.mtime);
    const text = await readFile(summary, 'utf8');
    count(await place(root, knowledgeRel(['streams'], day), matter.stringify(text, { type: 'stream', date: day, updated: info.mtime.toISOString(), source: 'data-cli' })), 'streams');
  }

  const personasDir = join(dataDir, 'personas');
  for (const entry of await readdir(personasDir, { withFileTypes: true }).catch(() => [])) {
    if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
    const memory = join(personasDir, entry.name, `${PERSONA_MEMORY}${NOTE_EXT}`);
    if (!(await lstat(memory).catch(() => null))?.isFile()) continue;
    count(await place(root, knowledgeRel(['personas', slugName(entry.name)], PERSONA_MEMORY), await readFile(memory, 'utf8')), 'personaMemory');
  }
  return counts;
}

/**
 * A path change's copy (the daemon side of Move / Copy / Start fresh): every note of `from` (not its dot-folders) is
 * copied into `to` without overwriting; Move then leaves `MOVED.md` in `from`. No mode ever deletes `from`.
 */
export async function changeRoot(from: string, to: string, mode: ChangeMode, at = new Date()): Promise<{ copied: number }> {
  if (!CHANGE_MODES.includes(mode)) throw Object.assign(new Error(`mode must be one of ${CHANGE_MODES.join(', ')}`), { statusCode: 400 });
  if (mode === 'fresh') return { copied: 0 };
  let copied = 0;
  for (const rel of await walkNotes(from)) {
    if (INDEX_NAMES.has(rel.toLowerCase()) || rel === MOVED_NOTE) continue;
    const target = join(to, ...rel.split('/'));
    if (await exists(target)) continue;
    await copyFile(join(from, ...rel.split('/')), await ensureWritable(to, rel));
    copied++;
  }
  if (mode === 'move') {
    await atomicWriteFile(join(from, MOVED_NOTE), `# Moved\n\nThe companion's knowledge moved to \`${to}\` on ${at.toISOString()}. This folder was left as it was; it is yours to keep or delete.\n`);
  }
  return { copied };
}
