/**
 * SecureKeyStore (a legacy name) — the daemon's key store: values kept OUT of settings.json, in
 * `<dataDir>/secrets/keys.json`. Holds the OBS WebSocket password (`obs-websocket`), the Streamer.bot
 * password (`streamerbot-websocket`, settings/sbPassword.ts) and cloud TTS keys.
 *
 * What it is and is not: each value is scrambled with AES-256-GCM under a key derived from a per-install salt
 * (`<dataDir>/secrets/salt`) and a pepper in the source. That salt sits in the same folder as the values, so anyone
 * who can read the folder as the user can recover every value. It keeps a value out of a screenshot, a pasted
 * settings file, or a copy of `keys.json` alone; it is NOT protection against anything that reads the disk as the
 * user. Real protection is the OS (DPAPI), not built yet.
 *
 * Two rules keep a stored value from being lost:
 * - The salt is created only when it is MISSING (ENOENT). Any other failure to read it (a lock, EBUSY, a short file)
 *   loads the store as `saltUnreadable`: every entry reads as unreadable and every write is refused, so the salt
 *   that the stored values need is never replaced. The next boot tries again.
 * - An entry that will not decode reads as `unreadable`, never as set (`state`, `has`).
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { randomBytes, createCipheriv, createDecipheriv, scryptSync } from 'node:crypto';
import { atomicWriteFile } from './atomicWrite.js';

const APP_PEPPER = 'nakama-voice-keys-v1'; // not a secret — just domain-separates the KDF
interface Enc {
  iv: string;
  tag: string;
  data: string;
}

/** absent: no entry. set: an entry that decodes. unreadable: an entry that does not (a lost salt, a damaged file). */
export type KeyState = 'absent' | 'set' | 'unreadable';

const isMissing = (err: unknown): boolean => (err as NodeJS.ErrnoException | null)?.code === 'ENOENT';

export class SecureKeyStore {
  private readonly key: Buffer | null;

  constructor(
    private readonly keysFile: string,
    salt: Buffer | null,
    private store: Record<string, Enc>,
    /** Why writes are refused this boot (the salt or keys.json could not be read), else null. */
    readonly writeBlock: string | null = null,
  ) {
    this.key = salt ? scryptSync(APP_PEPPER, salt, 32) : null;
  }

  /** Load (or initialize) the per-install salt and the stored values under `<dataDir>/secrets/`. */
  static async load(dataDir: string): Promise<SecureKeyStore> {
    const dir = join(dataDir, 'secrets');
    const saltFile = join(dir, 'salt');
    const keysFile = join(dir, 'keys.json');
    let salt: Buffer | null = null;
    let block: string | null = null;
    try {
      salt = Buffer.from(await readFile(saltFile, 'utf8'), 'base64');
      if (salt.length < 16) { salt = null; block = 'the salt file is damaged'; }
    } catch (err) {
      if (isMissing(err)) {
        salt = randomBytes(16);
        await atomicWriteFile(saltFile, salt.toString('base64'));
      } else {
        block = `the salt file could not be read (${(err as NodeJS.ErrnoException).code ?? 'error'})`;
      }
    }
    let store: Record<string, Enc> = {};
    try {
      store = JSON.parse(await readFile(keysFile, 'utf8')) as Record<string, Enc>;
    } catch (err) {
      // Missing is a first run. A file that could not be READ refuses writes this boot: a write would replace every
      // entry it could not see. A file that does not parse is treated as empty, as before.
      if (!isMissing(err) && !(err instanceof SyntaxError)) block ??= `keys.json could not be read (${(err as NodeJS.ErrnoException).code ?? 'error'})`;
    }
    return new SecureKeyStore(keysFile, salt, store, block);
  }

  /** Store (or replace) a value. Throws when writes are refused this boot, or when the write fails. */
  async set(provider: string, value: string): Promise<void> {
    if (this.writeBlock || !this.key) throw new Error(`key store refuses writes: ${this.writeBlock ?? 'no salt'}`);
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.key, iv);
    const data = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
    const next = { ...this.store, [provider]: { iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), data: data.toString('base64') } };
    await this.persist(next);
    this.store = next;
  }

  /** A provider's value, or null if absent or unreadable. */
  get(provider: string): string | null {
    const e = this.store[provider];
    if (!e || !this.key) return null;
    try {
      const decipher = createDecipheriv('aes-256-gcm', this.key, Buffer.from(e.iv, 'base64'));
      decipher.setAuthTag(Buffer.from(e.tag, 'base64'));
      return Buffer.concat([decipher.update(Buffer.from(e.data, 'base64')), decipher.final()]).toString('utf8');
    } catch {
      return null; // wrong salt / tampered
    }
  }

  state(provider: string): KeyState {
    if (!this.store[provider]) return 'absent';
    return this.get(provider) === null ? 'unreadable' : 'set';
  }

  /** True only for an entry that decodes: an unreadable one is not "set". */
  has(provider: string): boolean {
    return this.state(provider) === 'set';
  }

  /** Provider names that have an entry — NEVER the values (safe for the UI). */
  list(): string[] {
    return Object.keys(this.store);
  }

  async delete(provider: string): Promise<void> {
    if (!this.store[provider]) return;
    if (this.writeBlock) throw new Error(`key store refuses writes: ${this.writeBlock}`);
    const next = { ...this.store };
    delete next[provider];
    await this.persist(next);
    this.store = next;
  }

  private async persist(next: Record<string, Enc>): Promise<void> {
    await atomicWriteFile(this.keysFile, JSON.stringify(next, null, 2));
  }
}
