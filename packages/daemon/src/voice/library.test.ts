import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { existsSync } from 'node:fs';
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { VOICE_LIBRARY_BROKEN, VOICE_LIBRARY_MISSING, VOICE_NOT_INSTALLED_ACTION } from '@nakama/contracts/voice';
import { libraryModuleHref, readVoiceLibrary, runsFromSource, VOICE_LIBRARY_DEV_FLAG, voiceLibraryAllowed, voiceLibraryRoot, VoiceLibraryUnavailable } from './library.js';
import { readVoiceAssets } from './install/assets.js';
import { logger } from '../core/logger.js';

const roots: string[] = [];
/** These tests are a development run: from source, with the flag on. Each one names its own root in the temp folder. */
let flag: string | undefined;
beforeEach(() => { flag = process.env[VOICE_LIBRARY_DEV_FLAG]; process.env[VOICE_LIBRARY_DEV_FLAG] = '1'; });
afterEach(async () => {
  if (flag === undefined) delete process.env[VOICE_LIBRARY_DEV_FLAG]; else process.env[VOICE_LIBRARY_DEV_FLAG] = flag;
  vi.restoreAllMocks(); await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true })));
});
async function fixture(options: { ready?: boolean; schema?: number; noModel?: boolean; marker?: string } = {}) {
  const root = await mkdtemp(join(tmpdir(), 'codex-nakama-contract-')); roots.push(root);
  const contract = join(root, 'contract/v1');
  await mkdir(join(contract, 'workers'), { recursive: true });
  const manifest = { schema: 1, root, runtimes: [
    { id: 'pocket', python: join(root, 'venv-pocket-tts/python.exe'), guardianPython: join(root, 'base/python.exe') },
    { id: 'asr', python: join(root, 'venv/python.exe'), guardianPython: join(root, 'base/python.exe') },
  ], engines: [
    { id: 'pocket-tts', runtime: 'pocket', ready: true, model: { directory: options.noModel ? '' : join(root, 'weights/pocket'), revision: 'a'.repeat(40) } },
    { id: 'nemotron', runtime: 'asr', ready: true, model: { directory: join(root, 'asr/model') }, overlay: join(root, 'asr/overlay') },
  ], pocketVoices: [{ id: 'azelma', label: 'Azelma', reference: null },
    { id: 'voice_fixture', label: 'Custom', reference: join(root, 'voices/reference.wav') }] };
  // A marker file written at import time: its absence proves the module never ran.
  const code = `${options.marker ? `import { writeFileSync } from 'node:fs'; writeFileSync(${JSON.stringify(options.marker)}, 'imported');\n` : ''}export const VOICE_LIBRARY_SCHEMA=${options.schema ?? 1};
    export const POCKET_ENGLISH_VOICES=['azelma'];
    export function discoverVoiceLibrary(root) { const manifest=${JSON.stringify(manifest)}; if(root!==manifest.root) throw Error('wrong host root'); return manifest; }
    export function voiceLibraryReadiness(manifest, ids) { if(ids.join(',')!=='pocket-tts,nemotron') throw Error('wrong engines'); return ${JSON.stringify({ ready: options.ready !== false, reason: options.ready === false ? 'Nemotron review held' : null })}; }`;
  const files = [];
  for (const path of ['voice-library.mjs', 'workers/pocket.py', 'workers/guardian.py', 'workers/local_only.py', 'workers/worker_metrics.py', 'workers/asr-sherpa.py']) {
    const bytes = path === 'voice-library.mjs' ? code : '# fixture only';
    await writeFile(join(contract, path), bytes);
    files.push({ path, sha256: createHash('sha256').update(bytes).digest('hex') });
  }
  await writeFile(join(contract, 'manifest.json'), JSON.stringify({ schema: 1, sourceCommit: 'a'.repeat(40), files }));
  return { root, contract };
}

/** The reader's plain refusal, and the owner's diagnostic detail logged beside it (never on the error). */
async function refuses(root: string, plain: string, detail: string) {
  const warn = vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
  const error = await readVoiceLibrary(root).then(() => { throw new Error('read succeeded'); }, (e: Error) => e);
  expect(error.message).toBe(plain);
  expect(error.message).not.toMatch(/master|publish/i);
  expect(warn).toHaveBeenCalledWith(expect.objectContaining({ detail: expect.stringContaining(detail) }), expect.any(String));
}

describe('published Voice Library consumer', () => {
  it('imports a verified external contract and preserves native/profile identities and host paths', async () => {
    const { root, contract } = await fixture();
    const assets = await readVoiceLibrary(root);
    expect(assets.voices.map(v => v.id)).toEqual(['azelma', 'voice_fixture']);
    expect(assets.workers).toBe(join(contract, 'workers'));
    expect(assets.pocket.config.englishVoices).toEqual(['azelma']);
    expect(assets.nemotron.config.overlay).toBe(join(root, 'asr/overlay'));
    expect(assets.sourceCommit).toBe('a'.repeat(40));
  });
  it('names an unpublished library instead of importing a repo-local fallback', async () => {
    const root = await mkdtemp(join(tmpdir(), 'codex-nakama-contract-')); roots.push(root);
    await refuses(root, VOICE_LIBRARY_MISSING, 'The voice engine is not installed; use Install voice engine');
  });
  it('rejects relative host roots', async () => {
    await refuses('relative', VOICE_LIBRARY_MISSING, 'absolute host path');
  });
  it('refuses changed executable bytes before discovery can run', async () => {
    const { root, contract } = await fixture();
    await writeFile(join(contract, 'voice-library.mjs'), "throw Error('UNVERIFIED CODE EXECUTED');");
    await refuses(root, VOICE_LIBRARY_BROKEN, 'voice-library.mjs fails its check');
  });
  it('refuses changed worker bytes too', async () => {
    const { root, contract } = await fixture();
    await writeFile(join(contract, 'workers/guardian.py'), '# changed');
    await refuses(root, VOICE_LIBRARY_BROKEN, 'workers/guardian.py fails its check');
  });
  it.each(['../../outside.py', 'workers/pocket.py'])('rejects path traversal or duplicate receipt entries: %s', async path => {
    const { root, contract } = await fixture();
    const receipt = JSON.parse(await readFile(join(contract, 'manifest.json'), 'utf8'));
    receipt.files.push({ path, sha256: 'b'.repeat(64) });
    await writeFile(join(contract, 'manifest.json'), JSON.stringify(receipt));
    await refuses(root, VOICE_LIBRARY_BROKEN, 'an invalid file list');
  });
  it('surfaces readiness reasons without selecting a different engine', async () => {
    const { root } = await fixture({ ready: false });
    await refuses(root, VOICE_LIBRARY_BROKEN, 'Nemotron review held');
  });
  it('requires the supported discovery schema', async () => {
    const { root } = await fixture({ schema: 2 });
    await refuses(root, VOICE_LIBRARY_BROKEN, 'a version Nakama cannot read');
  });
  it('an invalid publication manifest reads as a broken library, in plain words', async () => {
    const { root, contract } = await fixture();
    await writeFile(join(contract, 'manifest.json'), JSON.stringify({ schema: 2, sourceCommit: 'a'.repeat(40), files: [] }));
    await refuses(root, VOICE_LIBRARY_BROKEN, 'an invalid manifest');
  });
  it('an incomplete publication reads as a broken library, in plain words', async () => {
    const { root, contract } = await fixture();
    const receipt = JSON.parse(await readFile(join(contract, 'manifest.json'), 'utf8'));
    receipt.files.pop();
    await writeFile(join(contract, 'manifest.json'), JSON.stringify(receipt));
    await refuses(root, VOICE_LIBRARY_BROKEN, 'files missing');
  });
  it('logs one cause once, however often the library is read', async () => {
    const root = await mkdtemp(join(tmpdir(), 'codex-nakama-contract-')); roots.push(root);
    const warn = vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
    for (let i = 0; i < 3; i++) await expect(readVoiceLibrary(root)).rejects.toThrow(VOICE_LIBRARY_MISSING);
    expect(warn).toHaveBeenCalledTimes(1);
  });
  it('uses the explicit root override ahead of legacy or local-app-data defaults', () => {
    const old = process.env.VOICE_LIBRARY_ROOT;
    try { process.env.VOICE_LIBRARY_ROOT = join(tmpdir(), 'explicit-voice'); expect(voiceLibraryRoot()).toBe(process.env.VOICE_LIBRARY_ROOT); }
    finally { if (old === undefined) delete process.env.VOICE_LIBRARY_ROOT; else process.env.VOICE_LIBRARY_ROOT = old; }
  });
});

describe('each library failure names its registry point (the Dev Suite`s library line)', () => {
  const pointOf = async (root: string) => {
    vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
    const error = await readVoiceLibrary(root).then(() => null, (e: unknown) => e);
    expect(error).toBeInstanceOf(VoiceLibraryUnavailable);
    return (error as VoiceLibraryUnavailable).point;
  };
  it('LIBRARY_NOT_PUBLISHED: a root with no contract is `not-published`', async () => {
    const root = await mkdtemp(join(tmpdir(), 'nk-dsv1-lib-')); roots.push(root);
    expect(await pointOf(root)).toBe('not-published');
  });
  it('LIBRARY_INTEGRITY: a file that no longer matches its hash is `integrity`', async () => {
    const { root, contract } = await fixture();
    await writeFile(join(contract, 'workers/pocket.py'), '# tampered');
    expect(await pointOf(root)).toBe('integrity');
  });
  it('LIBRARY_CONTRACT_VERSION: a discovery contract of another schema is `contract-version`', async () => {
    expect(await pointOf((await fixture({ schema: 2 })).root)).toBe('contract-version');
  });
  it('LIBRARY_ENGINES_NOT_READY: engines the library calls not ready are `engines-not-ready`', async () => {
    expect(await pointOf((await fixture({ ready: false })).root)).toBe('engines-not-ready');
  });
  it('LIBRARY_WORKER_METADATA: an engine with no model folder is `worker-metadata`', async () => {
    expect(await pointOf((await fixture({ noModel: true })).root)).toBe('worker-metadata');
  });
});

describe('the Voice Library is read only by a development run from source with the flag on', () => {
  /** A valid library in the temp folder whose module, if it is ever imported, writes `marker`. */
  async function planted() {
    const dir = await mkdtemp(join(tmpdir(), 'nk-planted-')); roots.push(dir);
    const marker = join(dir, 'imported.txt');
    const { root } = await fixture({ marker });
    return { root, marker };
  }
  const shipped = { fromSource: false, env: { [VOICE_LIBRARY_DEV_FLAG]: '1' } };
  it('a built daemon is not a run from source: compiled `.js` is shipped, `.ts` is source', () => {
    expect(runsFromSource('file:///C:/Program%20Files/Nakama/daemon/packages/daemon/dist/voice/library.js')).toBe(false);
    expect(runsFromSource('file:///C:/src/packages/daemon/src/voice/library.ts')).toBe(true);
    expect(runsFromSource()).toBe(true);
  });
  it('the flag alone does not open it: a shipped build with the flag set never reads the library', () => {
    expect(voiceLibraryAllowed(shipped)).toBe(false);
    expect(voiceLibraryAllowed({ fromSource: true, env: {} })).toBe(false);
    expect(voiceLibraryAllowed({ fromSource: true, env: { [VOICE_LIBRARY_DEV_FLAG]: '1' } })).toBe(true);
  });
  it('shipped: a planted, valid library is never imported, even with the flag set, and reads as not installed', async () => {
    const { root, marker } = await planted();
    vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
    const error = await readVoiceLibrary(root, shipped).then(() => null, (e: unknown) => e);
    expect(error).toBeInstanceOf(VoiceLibraryUnavailable);
    expect((error as VoiceLibraryUnavailable).reason).toBe('missing');
    expect(existsSync(marker)).toBe(false);
  });
  it('shipped: the routed voice assets, with no install of its own, never import a planted library', async () => {
    const { root, marker } = await planted();
    const own = await mkdtemp(join(tmpdir(), 'nk-own-empty-')); roots.push(own);
    vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
    await expect(readVoiceAssets({ root: own, library: () => readVoiceLibrary(root, shipped) })).rejects.toBeInstanceOf(VoiceLibraryUnavailable);
    expect(existsSync(marker)).toBe(false);
  });
  it('from source without the flag: a planted library is never imported', async () => {
    const { root, marker } = await planted();
    delete process.env[VOICE_LIBRARY_DEV_FLAG];
    vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
    await expect(readVoiceLibrary(root)).rejects.toThrow(VOICE_LIBRARY_MISSING);
    expect(existsSync(marker)).toBe(false);
  });
  /** The detail the closed gate logs beside the plain refusal. */
  async function closedDetail(gate: Parameters<typeof readVoiceLibrary>[1]): Promise<string> {
    const { root } = await planted();
    const warn = vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
    await expect(readVoiceLibrary(root, gate)).rejects.toThrow(VOICE_LIBRARY_MISSING);
    const logged = warn.mock.calls.map(([fields]) => (fields as { root?: string; detail?: string }))
      .find(fields => fields.root === root);
    return logged?.detail ?? '';
  }
  it('shipped: the logged detail reads as Nakama\'s own voice install being absent and names no flag', async () => {
    const detail = await closedDetail(shipped);
    expect(detail).toBe(`Nakama's own voice install is not there; use ${VOICE_NOT_INSTALLED_ACTION}`);
    expect(detail).not.toContain(VOICE_LIBRARY_DEV_FLAG);
  });
  it('from source without the flag: the logged detail names the flag that opens the library', async () => {
    const detail = await closedDetail({ fromSource: true, env: {} });
    expect(detail).toBe(`The Voice Library is read only by a development run from source with ${VOICE_LIBRARY_DEV_FLAG}=1; use ${VOICE_NOT_INSTALLED_ACTION}`);
  });
  it('a development run with the flag on still loads the library', async () => {
    const { root, marker } = await planted();
    const assets = await readVoiceLibrary(root);
    expect(assets.voices.map(v => v.id)).toEqual(['azelma', 'voice_fixture']);
    expect(existsSync(marker)).toBe(true);
  });
});

describe.runIf(process.platform === 'win32')('the module URL of a library on a short (8.3) Windows path', () => {
  it('keeps `~` as it is, so every module loader finds the file', () => {
    const href = libraryModuleHref('C:\\Users\\RUNNER~1\\AppData\\Local\\Temp\\lib\\contract\\v1\\voice-library.mjs', 'a'.repeat(64));
    expect(href).toBe(`file:///C:/Users/RUNNER~1/AppData/Local/Temp/lib/contract/v1/voice-library.mjs?sha256=${'a'.repeat(64)}`);
  });
  it('still escapes a literal percent sign, so `%7E` in a folder name is not read as `~`', () => {
    expect(libraryModuleHref('C:\\a%7Eb\\voice-library.mjs', 'b'.repeat(64))).toContain('/a%257Eb/');
  });
});
