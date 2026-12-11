/**
 * Moderation never depends on memory (ruling, the store review's finding 2). A hide or an unhide is kept
 * in the memory file's `marks` when that file can take it right now, and otherwise in a small file of Nakama's own
 * beside its settings, so it is in force after a restart with saving off, with the store refusing writes, or with
 * a newer file open read only. What is kept aside is moved into the memory file at the next start that can.
 *
 * "Kept" is only ever said of a mark that was written: never of one waiting in a queue. The trail holds Nakama's
 * own ids (mark, line, platform, platform user id, which control), never a viewer's name or words.
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { VisibilityAudit } from '../../stream/chat/store.js';
import type { ChatHiddenMark } from '../../core/events.js';
import { logger } from '../../core/logger.js';
import { laterMarkOp, type MarkOrder } from './store.js';

type StoredMark = Omit<ChatHiddenMark, 'buffered'>;

interface MarkKeeperDeps {
  /** Nakama's own file for marks the memory file could not take (under the app's private data folder). */
  file: string;
  /** The memory store, or null when it is off. */
  recording: { saveMark(record: VisibilityAudit): boolean; activeMarks(): StoredMark[]; latestMark(markId: string): MarkOrder | null } | null;
}

const isRecord = (r: unknown): r is VisibilityAudit => {
  const v = r as Partial<VisibilityAudit> | null;
  return !!v && typeof v === 'object' && (v.action === 'hide' || v.action === 'unhide') && typeof v.markId === 'string'
    && (v.scope === 'line' || v.scope === 'user') && typeof v.chatEventId === 'string' && typeof v.platform === 'string'
    && typeof v.at === 'number' && typeof v.reportedControl === 'string' && (v.userId === undefined || typeof v.userId === 'string');
};

export class MarkKeeper {
  constructor(private readonly deps: MarkKeeperDeps) {}

  /** Keep one hide or unhide. True only when it was written, to the memory file or to Nakama's own file. */
  save(record: VisibilityAudit): boolean {
    try {
      if (this.deps.recording?.saveMark(record)) return true;
    } catch {
      // The memory file could not take it; Nakama's own file is next.
    }
    try {
      this.writeAside([...this.readAside(), record]);
      return true;
    } catch (err) {
      logger.warn({ action: record.action, code: (err as NodeJS.ErrnoException).code }, 'a moderation mark could not be kept: it is in force now and will not survive a restart');
      return false;
    }
  }

  /**
   * The hides in force, for the chat store at start. Marks kept aside are moved into the memory file when it takes
   * them. Which of a mark's operations is the newest is decided by the order each one carries (`laterMarkOp`),
   * whichever of the two places holds it: a newer operation can be in the memory file while an older one is still
   * aside. Moving a record in twice changes nothing: the file keeps one row per operation.
   */
  restore(): StoredMark[] {
    let aside = this.readAside();
    const recording = this.deps.recording;
    if (recording && aside.length > 0) {
      const left = aside.filter((r) => { try { return !recording.saveMark(r); } catch { return true; } });
      if (left.length !== aside.length) {
        try { this.writeAside(left); aside = left; } catch { /* still listed aside; a record moved in twice is still one operation */ }
      }
    }
    const active = new Map<string, StoredMark>();
    for (const m of recording?.activeMarks() ?? []) active.set(m.id, m);
    // What is still aside: each mark's newest record there, then weighed against the newest one the file holds.
    const newestAside = new Map<string, VisibilityAudit>();
    for (const r of aside) {
      const best = newestAside.get(r.markId);
      if (!best || !laterMarkOp(best, r)) newestAside.set(r.markId, r); // a full tie keeps the file's own order
    }
    for (const r of newestAside.values()) {
      let saved: MarkOrder | null = null;
      try { saved = recording?.latestMark(r.markId) ?? null; } catch { /* the file cannot be read: the record aside decides */ }
      if (saved && !laterMarkOp(r, saved)) continue; // the memory file holds this operation or a newer one
      if (r.action === 'unhide') { active.delete(r.markId); continue; }
      active.set(r.markId, {
        id: r.markId, scope: r.scope, chatEventId: r.chatEventId, platform: r.platform,
        ...(r.userId ? { userId: r.userId } : {}), at: r.at, reportedControl: r.reportedControl,
      });
    }
    return [...active.values()];
  }

  private readAside(): VisibilityAudit[] {
    try {
      const parsed: unknown = JSON.parse(readFileSync(this.deps.file, 'utf-8'));
      // A record with no order of its own (none is written today) keeps its place in the file among such records.
      return Array.isArray(parsed) ? parsed.filter(isRecord).map((r) => ({ ...r, session: typeof r.session === 'string' ? r.session : '', revision: typeof r.revision === 'number' ? r.revision : 0 })) : [];
    } catch {
      return [];
    }
  }

  private writeAside(records: VisibilityAudit[]): void {
    mkdirSync(dirname(this.deps.file), { recursive: true });
    const tmp = `${this.deps.file}.tmp`;
    writeFileSync(tmp, JSON.stringify(records), 'utf-8');
    renameSync(tmp, this.deps.file);
  }
}
