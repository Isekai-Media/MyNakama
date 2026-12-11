import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { dirname, join } from 'node:path';

const fake = vi.hoisted(() => ({ which: vi.fn(), access: vi.fn(), realpath: vi.fn(), readdir: vi.fn(), exec: vi.fn() }));
vi.mock('which', () => ({ default: fake.which }));
vi.mock('node:fs/promises', () => ({ access: fake.access, realpath: fake.realpath, readdir: fake.readdir }));
vi.mock('node:child_process', () => ({ execFile: fake.exec }));
import { resolveSpawn } from './resolve.js';
import { readCliVersion } from './version.js';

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
  fake.exec.mockImplementation((_command, _args, _options, callback) => callback(null, 'fixture 1.2.3\n', ''));
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

describe('resolveSpawn with real provider selection and resolvers', () => {
  it.each(['claude', 'codex', 'grok', 'gemini', 'custom-cli'])('resolves %s to a native executable, preserving argv', async command => {
    const path = join(process.cwd(), 'Program Files', `${command}.exe`);
    fake.which.mockResolvedValue(path);
    const args = ['--version'];
    expect(await resolveSpawn(`  ${command}  `, args)).toEqual({ command: path, args, requested: command });
    expect(fake.which).toHaveBeenCalledTimes(1);
    expect(fake.which).toHaveBeenCalledWith(join(process.cwd(), 'fixture-path', command), { nothrow: true });
    // Codex alone is the newest copy that starts: it also looks in the publisher's places the environment names,
    // and asks the copy it found for its version. No other CLI is looked for elsewhere or run.
    if (command === 'codex') {
      expect(fake.access.mock.calls.map(([p]) => p)).toEqual(codexPlaces());
      expect(fake.exec.mock.calls.map(([p, a]) => [p, a])).toEqual([[path, ['--version']]]);
    } else {
      expect(fake.access).not.toHaveBeenCalled();
      expect(fake.exec).not.toHaveBeenCalled();
    }
  });

  it.each(['claude', 'codex', 'grok', 'gemini', 'custom-cli'])('refuses missing %s without falling back to the requested name', async command => {
    await expect(resolveSpawn(command, [])).rejects.toThrow('not found on PATH');
    expect(fake.which).toHaveBeenCalledTimes(1);
    if (command === 'codex') expect(fake.access.mock.calls.map(([p]) => p)).toEqual(codexPlaces());
    else expect(fake.access).not.toHaveBeenCalled();
    expect(fake.exec).not.toHaveBeenCalled();
  });

  it.each(['', ' \t\n '])('refuses an empty command before any lookup: %j', async command => {
    await expect(resolveSpawn(command, [])).rejects.toThrow('cli.command is empty');
    expect(fake.which).not.toHaveBeenCalled();
  });

  it('propagates a failed lookup without returning an executable', async () => {
    fake.which.mockRejectedValue(new Error('lookup failed'));
    await expect(resolveSpawn('claude', [])).rejects.toThrow('lookup failed');
  });

  it('keeps outside text in native argv separate from the resolved command', async () => {
    const path = join(process.cwd(), 'CLI Tools', 'codex.exe');
    fake.which.mockResolvedValue(path);
    const outside = 'viewer says: & echo outside; $(outside)\n--config hostile=true';
    const args = ['--', outside];
    expect(await resolveSpawn('codex', args)).toEqual({ command: path, args: ['--', outside], requested: 'codex' });
    expect(fake.which.mock.calls).toEqual([[join(process.cwd(), 'fixture-path', 'codex'), { nothrow: true }]]);
    expect(args).toEqual(['--', outside]);
  });

  it.each(['.cmd', '.BAT', '.CMD'])('wraps a Windows %s shim with ComSpec and separate arguments', async ext => {
    vi.spyOn(process, 'platform', 'get').mockReturnValue('win32');
    vi.stubEnv('ComSpec', 'C:\\Windows\\System32\\cmd.exe');
    const path = `C:\\Program Files\\CLI Tools\\claude${ext}`;
    fake.which.mockResolvedValue(path);
    const args = ['--version'];
    expect(await resolveSpawn('claude', args)).toEqual({ command: process.env.ComSpec, args: ['/c', path, '--version'], requested: 'claude' });
    expect(args).toEqual(['--version']);
  });

  it('uses the Windows command processor fallback when ComSpec is absent', async () => {
    vi.spyOn(process, 'platform', 'get').mockReturnValue('win32');
    vi.stubEnv('ComSpec', undefined);
    fake.which.mockResolvedValue('C:\\tools\\claude.cmd');
    expect(await resolveSpawn('claude', [])).toEqual({ command: 'C:\\Windows\\System32\\cmd.exe', args: ['/c', 'C:\\tools\\claude.cmd'], requested: 'claude' });
  });

  it('does not wrap a .cmd suffix on Unix', async () => {
    vi.spyOn(process, 'platform', 'get').mockReturnValue('linux');
    fake.which.mockResolvedValue('/tools/claude.cmd');
    expect(await resolveSpawn('claude', [])).toEqual({ command: '/tools/claude.cmd', args: [], requested: 'claude' });
  });

  it.each(['codex', 'grok'])('replaces a %s shell shim with its native sibling', async command => {
    vi.spyOn(process, 'platform', 'get').mockReturnValue('win32');
    const root = join(process.cwd(), 'Program Files', 'CLI');
    const native = join(root, `${command}.exe`);
    fake.which.mockResolvedValue(join(root, `${command}.cmd`));
    fake.access.mockImplementation(async path => { if (path !== native) throw new Error('ENOENT'); });
    expect(await resolveSpawn(command, ['--version'])).toEqual({ command: native, args: ['--version'], requested: command });
    expect(fake.access.mock.calls[0]).toEqual([native]);
  });

  it('never falls back from a broken Codex shim to the node executable directory', async () => {
    const root = join(process.cwd(), 'fixture-shim');
    const native = join(dirname(process.execPath), 'codex.exe');
    fake.which.mockResolvedValue(join(root, 'codex.cmd'));
    fake.access.mockImplementation(async path => { if (path !== native) throw new Error('ENOENT'); });
    const arch = process.arch === 'arm64' ? 'arm64' : 'x64';
    const triple = arch === 'arm64' ? 'aarch64-pc-windows-msvc' : 'x86_64-pc-windows-msvc';
    await expect(resolveSpawn('codex', [])).rejects.toThrow('not found on PATH');
    expect(fake.access.mock.calls.map(([path]) => path)).toEqual([
      join(root, 'codex.exe'),
      join(root, 'node_modules', '@openai', 'codex', 'node_modules', '@openai', `codex-win32-${arch}`, 'vendor', triple, 'bin', 'codex.exe'),
      join(root, 'node_modules', '@openai', `codex-win32-${arch}`, 'vendor', triple, 'bin', 'codex.exe'),
      join(root, 'node_modules', '@openai', 'codex', 'vendor', triple, 'bin', 'codex.exe'),
      join(root, 'node_modules', '@openai', 'codex', 'vendor', triple, 'codex', 'codex.exe'),
      // Then the publisher's places the environment names (the newest-Codex finder, 7a32780d); never node's folder.
      ...codexPlaces(),
    ]);
    expect(fake.access.mock.calls.map(([path]) => path)).not.toContain(native);
  });

  it.each(['claude & echo outside', 'codex; echo outside', '$(outside)', 'grok\n--version'])('never tokenizes outside text into a command: %j', async command => {
    await expect(resolveSpawn(command, [])).rejects.toThrow('not found on PATH');
    expect(fake.which).toHaveBeenCalledTimes(1);
    expect(fake.which).toHaveBeenCalledWith(join(process.cwd(), 'fixture-path', command), { nothrow: true });
    expect(fake.exec).not.toHaveBeenCalled();
  });
});

describe('version discovery through the real resolver (only execution is fake)', () => {
  it.each(['claude', 'codex', 'grok', 'gemini'])('probes only --version for %s', async command => {
    const path = join(process.cwd(), 'Program Files', `${command}.exe`);
    fake.which.mockResolvedValue(path);
    expect(await readCliVersion(command)).toBe('fixture 1.2.3');
    // Codex runs twice, both times --version on the same copy: the finder asks it while choosing the newest, then the read.
    expect(fake.exec).toHaveBeenCalledTimes(command === 'codex' ? 2 : 1);
    for (const call of fake.exec.mock.calls) expect(call).toEqual([path, ['--version'], {
      encoding: 'utf8', timeout: 5000, maxBuffer: 4096, windowsHide: true, shell: false,
    }, expect.any(Function)]);
  });

  it.each(['claude', 'codex', 'grok', 'gemini'])('does not spawn absent %s', async command => {
    expect(await readCliVersion(command)).toBeNull();
    expect(fake.exec).not.toHaveBeenCalled();
  });

  it('does not turn outside text appended to a command into version-probe arguments', async () => {
    const outside = 'claude --version & echo outside';
    expect(await readCliVersion(outside)).toBeNull();
    expect(fake.which.mock.calls).toEqual([[join(process.cwd(), 'fixture-path', outside), { nothrow: true }]]);
    expect(fake.exec).not.toHaveBeenCalled();
  });

  it.each(['claude', 'codex', 'grok', 'gemini'])('returns unknown for installed %s with no version', async command => {
    fake.which.mockResolvedValue(`/fixture/${command}.exe`);
    fake.exec.mockImplementation((_command, _args, _options, callback) => callback(null, '', ''));
    expect(await readCliVersion(command)).toBeNull();
    expect(fake.exec).toHaveBeenCalledTimes(1);
  });

  it.each(['claude', 'codex', 'grok', 'gemini'])('discards %s version output when its version flag errors', async command => {
    fake.which.mockResolvedValue(`/fixture/${command}.exe`);
    fake.exec.mockImplementation((_command, _args, _options, callback) => callback(new Error('exit 1'), 'fixture 1.2.3', 'unsupported flag'));
    expect(await readCliVersion(command)).toBeNull();
  });

  it('passes a Windows shim path with spaces to the fake spawn intact', async () => {
    vi.spyOn(process, 'platform', 'get').mockReturnValue('win32');
    vi.stubEnv('ComSpec', 'C:\\Windows\\System32\\cmd.exe');
    fake.which.mockResolvedValue('C:\\Program Files\\CLI\\claude.cmd');
    expect(await readCliVersion('claude')).toBe('fixture 1.2.3');
    expect(fake.exec).toHaveBeenCalledTimes(1);
    expect(fake.exec).toHaveBeenCalledWith(process.env.ComSpec, ['/c', 'C:\\Program Files\\CLI\\claude.cmd', '--version'], expect.objectContaining({ shell: false }), expect.any(Function));
  });
});
