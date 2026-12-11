/**
 * The canary's pass, remembered per Codex "build" (a security review's "cheaper proof").
 *
 * The canary costs one model turn. What it proves (the code runner is dead under Nakama's launch line) can only
 * change when something that decides it changes, so a pass is kept under a key made of exactly those things:
 *  - the Codex binary: its version and the SHA-256 of its file;
 *  - the launch line: the SHA-256 of every argument, the session's own folder replaced by a placeholder;
 *  - the user's Codex configuration: one SHA-256 over the contents of every config file the CLI layers
 *    (`codexConfigFiles`), absent files included as absent;
 *  - the names `codex mcp list` gives;
 *  - which Codex home it is, and Nakama's own safety rules (a Nakama that checks differently proves again).
 * The key holds hashes and names only. A config file is read only to be hashed; nothing of it is kept or logged.
 *
 * It fails closed: a key that cannot be made, a cache that is missing, unreadable, corrupt or not in this shape,
 * or a key that is not in it, all mean "run the canary". A cache that cannot be written costs the next start
 * its canary and nothing else. The cache is one small file in the daemon's data folder, written only here.
 *
 * A pass that a safety stop rejected stays rejected. Every change to the file is one read, change and replace
 * with nothing awaited in between, so no two changes in the daemon can interleave and none can write back what
 * another removed; each replace goes through a draft of its own. The rejection itself is immediate: the key is
 * marked in memory and taken out of the file before the stop returns, so a lookup made at once, by any session's
 * cache on that file, refuses it. A pass proven before a rejection is not written after it.
 *
 * NOT in the key, so not covered by a cached pass (the session's own stops still are, on every session): managed
 * settings that are not files (the CLI's `mdm`, `cloud_requirements` and `cloud_managed_config` layers), anything
 * the service switches on for the account, a plugin's own configuration, files a config might pull in from
 * elsewhere, and environment variables beyond the short allowlist Nakama passes.
 */
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { readFile, readdir, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { logger } from '../../../../core/logger.js';
import { safetyRulesText } from './safety.js';

export const CANARY_PASS_FILE = 'codex-canary-pass.json';
const KIND = 'nakama-codex-canary-pass';
const VERSION = 1;
/** A few builds at most are worth remembering: a second persona on another model, the build before an update. */
const MAX_PASSES = 8;
const SESSION_PLACEHOLDER = '<session>';

export interface CanaryKeyParts {
  /** Nakama's own safety rules, hashed: what is measured, what is asked, what counts as a refusal. */
  rules: string;
  version: string;
  /** SHA-256 of the binary's file. */
  binary: string;
  /** SHA-256 of the launch arguments. */
  launch: string;
  /** SHA-256 over the user's Codex config files. */
  config: string;
  /** The `mcp list` names, sorted. */
  mcp: string[];
  /** SHA-256 of the Codex home's path. */
  home: string;
}

const sha256 = (text: string): string => createHash('sha256').update(text, 'utf8').digest('hex');

/** One value for a whole key: two keys are the same build exactly when their digests are equal. */
export function canaryDigest(parts: CanaryKeyParts): string {
  return sha256(JSON.stringify([VERSION, parts.rules, parts.version, parts.binary, parts.launch, parts.config, [...parts.mcp].sort(), parts.home]));
}

/**
 * The binary's hash is remembered for as long as this daemon runs: the file is hundreds of megabytes (about a
 * second to read) and a start should not read it twice. It is remembered under the file's whole identity, not its
 * name and size alone: the volume and the file's own id, its size, and its modified, changed and created times to
 * the nanosecond. Writing other bytes into the file moves the changed time even when the modified time is put
 * back; deleting it and putting another in its place gives a new id and a new created time. Any difference reads
 * the file again. What this does not stand against is a process that can also set the changed time and the file
 * id, which is a process that could rewrite the cache file itself.
 */
const binaryHashes = new Map<string, string>();
async function fileSha256(path: string): Promise<string> {
  const hash = createHash('sha256');
  await new Promise<void>((done, fail) => createReadStream(path).on('data', (chunk) => hash.update(chunk)).on('end', () => done()).on('error', fail));
  return hash.digest('hex');
}
async function binarySha256(path: string): Promise<string> {
  const info = await stat(path, { bigint: true });
  if (!info.isFile()) throw Error('not a file');
  const identity = [resolve(path), info.dev, info.ino, info.size, info.mtimeNs, info.ctimeNs, info.birthtimeNs].join('|');
  let hash = binaryHashes.get(identity);
  if (!hash) { hash = await fileSha256(path); binaryHashes.clear(); binaryHashes.set(identity, hash); }
  return hash;
}

const absent = (error: unknown): boolean => ['ENOENT', 'ENOTDIR'].includes((error as NodeJS.ErrnoException)?.code ?? '');
const names = (dir: string): Promise<string[]> => readdir(dir).catch((error) => { if (absent(error)) return []; throw error; });

/**
 * The config files the Codex CLI layers, as its own binary names them (read from the strings of `codex.exe`
 * 0.167.0: the user's `config.toml` under the Codex home, a profile's `<name>.config.toml` "on top of the base
 * user config", `.rules files in` the home's `rules` folder, a project's `.codex/config.toml`, the legacy
 * `managed_config.toml`, and on Windows `%ProgramData%\OpenAI\Codex\requirements.toml` "for enforced settings").
 * Each carries a label that names its place and never the user's path. The login (`auth.json`), the history,
 * the caches and the databases are not configuration and are not read.
 */
export async function codexConfigFiles(home: string, programData: string | undefined, sessionDir: string): Promise<Array<{ label: string; path: string }>> {
  const codexHome = join(home, '.codex');
  const files: Array<{ label: string; path: string }> = [
    { label: 'home:config.toml', path: join(codexHome, 'config.toml') },
    { label: 'home:managed_config.toml', path: join(codexHome, 'managed_config.toml') },
    { label: 'home:hooks.json', path: join(codexHome, 'hooks.json') },
  ];
  for (const name of (await names(codexHome)).filter((n) => /\.config\.toml$/i.test(n)).sort()) files.push({ label: `home:${name}`, path: join(codexHome, name) });
  for (const name of (await names(join(codexHome, 'rules'))).filter((n) => /\.rules$/i.test(n)).sort()) files.push({ label: `home:rules/${name}`, path: join(codexHome, 'rules', name) });
  if (programData) {
    const managed = join(programData, 'OpenAI', 'Codex');
    files.push({ label: 'machine:requirements.toml', path: join(managed, 'requirements.toml') });
    for (const name of (await names(managed)).filter((n) => /\.toml$/i.test(n) && n.toLowerCase() !== 'requirements.toml').sort()) files.push({ label: `machine:${name}`, path: join(managed, name) });
  }
  // A project's config applies from any folder above the one the CLI is started in.
  let dir = resolve(sessionDir);
  for (let depth = 0; ; depth++) {
    files.push({ label: `project:${depth}`, path: join(dir, '.codex', 'config.toml') });
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return files;
}

async function configSha256(home: string, programData: string | undefined, sessionDir: string): Promise<string> {
  const rows: Array<[string, string]> = [];
  for (const file of await codexConfigFiles(home, programData, sessionDir)) {
    // Read only to be hashed. A file that is there and cannot be read makes the key impossible, not different.
    const contents = await readFile(file.path).catch((error) => { if (absent(error) || (error as NodeJS.ErrnoException).code === 'EISDIR') return null; throw error; });
    rows.push([file.label, contents === null ? 'absent' : createHash('sha256').update(contents).digest('hex')]);
  }
  return sha256(JSON.stringify(rows.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))));
}

interface CanaryKeyInput {
  /** The resolved Codex executable. */
  command: string;
  /** The launch arguments, as they are used. */
  args: readonly string[];
  /** The session's own folder: it differs every session and is not part of the build. */
  sessionDir: string;
  mcpNames: readonly string[];
  /** The CLI's version, or null when it cannot be read. */
  version: () => Promise<string | null>;
  /** Nakama's safety rules as text; the session adds what it asks in the canary. */
  rules?: string;
  home?: string;
  programData?: string;
}

/** The key for this start, or undefined when it cannot be made: then nothing is read from or written to the cache. */
export async function canaryKey(input: CanaryKeyInput): Promise<CanaryKeyParts | undefined> {
  try {
    // A shell shim says nothing about the binary behind it.
    if (/\.(?:cmd|bat|ps1|sh)$/i.test(input.command)) return undefined;
    const home = input.home ?? homedir();
    const session = resolve(input.sessionDir);
    // The folder appears raw in some arguments and JSON-escaped in one.
    const escaped = JSON.stringify(session).slice(1, -1);
    const args = input.args.map((arg) => arg.split(session).join(SESSION_PLACEHOLDER).split(escaped).join(SESSION_PLACEHOLDER));
    const codexHome = resolve(home, '.codex');
    // What can be read from disk comes first; the CLI is asked for its version only when the rest of the key
    // can be made.
    const binary = await binarySha256(input.command);
    const config = await configSha256(home, input.programData ?? process.env.ProgramData, session);
    const version = await input.version();
    if (!version) return undefined;
    return {
      rules: sha256(input.rules ?? safetyRulesText()),
      version,
      binary,
      launch: sha256(JSON.stringify(args)),
      config,
      mcp: [...new Set(input.mcpNames)].sort(),
      home: sha256(process.platform === 'win32' ? codexHome.toLowerCase() : codexHome),
    };
  } catch {
    return undefined;
  }
}

interface Pass { digest: string; parts: CanaryKeyParts; at: number }

const HEX = /^[0-9a-f]{64}$/;
function validParts(value: unknown): value is CanaryKeyParts {
  const p = value as CanaryKeyParts;
  return !!p && typeof p === 'object' && [p.rules, p.binary, p.launch, p.config, p.home].every((hash) => typeof hash === 'string' && HEX.test(hash)) &&
    typeof p.version === 'string' && p.version.length > 0 && p.version.length <= 64 &&
    Array.isArray(p.mcp) && p.mcp.length <= 256 && p.mcp.every((name) => typeof name === 'string' && name.length <= 256);
}
function validPass(value: unknown): value is Pass {
  const pass = value as Pass;
  return !!pass && typeof pass === 'object' && typeof pass.digest === 'string' && HEX.test(pass.digest) && typeof pass.at === 'number' &&
    validParts(pass.parts) && canaryDigest(pass.parts) === pass.digest;
}

/** Keys a safety stop rejected, by cache file, and when. Kept in memory and shared by every cache on that file
 *  in this daemon, so the rejection holds from the instant of the stop. */
const rejections = new Map<string, Map<string, number>>();
let drafts = 0;

/**
 * The one file of remembered passes. Nothing here throws. Every change is made in one go, with nothing awaited
 * between reading the file and replacing it: the file is a few hundred bytes, and that is what keeps two changes
 * from interleaving.
 */
export class CanaryCache {
  private readonly file: string;
  /** The keys rejected on this file. */
  private readonly rejected: Map<string, number>;

  constructor(private readonly dir: string) {
    this.file = join(dir, CANARY_PASS_FILE);
    const id = process.platform === 'win32' ? resolve(this.file).toLowerCase() : resolve(this.file);
    this.rejected = rejections.get(id) ?? new Map();
    rejections.set(id, this.rejected);
  }

  /** The passes in the file, or undefined when there is no file this code wrote: missing, unreadable, not
   *  JSON, another shape, or holding one entry whose parts do not make its digest. */
  private read(): Pass[] | undefined {
    try {
      const stored: unknown = JSON.parse(readFileSync(this.file, 'utf8'));
      const file = stored as { v?: unknown; kind?: unknown; passes?: unknown };
      if (!file || typeof file !== 'object' || file.v !== VERSION || file.kind !== KIND || !Array.isArray(file.passes) || file.passes.length > MAX_PASSES) return undefined;
      return file.passes.every(validPass) ? file.passes : undefined;
    } catch { return undefined; }
  }

  /** Replace the file through a draft that is this write's alone. A rejected key is never written. */
  private write(passes: Pass[]): void {
    mkdirSync(this.dir, { recursive: true });
    const draft = `${this.file}.${process.pid}.${++drafts}.${randomUUID()}.tmp`;
    try {
      writeFileSync(draft, JSON.stringify({ v: VERSION, kind: KIND, passes: passes.filter((pass) => !this.rejected.has(pass.digest)) }, null, 1) + '\n', 'utf8');
      renameSync(draft, this.file);
    } catch (error) { try { rmSync(draft, { force: true }); } catch { /* nothing more to do */ } throw error; }
  }

  /** Is a canary pass remembered for exactly this key? Anything but a sure yes is no. A rejected key is no. */
  async holds(parts: CanaryKeyParts): Promise<boolean> {
    const digest = canaryDigest(parts);
    if (this.rejected.has(digest)) return false;
    return this.read()?.some((pass) => pass.digest === digest) ?? false;
  }

  /**
   * The canary has just passed under this key. `provenSince` is when that canary began: a pass proven before the
   * key was rejected says nothing about what the rejection saw, and is not written; one proven after it lifts it.
   */
  async remember(parts: CanaryKeyParts, provenSince: number = Date.now()): Promise<void> {
    try {
      const digest = canaryDigest(parts);
      const rejectedAt = this.rejected.get(digest);
      if (rejectedAt !== undefined) {
        if (provenSince <= rejectedAt) return;
        this.rejected.delete(digest);
      }
      const others = (this.read() ?? []).filter((pass) => pass.digest !== digest);
      this.write([{ digest, parts: { ...parts, mcp: [...parts.mcp].sort() }, at: Date.now() }, ...others].slice(0, MAX_PASSES));
    } catch (error) {
      logger.warn({ code: (error as NodeJS.ErrnoException)?.code }, 'the Codex canary pass could not be saved; the next start runs the canary again');
    }
  }

  /**
   * A session that started under this key was stopped for safety: the pass is no longer believed. Done before
   * this returns: the key is refused by every lookup from now, and it is out of the file.
   */
  reject(parts: CanaryKeyParts): void {
    const digest = canaryDigest(parts);
    this.rejected.set(digest, Date.now());
    try {
      const passes = this.read();
      if (passes?.some((pass) => pass.digest === digest)) this.write(passes);
    } catch (error) {
      // The file still holds a pass that is no longer believed: remove it whole rather than leave it for a daemon
      // that starts later and has no memory of the rejection.
      try { rmSync(this.file, { force: true }); } catch { /* the in-memory rejection still stands for this daemon */ }
      logger.warn({ code: (error as NodeJS.ErrnoException)?.code }, 'the Codex canary pass could not be rewritten; the file was removed');
    }
  }

  /** The same as `reject`, for a caller that awaits. */
  async forget(parts: CanaryKeyParts): Promise<void> { this.reject(parts); }
}
