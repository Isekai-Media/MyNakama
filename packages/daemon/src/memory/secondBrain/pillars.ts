/**
 * THE PILLARS (build point 6): the groups the notes are filed under. A fresh install gets
 * three, Mind, Body and Soul: a folder each in `memories/notes`, a page inside each that says what belongs there, and
 * `Pillars.md` beside them, which lists the pillars.
 *
 * `Pillars.md` is the truth and the user's to edit: a pillar is a line of it whose folder exists. Nothing is put back
 * once that file is there, so a user who removes a default pillar keeps it removed, until they ask for the defaults
 * back (the reset).
 */
import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import matter from 'gray-matter';
import { DEFAULT_PILLARS, NOTE_SEGMENT, PILLARS_FILE } from '@nakama/contracts/secondBrain';
import { atomicWriteFile } from '../../core/atomicWrite.js';
import { ensureWritable } from '../knowledge/paths.js';
import { markdownSafe } from '../knowledge/markdownSafe.js';

interface Pillar { id: string; title: string }

const LINE = /^-\s+\[\[([a-z0-9][a-z0-9-]{0,39})(?:\/[^\]]*)?\]\]\s*(.*)$/;
const INTRO = 'The groups your notes are filed under. Each one is a folder beside this page, with a page of its own inside. ' +
  'Rename or remove a line here, and its folder, to change your pillars. Your companion adds one when you ask for it.';

const isDir = async (path: string): Promise<boolean> => (await stat(path).catch(() => null))?.isDirectory() ?? false;
const isFile = async (path: string): Promise<boolean> => (await stat(path).catch(() => null))?.isFile() ?? false;

/** The pillars `Pillars.md` lists, in its order, each one's folder on disk. None when the file is not there. */
export async function readPillars(notesRoot: string): Promise<Pillar[]> {
  const raw = await readFile(join(notesRoot, PILLARS_FILE), 'utf8').catch(() => null);
  if (raw === null) return [];
  const out: Pillar[] = [];
  for (const line of raw.split(/\r?\n/)) {
    const hit = LINE.exec(line.trim());
    if (!hit || out.some((p) => p.id === hit[1])) continue;
    if (await isDir(join(notesRoot, hit[1]!))) out.push({ id: hit[1]!, title: hit[2]!.trim().slice(0, 80) || hit[1]! });
  }
  return out;
}

async function writePillars(notesRoot: string, pillars: readonly Pillar[], at: Date): Promise<void> {
  const body = ['# Pillars', '', INTRO, '', ...pillars.map((p) => `- [[${p.id}/${p.id}]] ${markdownSafe(p.title)}`), ''].join('\n');
  await atomicWriteFile(await ensureWritable(notesRoot, PILLARS_FILE), matter.stringify(body, { title: 'Pillars', kind: 'pillars', protected: true, updated: at.toISOString() }));
}

/** A pillar's folder and its own page (never overwritten when it is there). Returns the page's path inside the notes. */
async function pillarFolder(notesRoot: string, pillar: Pillar, about: string, at: Date): Promise<string> {
  const rel = `${pillar.id}/${pillar.id}.md`;
  const target = await ensureWritable(notesRoot, rel);
  if (!(await isFile(target))) {
    const body = `# ${markdownSafe(pillar.title)}\n\n${markdownSafe(about || 'Notes filed under this pillar.')}\n`;
    await atomicWriteFile(target, matter.stringify(body, { title: pillar.title, kind: 'pillar', pillar: pillar.id, protected: true, created: at.toISOString(), updated: at.toISOString() }));
  }
  return rel;
}

/** A fresh install: no `Pillars.md` yet, so the three defaults are made. Returns the pages written (none: already settled). */
export async function settlePillars(notesRoot: string, at: Date = new Date()): Promise<string[]> {
  if (await isFile(join(notesRoot, PILLARS_FILE))) return [];
  return restoreDefaultPillars(notesRoot, at);
}

/** Put the default pillars back beside whatever pillars are there (the user's "Reset to defaults"). Removes nothing. */
export async function restoreDefaultPillars(notesRoot: string, at: Date = new Date()): Promise<string[]> {
  const have = await readPillars(notesRoot);
  const pages: string[] = [];
  for (const p of DEFAULT_PILLARS) pages.push(await pillarFolder(notesRoot, p, p.about, at));
  // The defaults lead, in their own order; the user's other pillars keep theirs after them.
  await writePillars(notesRoot, [...DEFAULT_PILLARS.map((p) => have.find((h) => h.id === p.id) ?? { id: p.id, title: p.title }), ...have.filter((h) => !DEFAULT_PILLARS.some((p) => p.id === h.id))], at);
  return pages;
}

/** One more pillar: its folder, its page, its line. An id that is already a pillar is left as it is. */
export async function addPillar(notesRoot: string, pillar: Pillar, about: string, at: Date = new Date()): Promise<string> {
  if (!NOTE_SEGMENT.test(pillar.id)) throw new Error(`not a pillar name: ${pillar.id}`);
  const page = await pillarFolder(notesRoot, pillar, about, at);
  const have = await readPillars(notesRoot);
  if (!have.some((h) => h.id === pillar.id)) await writePillars(notesRoot, [...have, pillar], at);
  return page;
}

/** A pillar's folder was renamed (both confirmations given): its line in `Pillars.md` follows, in its place. */
export async function renamePillarLine(notesRoot: string, from: string, to: Pillar, at: Date = new Date()): Promise<void> {
  if (!NOTE_SEGMENT.test(to.id)) throw new Error(`not a pillar name: ${to.id}`);
  const have = await readPillarLines(notesRoot);
  await writePillars(notesRoot, have.map((p) => (p.id === from ? to : p)).filter((p, i, all) => all.findIndex((q) => q.id === p.id) === i), at);
}

/** A pillar's folder was deleted (both confirmations given): its line leaves `Pillars.md`. */
export async function removePillarLine(notesRoot: string, id: string, at: Date = new Date()): Promise<void> {
  await writePillars(notesRoot, (await readPillarLines(notesRoot)).filter((p) => p.id !== id), at);
}

/** Every pillar line of `Pillars.md`, folder or not (a rename reads it while the folder is moving). */
async function readPillarLines(notesRoot: string): Promise<Pillar[]> {
  const raw = await readFile(join(notesRoot, PILLARS_FILE), 'utf8').catch(() => '');
  const out: Pillar[] = [];
  for (const line of raw.split(/\r?\n/)) {
    const hit = LINE.exec(line.trim());
    if (hit && !out.some((p) => p.id === hit[1])) out.push({ id: hit[1]!, title: hit[2]!.trim().slice(0, 80) || hit[1]! });
  }
  return out;
}
