/**
 * The Streamer.bot WebSocket password: kept in the daemon's key store under `streamerbot-websocket`, beside
 * `obs-websocket`, never in settings.json. What this buys is exactly that: the password is no longer in
 * settings.json, so a screenshot or a pasted settings file never carries it (core/secureKeyStore.ts says what the
 * key store is and is not).
 *
 * Where the value comes from, in order:
 * 1. `NAKAMA_STREAMERBOT_PASSWORD`, when set and non-empty (people running from source). It wins, and it is never
 *    written anywhere: not to the key store, not to settings.json.
 * 2. The key store.
 * 3. The plain copy still in settings.json, only while its move into the key store is unfinished (a failed step
 *    below). The settings store keeps writing that copy back (`carried()`), so nothing is lost before the move.
 *
 * The move, once per boot, before anything else writes settings.json (`migrateSbPassword`):
 * - M0: no plain value in settings.json. Nothing to do.
 * - M1: the key store already holds the same value (an earlier move stopped before M4). Go to M4.
 * - M2: the key store holds a different value, or none, or an unreadable one: settings.json wins (it is the copy the
 *   streamer has been using). Go to M3.
 * - M3: write it to the key store, then prove it: a FRESH load of the key store must read the same value back.
 *   A failed write, or a failed proof (the entry is deleted again, best effort), keeps settings.json as it is.
 * - M4: only now remove the field from settings.json. A failed write leaves two copies; the next boot takes M1.
 * - M5: after the move, a stored value that will not decode is its own state, `unreadable` ("saved but unreadable:
 *   type it again"), never "set".
 * Every failed step keeps the password working, is logged without the value, sets the notice the Studio shows, and
 * is tried again at the next boot.
 */
import { readFile } from 'node:fs/promises';
import { atomicWriteFile } from '../core/atomicWrite.js';
import type { KeyState } from '../core/secureKeyStore.js';

export const SB_PASSWORD_KEY = 'streamerbot-websocket';
export const SB_PASSWORD_ENV = 'NAKAMA_STREAMERBOT_PASSWORD';

/** none: nothing saved. set: saved and readable. unreadable: saved but will not decode. env: from the environment. */
export type SbPasswordState = 'none' | 'set' | 'unreadable' | 'env';
/** Why the move is unfinished: `not-moved` (still only in settings.json) or `two-copies` (in both, until next boot). */
export type SbPasswordNotice = 'not-moved' | 'two-copies';
export type SbMigrationFailure = 'set' | 'proof' | 'settings-write';

/** The slice of the key store the password needs. */
export interface SbKeyStore {
  get(provider: string): string | null;
  state(provider: string): KeyState;
  set(provider: string, value: string): Promise<void>;
  delete(provider: string): Promise<void>;
}

export interface SbMigrationResult {
  /** The road taken: M0 (nothing to move), M1 (already stored, finishing), M2 (stored differently or not at all). */
  road: 'M0' | 'M1' | 'M2';
  /** True when settings.json no longer holds the field (or never did). */
  done: boolean;
  failed?: SbMigrationFailure;
  /** The plain value the settings store must keep writing back: non-empty only when the key store does NOT hold it. */
  carry: string;
  notice: SbPasswordNotice | null;
}

export interface SbMigrationDeps {
  settingsPath: string;
  keys: SbKeyStore;
  /** A fresh load of the key store, for the proof. */
  reload: () => Promise<Pick<SbKeyStore, 'get'>>;
  warn: (fields: Record<string, unknown>, message: string) => void;
  info?: (fields: Record<string, unknown>, message: string) => void;
}

/** The raw file's `streamerBot.password`: whether the field is there, and its value if it is a string ('' otherwise). */
async function readField(settingsPath: string): Promise<{ present: boolean; value: string }> {
  try {
    const raw = JSON.parse(await readFile(settingsPath, 'utf-8')) as { streamerBot?: Record<string, unknown> };
    const sb = raw?.streamerBot;
    if (!sb || typeof sb !== 'object' || !('password' in sb)) return { present: false, value: '' };
    return { present: true, value: typeof sb.password === 'string' ? sb.password : '' };
  } catch {
    return { present: false, value: '' };
  }
}

/** The plain value still in settings.json, or ''. */
export async function readPlainSbPassword(settingsPath: string): Promise<string> {
  return (await readField(settingsPath)).value;
}

/** settings.json without `streamerBot.password`, every other byte of meaning as it is on disk. */
async function writeSettingsWithout(settingsPath: string): Promise<void> {
  const raw = JSON.parse(await readFile(settingsPath, 'utf-8')) as { streamerBot?: Record<string, unknown> };
  if (raw.streamerBot && typeof raw.streamerBot === 'object') delete raw.streamerBot.password;
  await atomicWriteFile(settingsPath, JSON.stringify(raw, null, 2));
}

const errCode = (err: unknown): string => (err as NodeJS.ErrnoException | null)?.code ?? (err instanceof Error ? err.message : 'error');

export async function migrateSbPassword(deps: SbMigrationDeps): Promise<SbMigrationResult> {
  const { present, value: plain } = await readField(deps.settingsPath);
  if (!plain) {
    // M0. A field holding '' (every older install with no password) is removed too, best effort: nothing can be lost.
    if (present) await writeSettingsWithout(deps.settingsPath).catch(() => undefined);
    return { road: 'M0', done: true, carry: '', notice: null };
  }
  const road = deps.keys.get(SB_PASSWORD_KEY) === plain ? 'M1' : 'M2';
  if (road === 'M2') {
    // M3: write, then prove from a fresh load.
    try {
      await deps.keys.set(SB_PASSWORD_KEY, plain);
    } catch (err) {
      deps.warn({ step: 'M3-set', reason: errCode(err) }, 'Streamer.bot password: could not be moved out of settings.json; it still works from there, and the move is tried again at next start');
      return { road, done: false, failed: 'set', carry: plain, notice: 'not-moved' };
    }
    let proven = false;
    try {
      proven = (await deps.reload()).get(SB_PASSWORD_KEY) === plain;
    } catch {
      proven = false;
    }
    if (!proven) {
      let deleted = true;
      await deps.keys.delete(SB_PASSWORD_KEY).catch(() => { deleted = false; });
      deps.warn({ step: 'M3-proof', entryRemoved: deleted }, 'Streamer.bot password: the key store did not read it back; it still works from settings.json, and the move is tried again at next start');
      return { road, done: false, failed: 'proof', carry: plain, notice: deleted ? 'not-moved' : 'two-copies' };
    }
  }
  // M4: the key store holds it, proven. Only now does settings.json lose the field.
  try {
    await writeSettingsWithout(deps.settingsPath);
  } catch (err) {
    deps.warn({ step: 'M4-settings-write', reason: errCode(err) }, 'Streamer.bot password: moved to the key store, but settings.json could not be rewritten; the copy there is removed at the next save or start');
    return { road, done: false, failed: 'settings-write', carry: '', notice: 'two-copies' };
  }
  deps.info?.({ step: road === 'M1' ? 'M1-finished' : 'M4' }, 'Streamer.bot password: moved out of settings.json into the key store');
  return { road, done: true, carry: '', notice: null };
}

/** The live password: read for the connection and the bug report's cut list, saved from Settings. */
export class SbPassword {
  constructor(
    private readonly keys: SbKeyStore | null,
    private readonly env: Record<string, string | undefined> = process.env,
    private carry = '',
    private pending: SbPasswordNotice | null = null,
  ) {}

  private fromEnv(): string {
    return this.env[SB_PASSWORD_ENV] || '';
  }

  /** The value the connection uses: env, else the key store, else the plain copy of an unfinished move. */
  value(): string {
    return this.fromEnv() || this.keys?.get(SB_PASSWORD_KEY) || this.carry;
  }

  state(): SbPasswordState {
    if (this.fromEnv()) return 'env';
    const stored = this.keys?.state(SB_PASSWORD_KEY) ?? 'absent';
    if (stored === 'set' || this.carry) return 'set';
    return stored === 'unreadable' ? 'unreadable' : 'none';
  }

  /** What `passwordSet` reports: a readable saved value, or one from the environment. */
  isSet(): boolean {
    const s = this.state();
    return s === 'set' || s === 'env';
  }

  notice(): SbPasswordNotice | null {
    return this.pending;
  }

  /** The plain value settings.json must keep while its move is unfinished; '' once the key store holds it. */
  carried(): string {
    return this.carry;
  }

  /** settings.json was just written without a plain copy: a two-copies notice left by a failed M4 is over. */
  settingsWritten(): void {
    if (!this.carry && this.pending === 'two-copies') this.pending = null;
  }

  /** Every value to cut from a bug report: the env one, the stored one and the plain copy, whichever is in use. */
  secretValues(): string[] {
    return [...new Set([this.fromEnv(), this.keys?.get(SB_PASSWORD_KEY) ?? '', this.carry].filter(Boolean))];
  }

  /** Save a typed password to the key store. Only on success does the plain copy stop being carried. */
  async save(value: string): Promise<void> {
    if (!this.keys) throw Object.assign(new Error('the key store is not available'), { statusCode: 503 });
    await this.keys.set(SB_PASSWORD_KEY, value);
    this.carry = '';
    this.pending = null;
  }

  /** Remove the saved password (the key store entry and any plain copy). */
  async clear(): Promise<void> {
    if (!this.keys) throw Object.assign(new Error('the key store is not available'), { statusCode: 503 });
    await this.keys.delete(SB_PASSWORD_KEY);
    this.carry = '';
    this.pending = null;
  }
}
