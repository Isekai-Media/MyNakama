import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { preferInstall, resolveAllPaths, resolvePath } from './path.js';
import { detectCompanionClis } from './companion.js';
import { adoptShellPath, mergeSearchPath, parseShellPath, PATH_MARKER } from './shellPath.js';

const EXE = process.platform === 'win32' ? '.exe' : '';

/** Claude keeps the PATH order and the picker; Codex runs its newest copy (providers/codex/installs.test.ts). */
describe('every install on PATH, the first one the default', () => {
  let root: string, fresh: string, stale: string;
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'nakama-installs-'));
    fresh = join(root, 'fresh'); stale = join(root, 'stale');
    await mkdir(fresh); await mkdir(stale);
    await writeFile(join(fresh, `claude${EXE}`), '', { mode: 0o755 });
    await writeFile(join(stale, `claude${EXE}`), '', { mode: 0o755 });
    vi.stubEnv('PATH', [fresh, stale, fresh].join(delimiter));
    if (process.platform === 'win32') vi.stubEnv('PATHEXT', '.EXE;.CMD');
    // Codex's publisher places point into the temp folder too: this machine's Codex is never seen.
    for (const name of ['HOME', 'USERPROFILE', 'LOCALAPPDATA', 'CODEX_HOME', 'CODEX_INSTALL_DIR']) vi.stubEnv(name, root);
  });
  afterEach(async () => {
    preferInstall('claude', null);
    vi.unstubAllEnvs();
    await rm(root, { recursive: true, force: true });
  });
  const inDir = (dir: string) => (path: string | null | undefined) => path?.toLowerCase().startsWith(dir.toLowerCase()) === true;

  it('lists each install once in PATH order, with a later stale copy after the first', async () => {
    const found = await resolveAllPaths('claude');
    expect(found).toHaveLength(2);
    expect(inDir(fresh)(found[0])).toBe(true);
    expect(inDir(stale)(found[1])).toBe(true);
    expect(inDir(fresh)(await resolvePath('claude'))).toBe(true);
  });

  it('detection selects the PATH-first install and shows every install with its own version', async () => {
    const probe = vi.fn(async (_command: string, path: string) => inDir(fresh)(path) ? '2.1.0 (Claude Code)' : '1.0.0 (Claude Code)');
    const claude = (await detectCompanionClis({ probe, loginSeen: async () => false })).find(c => c.id === 'claude')!;
    expect(claude).toMatchObject({ installed: true, launchable: true, version: '2.1.0 (Claude Code)' });
    expect(inDir(fresh)(claude.resolvedPath)).toBe(true);
    expect(claude.installs.map(i => i.version)).toEqual(['2.1.0 (Claude Code)', '1.0.0 (Claude Code)']);
    expect(claude.installs.map(i => i.selected)).toEqual([true, false]);
    expect(claude.unavailableReason).toBeUndefined();
  });

  it('the user can choose another install, and every resolution follows the choice', async () => {
    const [, second] = await resolveAllPaths('claude');
    const probe = async (_command: string, path: string) => inDir(fresh)(path) ? '2.1.0 (Claude Code)' : '1.0.0 (Claude Code)';
    preferInstall('claude', second!);
    expect(await resolvePath('claude')).toBe(second);
    const claude = (await detectCompanionClis({ probe, loginSeen: async () => false, preferred: id => id === 'claude' ? second : undefined }))
      .find(c => c.id === 'claude')!;
    expect(claude.version).toBe('1.0.0 (Claude Code)');
    expect(claude.installs.map(i => i.selected)).toEqual([false, true]);
  });

  it('a chosen install that has been removed falls back to the PATH-first one, in detection and in launch alike', async () => {
    const gone = join(root, 'gone', `claude${EXE}`);
    preferInstall('claude', gone);
    expect(inDir(fresh)(await resolvePath('claude'))).toBe(true);
    const claude = (await detectCompanionClis({ probe: async () => 'v', loginSeen: async () => false, preferred: () => gone })).find(c => c.id === 'claude')!;
    expect(inDir(fresh)(claude.resolvedPath)).toBe(true);
    expect(claude.installs.map(i => i.selected)).toEqual([true, false]);
  });

  it('a chosen install whose folder left PATH stays the one that runs, and detection shows it selected and off PATH', async () => {
    const [, chosen] = await resolveAllPaths('claude');
    preferInstall('claude', chosen!);
    vi.stubEnv('PATH', fresh);
    const probe = async (_command: string, path: string) => inDir(fresh)(path) ? '2.1.0 (Claude Code)' : '1.0.0 (Claude Code)';
    const claude = (await detectCompanionClis({ probe, loginSeen: async () => false, preferred: () => chosen })).find(c => c.id === 'claude')!;
    // Launch and detection agree: what the panel marks is what runs.
    expect(await resolvePath('claude')).toBe(chosen);
    expect(claude.resolvedPath).toBe(chosen);
    expect(claude.version).toBe('1.0.0 (Claude Code)');
    expect(claude.installs).toEqual([
      { path: expect.stringMatching(/fresh/), version: '2.1.0 (Claude Code)', selected: false },
      { path: chosen, version: '1.0.0 (Claude Code)', selected: true, onPath: false },
    ]);
  });
});

describe('a newer version is never refused for its number', () => {
  it.each(['codex-cli 0.167.0', 'codex-cli 99.0.0', 'codex-cli 0.0.1', null])('a CLI reporting %s is launchable', async version => {
    const statuses = await detectCompanionClis({ resolve: async c => `/test/${c}`, probe: async () => version, loginSeen: async () => false });
    // Codex is ranked by its number, so a copy with no readable version is skipped (providers/codex/installs.ts).
    for (const id of version === null ? ['claude', 'grok'] : ['claude', 'codex', 'grok']) {
      const status = statuses.find(s => s.id === id)!;
      expect(status.launchable).toBe(true);
      expect(status.unavailableReason).toBeUndefined();
      expect(status.version).toBe(version);
    }
    if (version === null) expect(statuses.find(s => s.id === 'codex')).toMatchObject({ installed: false, installs: [] });
  });
});

describe('the search PATH is the one the user\'s shell runs', () => {
  it('reads the PATH between the markers and ignores profile noise around it', () => {
    expect(parseShellPath(`Welcome!\n${PATH_MARKER}/a${delimiter}/b${PATH_MARKER}\nbye`)).toEqual(['/a', '/b']);
    expect(parseShellPath('no markers here')).toBeNull();
    expect(parseShellPath(`${PATH_MARKER}${PATH_MARKER}`)).toBeNull();
  });

  it('puts the shell entries first and keeps the daemon entries it does not repeat', () => {
    expect(mergeSearchPath(['/shell/node', '/usr/bin'], ['/usr/bin', '/opt/stale'], 'linux')).toEqual(['/shell/node', '/usr/bin', '/opt/stale']);
    expect(mergeSearchPath(['C:\\Node\\'], ['c:\\node', 'C:\\Stale'], 'win32')).toEqual(['C:\\Node\\', 'C:\\Stale']);
  });

  it('adopts the shell PATH, resolving a per-shell folder to the real one it points at', async () => {
    const env: NodeJS.ProcessEnv = { PATH: ['/opt/stale', '/usr/bin'].join(delimiter) };
    const run = vi.fn(async () => `${PATH_MARKER}${['/tmp/shell-123', '/usr/bin', '/missing'].join(delimiter)}${PATH_MARKER}`);
    // An entry the daemon already had is kept as written; only a shell-only entry is resolved.
    const real = async (dir: string) => dir === '/tmp/shell-123' ? '/home/me/node/v24' : dir === '/missing' ? null : `${dir}/resolved`;
    expect(await adoptShellPath({ env, run, real, shells: async () => [{ file: 'sh', args: [] }] })).toBe('shell');
    expect(env.PATH).toBe(['/home/me/node/v24', '/usr/bin', '/opt/stale'].join(delimiter));
    // A second read starts from the daemon's own PATH again: nothing piles up.
    run.mockResolvedValueOnce(`${PATH_MARKER}/usr/bin${PATH_MARKER}`);
    await adoptShellPath({ env, run, real, shells: async () => [{ file: 'sh', args: [] }] });
    expect(env.PATH).toBe(['/usr/bin', '/opt/stale'].join(delimiter));
  });

  it('keeps the daemon PATH and says so when no shell answers', async () => {
    const env: NodeJS.ProcessEnv = { PATH: '/usr/bin' };
    const run = vi.fn(async () => { throw new Error('no shell'); });
    expect(await adoptShellPath({ env, run, real: async d => d, shells: async () => [{ file: 'sh', args: [] }] })).toBe('daemon');
    expect(env.PATH).toBe('/usr/bin');
  });
});
