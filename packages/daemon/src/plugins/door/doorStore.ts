/**
 * THE DOOR'S STORE: the requests that wait, their pairing codes, and the grants the user
 * accepted. Requests live in memory only; grants live in memory and in one JSON file, which never holds a token, only
 * its SHA-256.
 *
 * How a connection is made: an agent asks (`ask`) and gets an id, a claim and a four-digit code; the user compares the
 * code in Nakama's window and accepts (`accept`, which takes the code back, so a request that expired or is not the
 * one on screen is not accepted) or refuses (`refuse`); the agent collects its token with the claim (`collect`), once.
 *
 * Every limit is the R0 contract's (`@nakama/contracts/plugin`). Nothing here speaks, reaches the Brain or reads a
 * setting: the boundary test (`plugins/boundary.test.ts`) pins that.
 */
import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import {
  PAIRING_CODE, PLUGIN_GRANTS_MAX, PLUGIN_GRANT_ID, PLUGIN_NAME_MAX_CHARS, PLUGIN_REQUESTS_MAX, PLUGIN_REQUEST_TTL_MS,
  PLUGIN_SAY_MAX_CHARS, grantAtStart, readGrant, type PluginGrant,
} from '@nakama/contracts/plugin';
import { logger } from '../../core/logger.js';

/** The grants file's name under the daemon's data folder. */
export const PLUGIN_GRANTS_FILE = 'plugin-grants.json';
/** The one line an agent writes about itself is as long as one line it may have the companion say. */
export const PLUGIN_ABOUT_MAX_CHARS = PLUGIN_SAY_MAX_CHARS;
/** The kind an agent that names none is shown as (`readGrant` reads a missing kind the same way). */
const DEFAULT_KIND = 'agent';
/** Random bytes behind an id, a claim and a token. Ids stay inside `PLUGIN_GRANT_ID`. */
const ID_BYTES = 12;
const SECRET_BYTES = 32;
/** The code's length, read from the contract's own shape, so a change there changes the codes minted here. */
const CODE_DIGITS = Number(/\\d\{(\d+)\}/.exec(PAIRING_CODE.source)?.[1]);
if (!Number.isInteger(CODE_DIGITS) || CODE_DIGITS < 1) throw new Error('PAIRING_CODE no longer names its digit count');
const DECIMAL = 10;

type RequestStatus = 'waiting' | 'refused' | 'expired' | 'accepted';

/** What the window shows of a waiting request: its code is for the user to compare. */
interface RequestView { id: string; name: string; kind: string; about: string; code: string; askedAt: number; expiresAt: number }
/** What the window shows of a grant: everything but the token's hash. */
type GrantView = Omit<PluginGrant, 'tokenHash'>;

type AskResult = { ok: true; id: string; claim: string; code: string } | { ok: false; error: 'bad_name' | 'too_many' };
type CollectResult = { status: RequestStatus; token?: string };
type AcceptResult = { ok: true; grant: GrantView } | { ok: false; error: 'not_found' | 'not_waiting' | 'expired' | 'wrong_code' | 'grants_full' };
type RefuseResult = { ok: true } | { ok: false; error: 'not_found' | 'not_waiting' | 'expired' };
type RevokeResult = { ok: true } | { ok: false; error: 'not_found' };

interface Held {
  id: string;
  claimHash: Buffer;
  code: string;
  name: string;
  kind: string;
  about: string;
  askedAt: number;
  status: RequestStatus;
  /** When it stopped waiting; a settled request is kept one more TTL, so a poll can read how it ended. */
  settledAt: number;
  /** The token between accept and its one collection; null before and after. */
  token: string | null;
  /** The grant an accepted request minted, so a revoke drops a token not yet collected; null before. */
  grantId: string | null;
}

/**
 * Text cut to plain words: letters, marks, digits, spaces and `' . -`; anything else (markup, controls, bidi and
 * zero-width characters) becomes a space. Cut to `max` UTF-16 units without splitting a character.
 */
export function plainWords(text: unknown, max: number): string {
  if (typeof text !== 'string') return '';
  const kept = text.normalize('NFKC').replace(/[^\p{L}\p{M}\p{N} '.-]+/gu, ' ').replace(/ +/g, ' ').trim();
  let out = '';
  for (const ch of kept) {
    if (out.length + ch.length > max) break;
    out += ch;
  }
  return out.trim();
}

/** A client name as an agent declares it, read the one way the store pins it and the wire compares it; null when empty. */
export function declaredNameOf(raw: unknown): string | null {
  return plainWords(raw, PLUGIN_NAME_MAX_CHARS) || null;
}

const sha256 = (text: string): Buffer => createHash('sha256').update(text, 'utf8').digest();
const sameBytes = (a: Buffer, b: Buffer): boolean => a.length === b.length && timingSafeEqual(a, b);
const newId = (): string => randomBytes(ID_BYTES).toString('base64url');
const viewOf = ({ tokenHash: _hidden, ...rest }: PluginGrant): GrantView => rest;

interface DoorStoreOptions {
  /** The grants file; null keeps grants in memory only (a test, or a server built without one). */
  file: string | null;
  now?: () => number;
}

export class DoorStore {
  private readonly held = new Map<string, Held>();
  private writing: Promise<void> = Promise.resolve();

  private constructor(private readonly file: string | null, private grants: PluginGrant[], private readonly now: () => number) {}

  /** A store with no file. */
  static inMemory(now: () => number = Date.now): DoorStore {
    return new DoorStore(null, [], now);
  }

  /**
   * The store at a start: the file read closed (anything malformed is no grant) and every grant put through
   * `grantAtStart`, so full access never survives a restart. The file is written back when that changed a grant.
   */
  static async open(options: DoorStoreOptions): Promise<DoorStore> {
    const now = options.now ?? Date.now;
    if (!options.file) return new DoorStore(null, [], now);
    let raw: unknown = [];
    try { raw = JSON.parse(await readFile(options.file, 'utf8')); } catch { raw = []; }
    const seen = new Set<string>();
    const grants: PluginGrant[] = [];
    let reset = false;
    for (const entry of Array.isArray(raw) ? raw : []) {
      const grant = readGrant(entry);
      if (!grant || seen.has(grant.id) || grants.length >= PLUGIN_GRANTS_MAX) continue;
      seen.add(grant.id);
      const started = grantAtStart(grant);
      if (started.level !== grant.level) reset = true;
      grants.push(started);
    }
    const store = new DoorStore(options.file, grants, now);
    if (reset) await store.save();
    return store;
  }

  /** An agent asks to connect. Names are cut to plain words; at most `PLUGIN_REQUESTS_MAX` wait at once. */
  ask(input: { name: unknown; kind?: unknown; about?: unknown }): AskResult {
    const name = plainWords(input.name, PLUGIN_NAME_MAX_CHARS);
    if (!name) return { ok: false, error: 'bad_name' };
    this.sweep();
    const waiting = [...this.held.values()].filter((h) => h.status === 'waiting');
    if (waiting.length >= PLUGIN_REQUESTS_MAX) return { ok: false, error: 'too_many' };
    const taken = new Set(waiting.map((h) => h.code));
    let code = '';
    do {
      code = '';
      for (let i = 0; i < CODE_DIGITS; i++) code += String(randomInt(DECIMAL));
    } while (!PAIRING_CODE.test(code) || taken.has(code));
    const id = newId();
    const claim = randomBytes(SECRET_BYTES).toString('base64url');
    this.held.set(id, {
      id, claimHash: sha256(claim), code, name,
      kind: plainWords(input.kind, PLUGIN_NAME_MAX_CHARS) || DEFAULT_KIND,
      about: plainWords(input.about, PLUGIN_ABOUT_MAX_CHARS),
      askedAt: this.now(), status: 'waiting', settledAt: 0, token: null, grantId: null,
    });
    logger.info({ evt: 'plugin.request', requestId: id }, 'plugin door: a connection request is waiting for the user');
    return { ok: true, id, claim, code };
  }

  /** The agent polls with its claim. Null for an unknown id or a wrong claim (one answer for both). The token once. */
  collect(id: string, claim: unknown): CollectResult | null {
    this.sweep();
    const held = this.held.get(id);
    if (!held || typeof claim !== 'string' || !sameBytes(sha256(claim), held.claimHash)) return null;
    if (held.status === 'accepted' && held.token !== null) {
      const token = held.token;
      held.token = null;
      return { status: 'accepted', token };
    }
    return { status: held.status };
  }

  /** The user accepts the request whose code they compared. Mints a grant at `companion` and keeps the token's hash. */
  async accept(id: string, code: unknown): Promise<AcceptResult> {
    this.sweep();
    const held = this.held.get(id);
    if (!held) return { ok: false, error: 'not_found' };
    if (held.status === 'expired') return { ok: false, error: 'expired' };
    if (held.status !== 'waiting') return { ok: false, error: 'not_waiting' };
    if (typeof code !== 'string' || !sameBytes(Buffer.from(code, 'utf8'), Buffer.from(held.code, 'utf8'))) return { ok: false, error: 'wrong_code' };
    if (this.grants.length >= PLUGIN_GRANTS_MAX) return { ok: false, error: 'grants_full' };
    const token = randomBytes(SECRET_BYTES).toString('base64url');
    const at = this.now();
    const grant: PluginGrant = {
      id: newId(), name: held.name, kind: held.kind, tokenHash: sha256(token).toString('hex'),
      grantedAt: at, lastSeenAt: at, declaredName: null, level: 'companion',
      fullWhileStreaming: false, paused: false, muted: false, suspended: false,
    };
    if (!PLUGIN_GRANT_ID.test(grant.id) || readGrant(grant) === null) throw new Error('minted a grant the contract does not read');
    this.grants = [...this.grants, grant];
    try {
      await this.save();
    } catch (err) {
      // Rolled back by id, never to a snapshot: a revoke or another accept that landed during the write stays.
      this.grants = this.grants.filter((g) => g.id !== grant.id);
      throw err;
    }
    held.status = 'accepted';
    held.settledAt = at;
    held.token = token;
    held.grantId = grant.id;
    logger.info({ evt: 'plugin.accept', requestId: id, grantId: grant.id }, 'plugin door: the user accepted a connection at companion level');
    return { ok: true, grant: viewOf(grant) };
  }

  /** The user refuses: the request stops waiting, and the agent's next poll reads `refused`. */
  refuse(id: string): RefuseResult {
    this.sweep();
    const held = this.held.get(id);
    if (!held) return { ok: false, error: 'not_found' };
    if (held.status === 'expired') return { ok: false, error: 'expired' };
    if (held.status !== 'waiting') return { ok: false, error: 'not_waiting' };
    held.status = 'refused';
    held.settledAt = this.now();
    logger.info({ evt: 'plugin.refuse', requestId: id }, 'plugin door: the user refused a connection request');
    return { ok: true };
  }

  /** The window's list: the requests that wait, with their codes, and the grants, never a token hash. */
  list(): { requests: RequestView[]; grants: GrantView[] } {
    this.sweep();
    const requests = [...this.held.values()].filter((h) => h.status === 'waiting').map((h) => ({
      id: h.id, name: h.name, kind: h.kind, about: h.about, code: h.code, askedAt: h.askedAt, expiresAt: h.askedAt + PLUGIN_REQUEST_TTL_MS,
    }));
    return { requests, grants: this.grants.map(viewOf) };
  }

  /** The grant a token belongs to, compared in constant time against every grant; null when none. */
  grantForToken(token: unknown): PluginGrant | null {
    if (typeof token !== 'string' || token.length === 0) return null;
    const hash = sha256(token);
    let found: PluginGrant | null = null;
    for (const grant of this.grants) if (sameBytes(hash, Buffer.from(grant.tokenHash, 'hex'))) found = grant;
    return found;
  }

  /**
   * Pin the client name a grant's agent declared at its first opening message (R3: `initialize`, or the stateless
   * `server/discover`), cut to plain words. Pinned once: a later name never replaces it (`decideDoorCall` answers a
   * call under another name `suspended`). Answers the pinned name, or null when none is pinned.
   */
  async declare(grantId: string, raw: unknown): Promise<string | null> {
    const at = this.grants.findIndex((g) => g.id === grantId);
    if (at < 0) return null;
    const pinned = this.grants[at]!.declaredName;
    if (pinned !== null) return pinned;
    const name = declaredNameOf(raw);
    if (!name) return null;
    this.grants = this.grants.map((g, i) => (i === at ? { ...g, declaredName: name } : g));
    try {
      await this.save();
    } catch (err) {
      // Only this grant's pin is undone, and only while the grant is still held: a revoke meanwhile stays revoked.
      this.grants = this.grants.map((g) => (g.id === grantId ? { ...g, declaredName: null } : g));
      throw err;
    }
    logger.info({ evt: 'plugin.declared', grantId }, 'plugin door: a connection\'s client name was pinned at its first opening message');
    return name;
  }

  /** The grant by its id, as it stands now; null when there is none (never was, or revoked). */
  grant(id: string): PluginGrant | null {
    return this.grants.find((g) => g.id === id) ?? null;
  }

  /**
   * The user disconnects an agent: its grant leaves memory and the file, and a
   * token accepted for it but not yet collected is dropped, so its next request is one an unknown agent makes. Nothing
   * else is kept about it: adding it again starts at `ask`. A failed write puts back this grant alone and throws.
   */
  async revoke(id: string): Promise<RevokeResult> {
    if (typeof id !== 'string' || !PLUGIN_GRANT_ID.test(id)) return { ok: false, error: 'not_found' };
    const grant = this.grant(id);
    if (!grant) return { ok: false, error: 'not_found' };
    this.grants = this.grants.filter((g) => g.id !== id);
    try {
      await this.save();
    } catch (err) {
      if (!this.grant(id)) this.grants = [...this.grants, grant];
      throw err;
    }
    for (const held of this.held.values()) if (held.grantId === id) held.token = null;
    logger.info({ evt: 'plugin.revoke', grantId: id }, 'plugin door: the user disconnected an agent; its grant is gone');
    return { ok: true };
  }

  /** Waiting requests past their TTL become `expired`; settled ones are dropped one TTL after they settled. */
  private sweep(): void {
    const at = this.now();
    for (const [id, held] of this.held) {
      if (held.status === 'waiting' && at >= held.askedAt + PLUGIN_REQUEST_TTL_MS) {
        held.status = 'expired';
        held.settledAt = held.askedAt + PLUGIN_REQUEST_TTL_MS;
      }
      if (held.status !== 'waiting' && at >= held.settledAt + PLUGIN_REQUEST_TTL_MS) this.held.delete(id);
    }
  }

  /**
   * One write at a time, to a side file then renamed over, so a crash never leaves half a file. The text is read when
   * the write runs, not when it was asked for, so a write never puts back a grant a rollback or a revoke took out.
   */
  private save(): Promise<void> {
    const file = this.file;
    if (!file) return Promise.resolve();
    const next = this.writing.catch(() => undefined).then(async () => {
      const text = `${JSON.stringify(this.grants, null, 2)}\n`;
      await mkdir(dirname(file), { recursive: true });
      const side = `${file}.${process.pid}.tmp`;
      await writeFile(side, text, 'utf8');
      await rename(side, file);
    });
    this.writing = next;
    return next;
  }
}
