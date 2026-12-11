/**
 * The session's knowledge root (the Nakama Knowledge Root contract): resolved from the setting (null = the default:
 * `<Documents>/Nakama` for the standard data dir, `<dataDir>/knowledge` for any other; created on first use), RE-VALIDATED at every daemon start, marked, its `.tmp` swept, and the
 * one-time copy of the app-private knowledge run once (one log line, `knowledge.migratedAt`). A chosen root that is no
 * longer valid (an unplugged drive) falls back to the default for this session, and the status says so plainly; the
 * setting itself is never changed by a fallback. `KnowledgeRoot` is the holder every store reads the root from.
 */
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { logger } from '../../core/logger.js';
import type { SettingsStore } from '../../settings/store.js';
import { setKnowledgeRootSource } from './current.js';
import { migrateOnce } from './migrate.js';
import { notebookRootOf, notesRootOf, settleLayout } from './layout.js';
import { APP_PRIVATE_FOLDER, defaultRoot, markerOwner, processContext, validateRoot, writeMarker, type RootCheck, type RootContext } from './root.js';
import { sweepTmp } from './tmp.js';
import type { KnowledgeStatus } from '@nakama/contracts/memory';

export { readStreamSummary, writeStreamSummary } from '../../avatar/streamStats.js';

export class KnowledgeRoot {
  constructor(private current: KnowledgeStatus, readonly ctx: RootContext) {}

  /** The Nakama folder of this session (the memory file, the marker and `memories/` are in it). A path change
   *  re-points it, so every reader calls this on every operation. */
  root = (): string => this.current.root;

  /** Where the notes live, `<Nakama folder>/memories/notes` (memory/knowledge/layout.ts): what every notes store writes under. */
  notes = (): string => notesRootOf(this.current.root);

  /** The companion's notebook, `<Nakama folder>/memories/notebook`: the only folder it writes in. */
  notebook = (): string => notebookRootOf(this.current.root);

  status(): KnowledgeStatus {
    return { ...this.current, flags: [...this.current.flags] };
  }

  /** A path change: the session now writes to `check.root` (already validated and marked). */
  switchTo(check: RootCheck, configured: string | null): void {
    this.current = { root: check.root!, configured, isDefault: configured === null, valid: true, flags: check.flags, fallback: false };
  }
}

type Settings = Pick<SettingsStore, 'get' | 'setKnowledge'>;

async function usable(target: string, ctx: RootContext, create: boolean): Promise<RootCheck> {
  if (create) await mkdir(target, { recursive: true }).catch(() => undefined);
  return validateRoot(target, ctx);
}

export async function openKnowledgeRoot({ settings, dataDir, ctx = processContext(dataDir) }: { settings: Settings; dataDir: string; ctx?: RootContext }): Promise<KnowledgeRoot> {
  const knowledge = settings.get().knowledge;
  const configured = knowledge?.root ?? null;
  const fallbackDefault = await defaultRoot(ctx);
  let check = await usable(configured ?? fallbackDefault, ctx, configured === null);
  let status: KnowledgeStatus;
  if (check.ok) {
    status = { root: check.root!, configured, isDefault: configured === null, valid: true, flags: check.flags, fallback: false };
  } else {
    const refused = check;
    logger.warn({ configured: configured ?? fallbackDefault, code: refused.code, reason: refused.reason }, 'knowledge root not usable this session');
    check = configured === null ? refused : await usable(fallbackDefault, ctx, true);
    const root = check.ok ? check.root! : join(dataDir, APP_PRIVATE_FOLDER);
    if (!check.ok) {
      await mkdir(root, { recursive: true });
      logger.warn({ root }, 'knowledge root falls back to the app-private folder this session');
    }
    status = { root, configured, isDefault: configured === null, valid: false, code: refused.code, reason: refused.reason, flags: check.ok ? check.flags : [], fallback: true };
  }

  // The marker names its owner: a second daemon (another data dir) then refuses this root (root.ts).
  await writeMarker(status.root, await markerOwner(status.root, ctx));
  await sweepTmp(status.root, logger);
  await settleInto(status.root);
  if (!knowledge?.migratedAt) {
    const counts = await migrateOnce({ dataDir, root: notesRootOf(status.root) });
    await settings.setKnowledge({ root: configured, migratedAt: new Date().toISOString() });
    logger.info({ root: status.root, ...counts }, `knowledge migrated: ${counts.notes} notes, ${counts.viewers} viewers, ${counts.streams} stream notes, ${counts.personaMemory} persona memories → ${status.root}`);
  }
  const holder = new KnowledgeRoot(status, ctx);
  setKnowledgeRootSource(holder.notes);
  return holder;
}

/** Put a Nakama folder into the `memories/` layout (memory/knowledge/layout.ts) and say in ONE line what moved. Run at every
 *  start and after a folder change, on a folder that carries this daemon's marker. */
export async function settleInto(root: string): Promise<void> {
  const counts = await settleLayout(root);
  if (counts.moved) logger.info({ root, ...counts }, `knowledge layout: ${counts.moved} folders and files moved into memories/`);
  if (counts.left) logger.warn({ root, ...counts }, `knowledge layout: ${counts.left} files stay outside memories/ (their place is taken, or they are held open): ${counts.leftIn.join(', ')}`);
}
