import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { currentCompanionId } from '@nakama/contracts/companionIds';
import { atomicWriteFile } from '../core/atomicWrite.js';

/**
 * Which companion last loaded, and which one's last load failed (without it, a companion that failed
 * to load re-opened on every start and left the user stuck behind the loading overlay).
 *
 * It is NOT the saved pick. `settings.companion.species` is the user's word, written only when the user picks
 * (`SettingsStore.chooseSpecies`). This record is what the app saw happen, reported by the Companion Studio when a staged
 * load finishes or fails, so it lives in its own file beside settings.json (`companion-load.json`) and no save of
 * settings.json can mix the two. Ids are stored as reported and read through the one id map (`currentCompanionId`).
 */
export const COMPANION_LOAD_FILE = 'companion-load.json';

export interface CompanionLoadRecord {
  /** The last companion whose load finished. Null: none has, or the last good one failed since. */
  lastGood: string | null;
  /** The companion whose last load failed (or timed out). Null: the last report of each companion was a good one. */
  failed: string | null;
}

export const NO_LOADS: CompanionLoadRecord = Object.freeze({ lastGood: null, failed: null });

/** A companion id's shape: a plain folder name, so a record can never name a path. */
const COMPANION_ID = /^[a-z0-9][a-z0-9_-]{0,63}$/i;
const idOrNull = (raw: unknown): string | null => (typeof raw === 'string' && COMPANION_ID.test(raw) ? raw : null);

/** The record as stored; anything unreadable is no record, never an error. */
export function readCompanionLoad(raw: unknown): CompanionLoadRecord {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return NO_LOADS;
  const r = raw as Record<string, unknown>;
  return { lastGood: idOrNull(r.lastGood), failed: idOrNull(r.failed) };
}

/** A load's end: one that finished is the last good one and clears its own failure; one that failed is marked, and is
 *  no longer the last good one. */
export function reportLoad(record: CompanionLoadRecord, id: string, ok: boolean): CompanionLoadRecord {
  if (ok) return { lastGood: id, failed: record.failed === id ? null : record.failed };
  return { lastGood: record.lastGood === id ? null : record.lastGood, failed: id };
}

/** What the Companion Studio reads: the record, and where the way back from the companion in use goes. */
export interface CompanionLoadView extends CompanionLoadRecord {
  /** The overlay's one-click way back from the companion in use: the last companion that loaded, else the first
   *  installed stand-in (the dragon), else any other installed one. Null when nothing else is installed. */
  wayBack: string | null;
}

/** Where the way back from `inUse` goes: the last companion that loaded, else the first installed of `standIns`, else
 *  any other installed one; never `inUse` itself. */
export function wayBackFrom(inUse: string | null, record: CompanionLoadRecord, installed: readonly string[], standIns: readonly string[]): string | null {
  const avoid = inUse === null ? null : currentCompanionId(inUse);
  const lastGood = record.lastGood === null ? null : currentCompanionId(record.lastGood);
  return [lastGood, ...standIns, ...installed].find((id): id is string => !!id && id !== avoid && installed.includes(id)) ?? null;
}

/**
 * The companion a start opens on instead of `inUse` (the one the saved pick resolves to), or null to keep it: when
 * `inUse`'s last load failed, the last companion that loaded, else the first installed of `standIns` (the dragon), else
 * any other installed one. Null too when nothing else is installed.
 */
export function startFallback(inUse: string | null, record: CompanionLoadRecord, installed: readonly string[], standIns: readonly string[]): string | null {
  const failed = record.failed === null ? null : currentCompanionId(record.failed);
  if (!inUse || failed === null || currentCompanionId(inUse) !== failed) return null;
  return wayBackFrom(inUse, record, installed, standIns);
}

/** The record's file: read once at open, written on each report, one write at a time. With no data dir (a server built
 *  for a test from a settings stub; a real start always has one, `settings/load.ts`), the record lives in memory only:
 *  reports still count for this run, and no file is ever written in the working folder. */
export class CompanionLoadFile {
  private writes: Promise<unknown> = Promise.resolve();

  private constructor(private readonly path: string | null, private record: CompanionLoadRecord) {}

  static async open(dataDir: string | null | undefined): Promise<CompanionLoadFile> {
    if (typeof dataDir !== 'string' || dataDir === '') return new CompanionLoadFile(null, NO_LOADS);
    const path = join(dataDir, COMPANION_LOAD_FILE);
    let record = NO_LOADS;
    try {
      record = readCompanionLoad(JSON.parse(await readFile(path, 'utf8')));
    } catch {
      // Missing or broken: no record. The next report writes a whole one.
    }
    return new CompanionLoadFile(path, record);
  }

  get(): CompanionLoadRecord {
    return this.record;
  }

  report(id: string, ok: boolean): Promise<CompanionLoadRecord> {
    const next = this.writes.then(async () => {
      const record = reportLoad(this.record, id, ok);
      if (this.path !== null) await atomicWriteFile(this.path, JSON.stringify(record, null, 2));
      this.record = record;
      return record;
    });
    this.writes = next.catch(() => undefined);
    return next;
  }
}
