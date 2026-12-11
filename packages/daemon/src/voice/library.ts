import { createHash } from 'node:crypto';
import { readFile, lstat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { VOICE_LIBRARY_LINES, VOICE_NOT_INSTALLED_ACTION, type VoiceLibraryCause } from '@nakama/contracts/voice';
import { logger } from '../core/logger.js';

const CONTRACT_FILES = ['voice-library.mjs', 'workers/pocket.py', 'workers/guardian.py',
  'workers/local_only.py', 'workers/worker_metrics.py', 'workers/asr-sherpa.py'] as const;
interface LibraryVoice { id: string; label: string; reference: string | null; license?: string; credit?: string }
interface Runtime { id: string; python: string; guardianPython: string | null }
interface Engine {
  id: string; runtime: string; ready: boolean; reason: string | null;
  model: { directory: string | null; revision: string | null }; overlay?: string;
}
interface LibraryManifest {
  schema: number; root: string; runtimes: Runtime[]; engines: Engine[]; pocketVoices: LibraryVoice[];
}
interface Discovery {
  VOICE_LIBRARY_SCHEMA: number; POCKET_ENGLISH_VOICES: readonly string[];
  discoverVoiceLibrary(root: string): LibraryManifest;
  voiceLibraryReadiness(manifest: LibraryManifest, engines: string[]): { ready: boolean; reason: string | null };
}
export interface PublishedVoiceLibrary {
  root: string; workers: string; sourceCommit: string;
  voices: LibraryVoice[];
  pocket: { python: string; guardianPython: string; config: Record<string, unknown> };
  nemotron: { python: string; guardianPython: string; config: Record<string, unknown> };
}

export type { VoiceLibraryCause };
/** The one error a voice failure of the library carries past the daemon; its message is the contract's plain wording. */
export class VoiceLibraryUnavailable extends Error {
  /** Which way the library failed (the Dev Suite registry's failure point on the library line); absent = unnamed. */
  readonly point?: LibraryFaultPoint;
  constructor(readonly reason: VoiceLibraryCause, point?: LibraryFaultPoint) {
    super(VOICE_LIBRARY_LINES[reason]); this.name = 'VoiceLibraryUnavailable';
    if (point) this.point = point;
  }
}
/** The ways a library read fails, named as the registry's failure points on the service-to-library line. */
export type LibraryFaultPoint = 'not-published' | 'integrity' | 'engines-not-ready' | 'contract-version' | 'worker-metadata';
/** A library read that failed one named way; its message stays the owner's wording for the log. */
class LibraryFault extends Error { constructor(message: string, readonly point: LibraryFaultPoint) { super(message); } }
/** A library that is not there at all (as opposed to one there but unusable). */
class LibraryAbsent extends LibraryFault { constructor(message: string) { super(message, 'not-published'); } }
/** How many distinct causes are logged in a daemon's life; past it nothing more is logged. */
const VOICE_LIBRARY_LOG_CAUSES = 32;
const logged = new Set<string>();
/**
 * The translation point: the diagnostic detail (the owner's wording) goes to the daemon log, once per cause and root, and the
 * caller gets the plain error. Every voice failure of the library passes here; nothing else words one for a screen.
 */
export function voiceLibraryFault(error: unknown, root = voiceLibraryRoot()): VoiceLibraryUnavailable {
  if (error instanceof VoiceLibraryUnavailable) return error;
  const reason: VoiceLibraryCause = error instanceof LibraryAbsent ? 'missing' : 'broken';
  const detail = error instanceof Error ? error.message : String(error);
  const key = JSON.stringify([root, detail]);
  if (!logged.has(key) && logged.size < VOICE_LIBRARY_LOG_CAUSES) {
    logged.add(key);
    logger.warn({ root, reason, detail }, 'voice: the Voice Library cannot be used; the companion speaks through its bubble');
  }
  return new VoiceLibraryUnavailable(reason, error instanceof LibraryFault ? error.point : undefined);
}

/** What is wrong, then the app's own repair step: a damaged or missing library makes the install button show
 *  (`installSnapshot().installed` is false), so the error names that button and no person. */
const damaged = (what: string): string => `The voice engine files are damaged (${what}); use ${VOICE_NOT_INSTALLED_ACTION} to reinstall them`;

/**
 * The environment flag a development run sets to read a Voice Library. The flag alone is not enough: the library's
 * code is imported only when this module also runs as TypeScript source (tsx, the test runner). A built daemon runs
 * compiled `.js`, so no setting, file or environment can make it import code from outside its own install.
 */
export const VOICE_LIBRARY_DEV_FLAG = 'NAKAMA_DEV_VOICE_LIBRARY';
/** Whether `moduleUrl` (this module's own, by default) is TypeScript source rather than compiled output. */
export function runsFromSource(moduleUrl: string = import.meta.url): boolean {
  return new URL(moduleUrl).pathname.endsWith('.ts');
}
export interface VoiceLibraryGate { fromSource?: boolean; env?: NodeJS.ProcessEnv }
/** A development run from source with the flag set; anything else never reads the library. */
export function voiceLibraryAllowed({ fromSource = runsFromSource(), env = process.env }: VoiceLibraryGate = {}): boolean {
  return fromSource && env[VOICE_LIBRARY_DEV_FLAG] === '1';
}
/**
 * The `import()` URL of the discovery module. `~` stays literal: it is unreserved in a URL, and a module loader that
 * does not decode `%7E` would miss a file on a short (8.3) path such as `C:\Users\RUNNER~1\…`. A literal `%` in the
 * path is still escaped as `%25`, so no other character changes meaning.
 */
export function libraryModuleHref(path: string, sha256: string): string {
  const url = pathToFileURL(path);
  url.searchParams.set('sha256', sha256);
  return url.href.replaceAll('%7E', '~');
}

/** Bootstrap rule approved by the publisher contract; discovery itself stays shared. */
export function voiceLibraryRoot(): string {
  return process.env.VOICE_LIBRARY_ROOT || process.env.VOICEGEN_HOME ||
    join(process.env.LOCALAPPDATA || join(homedir(), 'AppData/Local'), 'VoiceModels');
}
async function ordinary(path: string, directory: boolean): Promise<void> {
  const info = await lstat(path);
  if (info.isSymbolicLink() || (directory ? !info.isDirectory() : !info.isFile())) {
    throw new LibraryFault(damaged('a redirected or invalid path'), 'integrity');
  }
}

/**
 * Why the gate stayed shut, for the daemon log. A built daemon cannot open it, so its line speaks of Nakama's own voice
 * install and names no flag; only a run from source names the flag that would open it.
 */
function closedGateDetail(fromSource: boolean): string {
  return fromSource
    ? `The Voice Library is read only by a development run from source with ${VOICE_LIBRARY_DEV_FLAG}=1; use ${VOICE_NOT_INSTALLED_ACTION}`
    : `Nakama's own voice install is not there; use ${VOICE_NOT_INSTALLED_ACTION}`;
}

/**
 * Verify publication before importing executable discovery code. No runtime starts or writes. A failure is the plain
 * `VoiceLibraryUnavailable`; its detail is in the daemon log (`voiceLibraryFault`). Outside a development run from
 * source with the flag set (`voiceLibraryAllowed`), nothing in the folder is read and the library is not installed.
 */
export async function readVoiceLibrary(root = voiceLibraryRoot(), gate: VoiceLibraryGate = {}): Promise<PublishedVoiceLibrary> {
  try {
    if (!voiceLibraryAllowed(gate)) throw new LibraryAbsent(closedGateDetail(gate.fromSource ?? runsFromSource()));
    return await verifyVoiceLibrary(root);
  } catch (error) { throw voiceLibraryFault(error, root); }
}
async function verifyVoiceLibrary(root: string): Promise<PublishedVoiceLibrary> {
  if (!isAbsolute(root)) throw new LibraryAbsent('Voice Library root must be an absolute host path');
  root = resolve(root);
  const contract = join(root, 'contract/v1');
  let receipt: { schema?: unknown; sourceCommit?: unknown; files?: unknown };
  try {
    await ordinary(root, true);
    await ordinary(join(root, 'contract'), true);
    await ordinary(contract, true);
    await ordinary(join(contract, 'manifest.json'), false);
    receipt = JSON.parse(await readFile(join(contract, 'manifest.json'), 'utf8')) as typeof receipt;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      throw new LibraryAbsent(`The voice engine is not installed; use ${VOICE_NOT_INSTALLED_ACTION}`);
    }
    throw error;
  }
  if (receipt.schema !== 1 || typeof receipt.sourceCommit !== 'string' ||
      !/^[a-f0-9]{40,64}$/.test(receipt.sourceCommit) || !Array.isArray(receipt.files)) {
    throw new LibraryFault(damaged('an invalid manifest'), 'integrity');
  }
  const hashes = new Map<string, string>();
  for (const entry of receipt.files as Array<{ path?: unknown; sha256?: unknown }>) {
    if (!entry || typeof entry.path !== 'string' ||
        !(CONTRACT_FILES as readonly string[]).includes(entry.path) || hashes.has(entry.path) ||
        typeof entry.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(entry.sha256)) {
      throw new LibraryFault(damaged('an invalid file list'), 'integrity');
    }
    hashes.set(entry.path, entry.sha256);
  }
  if (hashes.size !== CONTRACT_FILES.length) throw new LibraryFault(damaged('files missing'), 'integrity');
  await ordinary(join(contract, 'workers'), true);
  for (const file of CONTRACT_FILES) {
    const path = join(contract, file);
    await ordinary(path, false);
    if (createHash('sha256').update(await readFile(path)).digest('hex') !== hashes.get(file)) {
      throw new LibraryFault(damaged(`${file} fails its check`), 'integrity');
    }
  }
  const discovery = await import(libraryModuleHref(join(contract, 'voice-library.mjs'), hashes.get('voice-library.mjs')!)) as Discovery;
  if (discovery.VOICE_LIBRARY_SCHEMA !== 1 || typeof discovery.discoverVoiceLibrary !== 'function' ||
      typeof discovery.voiceLibraryReadiness !== 'function' || !Array.isArray(discovery.POCKET_ENGLISH_VOICES)) {
    throw new LibraryFault(`The voice engine is a version Nakama cannot read; use ${VOICE_NOT_INSTALLED_ACTION} to reinstall it`, 'contract-version');
  }
  const manifest = discovery.discoverVoiceLibrary(root);
  const ready = discovery.voiceLibraryReadiness(manifest, ['pocket-tts', 'nemotron']);
  if (!ready.ready) throw new LibraryFault(ready.reason || `The voice engines are not ready; use ${VOICE_NOT_INSTALLED_ACTION} to repair them`, 'engines-not-ready');
  if (manifest.schema !== 1 || resolve(manifest.root) !== root || !Array.isArray(manifest.pocketVoices)) {
    throw new Error('Voice Library returned an invalid manifest');
  }
  const worker = (id: string) => {
    const engine = manifest.engines.find(item => item.id === id);
    const runtime = engine && manifest.runtimes.find(item => item.id === engine.runtime);
    if (!engine?.model.directory || !runtime?.guardianPython || !isAbsolute(runtime.python) ||
        !isAbsolute(runtime.guardianPython)) throw new LibraryFault(`Voice Library ${id} worker metadata is incomplete`, 'worker-metadata');
    return { engine, runtime };
  };
  const pocket = worker('pocket-tts'), nemotron = worker('nemotron');
  return {
    root, workers: join(contract, 'workers'), sourceCommit: receipt.sourceCommit,
    voices: manifest.pocketVoices,
    pocket: { python: pocket.runtime.python, guardianPython: pocket.runtime.guardianPython!,
      config: { home: root, folder: pocket.engine.model.directory, revision: pocket.engine.model.revision,
        englishVoices: discovery.POCKET_ENGLISH_VOICES } },
    nemotron: { python: nemotron.runtime.python, guardianPython: nemotron.runtime.guardianPython!,
      config: { folder: nemotron.engine.model.directory, overlay: nemotron.engine.overlay, threads: 1 } },
  };
}
