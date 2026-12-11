import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { VOICE_LIBRARY_BROKEN, VOICE_LIBRARY_MISSING } from '@nakama/contracts/voice';
import { readVoiceLibrary, voiceLibraryRoot, VoiceLibraryUnavailable } from './library.js';
import { logger } from '../core/logger.js';

const roots: string[] = [];
afterEach(async () => { vi.restoreAllMocks(); await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true }))); });
async function fixture(options: { ready?: boolean; schema?: number; noModel?: boolean } = {}) {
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
  const code = `export const VOICE_LIBRARY_SCHEMA=${options.schema ?? 1};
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
