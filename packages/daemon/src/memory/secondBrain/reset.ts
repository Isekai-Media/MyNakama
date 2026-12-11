/**
 * THE USER'S RESET: the user's data is the
 * user's, and this is the only thing that removes protected data. It is plain code behind a gate, never an
 * operation: no CLI can ask for it, and no job runs it.
 *
 * - `defaults`: the default pillars are put back beside whatever is there. Nothing is removed.
 * - `all`: what the companion has learned is deleted, and a fresh start is made: the record (viewers, chat lines,
 *   sessions, summaries), the notes and their index. It needs the confirmation words typed exactly
 *   (`RESET_CONFIRM`), and it is refused while a companion is On. The notebook is the user's own writing: it is kept
 *   unless the request says `includeNotebook`.
 *
 * The record goes first, in one transaction (`MemoryDb.reset`): if the file cannot be written, no note is removed.
 * A dot-folder (the user's `.obsidian`) and a link are never touched.
 */
import { lstat, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { DEFAULT_PILLARS, NOTES_TABLES, RESET_CONFIRM, RESET_SCOPES, type NoteRoot, type ResetRequest, type ResetResult } from '@nakama/contracts/secondBrain';
import { DAEMON_TABLES } from '../record/schema.js';
import type { MemoryDb } from '../record/store.js';
import type { NotesIndex } from './notesIndex.js';
import { restoreDefaultPillars } from './pillars.js';

/** The small values the second brain keeps in the record's `meta` table (a pass cursor, the last weekly review). */
export const META_PREFIX = 'second_brain.';

interface ResetDeps {
  roots: () => Record<NoteRoot, string>;
  index: NotesIndex;
  store: () => MemoryDb | null;
  /** Why the reset cannot run now (a companion is On), or null. */
  busy?: () => string | null;
  /** The folders changed under everything that lists them. */
  changed?: () => Promise<void> | void;
  now?: () => Date;
}

const refused = (code: string, message: string): Error => Object.assign(new Error(message), { code, statusCode: code === 'reset_unavailable' ? 503 : code === 'reset_busy' ? 409 : 400 });

/** Remove what is inside one folder, the folder itself kept. Returns the Markdown notes that were there. */
async function emptyFolder(base: string): Promise<number> {
  let notes = 0;
  const count = async (dir: string): Promise<void> => {
    for (const entry of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) await count(join(dir, entry.name));
      else if (entry.name.endsWith('.md')) notes++;
    }
  };
  for (const entry of await readdir(base, { withFileTypes: true }).catch(() => [])) {
    const path = join(base, entry.name);
    if (entry.name.startsWith('.') || (await lstat(path)).isSymbolicLink()) continue;
    if (entry.isDirectory()) await count(path); else if (entry.name.endsWith('.md')) notes++;
    await rm(path, { recursive: true, force: true });
  }
  return notes;
}

export async function resetSecondBrain(deps: ResetDeps, request: ResetRequest): Promise<ResetResult> {
  const scope = request?.scope;
  if (!(RESET_SCOPES as readonly string[]).includes(scope)) throw refused('reset_bad_scope', 'the reset is "defaults" or "all"');
  const at = (deps.now ?? (() => new Date()))();
  const roots = deps.roots();
  const result: ResetResult = { scope, pillars: DEFAULT_PILLARS.length, notesRemoved: 0, recordRows: 0, removedFromNotebook: 0 };
  if (scope === 'all') {
    if (request.confirm !== RESET_CONFIRM) throw refused('reset_not_confirmed', `type ${RESET_CONFIRM} to delete everything your companion has learned`);
    const busy = deps.busy?.();
    if (busy) throw refused('reset_busy', busy);
    const store = deps.store();
    if (store) {
      const removed = store.reset([...DAEMON_TABLES, ...NOTES_TABLES]);
      if (!removed) throw refused('reset_unavailable', 'the memory file cannot be written right now: nothing was deleted');
      result.recordRows = DAEMON_TABLES.reduce((sum, table) => sum + (removed[table] ?? 0), 0);
      // The second brain's own cursors point at rows that are gone.
      store.owned('reset.meta', (db) => { db.run('DELETE FROM meta WHERE key LIKE ?', `${META_PREFIX}%`); });
    }
    result.notesRemoved = await emptyFolder(roots.notes);
    if (request.includeNotebook === true) result.removedFromNotebook = await emptyFolder(roots.notebook);
  }
  await restoreDefaultPillars(roots.notes, at);
  await deps.changed?.();
  await deps.index.rebuild();
  return result;
}
