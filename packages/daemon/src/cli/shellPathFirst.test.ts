/**
 * The Brain runs the Codex a shell would run (pin 2).
 * Seen on 2026-12-01: the daemon's inherited PATH listed a standalone `codex.exe` (0.153.2) first; the user's shell
 * puts a version manager's folder ahead of it, holding the npm `codex.cmd` (0.167.0). Detection reads the shell's
 * PATH at boot without anyone waiting for it, so a persona started at boot resolved `codex` on the inherited PATH and
 * got the old one. A bare name now waits for that read. Real temp folders, a fake shell answer, no CLI is run.
 * For Codex, "the one a shell would run" is superseded by the newest-Codex rule: every copy is
 * a candidate and the highest version runs. The shell read is still awaited, so a copy only the shell PATH lists counts.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PATH_MARKER, adoptShellPath, searchPathSettled } from './shellPath.js';
import { resolvePath } from './path.js';
import { resolveCodex } from './providers/codex/resolve.js';

const saved = process.env.PATH;
const dirs: string[] = [];
/** One set of installs for the file: the shell read keeps the PATH it first inherited, as the daemon does. */
let made: Awaited<ReturnType<typeof makeInstalls>>;
beforeAll(async () => {
  made = await makeInstalls();
  // The publisher's places (providers/codex/installs.ts) point into the temp folder: this machine's Codex is never seen.
  for (const name of ['HOME', 'USERPROFILE', 'LOCALAPPDATA', 'CODEX_HOME', 'CODEX_INSTALL_DIR']) vi.stubEnv(name, join(made.standalone, '..', 'empty'));
});
afterAll(async () => {
  vi.unstubAllEnvs();
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true });
});
afterEach(() => { process.env.PATH = saved; });

/** A standalone install (an `.exe` alone) and an npm install (a `.cmd` shim and its native payload). */
async function makeInstalls() {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'nakama-shellpath-')));
  dirs.push(root);
  const standalone = join(root, 'standalone'), npm = join(root, 'npm');
  await mkdir(standalone); await mkdir(npm);
  await writeFile(join(standalone, 'codex.exe'), '');
  await writeFile(join(npm, 'codex.cmd'), '@echo off\r\n');
  const arch = process.arch === 'arm64' ? 'arm64' : 'x64';
  const triple = arch === 'arm64' ? 'aarch64-pc-windows-msvc' : 'x86_64-pc-windows-msvc';
  const payload = join(npm, 'node_modules', '@openai', 'codex', 'vendor', triple, 'bin', 'codex.exe');
  await mkdir(join(payload, '..'), { recursive: true });
  await writeFile(payload, '');
  return { standalone, npm, payload };
}

/** The shell's answer, held until released: the boot read still in flight. */
function slowShell(entries: string[]) {
  let release!: () => void;
  const answered = new Promise<void>((resolve) => { release = resolve; });
  const run = async () => { await answered; return `${PATH_MARKER}${entries.join(process.platform === 'win32' ? ';' : ':')}${PATH_MARKER}`; };
  return { release, read: adoptShellPath({ shells: async () => [{ file: 'shell', args: [] }], run, real: async (d) => d }) };
}

describe.skipIf(process.platform !== 'win32')('a bare name resolves on the shell PATH, the .cmd shim included', () => {
  /** The fakes are empty files: their versions are given here, by the folder they sit in. */
  const probeBy = (newer: string) => async (path: string) =>
    (path.toLowerCase().startsWith(newer.toLowerCase()) ? 'codex-cli 0.167.0' : 'codex-cli 0.153.2');

  it('a newer Codex later on the PATH runs before an older one first on it (pin 2 superseded for Codex)', async () => {
    const { standalone, npm } = made;
    process.env.PATH = [npm, standalone].join(';');
    await searchPathSettled();
    expect((await resolveCodex('codex', { probe: probeBy(standalone) }))?.toLowerCase()).toBe(join(standalone, 'codex.exe').toLowerCase());
  });

  it('a Codex Brain started while the shell PATH is still being read waits for it, and runs the newest: the npm payload', async () => {
    const { standalone, npm, payload } = made;
    process.env.PATH = standalone;
    const shell = slowShell([npm]);
    const resolving = resolveCodex('codex', { probe: probeBy(npm) });
    shell.release();
    await shell.read;
    expect(await resolving).toBe(payload);
  });

  it('the shim itself is what the plain resolver names, never the later .exe', async () => {
    const { standalone, npm } = made;
    process.env.PATH = standalone;
    const shell = slowShell([npm]);
    const resolving = resolvePath('codex');
    shell.release();
    await shell.read;
    expect((await resolving)?.toLowerCase()).toBe(join(npm, 'codex.cmd').toLowerCase());
  });

  it('with no shell read started, a bare name resolves at once on the PATH it has', async () => {
    const { standalone } = made;
    process.env.PATH = standalone;
    await searchPathSettled();
    expect((await resolvePath('codex'))?.toLowerCase()).toBe(join(standalone, 'codex.exe').toLowerCase());
  });

  it('a shell that never answers does not hold a start: the inherited PATH decides', async () => {
    const { standalone } = made;
    process.env.PATH = standalone;
    const read = adoptShellPath({ shells: async () => [{ file: 'shell', args: [] }], run: async () => { throw Error('timed out'); } });
    const resolving = resolvePath('codex');
    expect(await read).toBe('daemon');
    expect((await resolving)?.toLowerCase()).toBe(join(standalone, 'codex.exe').toLowerCase());
  });
});
