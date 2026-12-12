/**
 * The newest Codex runs. A made-up set of installs in a temp folder the
 * test makes itself, with PATH, HOME, USERPROFILE and LOCALAPPDATA pointed into it: copies on PATH (npm `.cmd`
 * shims with their native payload beside them), the publisher's visible folder and its release folders under a fake `.codex`. Every copy is a real script
 * that prints its version or exits non-zero; no real Codex is run or touched.
 */
import { execFile } from 'node:child_process';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { codexCandidates, compareRank, findNewestCodex, probeCodexVersion, versionRank } from './installs.js';
import { resolveCodex } from './resolve.js';
import { detectCompanionClis } from '../../companion.js';

describe('versions compare as numbers, never as text', () => {
  const rank = (v: string) => versionRank(v)!;
  it('0.99.0 < 0.153.2 < 0.175.0, though as text 0.99.0 sorts last', () => {
    expect(compareRank(rank('codex-cli 0.153.2'), rank('codex-cli 0.99.0'))).toBeGreaterThan(0);
    expect(compareRank(rank('codex-cli 0.175.0'), rank('codex-cli 0.153.2'))).toBeGreaterThan(0);
    expect(['0.99.0', '0.153.2', '0.175.0'].sort().at(-1)).toBe('0.99.0');
  });
  it('a release beats a pre-release of the same numbers; output with no version is unreadable', () => {
    expect(compareRank(rank('codex-cli 0.175.0'), rank('codex-cli 0.175.0-alpha.3'))).toBeGreaterThan(0);
    // Two pre-releases of the same numbers: the later label wins, its numbers read as numbers.
    expect(compareRank(rank('codex-cli 0.176.0-alpha.3'), rank('codex-cli 0.176.0-alpha.1'))).toBeGreaterThan(0);
    expect(compareRank(rank('codex-cli 0.176.0-alpha.10'), rank('codex-cli 0.176.0-alpha.9'))).toBeGreaterThan(0);
    expect(compareRank(rank('codex-cli 0.176.0-alpha.2'), rank('codex-cli 0.176.0-alpha.2'))).toBe(0);
    expect(versionRank('codex-cli')).toBeNull();
    expect(versionRank('')).toBeNull();
    expect(versionRank(null)).toBeNull();
  });
  it('two alphas of one version in the release folders: the later alpha runs, though A-to-Z lists the older first', async () => {
    const versions: Record<string, string> = { '0.176.0-alpha.1': 'codex-cli 0.176.0-alpha.1', '0.176.0-alpha.3': 'codex-cli 0.176.0-alpha.3' };
    expect(await findNewestCodex({ candidates: async () => Object.keys(versions).sort(), probe: async (p) => versions[p]! }))
      .toEqual({ path: '0.176.0-alpha.3', version: 'codex-cli 0.176.0-alpha.3' });
  });
  it('the winner is the highest that answered; a tie keeps the earlier copy; none answering is none', async () => {
    const versions: Record<string, string | null> = { a: 'codex-cli 0.172.0', b: 'codex-cli 0.175.0', c: 'codex-cli 0.175.0', d: null };
    const probe = async (p: string) => versions[p] ?? null;
    expect(await findNewestCodex({ candidates: async () => ['a', 'b', 'c', 'd'], probe })).toEqual({ path: 'b', version: 'codex-cli 0.175.0' });
    expect(await findNewestCodex({ candidates: async () => ['d'], probe })).toBeNull();
    expect(await findNewestCodex({ candidates: async () => ['a'], probe: async () => { throw Error('ENOENT'); } })).toBeNull();
  });
});

const TRIPLE = process.arch === 'arm64' ? 'aarch64-pc-windows-msvc' : 'x86_64-pc-windows-msvc';
/** A `.exe`-named fake is a node script. Evaluate its bytes in a fresh Node process: Node's module loader may
 * reject `.exe` as an unknown extension. The fixture's output and exit status still decide whether it works. */
const runScript = (path: string) => new Promise<string | null>((resolve) => {
  const runFixture = "require('node:vm').runInThisContext(require('node:fs').readFileSync(process.argv[1], 'utf8'))";
  execFile(process.execPath, ['--input-type=commonjs', '--eval', runFixture, path, '--version'],
    { encoding: 'utf8', timeout: 10_000, windowsHide: true }, (error, stdout) => resolve(error ? null : stdout.trim() || null));
});
const probe = (path: string) => (path.toLowerCase().endsWith('.exe') ? runScript(path) : probeCodexVersion(path));

describe.skipIf(process.platform !== 'win32')('a made-up set of installs on a Windows layout', () => {
  let root: string, home: string, local: string;
  const fake = async (path: string, version: string | null) => {
    await mkdir(join(path, '..'), { recursive: true });
    await writeFile(path, path.endsWith('.cmd')
      ? (version ? `@echo codex-cli ${version}\r\n` : '@exit /b 1\r\n')
      : (version ? `console.log('codex-cli ${version}')` : 'process.exit(1)'));
  };
  /** An npm install: a `codex.cmd` shim that fails if it is ever run itself, and its native payload, which answers. */
  const payload = (dir: string) => join(dir, 'node_modules', '@openai', 'codex', 'vendor', TRIPLE, 'bin', 'codex.exe');
  const npmShim = async (dir: string, version: string | null) => {
    await fake(join(dir, 'codex.cmd'), null);
    await fake(payload(dir), version);
  };
  const release = (version: string) => join(home, '.codex', 'packages', 'standalone', 'releases', `${version}-${TRIPLE}`, 'bin', 'codex.exe');
  const visible = () => join(local, 'Programs', 'OpenAI', 'Codex', 'bin', 'codex.exe');

  beforeEach(async () => {
    root = await realpath(await mkdtemp(join(tmpdir(), 'nakama-newest-codex-')));
    home = join(root, 'home'); local = join(root, 'local');
    await mkdir(home); await mkdir(local);
    vi.stubEnv('PATH', [join(root, 'npm'), join(root, 'tools')].join(delimiter));
    vi.stubEnv('PATHEXT', '.EXE;.CMD');
    vi.stubEnv('HOME', home); vi.stubEnv('USERPROFILE', home); vi.stubEnv('LOCALAPPDATA', local);
    vi.stubEnv('CODEX_HOME', ''); vi.stubEnv('CODEX_INSTALL_DIR', '');
  });
  afterEach(async () => { vi.unstubAllEnvs(); await rm(root, { recursive: true, force: true }); });

  /** 0.99.0 first on PATH, 0.153.2 in an old release folder, 0.175.0 in the publisher's folder, and a broken copy whose
   *  folder name says 9.9.9 but which will not start. */
  async function theSet() {
    await npmShim(join(root, 'npm'), '0.99.0');
    await fake(release('0.153.2'), '0.153.2');
    await fake(visible(), '0.175.0');
    await fake(release('9.9.9'), null);
  }

  it('runs the highest version, wherever it sits, and shows the version it reported', async () => {
    await theSet();
    // The npm copy is in the running (unwrapped to its payload), so 0.175.0 beats 0.99.0 as numbers, not by absence.
    expect((await codexCandidates()).map(p => p.toLowerCase())).toContain(payload(join(root, 'npm')).toLowerCase());
    expect(await probe(payload(join(root, 'npm')))).toBe('codex-cli 0.99.0');
    expect(await findNewestCodex({ probe })).toEqual({ path: visible(), version: 'codex-cli 0.175.0' });
    expect(await resolveCodex('codex', { probe })).toBe(visible());
  });

  it('a copy that will not start is skipped, even with the highest number in its folder name; the next newest runs', async () => {
    await theSet();
    await rm(visible());
    expect(await findNewestCodex({ probe })).toEqual({ path: release('0.153.2'), version: 'codex-cli 0.153.2' });
  });

  it('a shim with no payload the finder knows (pnpm, bun, volta) is skipped, never run, even if it would answer the newest; the next copy runs', async () => {
    await fake(join(root, 'npm', 'codex.cmd'), '0.200.0');
    await npmShim(join(root, 'tools'), '0.99.0');
    const asked: string[] = [];
    const found = await findNewestCodex({ probe: (p) => { asked.push(p.toLowerCase()); return probe(p); } });
    expect(found).toEqual({ path: await realpath(payload(join(root, 'tools'))), version: 'codex-cli 0.99.0' });
    expect(asked.some(p => p.endsWith('.cmd'))).toBe(false);
    expect(await resolveCodex('codex', { probe })).toBe(found!.path);
  });

  it('a broken payload on PATH is skipped as well, and the next copy runs', async () => {
    await npmShim(join(root, 'npm'), null);
    await npmShim(join(root, 'tools'), '0.99.0');
    expect((await findNewestCodex({ probe }))?.path.toLowerCase()).toBe(payload(join(root, 'tools')).toLowerCase());
  });

  it('after Codex updates itself, the next start runs the new version: nothing is cached', async () => {
    await theSet();
    expect(await resolveCodex('codex', { probe })).toBe(visible());
    await fake(release('0.176.0'), '0.176.0');
    expect(await resolveCodex('codex', { probe })).toBe(release('0.176.0'));
  });

  it('CODEX_HOME and CODEX_INSTALL_DIR move the publisher\'s places, as its installer does', async () => {
    vi.stubEnv('CODEX_HOME', join(root, 'elsewhere'));
    await fake(join(root, 'elsewhere', 'packages', 'standalone', 'releases', `0.180.0-${TRIPLE}`, 'bin', 'codex.exe'), '0.180.0');
    vi.stubEnv('CODEX_INSTALL_DIR', join(root, 'custom'));
    await fake(join(root, 'custom', 'codex.exe'), '0.181.0');
    expect((await findNewestCodex({ probe }))?.version).toBe('codex-cli 0.181.0');
  });

  it('none at all: nothing runs, and detection shows Codex not installed', async () => {
    expect(await findNewestCodex({ probe })).toBeNull();
    expect(await resolveCodex('codex', { probe })).toBeNull();
    const codex = (await detectCompanionClis({ codex: () => findNewestCodex({ probe }), loginSeen: async () => false })).find(c => c.id === 'codex')!;
    expect(codex).toMatchObject({ installed: false, resolvedPath: null, installs: [] });
  });

  it('detection shows ONE Codex, the one launch runs, with its version: never a list of copies', async () => {
    await theSet();
    const codex = (await detectCompanionClis({ codex: () => findNewestCodex({ probe }), loginSeen: async () => false })).find(c => c.id === 'codex')!;
    expect(codex.installs).toEqual([{ path: visible(), version: 'codex-cli 0.175.0', selected: true }]);
    expect(codex).toMatchObject({ installed: true, launchable: true, version: 'codex-cli 0.175.0' });
    expect(codex.resolvedPath).toBe(await resolveCodex('codex', { probe }));
  });
});
