/**
 * The daemon's log file: the logger's lines, as written, into `<dataDir>/logs`, one file per
 * local day, a new part when a file would pass `LOG_FILE_MAX_BYTES`, and at most `LOG_FILE_MAX_COUNT` files kept (the
 * oldest day and part go first). So the folder never holds more than about 50 MB. Writes are synchronous, so the last
 * line before a crash is on disk. A folder that cannot be written disables the file for this run with one line on
 * stderr: logging to the console carries on, and the daemon never stops for its log.
 */
import { appendFileSync, mkdirSync, readdirSync, statSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { defaultSettings } from '../settings/defaults.js';
import { LOG_DIR_NAME, dayKey, logFileName, parseLogFileName } from './logFileName.js';

/** One file's cap. */
export const LOG_FILE_MAX_BYTES = 5 * 1024 * 1024;
/** How many files are kept (all days and parts together). */
export const LOG_FILE_MAX_COUNT = 10;
/** The whole folder's cap: the two above, and nothing else, decide how much disk the log may take. */
export const LOG_DIR_MAX_BYTES = LOG_FILE_MAX_BYTES * LOG_FILE_MAX_COUNT;

/** `<NAKAMA_DATA_DIR, else ~/.nakama>/logs`: the same data dir the daemon loads its settings from (index.ts). */
export function logDir(env: NodeJS.ProcessEnv = process.env): string {
  return join(env.NAKAMA_DATA_DIR || defaultSettings().dataDir, LOG_DIR_NAME);
}

interface RotatingLogFileOptions {
  dir: string;
  maxBytes?: number;
  maxFiles?: number;
  now?: () => Date;
}

export class RotatingLogFile {
  private readonly dir: string;
  private readonly maxBytes: number;
  private readonly maxFiles: number;
  private readonly now: () => Date;
  private path: string | null = null;
  private day = '';
  private part = 0;
  private size = 0;
  private disabled = false;

  constructor(opts: RotatingLogFileOptions) {
    this.dir = opts.dir;
    this.maxBytes = opts.maxBytes ?? LOG_FILE_MAX_BYTES;
    this.maxFiles = opts.maxFiles ?? LOG_FILE_MAX_COUNT;
    this.now = opts.now ?? (() => new Date());
  }

  /** Sticky after a write failure; this destination stays disabled until restart. */
  isDisabled(): boolean {
    return this.disabled;
  }

  /** pino's destination contract: one serialized line per call. */
  write(chunk: string): boolean {
    if (this.disabled) return true;
    try {
      const bytes = Buffer.byteLength(chunk);
      const day = dayKey(this.now());
      if (this.path === null || day !== this.day) this.openDay(day, bytes);
      else if (this.size > 0 && this.size + bytes > this.maxBytes) this.openPart(this.part + 1, bytes);
      appendFileSync(this.path!, chunk);
      this.size += bytes;
    } catch (err) {
      this.disabled = true;
      process.stderr.write(`nakama: log file disabled for this run (${String(err)})\n`);
    }
    return true;
  }

  /** A new day (or the first line of a run): continue today's latest part, so a restart appends. */
  private openDay(day: string, bytes: number): void {
    mkdirSync(this.dir, { recursive: true });
    this.day = day;
    const parts = this.logs().filter((l) => l.day === day).map((l) => l.part);
    this.openPart(parts.length ? Math.max(...parts) : 0, bytes);
  }

  /** The first part from `part` on that has room for the next line (an empty part always does). */
  private openPart(part: number, bytes: number): void {
    for (let p = part; ; p++) {
      const path = join(this.dir, logFileName(this.day, p));
      const size = sizeOf(path);
      if (size === 0 || size + bytes <= this.maxBytes) {
        this.path = path;
        this.part = p;
        this.size = size;
        break;
      }
    }
    this.prune();
  }

  /** The oldest files beyond the count go, never the one being written and never a file that is not a log part. */
  private prune(): void {
    const logs = this.logs().sort((a, b) => (a.day === b.day ? a.part - b.part : a.day < b.day ? -1 : 1));
    const current = logFileName(this.day, this.part);
    // The current file counts even before its first line lands.
    const total = logs.length + (logs.some((l) => l.name === current) ? 0 : 1);
    let excess = total - this.maxFiles;
    for (const log of logs) {
      if (excess <= 0) break;
      if (log.name === current) continue;
      try { unlinkSync(join(this.dir, log.name)); } catch { /* gone already */ }
      excess--;
    }
  }

  private logs(): { name: string; day: string; part: number }[] {
    return readdirSync(this.dir).flatMap((name) => {
      const parsed = parseLogFileName(name);
      return parsed ? [{ name, ...parsed }] : [];
    });
  }
}

function sizeOf(path: string): number {
  try { return statSync(path).size; } catch { return 0; }
}
