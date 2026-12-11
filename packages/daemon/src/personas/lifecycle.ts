import { createWriteStream, type WriteStream } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { logger } from '../core/logger.js';
import type { EventBus } from '../core/eventBus.js';
import type { LifecycleEntry, LifecycleKind } from '@nakama/contracts/personas';
export type { LifecycleEntry, LifecycleKind } from '@nakama/contracts/personas';

const RING_CAPACITY = 200;

/** Detail fields that hold raw CLI screen text (`first_output`'s preview). A screen can name the home in forms no
 *  root match sees (a short 8.3 name, a path wrapped across lines, a user name on its own), so it never rides the bus. */
const SCREEN_FIELDS: ReadonlySet<string> = new Set(['preview']);
/** A `~/…` or `~\…` path names the home's folders without its full path. */
const HOME_TILDE = /(^|[^\w.~-])~[\\/]/;
const WINDOWS = process.platform === 'win32';

/** A path or text in one form for matching: forward slashes, no repeats (a JSON-escaped `\\` or a `file:///` URL),
 *  and lower case on Windows, where paths ignore case. */
function comparable(text: string): string {
  const slashed = text.replace(/[\\/]+/g, '/');
  return WINDOWS ? slashed.toLowerCase() : slashed;
}

/** The home, the data dir (`index.ts` puts the sessions folder at `<dataDir>/sessions`) and the sessions folder itself,
 *  each in the comparable form. A filesystem root (`C:\`, `/`) is never one: it would match every path. */
function privateRoots(sessionsDir: string): string[] {
  const sessions = isAbsolute(sessionsDir) ? sessionsDir : resolve(sessionsDir);
  return [homedir(), dirname(sessions), sessions]
    .filter((dir) => dir && dirname(dir) !== dir)
    .map((dir) => comparable(dir).replace(/\/$/, ''));
}

interface PersonaLifecycleDeps {
  personaId: string;
  /** Root of `<dataDir>/sessions/`. Transcript file goes under here. */
  sessionsDir: string;
  bus: EventBus;
}

/**
 * Per-persona observability surface: a small ring buffer of structured events
 * + an open file handle that captures the raw PTY transcript. Everything else
 * (logs, UI panels, post-mortem grep) reads from here.
 */
export class PersonaLifecycle {
  private ring: LifecycleEntry[] = [];
  private transcript: { path: string; stream: WriteStream } | null = null;

  /** The folders whose paths never ride the bus: the home, the data dir (the sessions folder's parent) and the sessions folder. */
  private readonly roots: string[];

  constructor(private deps: PersonaLifecycleDeps) {
    this.roots = privateRoots(deps.sessionsDir);
  }

  get personaId(): string {
    return this.deps.personaId;
  }

  /** Most recent first (so UI rendering is reverse-chronological without sort). */
  recent(limit = RING_CAPACITY): LifecycleEntry[] {
    return this.ring.slice(-limit).reverse();
  }

  get transcriptPath(): string | null {
    return this.transcript?.path ?? null;
  }

  record(kind: LifecycleKind, message: string, detail?: Record<string, unknown>): void {
    const entry: LifecycleEntry = { ts: Date.now(), kind, message, detail };
    this.ring.push(entry);
    if (this.ring.length > RING_CAPACITY) this.ring.shift();

    logger.info({ personaId: this.personaId, kind, detail }, message);
    this.deps.bus.publish({ type: 'persona.lifecycle', personaId: this.personaId, entry: this.forBus(entry) });
  }

  /**
   * The entry as the bus carries it. Every bus event reaches the OPEN `/ws` stream (the OBS overlay and any local
   * page included), so no string under the user's home folder or the data dir leaves the ring, for any kind: a
   * detail value that holds one anywhere inside it (a cwd, a resolved command path, a transcript's path, an fs error
   * that quotes it) is dropped, and a message that holds one is cut to the kind alone. Raw CLI screen text never
   * leaves either. The window reads every entry whole through the private lifecycle read.
   */
  private forBus(entry: LifecycleEntry): LifecycleEntry {
    const message = this.namesPrivate(entry.message) ? entry.kind : entry.message;
    if (!entry.detail) return message === entry.message ? entry : { ...entry, message };
    const detail = Object.fromEntries(Object.entries(entry.detail).filter(([k, v]) => !SCREEN_FIELDS.has(k) && !this.namesPrivate(v)));
    return { ...entry, message, detail };
  }

  /** True when any string inside the value names a path under a private root, in any slash or case form, or a `~` path. */
  private namesPrivate(value: unknown): boolean {
    if (typeof value === 'string') {
      const text = comparable(value);
      return HOME_TILDE.test(value) || this.roots.some((root) => text.includes(root));
    }
    if (Array.isArray(value)) return value.some((v) => this.namesPrivate(v));
    if (value && typeof value === 'object') return Object.values(value).some((v) => this.namesPrivate(v));
    return false;
  }

  /**
   * Begin a transcript file. Called on every spawn attempt. The stream carries
   * an `'error'` listener from the moment it is made: the open is async, so a
   * sessions folder removed after the `mkdir` (a moved or deleted Nakama
   * folder) fails here as a record, never as an uncaught exception that takes
   * the daemon down. A failed open returns null; the persona runs on without
   * a transcript.
   */
  async openTranscript(): Promise<string | null> {
    try {
      const now = new Date();
      const day = ymd(now);
      const time = hms(now);
      const dir = join(this.deps.sessionsDir, day);
      await mkdir(dir, { recursive: true });
      const path = join(dir, `${this.personaId}-${time}.log`);
      const stream = createWriteStream(path, { flags: 'a' });
      const failed = await new Promise<Error | null>((resolve) => {
        stream.once('error', resolve);
        stream.once('open', () => resolve(null));
      });
      if (failed) {
        stream.destroy();
        this.recordOpenFailed(failed);
        return null;
      }
      const transcript = { path, stream };
      stream.on('error', (err) => this.dropTranscript(transcript, err));
      this.transcript = transcript;
      this.record('transcript_opened', 'transcript opened', { path });
      return path;
    } catch (err) {
      this.recordOpenFailed(err);
      return null;
    }
  }

  /** Append a chunk of raw PTY output to the transcript. */
  appendTranscript(chunk: string): void {
    const transcript = this.transcript;
    if (!transcript || transcript.stream.destroyed) return;
    transcript.stream.write(chunk, (err) => {
      if (err) logger.debug({ err, personaId: this.personaId }, 'transcript write failed');
    });
  }

  closeTranscript(): void {
    if (!this.transcript) return;
    const { path, stream } = this.transcript;
    this.transcript = null;
    if (!stream.destroyed) {
      stream.end(() => {
        logger.debug({ personaId: this.personaId, path }, 'transcript closed');
      });
    }
    this.record('transcript_closed', 'transcript closed', { path });
  }

  private recordOpenFailed(err: unknown): void {
    logger.warn({ err, personaId: this.personaId }, 'failed to open transcript');
    this.record('transcript_opened', 'transcript open failed; the persona runs on without a transcript', {
      error: errorText(err),
    });
  }

  /** A write or late stream error: drop this transcript, keep the persona running. */
  private dropTranscript(transcript: { path: string; stream: WriteStream }, err: unknown): void {
    if (this.transcript !== transcript) return; // already closed or replaced; the listener only absorbs it
    this.transcript = null;
    transcript.stream.destroy();
    logger.warn({ err, personaId: this.personaId, path: transcript.path }, 'transcript dropped after a stream error');
    this.record('transcript_closed', 'transcript dropped after a write failed; the persona runs on without a transcript', {
      path: transcript.path,
      error: errorText(err),
    });
  }
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function ymd(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function hms(d: Date): string {
  return `${pad(d.getHours())}-${pad(d.getMinutes())}-${pad(d.getSeconds())}`;
}

function pad(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}
