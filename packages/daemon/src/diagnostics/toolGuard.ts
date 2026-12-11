/**
 * The tool guard's counts: how often a record check closed a CLI or sent a turn's answer to nobody, how many
 * repainted blocks it dropped, and how many turn records it found and could not delete (personas/module.ts), per CLI. Kept in memory for the diagnostics route
 * (`GET /api/diagnostics/tool-guard`) and written, at every count, to `<dataDir>/diagnostics/tool-guard.json`, so
 * a seat can read them after the fact with no Nakama running (the gate ruling).
 *
 * A count holds a CLI, a role, a persona id, the reason's short form and at most a tool's name. Never an argument
 * of a call and never any text of a turn, which can carry what chat said.
 */
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { shownName } from '../cli/providers/conversation/refusal.js';

export const toolGuardPath = (dataDir: string): string => join(dataDir, 'diagnostics', 'tool-guard.json');
/** How many refusals are listed with what stopped them. The counts are never cut. */
export const TOOL_GUARD_EVENTS_KEPT = 20;
const WHAT_LIMIT = 120;

interface ToolGuardCounts { refused: number; repaintsDropped: number; recordsLeft: number }
const noCounts = (): ToolGuardCounts => ({ refused: 0, repaintsDropped: 0, recordsLeft: 0 });
interface ToolGuardNote {
  /** The CLI's id in the registry: `claude`, `codex`. */
  cli: string;
  /** The role the CLI served: `chat`, `data`, `analyst`. */
  role: string;
  personaId: string;
  /** `record_left`: a turn's record was found and could not be deleted (cli/providers/codex/turnRecord). */
  kind: 'refused' | 'repaint_dropped' | 'record_left';
  /** The stop's short form (`SurfaceStop.what`). */
  what?: string;
  /** A tool's name, when a call or a declared tool was the reason. */
  call?: string;
}
interface ToolGuardEvent extends ToolGuardNote { at: string; kind: 'refused' }
interface ToolGuardSnapshot {
  updatedAt: string | null;
  /** This start of the daemon. */
  run: { startedAt: string; counts: Record<string, ToolGuardCounts> };
  /** Every start, this one included. */
  total: Record<string, ToolGuardCounts>;
  /** The last refusals, oldest first. */
  last: ToolGuardEvent[];
}

const count = (value: unknown): number | undefined => (Number.isSafeInteger(value) && (value as number) >= 0 ? (value as number) : undefined);
const text = (value: unknown, limit: number): string => String(value ?? '').replace(/[\x00-\x1f\x7f]/g, ' ').slice(0, limit);

export class ToolGuardLedger {
  private readonly runCounts = new Map<string, ToolGuardCounts>();
  private readonly totals = new Map<string, ToolGuardCounts>();
  private last: ToolGuardEvent[] = [];
  private updatedAt: string | null = null;
  private readonly startedAt: string;
  /** Told after every count: the file sink saves on it. */
  onChange: (() => void) | undefined;

  constructor(private readonly now: () => number = Date.now) { this.startedAt = new Date(now()).toISOString(); }

  note(note: ToolGuardNote): void {
    const cli = shownName(note.cli);
    for (const counts of [this.runCounts, this.totals]) {
      const entry = counts.get(cli) ?? noCounts();
      if (note.kind === 'refused') entry.refused++; else if (note.kind === 'repaint_dropped') entry.repaintsDropped++; else entry.recordsLeft++;
      counts.set(cli, entry);
    }
    this.updatedAt = new Date(this.now()).toISOString();
    if (note.kind === 'refused') {
      const event: ToolGuardEvent = { at: this.updatedAt, cli, role: shownName(note.role), personaId: text(note.personaId, 64), kind: 'refused',
        ...(note.what ? { what: text(note.what, WHAT_LIMIT) } : {}), ...(note.call ? { call: shownName(note.call) } : {}) };
      this.last = [...this.last, event].slice(-TOOL_GUARD_EVENTS_KEPT);
    }
    this.onChange?.();
  }

  snapshot(): ToolGuardSnapshot {
    const plain = (counts: Map<string, ToolGuardCounts>) => Object.fromEntries([...counts].map(([cli, entry]) => [cli, { ...entry }]));
    return { updatedAt: this.updatedAt, run: { startedAt: this.startedAt, counts: plain(this.runCounts) }, total: plain(this.totals), last: this.last.map((event) => ({ ...event })) };
  }

  /** Takes the totals and the last refusals of a saved file, each field checked again. Anything that is not a
   *  count is no history: a broken file never fails a start, and never invents a refusal. */
  restore(saved: unknown): void {
    const file = saved as Partial<ToolGuardSnapshot> | null;
    if (!file || typeof file !== 'object' || !file.total || typeof file.total !== 'object') return;
    const totals = new Map<string, ToolGuardCounts>();
    for (const cli of Object.keys(file.total)) {
      const entry = file.total[cli] as Partial<ToolGuardCounts> | null;
      // A file saved before records were counted holds no such field: none were left.
      const refused = count(entry?.refused), repaintsDropped = count(entry?.repaintsDropped), recordsLeft = entry?.recordsLeft === undefined ? 0 : count(entry.recordsLeft);
      if (refused === undefined || repaintsDropped === undefined || recordsLeft === undefined || shownName(cli) !== cli) return;
      totals.set(cli, { refused, repaintsDropped, recordsLeft });
    }
    for (const [cli, entry] of totals) {
      const mine = this.totals.get(cli) ?? noCounts();
      this.totals.set(cli, { refused: mine.refused + entry.refused, repaintsDropped: mine.repaintsDropped + entry.repaintsDropped, recordsLeft: mine.recordsLeft + entry.recordsLeft });
    }
    const events = Array.isArray(file.last) ? file.last.filter((event): event is ToolGuardEvent =>
      !!event && typeof event === 'object' && typeof event.at === 'string' && typeof event.cli === 'string' && typeof event.role === 'string' && typeof event.personaId === 'string') : [];
    const kept = events.map((event): ToolGuardEvent => ({ at: text(event.at, 40), cli: shownName(event.cli), role: shownName(event.role), personaId: text(event.personaId, 64), kind: 'refused',
      ...(typeof event.what === 'string' ? { what: text(event.what, WHAT_LIMIT) } : {}), ...(typeof event.call === 'string' ? { call: shownName(event.call) } : {}) }));
    this.last = [...kept, ...this.last].slice(-TOOL_GUARD_EVENTS_KEPT);
    if (typeof file.updatedAt === 'string' && !this.updatedAt) this.updatedAt = text(file.updatedAt, 40);
  }
}

/** The daemon's one ledger: every persona's CLI and every role CLI of the pool counts into it. */
export const toolGuardLedger = new ToolGuardLedger();

interface ToolGuardFile {
  /** Resolves when every save asked for so far has finished. */
  settled(): Promise<void>;
}

/**
 * Ties a ledger to its file: the saved totals are read back, the file is written at once (so "no refusals" reads
 * as zero, not as a missing file), and again at every count, whole then renamed, as UTF-8 with no byte-order mark.
 * A file that cannot be read is an empty history; a save that fails is reported and never thrown.
 */
export async function attachToolGuardFile(ledger: ToolGuardLedger, dataDir: string, onError: (err: unknown) => void): Promise<ToolGuardFile> {
  const path = toolGuardPath(dataDir);
  try { ledger.restore(JSON.parse(await readFile(path, 'utf8')) as unknown); } catch { /* no history */ }
  let saving: Promise<void> = Promise.resolve();
  const save = (): void => {
    saving = saving.then(async () => {
      try {
        await mkdir(dirname(path), { recursive: true });
        const tmp = `${path}.tmp`;
        await writeFile(tmp, JSON.stringify(ledger.snapshot()), 'utf8');
        await rename(tmp, path);
      } catch (err) { onError(err); }
    });
  };
  ledger.onChange = save;
  save();
  return { settled: () => saving };
}
