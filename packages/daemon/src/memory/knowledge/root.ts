/**
 * The knowledge root: where it is by default, and whether a folder may be it (the Nakama Knowledge Root contract, rule 1;
 * review 7b, 7e). The root is an existing folder, judged on its REAL path: never a network share, a system folder, the
 * app's install dir or data dir; empty or already marked as a Nakama knowledge root; writable. A removable drive or a
 * cloud-synced folder is allowed but flagged. Nothing is written into a folder that is refused (the write probe runs
 * last). No machine value is written in code: the system folders come from the environment, the default from the OS.
 *
 * One root, one owner. Without an owner, a scratch daemon whose own root was refused would fall back onto the
 * streamer's live `Documents\Nakama`. The default follows the data dir: the standard `~/.nakama` keeps `<Documents>/Nakama`, any other
 * data dir (a dev or scratch daemon) gets its own `<dataDir>/knowledge`. The marker names its owning data dir, and a
 * root owned by another data dir is refused. An unowned marker (written before owners) is claimed only by the standard
 * data dir, or by a data dir on its own private folder; any other daemon may use it but never claims it.
 */
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { lstat, mkdir, readFile, readdir, realpath, stat, unlink, writeFile } from 'node:fs/promises';
import { homedir as osHomedir } from 'node:os';
import { dirname, isAbsolute, join, posix, resolve, win32 } from 'node:path';
import { atomicWriteFile } from '../../core/atomicWrite.js';
import { isInside } from './paths.js';
import type { RootFlag, RootRefusal } from '@nakama/contracts/memory';

/** The file that says "this folder is a Nakama knowledge root". */
export const MARKER_FILE = '.nakama-knowledge.json';
const MARKER_VERSION = 1;
/** The default root's folder name under the documents folder. */
const DEFAULT_FOLDER = 'Nakama';
/** A data dir's own knowledge folder: a non-standard data dir's default, and every data dir's last resort. */
export const APP_PRIVATE_FOLDER = 'knowledge';
/** The standard data dir's name under the home folder (settings/defaults.ts `dataDir`). */
const STANDARD_DATA_DIR = '.nakama';
/** The agent's scratch folder under the root (memory/knowledge/tmp.ts). */
export const TMP_FOLDER = '.tmp';
/** Files an OS drops into any folder; they do not make a folder "not empty". */
const OS_LITTER = new Set(['desktop.ini', 'thumbs.db', '.ds_store']);
/** Env keys naming Windows system folders, and the cloud-sync folders that flag a root. */
const WINDOWS_SYSTEM_ENV = ['SystemRoot', 'windir', 'ProgramFiles', 'ProgramFiles(x86)', 'ProgramW6432', 'ProgramData', 'APPDATA', 'LOCALAPPDATA'] as const;
const POSIX_SYSTEM_DIRS = ['/etc', '/usr', '/bin', '/sbin', '/var', '/proc', '/sys', '/dev', '/boot', '/System', '/Library'] as const;
const CLOUD_ENV = ['OneDrive', 'OneDriveConsumer', 'OneDriveCommercial'] as const;
const SHELL_TIMEOUT_MS = 5000;

type DriveKind = 'fixed' | 'removable' | 'network' | 'unknown';

interface RootMarker {
  version: number;
  createdAt: string;
  /** The owning data dir (absent on a marker written before owners). */
  owner?: string;
}

export interface RootContext {
  platform: NodeJS.Platform;
  env: Record<string, string | undefined>;
  homedir: string;
  /** The app's install dir (the daemon's executable folder) and its private data dir: never a root. */
  installDir: string;
  dataDir: string;
  /** The OS documents folder (default: asked of the OS; tests inject one). */
  documentsDir?: () => Promise<string>;
  /** What kind of drive a real path sits on (default: asked of the OS on Windows). */
  driveKind?: (realPath: string) => Promise<DriveKind>;
  /** Write and delete one probe file (default: under `<root>/.tmp`). */
  probeWrite?: (root: string) => Promise<void>;
}

export interface RootCheck {
  ok: boolean;
  /** The folder as given, expanded. */
  path: string | null;
  /** Its real path (when it exists). */
  root?: string;
  code?: RootRefusal;
  reason?: string;
  /** For a non-empty unmarked folder: the sub-folder the ui offers instead. */
  suggest?: string;
  marked?: boolean;
  flags: RootFlag[];
}

/** The context of this process (the daemon's own install dir, the env, the home folder). */
export function processContext(dataDir: string): RootContext {
  return { platform: process.platform, env: process.env, homedir: osHomedir(), installDir: dirname(process.execPath), dataDir };
}

function run(file: string, args: string[]): Promise<string> {
  return new Promise((done, fail) => {
    execFile(file, args, { timeout: SHELL_TIMEOUT_MS, windowsHide: true }, (err, stdout) => (err ? fail(err) : done(String(stdout).trim())));
  });
}

/** The OS documents folder: Windows' known folder (it follows a OneDrive redirect), xdg on Linux, ~/Documents else. */
async function osDocumentsDir(ctx: RootContext): Promise<string> {
  if (ctx.platform === 'win32') {
    const out = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', "[Environment]::GetFolderPath('MyDocuments')"]);
    if (out) return out;
  } else if (ctx.platform === 'linux') {
    const out = await run('xdg-user-dir', ['DOCUMENTS']);
    if (out && out !== ctx.homedir) return out;
  }
  throw new Error('no documents folder reported');
}

const foldPath = (platform: NodeJS.Platform, p: string) => {
  const r = (platform === 'win32' ? win32 : posix).resolve(p);
  return platform === 'win32' ? r.toLowerCase() : r;
};
const samePath = (platform: NodeJS.Platform, a: string, b: string) => foldPath(platform, a) === foldPath(platform, b);

/** Is this the streamer's own app (the standard `~/.nakama`), not a dev or scratch daemon? */
function isStandardDataDir(ctx: RootContext): boolean {
  return samePath(ctx.platform, ctx.dataDir, join(ctx.homedir, STANDARD_DATA_DIR));
}

/** The default root: `<Documents>/Nakama` for the standard data dir (resolved at runtime; the home folder's Documents
 *  when the OS does not say), `<dataDir>/knowledge` for any other, so a second daemon never defaults into the
 *  streamer's folder. */
export async function defaultRoot(ctx: RootContext): Promise<string> {
  if (!isStandardDataDir(ctx)) return join(ctx.dataDir, APP_PRIVATE_FOLDER);
  const docs = await (ctx.documentsDir ?? (() => osDocumentsDir(ctx)))().catch(() => join(ctx.homedir, 'Documents'));
  return join(docs, DEFAULT_FOLDER);
}

/** A stored root as a path: `~` and `~/…` expand to the home folder; `~user` and a relative path do not resolve. */
export function expandRoot(stored: string, home: string): string | null {
  const v = stored.trim();
  if (v === '~') return home;
  if (v.startsWith('~/') || v.startsWith('~\\')) return join(home, v.slice(2));
  if (v.startsWith('~')) return null;
  return isAbsolute(v) ? v : null;
}

async function osDriveKind(ctx: RootContext, real: string): Promise<DriveKind> {
  if (ctx.platform !== 'win32') return 'fixed';
  const letter = /^([a-z]):/i.exec(real)?.[1];
  if (!letter) return 'unknown';
  const out = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `[System.IO.DriveInfo]::new('${letter.toUpperCase()}:').DriveType`]).catch(() => '');
  return out === 'Fixed' ? 'fixed' : out === 'Removable' ? 'removable' : out === 'Network' ? 'network' : 'unknown';
}

async function defaultProbe(root: string): Promise<void> {
  const tmp = join(root, TMP_FOLDER);
  await mkdir(tmp, { recursive: true });
  const probe = join(tmp, `.probe-${randomUUID()}`);
  await writeFile(probe, 'probe');
  await unlink(probe);
}

const refuse = (path: string | null, code: RootRefusal, reason: string, extra: Partial<RootCheck> = {}): RootCheck => ({ ok: false, path, code, reason, flags: [], ...extra });

async function realOrResolved(p: string): Promise<string> {
  return realpath(p).catch(() => resolve(p));
}

/** A path that starts with two slashes: a UNC network path on Windows. */
const UNC_PATH = /^[\\/]{2}/;

/** The real form of each env folder, by its value. The env does not change within a process, so each value is resolved
 *  once; a folder on an offline share would otherwise stall every validation, the daemon's start included. */
const envRealForms = new Map<string, Promise<string>>();

/** An env folder's real form: a UNC value as given (its as-given compare is exact, and resolving it waits on the
 *  network), a folder that does not exist as given, any other its real path. */
function envRealForm(value: string): Promise<string> {
  let real = envRealForms.get(value);
  if (!real) {
    real = UNC_PATH.test(value) ? Promise.resolve(value) : realpath(value).catch(() => value);
    envRealForms.set(value, real);
  }
  return real;
}

/** The folders these env keys name, each as given and as its real path, so an 8.3 short name or a link in the env
 *  still matches a root judged on its real (long) path. */
async function envFolders(env: RootContext['env'], keys: readonly string[]): Promise<string[]> {
  const given = keys.map((k) => env[k]).filter((v): v is string => Boolean(v));
  const real = await Promise.all(given.map(envRealForm));
  return [...new Set([...given, ...real])];
}

/** May this folder be the knowledge root? Every refusal names its reason; a refused folder is never written into. */
export async function validateRoot(input: string, ctx: RootContext): Promise<RootCheck> {
  const paths = ctx.platform === 'win32' ? win32 : posix;
  const path = expandRoot(input, ctx.homedir);
  if (!path) return refuse(null, 'not_absolute', 'the knowledge folder must be a full path (or start with ~)');
  if (ctx.platform === 'win32' && /^(\\\\|\/\/)/.test(path)) return refuse(path, 'network', 'a network share cannot hold the knowledge folder');

  const info = await stat(path).catch(() => null);
  if (!info) return refuse(path, 'missing', 'the folder does not exist');
  if (!info.isDirectory()) return refuse(path, 'not_a_folder', 'that is a file, not a folder');
  const root = await realpath(path);

  const drive = await (ctx.driveKind ?? ((r: string) => osDriveKind(ctx, r)))(root);
  if (drive === 'network') return refuse(path, 'network', 'a network drive cannot hold the knowledge folder', { root });

  const fold = (v: string) => (ctx.platform === 'win32' ? v.toLowerCase() : v);
  const same = (a: string, b: string) => fold(paths.resolve(a)) === fold(paths.resolve(b));
  const within = (parent: string, child: string) => same(parent, child) || isInside(fold(paths.resolve(parent)), fold(paths.resolve(child)));
  const driveRoot = ctx.platform === 'win32' ? /^[a-z]:\\?$/i.test(root) : root === '/';
  const systemRoots = ctx.platform === 'win32' ? await envFolders(ctx.env, WINDOWS_SYSTEM_ENV) : [...POSIX_SYSTEM_DIRS];
  if (driveRoot || systemRoots.some((s) => within(s, root))) return refuse(path, 'system_folder', 'a system folder or a drive root cannot hold the knowledge folder', { root });

  // The data dir's own knowledge folder is the one place inside it a root may be.
  const ownPrivate = await realOrResolved(join(ctx.dataDir, APP_PRIVATE_FOLDER));
  for (const app of [ctx.installDir, ctx.dataDir]) {
    const real = await realOrResolved(app);
    if (app === ctx.dataDir && same(root, ownPrivate)) continue;
    if (within(real, root) || within(root, real)) return refuse(path, 'app_folder', "the app's own folders cannot hold the knowledge folder", { root });
  }

  const entries = await readdir(root);
  const marked = entries.includes(MARKER_FILE);
  const meaningful = entries.filter((e) => !e.startsWith('.') && !OS_LITTER.has(e.toLowerCase()));
  if (!marked && meaningful.length > 0) {
    return refuse(path, 'not_empty', 'the folder already holds other files; choose an empty folder, or the Nakama folder inside it', { root, suggest: join(path, DEFAULT_FOLDER) });
  }
  const owner = marked ? (await readMarker(root))?.owner : undefined;
  if (owner && !same(owner, await realOrResolved(ctx.dataDir))) {
    return refuse(path, 'owned_elsewhere', `another Nakama keeps its knowledge in this folder (its data folder is ${owner}); choose another folder`, { root, marked });
  }

  try {
    await (ctx.probeWrite ?? defaultProbe)(root);
  } catch {
    return refuse(path, 'not_writable', 'Nakama cannot write in that folder', { root });
  }

  const flags: RootFlag[] = [];
  if (drive === 'removable') flags.push('removable');
  if ((await envFolders(ctx.env, CLOUD_ENV)).some((c) => within(c, root))) flags.push('cloud');
  return { ok: true, path, root, marked, flags };
}

/** Mark a folder as a Nakama knowledge root (idempotent). With an `owner`, an unowned marker is claimed once (its
 *  owner back-filled, its `createdAt` kept); an owned marker is never rewritten. */
export async function writeMarker(root: string, owner?: string, at = new Date()): Promise<void> {
  const existing = await readMarker(root);
  if (existing && (existing.owner || !owner)) return;
  const marker: RootMarker = { version: existing?.version ?? MARKER_VERSION, createdAt: existing?.createdAt ?? at.toISOString(), ...(owner ? { owner } : {}) };
  await atomicWriteFile(join(root, MARKER_FILE), JSON.stringify(marker, null, 2));
}

/** The owner a daemon writes into the marker of the root it opens, or none: the standard data dir claims its root, and
 *  any data dir claims its own private folder; a dev or scratch daemon on another folder uses it without claiming it. */
export async function markerOwner(root: string, ctx: RootContext): Promise<string | undefined> {
  const dataDir = await realOrResolved(ctx.dataDir);
  const own = isStandardDataDir(ctx) || isInside(foldPath(ctx.platform, dataDir), foldPath(ctx.platform, root));
  return own ? dataDir : undefined;
}

export async function readMarker(root: string): Promise<RootMarker | null> {
  const info = await lstat(join(root, MARKER_FILE)).catch(() => null);
  if (!info?.isFile()) return null;
  try {
    const m = JSON.parse(await readFile(join(root, MARKER_FILE), 'utf8')) as { version?: unknown; createdAt?: unknown; owner?: unknown };
    if (typeof m.version !== 'number' || typeof m.createdAt !== 'string') return null;
    return { version: m.version, createdAt: m.createdAt, ...(typeof m.owner === 'string' && m.owner ? { owner: m.owner } : {}) };
  } catch {
    return null;
  }
}
