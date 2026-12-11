import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { realpathSync } from 'node:fs';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { detectCli } from './detect.js';
import { resolveSpawn } from './resolve.js';
import { detectCompanionClis } from './companion.js';

const fake = vi.hoisted(() => ({ exec: vi.fn() }));
vi.mock('node:child_process', () => ({ execFile: fake.exec }));

// PATH/PATHEXT belong to which, so these Windows contract checks deliberately
// use real which on empty fixture files. Nothing in this suite executes them.
describe.skipIf(process.platform !== 'win32')('Windows PATH/PATHEXT delegation', () => {
  let root: string;
  let first: string;
  let second: string;
  beforeEach(async () => {
    root = realpathSync.native(await mkdtemp(join(tmpdir(), 'nakama-resolver-')));
    first = join(root, 'first tools');
    second = join(root, 'second tools');
    await mkdir(first);
    await mkdir(second);
    vi.stubEnv('PATH', `"${first}";${second}`);
    vi.stubEnv('PATHEXT', '.EXE;.CMD');
    vi.stubEnv('ComSpec', 'C:\\Windows\\System32\\cmd.exe');
    // Codex is also looked for in its publisher's folders: point every one into this temp root, never this PC's own.
    vi.stubEnv('HOME', join(root, 'home')); vi.stubEnv('USERPROFILE', join(root, 'home'));
    vi.stubEnv('LOCALAPPDATA', join(root, 'local')); vi.stubEnv('CODEX_HOME', ''); vi.stubEnv('CODEX_INSTALL_DIR', '');
    fake.exec.mockReset().mockImplementation((_command, _args, _options, callback) => callback(new Error('unexpected execution'), '', ''));
  });
  afterEach(async () => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    if (root) await rm(root, { recursive: true, force: true });
  });

  it('prefers the first PATH directory even when the second has a higher-priority extension', async () => {
    await writeFile(join(first, 'nakama-resolver-fixture.cmd'), '');
    await writeFile(join(second, 'nakama-resolver-fixture.exe'), '');
    expect(await detectCli('nakama-resolver-fixture')).toEqual({ command: 'nakama-resolver-fixture', available: true, path: join(first, 'nakama-resolver-fixture.CMD') });
    expect((await resolveSpawn('nakama-resolver-fixture', ['--version'])).args).toEqual(['/c', join(first, 'nakama-resolver-fixture.CMD'), '--version']);
  });

  it('never lets an unlisted current directory override PATH on Windows', async () => {
    const local = join(root, 'nakama-resolver-fixture.EXE');
    await writeFile(local, '');
    await writeFile(join(first, 'nakama-resolver-fixture.exe'), '');
    vi.spyOn(process, 'cwd').mockReturnValue(root);
    expect((await resolveSpawn('nakama-resolver-fixture', [])).command).toBe(join(first, 'nakama-resolver-fixture.EXE'));
  });

  it('continues to the next PATH directory when the first has no matching file', async () => {
    const path = join(second, 'nakama-resolver-fixture.EXE');
    await writeFile(path, '');
    expect((await detectCli('nakama-resolver-fixture')).path).toBe(path);
    expect((await resolveSpawn('nakama-resolver-fixture', [])).command).toBe(path);
  });

  it.each(['.EXE;.CMD', '.CMD;.EXE'])('honors PATHEXT order %s within a directory', async pathExt => {
    await writeFile(join(first, 'nakama-resolver-fixture.exe'), '');
    await writeFile(join(first, 'nakama-resolver-fixture.cmd'), '');
    vi.stubEnv('PATHEXT', pathExt);
    const selected = join(first, `nakama-resolver-fixture${pathExt.split(';')[0]}`);
    expect((await detectCli('nakama-resolver-fixture')).path).toBe(selected);
    const resolved = await resolveSpawn('nakama-resolver-fixture', []);
    expect(pathExt.startsWith('.EXE') ? resolved.command : resolved.args[1]).toBe(selected);
  });

  it('uses an explicit executable path with spaces instead of searching PATH', async () => {
    const path = join(second, 'nakama-resolver-fixture.exe');
    await writeFile(path, '');
    await writeFile(join(first, 'nakama-resolver-fixture.exe'), '');
    expect(await resolveSpawn(path, ['--version'])).toEqual({ command: path, args: ['--version'], requested: path });
  });

  it('runs the newest Codex: a later bundle with a higher version beats an older shim first on PATH', async () => {
    await writeFile(join(first, 'codex.cmd'), '');
    const triple = process.arch === 'arm64' ? 'aarch64-pc-windows-msvc' : 'x86_64-pc-windows-msvc';
    const arch = process.arch === 'arm64' ? 'arm64' : 'x64';
    const bin = join(first, 'node_modules', '@openai', `codex-win32-${arch}`, 'vendor', triple, 'bin');
    await mkdir(bin, { recursive: true });
    const native = join(bin, 'codex.exe');
    await writeFile(native, '');
    const bundle = join(second, 'codex.exe');
    await writeFile(bundle, '');
    fake.exec.mockImplementation((command, _args, _options, callback) => callback(null,
      command === native ? 'codex-cli 0.164.0' : 'codex-cli 0.175.0', ''));
    const status = (await detectCompanionClis({ loginSeen: async () => false })).find(s => s.id === 'codex')!;
    expect(status).toMatchObject({ version: 'codex-cli 0.175.0', launchable: true });
    // One install is shown: the one that runs. The older shim is never offered as a pick.
    expect(status.installs).toHaveLength(1);
    expect(status.resolvedPath?.toLowerCase()).toBe(bundle.toLowerCase());
    expect((await resolveSpawn('codex', [])).command.toLowerCase()).toBe(bundle.toLowerCase());
    // The shim is asked through its native exe, never run as a shim.
    expect(new Set(fake.exec.mock.calls.map(([command]) => command.toLowerCase()))).toEqual(new Set([native, bundle].map(p => p.toLowerCase())));
  });

  it('shows the path and version when the bundle is the only Codex on PATH, and never refuses it for its number', async () => {
    const bundle = join(second, 'codex.EXE');
    await writeFile(bundle, '');
    vi.stubEnv('PATH', second);
    fake.exec.mockImplementation((_command, _args, _options, callback) => callback(null, 'codex-cli 0.153.2', ''));
    const status = (await detectCompanionClis({ loginSeen: async () => false })).find(s => s.id === 'codex')!;
    expect(status).toMatchObject({ resolvedPath: bundle, version: 'codex-cli 0.153.2', launchable: true });
    expect(status.unavailableReason).toBeUndefined();
    expect(fake.exec.mock.calls.map(([command]) => command)).toEqual([bundle]);
  });

  it('skips a broken first shim and runs the later bundle', async () => {
    await writeFile(join(first, 'codex.cmd'), '');
    const bundle = join(second, 'codex.exe');
    await writeFile(bundle, '');
    // The shim has no native exe beside it, so it is asked through cmd and fails; only the bundle answers.
    fake.exec.mockImplementation((command, _args, _options, callback) => command.toLowerCase() === bundle.toLowerCase()
      ? callback(null, 'codex-cli 0.153.2', '') : callback(new Error('broken'), '', ''));
    const status = (await detectCompanionClis({ loginSeen: async () => false })).find(s => s.id === 'codex')!;
    expect(status).toMatchObject({ installed: true, launchable: true, version: 'codex-cli 0.153.2' });
    expect(status.resolvedPath?.toLowerCase()).toBe(bundle.toLowerCase());
    expect(status.installs).toHaveLength(1);
    expect((await resolveSpawn('codex', [])).command.toLowerCase()).toBe(bundle.toLowerCase());
  });

  it('probes the selected path even if PATH changes between selection and the version call', async () => {
    const selected = join(first, 'codex.exe');
    await writeFile(selected, '');
    await writeFile(join(second, 'codex.exe'), '');
    fake.exec.mockImplementation((command, _args, _options, callback) => callback(null,
      command === selected ? 'codex-cli 0.164.0' : 'codex-cli 0.153.2', ''));
    const status = (await detectCompanionClis({ loginSeen: async () => false,
      resolve: async command => {
        vi.stubEnv('PATH', second);
        return command === 'codex' ? selected : null;
      },
    })).find(s => s.id === 'codex')!;
    expect(status).toMatchObject({ resolvedPath: selected, version: 'codex-cli 0.164.0', launchable: true });
    expect(fake.exec.mock.calls.map(([command]) => command)).toEqual([selected]);
  });

  it('finds no provider through the implicit CWD when PATH is empty', async () => {
    await writeFile(join(root, 'codex.exe'), '');
    vi.spyOn(process, 'cwd').mockReturnValue(root);
    vi.stubEnv('PATH', '');
    const statuses = await detectCompanionClis({ loginSeen: async () => false });
    expect(statuses.every(s => !s.installed && s.resolvedPath === null)).toBe(true);
    expect(fake.exec).not.toHaveBeenCalled();
  });

  it('with PATH empty, still finds Codex in its publisher\'s install folder, and nothing else', async () => {
    const visible = join(root, 'local', 'Programs', 'OpenAI', 'Codex', 'bin');
    await mkdir(visible, { recursive: true });
    const exe = join(visible, 'codex.exe');
    await writeFile(exe, '');
    await writeFile(join(root, 'claude.exe'), '');
    vi.spyOn(process, 'cwd').mockReturnValue(root);
    vi.stubEnv('PATH', '');
    fake.exec.mockImplementation((_command, _args, _options, callback) => callback(null, 'codex-cli 0.175.0', ''));
    const statuses = await detectCompanionClis({ loginSeen: async () => false });
    expect(statuses.find(s => s.id === 'codex')).toMatchObject({ installed: true, resolvedPath: exe, version: 'codex-cli 0.175.0' });
    expect(statuses.filter(s => s.id !== 'codex').every(s => !s.installed && s.resolvedPath === null)).toBe(true);
    expect(fake.exec.mock.calls.map(([command]) => command)).toEqual([exe]);
  });
});
