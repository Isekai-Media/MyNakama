import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Fetcher } from './download.js';

// A small fixed list in place of the real 1.2 GB one: one row per step, same shape.
const files = vi.hoisted(() => {
  const row = (step: string, to: string, text: string) => ({ step, to, text, url: `https://huggingface.co/x/resolve/${'0'.repeat(40)}/${to}` });
  return [
    { ...row('runtime', 'downloads/python-3.13.15-embed-amd64.zip', 'zip'), url: 'https://www.python.org/ftp/python/3.13.15/python-3.13.15-embed-amd64.zip' },
    { ...row('packages', 'downloads/torch.whl', 'wheel'), url: 'https://download-r2.pytorch.org/whl/cpu/torch.whl' },
    row('speech', 'pocket/languages/english/model.safetensors', 'model'),
    row('speech', 'pocket/languages/english/tokenizer.json', 'tok'),
    row('voices', 'pocket/languages/english/embeddings/azelma.safetensors', 'azelma'),
    row('hearing', 'nemotron/tokens.txt', 'tokens'),
  ];
});
vi.mock('./manifest.js', async () => {
  const { createHash: hash } = await import('node:crypto');
  return {
    VOICE_MANIFEST_ID: 'test-list', POCKET_REVISION: 'r', PYTHON_ZIP: 'downloads/python-3.13.15-embed-amd64.zip',
    PUBLISHER_HOSTS: ['www.python.org', 'download-r2.pytorch.org', 'files.pythonhosted.org', 'huggingface.co'],
    VOICE_FILES: files.map(file => ({ step: file.step, url: file.url, to: file.to, bytes: Buffer.byteLength(file.text), sha256: hash('sha256').update(file.text).digest('hex') })),
  };
});
const { VoiceInstaller, INSTALL_FAILED } = await import('./installer.js');
const { readVoiceAssets, readOwnVoice, VoiceLibraryUnavailable } = await import('./assets.js');
const { logger } = await import('../../core/logger.js');

const content = (url: string) => files.find(file => file.url === url)!.text;
const fetcher: Fetcher = async (url, init) => {
  const text = content(url), from = init.headers.Range ? Number(/bytes=(\d+)-/.exec(init.headers.Range)![1]) : 0;
  return new Response(text.slice(from), { status: from ? 206 : 200 });
};
/** Stands in for Windows tar (lays out an embeddable Python) and for the downloaded Python (unpack, import check). */
const runner = vi.fn(async (file: string, args: string[]) => {
  if (file.endsWith('tar.exe')) {
    const dir = args[args.indexOf('-C') + 1]!;
    await writeFile(join(dir, 'python.exe'), 'exe');
    await writeFile(join(dir, 'python313._pth'), 'python313.zip\r\n.\r\n\r\n# Uncomment to run site.main() automatically\r\n#import site\r\n');
    return '';
  }
  if (args.some(arg => arg.endsWith('unpack.py'))) return 'unpacked torch.whl 3\n';
  return '2.15.0+cpu 2.5.4 True\n';
});

let root: string;
let lines: string[];
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'nakama-voice-'));
  runner.mockClear();
  lines = [];
  for (const level of ['info', 'warn'] as const) vi.spyOn(logger, level).mockImplementation(((_obj: object, msg: string) => { lines.push(msg); }) as never);
});
afterEach(async () => { vi.restoreAllMocks(); await rm(root, { recursive: true, force: true }); });

describe('VoiceInstaller', () => {
  it('installs every row into its own folder, step by step, logging each step, and leaves no downloads behind', async () => {
    const installer = new VoiceInstaller({ root, runtime: '/rt', fetcher, runner });
    const before = await installer.snapshot();
    expect(before).toMatchObject({ installed: false, source: 'none', state: 'idle', bytesDone: 0 });
    await installer.start();
    const after = await installer.snapshot();
    expect(after).toMatchObject({ installed: true, source: 'nakama', state: 'done' });
    expect(after.bytesDone).toBe(after.bytesTotal);
    expect(await readFile(join(root, 'pocket/languages/english/embeddings/azelma.safetensors'), 'utf8')).toBe('azelma');
    expect(await readFile(join(root, 'python', 'python313._pth'), 'utf8')).toBe('python313.zip\r\n.\r\nLib\\site-packages\r\n');
    await expect(stat(join(root, 'downloads'))).rejects.toMatchObject({ code: 'ENOENT' });
    expect(JSON.parse(await readFile(join(root, 'install.json'), 'utf8'))).toMatchObject({ schema: 1, manifest: 'test-list' });
    expect(lines.filter(line => line.endsWith(': done'))).toHaveLength(6);
    expect(lines).toContain('voice install: installed; Nakama now speaks and listens from its own folder');
  });
  it('a failure is a plain sentence, keeps what was fetched, and the retry resumes without fetching it again', async () => {
    let fail = true;
    const calls: string[] = [];
    const flaky: Fetcher = async (url, init) => {
      calls.push(url);
      if (fail && url.endsWith('tokens.txt')) throw new Error('ECONNRESET');
      return fetcher(url, init);
    };
    const installer = new VoiceInstaller({ root, runtime: '/rt', fetcher: flaky, runner });
    await installer.start();
    const failed = await installer.snapshot();
    expect(failed).toMatchObject({ installed: false, state: 'failed', step: 'hearing', error: INSTALL_FAILED.network });
    expect(lines).toContain('voice install: failed; text mode stays');
    fail = false; calls.length = 0;
    await installer.start();
    expect(await installer.snapshot()).toMatchObject({ installed: true, state: 'done' });
    expect(calls).toEqual([files.at(-1)!.url]); // only the file that never arrived
  });
  it('joins a running install instead of starting a second one', async () => {
    const installer = new VoiceInstaller({ root, runtime: '/rt', fetcher, runner });
    const a = installer.start(), b = installer.start();
    expect(a).toBe(b);
    await a;
  });
  it('a checksum mismatch throws the file away and says so plainly', async () => {
    const bad: Fetcher = async (url, init) => url.endsWith('azelma.safetensors') ? new Response('azelmX', { status: 200 }) : fetcher(url, init);
    const installer = new VoiceInstaller({ root, runtime: '/rt', fetcher: bad, runner });
    await installer.start();
    expect(await installer.snapshot()).toMatchObject({ state: 'failed', error: INSTALL_FAILED.checksum });
    await expect(stat(join(root, 'pocket/languages/english/embeddings/azelma.safetensors.part'))).rejects.toMatchObject({ code: 'ENOENT' });
  });
  it('a redirect to a non-https address fails as a plain network sentence, never asked, and text mode stays', async () => {
    const asked: string[] = [];
    const downgrade: Fetcher = async (url, init) => {
      asked.push(url);
      return url.endsWith('model.safetensors') ? new Response(null, { status: 302, headers: { location: 'http://cdn.example/model' } }) : fetcher(url, init);
    };
    const installer = new VoiceInstaller({ root, runtime: '/rt', fetcher: downgrade, runner });
    await installer.start();
    expect(await installer.snapshot()).toMatchObject({ installed: false, state: 'failed', step: 'speech', error: INSTALL_FAILED.network });
    expect(asked.some(url => url.startsWith('http:'))).toBe(false);
    expect(lines).toContain('voice install: failed; text mode stays');
  });
  it('while its own folder is empty, reports the library as the source when the library answers', async () => {
    const installer = new VoiceInstaller({ root, fetcher, runner, libraryUsable: async () => true });
    expect(await installer.snapshot()).toMatchObject({ installed: true, source: 'library', state: 'idle' });
  });
});

describe('the voice assets resolver (own folder installed = used EXCLUSIVELY)', () => {
  async function install(): Promise<void> { await new VoiceInstaller({ root, runtime: '/rt', fetcher, runner }).start(); }
  it('own folder installed + library present: the library is never read', async () => {
    await install();
    const library = vi.fn(async () => { throw new Error('the library must not be read'); });
    const assets = await readVoiceAssets({ root, runtime: '/rt', library });
    expect(library).not.toHaveBeenCalled();
    expect(assets.pocket.python).toBe(join(root, 'python', 'python.exe'));
    expect(assets.workers).toBe('/rt');
    expect(assets.voices.every(voice => voice.reference === null)).toBe(true);
    expect(assets.voices.map(voice => voice.id)).not.toContain('cosette');
    expect((assets.pocket.config as { files: unknown[] }).files).toHaveLength(3);
  });
  it('own folder installed but broken: still never the library, a plain fault instead', async () => {
    await install();
    await rm(join(root, 'nemotron', 'tokens.txt'));
    const library = vi.fn();
    await expect(readVoiceAssets({ root, runtime: '/rt', library })).rejects.toThrow();
    expect(library).not.toHaveBeenCalled();
  });
  it('own folder empty: falls back to the library', async () => {
    const published = { root: 'lib' } as never;
    const library = vi.fn(async () => published);
    expect(await readVoiceAssets({ root, library })).toBe(published);
    expect(library).toHaveBeenCalledTimes(1);
  });
  it('a receipt from another list is not an install, and the log says why', async () => {
    const warn = vi.mocked(logger.warn);
    await mkdir(dirname(join(root, 'install.json')), { recursive: true });
    await writeFile(join(root, 'install.json'), JSON.stringify({ schema: 1, manifest: 'older', completedAt: 'x' }));
    await expect(readOwnVoice(root, '/rt')).rejects.toBeInstanceOf(VoiceLibraryUnavailable);
    expect(warn.mock.calls.some(([obj]) => /another list/.test((obj as { detail?: string }).detail ?? ''))).toBe(true);
  });
});
