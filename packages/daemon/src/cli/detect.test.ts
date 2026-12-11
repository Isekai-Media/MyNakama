import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { join } from 'node:path';

const fake = vi.hoisted(() => ({ which: vi.fn(), access: vi.fn(), realpath: vi.fn(), readdir: vi.fn(), exec: vi.fn() }));
vi.mock('which', () => ({ default: fake.which }));
vi.mock('node:fs/promises', () => ({ access: fake.access, realpath: fake.realpath, readdir: fake.readdir }));
vi.mock('node:child_process', () => ({ execFile: fake.exec }));
import { detectCli } from './detect.js';

/** A home of fixtures: the Codex finder's publisher places are read from the environment, never this PC's own. */
const HOME = join(process.cwd(), 'fixture-home');
const CODEX_HOME = join(HOME, '.codex');
const LOCALAPPDATA = join(HOME, 'AppData', 'Local');
/** The publisher's places the Codex finder looks in (providers/codex/installs.ts, since 7a32780d), in its order. */
const codexPlaces = (): string[] => {
  const exe = process.platform === 'win32' ? 'codex.exe' : 'codex';
  const visible = process.platform === 'win32' ? join(LOCALAPPDATA, 'Programs', 'OpenAI', 'Codex', 'bin') : join(HOME, '.local', 'bin');
  return [join(visible, exe), join(CODEX_HOME, 'packages', 'standalone', 'current', 'bin', exe)];
};

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('PATH', join(process.cwd(), 'fixture-path'));
  vi.stubEnv('USERPROFILE', HOME); vi.stubEnv('HOME', HOME);
  vi.stubEnv('LOCALAPPDATA', LOCALAPPDATA); vi.stubEnv('CODEX_HOME', CODEX_HOME); vi.stubEnv('CODEX_INSTALL_DIR', '');
  fake.which.mockResolvedValue(null);
  fake.access.mockRejectedValue(new Error('ENOENT'));
  fake.realpath.mockImplementation(async path => path);
  fake.readdir.mockResolvedValue([]);
  fake.exec.mockImplementation((_command, _args, _options, callback) => callback(null, 'codex-cli 0.175.0\n', ''));
});
afterEach(() => {
  // Installation detection never launches a CLI. The one run is the Codex finder asking a Codex copy its version.
  for (const [path, args] of fake.exec.mock.calls) {
    expect(path).toMatch(/codex(\.exe)?$/i);
    expect(args).toEqual(['--version']);
  }
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe('detectCli with real provider selection and resolvers', () => {
  it.each(['claude', 'codex', 'grok', 'gemini', 'custom-cli'])('finds %s independently of version support', async command => {
    const path = join(process.cwd(), 'Program Files', `${command}.exe`);
    fake.which.mockResolvedValue(path);
    expect(await detectCli(` ${command} `)).toEqual({ command, available: true, path });
    expect(fake.which).toHaveBeenCalledTimes(1);
    expect(fake.which).toHaveBeenCalledWith(join(process.cwd(), 'fixture-path', command), { nothrow: true });
    // Codex is the newest copy that starts, so the one found is asked its version; no other CLI is run.
    if (command === 'codex') expect(fake.exec.mock.calls.map(([p, args]) => [p, args])).toEqual([[path, ['--version']]]);
    else expect(fake.exec).not.toHaveBeenCalled();
  });

  it.each(['claude', 'codex', 'grok', 'gemini', 'custom-cli'])('reports absent %s after real fallback lookup', async command => {
    expect(await detectCli(command)).toEqual({ command, available: false, path: null });
    expect(fake.which).toHaveBeenCalledTimes(1);
    // Codex alone also looks in the publisher's places, and only those the environment names.
    if (command === 'codex') expect(fake.access.mock.calls.map(([p]) => p)).toEqual(codexPlaces());
    else expect(fake.access).not.toHaveBeenCalled();
    expect(fake.exec).not.toHaveBeenCalled();
  });

  it.each(['claude', 'codex', 'grok', 'gemini', 'custom-cli'])('contains lookup errors for %s', async command => {
    fake.which.mockRejectedValue(new Error('permission denied'));
    expect(await detectCli(command)).toEqual({ command, available: false, path: null });
  });

  it.each(['', ' \t\n '])('short-circuits empty input %j', async command => {
    expect(await detectCli(command)).toEqual({ command: '', available: false, path: null });
    expect(fake.which).not.toHaveBeenCalled();
    expect(fake.access).not.toHaveBeenCalled();
  });

  it('reports a Claude shim as installed without wrapping or executing it', async () => {
    const path = 'C:\\Program Files\\CLI\\claude.cmd';
    fake.which.mockResolvedValue(path);
    expect(await detectCli('claude')).toEqual({ command: 'claude', available: true, path });
  });

  it.each(['codex', 'grok'])('finds the native %s sibling instead of returning its shell shim', async command => {
    vi.spyOn(process, 'platform', 'get').mockReturnValue('win32');
    const root = join(process.cwd(), 'Program Files', 'CLI');
    const path = join(root, `${command}.exe`);
    fake.which.mockResolvedValue(join(root, `${command}.cmd`));
    fake.access.mockImplementation(async candidate => { if (candidate !== path) throw new Error('ENOENT'); });
    expect(await detectCli(command)).toEqual({ command, available: true, path });
  });

  it.each(['codex', 'grok'])('reports %s unavailable when only a shell shim exists', async command => {
    fake.which.mockResolvedValue(join(process.cwd(), `${command}.cmd`));
    expect(await detectCli(command)).toEqual({ command, available: false, path: null });
  });

  it('keeps outside command text as a single lookup, never shell syntax', async () => {
    const command = 'claude & echo outside';
    expect(await detectCli(command)).toEqual({ command, available: false, path: null });
    expect(fake.which).toHaveBeenCalledTimes(1);
    expect(fake.which).toHaveBeenCalledWith(join(process.cwd(), 'fixture-path', command), { nothrow: true });
  });
});
