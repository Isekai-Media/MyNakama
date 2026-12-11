/**
 * The native conversation terminal starts from the routed voice assets: Nakama's own voice install, with no Voice
 * Library on the machine. Only the process launch is a double; it records what would be started.
 */
import { EventEmitter } from 'node:events';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { PassThrough } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** A small pinned list in place of the real one, same shape. */
const files = vi.hoisted(() => [
  { step: 'runtime', to: 'downloads/python-embed.zip', text: 'zip' },
  { step: 'speech', to: 'pocket/languages/english/model.safetensors', text: 'model' },
  { step: 'voices', to: 'pocket/languages/english/embeddings/azelma.safetensors', text: 'azelma' },
  { step: 'hearing', to: 'nemotron/tokens.txt', text: 'tokens' },
]);
vi.mock('../../../voice/install/manifest.js', () => ({
  VOICE_MANIFEST_ID: 'test-list', POCKET_REVISION: 'r', PYTHON_ZIP: 'downloads/python-embed.zip', PUBLISHER_HOSTS: [],
  VOICE_FILES: files.map(file => ({ step: file.step, url: `https://example.invalid/${file.to}`, to: file.to, bytes: Buffer.byteLength(file.text), sha256: '0'.repeat(64) })),
}));
const launches = vi.hoisted(() => [] as Array<{ command: string; args: string[] }>);
vi.mock('node:child_process', async (original) => ({
  ...(await original<typeof import('node:child_process')>()),
  spawn: (command: string, args: string[]) => {
    launches.push({ command, args });
    const child = Object.assign(new EventEmitter(), {
      stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(), pid: 1,
      kill: () => { setImmediate(() => child.emit('close')); return true; },
    });
    return child;
  },
}));

// The built worker's branch: the test runner has no `import.meta.resolve`, which only the from-source branch uses.
vi.mock('node:fs', async (original) => {
  const fs = await original<typeof import('node:fs')>();
  return { ...fs, existsSync: (path: Parameters<typeof fs.existsSync>[0]) => String(path).endsWith('/terminalWorker.js') || fs.existsSync(path) };
});

const { NativeConversationTerminal } = await import('./terminal.js');
const { voiceRuntimeDir } = await import('../../../voice/install/assets.js');
const { VoiceLibraryUnavailable } = await import('../../../voice/library.js');
const { logger } = await import('../../../core/logger.js');

const ENV = ['NAKAMA_VOICE_DIR', 'VOICE_LIBRARY_ROOT', 'VOICEGEN_HOME', 'NAKAMA_DEV_VOICE_LIBRARY'] as const;
let scratch: string;
let saved: Partial<Record<(typeof ENV)[number], string>>;
let terminal: InstanceType<typeof NativeConversationTerminal> | undefined;
beforeEach(async () => {
  scratch = await mkdtemp(join(tmpdir(), 'nakama-terminal-'));
  saved = Object.fromEntries(ENV.map(name => [name, process.env[name]]));
  launches.length = 0;
  vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
});
afterEach(async () => {
  await terminal?.close(); terminal = undefined;
  for (const name of ENV) { if (saved[name] === undefined) delete process.env[name]; else process.env[name] = saved[name]; }
  vi.restoreAllMocks();
  await rm(scratch, { recursive: true, force: true });
});

/** Nakama's own finished voice install in the scratch folder: its receipt, its Python and every pinned file. */
async function ownInstall(): Promise<string> {
  const root = join(scratch, 'voice');
  await mkdir(join(root, 'python'), { recursive: true });
  await writeFile(join(root, 'python', 'python.exe'), 'exe');
  for (const file of files.filter(file => !file.to.startsWith('downloads/'))) {
    await mkdir(dirname(join(root, file.to)), { recursive: true });
    await writeFile(join(root, file.to), file.text);
  }
  await writeFile(join(root, 'install.json'), JSON.stringify({ schema: 1, manifest: 'test-list', completedAt: new Date(0).toISOString() }));
  return root;
}

describe.runIf(process.platform === 'win32')('a native conversation on a PC with no Voice Library', () => {
  it('starts from Nakama\'s own voice install: its Python runs the shipped guardian, and no VoiceLibraryUnavailable', async () => {
    const own = await ownInstall();
    process.env.NAKAMA_VOICE_DIR = own;
    process.env.VOICE_LIBRARY_ROOT = join(scratch, 'no-voice-library');
    delete process.env.VOICEGEN_HOME;
    delete process.env.NAKAMA_DEV_VOICE_LIBRARY;
    terminal = new NativeConversationTerminal();
    const started = await terminal.start({ command: 'codex', args: [], cwd: scratch, env: {} }).then(() => null, (e: unknown) => e);
    expect(started).not.toBeInstanceOf(VoiceLibraryUnavailable);
    expect(started).toBeNull();
    expect(launches).toHaveLength(1);
    expect(launches[0]!.command).toBe(join(own, 'python', 'python.exe'));
    expect(launches[0]!.args.slice(0, 4)).toEqual(['-I', '-B', '-u', join(voiceRuntimeDir(), 'guardian.py')]);
  });
});
