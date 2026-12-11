import { readFile, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NAKAMA_VOICES } from '@nakama/contracts/voice';
import { readVoiceLibrary, VoiceLibraryUnavailable, voiceLibraryFault, type PublishedVoiceLibrary } from '../library.js';
import { POCKET_REVISION, VOICE_FILES, VOICE_MANIFEST_ID } from './manifest.js';

/**
 * Nakama's own voice folder: `<data folder>/voice` (the data folder is `NAKAMA_DATA_DIR`, else `~/.nakama`, the same
 * rule the daemon's settings use). `NAKAMA_VOICE_DIR` names another folder outright (a scratch proof).
 */
export function voiceInstallRoot(env: NodeJS.ProcessEnv = process.env): string {
  if (env.NAKAMA_VOICE_DIR) return resolve(env.NAKAMA_VOICE_DIR);
  return join(env.NAKAMA_DATA_DIR ? resolve(env.NAKAMA_DATA_DIR) : join(homedir(), '.nakama'), 'voice');
}
/** The worker scripts Nakama ships (`packages/daemon/voice-runtime`), beside `src` in development and `dist` when built. */
export function voiceRuntimeDir(env: NodeJS.ProcessEnv = process.env): string {
  return env.NAKAMA_VOICE_RUNTIME ? resolve(env.NAKAMA_VOICE_RUNTIME) : resolve(dirname(fileURLToPath(import.meta.url)), '../../../voice-runtime');
}
const RECEIPT_FILE = 'install.json';
export interface InstallReceipt { schema: 1; manifest: string; completedAt: string }
export const installPaths = (root: string) => ({
  python: join(root, 'python', 'python.exe'),
  site: join(root, 'python', 'Lib', 'site-packages'),
  pocket: join(root, 'pocket'),
  nemotron: join(root, 'nemotron'),
  receipt: join(root, RECEIPT_FILE),
});

/** The receipt of a finished install, or null when the folder holds none (an empty folder, or an install not finished). */
export async function readReceipt(root: string): Promise<InstallReceipt | 'invalid' | null> {
  let raw: string;
  try { raw = await readFile(installPaths(root).receipt, 'utf8'); } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    return 'invalid';
  }
  try {
    const parsed = JSON.parse(raw) as Partial<InstallReceipt>;
    return parsed.schema === 1 && typeof parsed.manifest === 'string' && typeof parsed.completedAt === 'string' ? parsed as InstallReceipt : 'invalid';
  } catch { return 'invalid'; }
}

const POCKET_PREFIX = 'pocket/';
/** The Pocket worker's pins: every speech and voice row, named relative to the Pocket folder. */
const pocketPins = () => VOICE_FILES.filter(file => file.to.startsWith(POCKET_PREFIX))
  .map(file => ({ name: file.to.slice(POCKET_PREFIX.length), bytes: file.bytes, sha256: file.sha256 }));

/**
 * Nakama's own install as the assets the voice service runs: its embedded Python, the shipped worker scripts, the open
 * Pocket weights with the 19 clean voices (no reference clip, so no custom voice), and Nemotron. Every pinned model
 * file must be there at its pinned size; the workers check each sha256 again when they load.
 */
export async function readOwnVoice(root = voiceInstallRoot(), runtime = voiceRuntimeDir()): Promise<PublishedVoiceLibrary> {
  const receipt = await readReceipt(root);
  if (receipt === null || receipt === 'invalid' || receipt.manifest !== VOICE_MANIFEST_ID) {
    throw voiceLibraryFault(new Error(`Nakama's voice install is ${receipt === null ? 'missing its receipt' : 'from another list'}; install it again`), root);
  }
  const paths = installPaths(root);
  try {
    await stat(paths.python);
    for (const file of VOICE_FILES) {
      if (file.to.startsWith('downloads/')) continue;
      if ((await stat(join(root, file.to))).size !== file.bytes) throw new Error(`${file.to} is not its pinned size`);
    }
  } catch (error) {
    throw voiceLibraryFault(new Error(`Nakama's voice install is incomplete: ${error instanceof Error ? error.message : String(error)}; install it again`), root);
  }
  const python = { python: paths.python, guardianPython: paths.python };
  return {
    root, workers: runtime, sourceCommit: VOICE_MANIFEST_ID,
    voices: NAKAMA_VOICES.map(voice => ({ id: voice.id, label: voice.label, reference: null, license: voice.license, ...(voice.credit ? { credit: voice.credit } : {}) })),
    pocket: { ...python, config: { folder: paths.pocket, revision: POCKET_REVISION, voices: NAKAMA_VOICES.map(voice => voice.id), files: pocketPins() } },
    nemotron: { ...python, config: { folder: paths.nemotron, overlay: paths.site, threads: 1 } },
  };
}

/** Which source the service reads: Nakama's own folder once it holds an install (finished or not), else the library. */
async function ownFolderUsed(root = voiceInstallRoot()): Promise<boolean> {
  return (await readReceipt(root)) !== null;
}

/**
 * The voice assets every request reads (speech, hearing and the conversation terminal): Nakama's own folder first.
 * While it holds no install receipt, a development run from source may fall back to a Voice Library
 * (`voiceLibraryAllowed`); a built daemon never does, so there the answer is "not installed". Once the folder holds a
 * receipt, Nakama uses it alone and never reads the library again, even when its own install is broken.
 */
export async function readVoiceAssets(opts: { root?: string; runtime?: string; library?: () => Promise<PublishedVoiceLibrary> } = {}): Promise<PublishedVoiceLibrary> {
  const root = opts.root ?? voiceInstallRoot();
  if (await ownFolderUsed(root)) return readOwnVoice(root, opts.runtime);
  return (opts.library ?? readVoiceLibrary)();
}
export { VoiceLibraryUnavailable };
