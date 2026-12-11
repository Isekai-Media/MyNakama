// The walk's scratch stack: a scratch home (data and an empty voice library), the daemon from the chosen source on
// a free port, and the ui build it serves. Never the user's daemon (3737), never ~/.nakama, never the machine's Voice
// Library, OBS or Streamer.bot: those are pointed at a scratch folder and a dead port.
import { spawn, spawnSync } from 'node:child_process';
import { createWriteStream } from 'node:fs';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

export const USER_DAEMON_PORT = 3737;
const HEALTH_TIMEOUT_MS = 60_000;
const STOP_TIMEOUT_MS = 10_000;
const UI_BUILD_TIMEOUT_MS = 10 * 60_000;

const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));

/** A free loopback port, never the user's daemon's. */
export async function freePort() {
  for (;;) {
    const server = createServer();
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const { port } = server.address();
    await new Promise((ok) => server.close(ok));
    if (port !== USER_DAEMON_PORT) return port;
  }
}

/**
 * The scratch settings.json: the daemon's port, the panel's origin (the local-control guard admits only it), and a
 * dead port for OBS and Streamer.bot. The rest is what the daemon seeds for a fresh install (settings/load.ts): no
 * profile yet and a first run started, so the first run is owed; a file without them reads as a legacy streamer.
 */
export function scratchSettings({ port, panelPort, deadPort, now = new Date() }) {
  if (port === USER_DAEMON_PORT || panelPort === USER_DAEMON_PORT) throw new Error('the walk never uses port 3737');
  return {
    host: '127.0.0.1',
    port,
    panelPort,
    profile: null,
    onboarding: { startedAt: now.toISOString() },
    obs: { port: deadPort },
    streamerBot: { url: `ws://127.0.0.1:${deadPort}/`, password: '', sendAsBot: false, reconnectIntervalMs: 600_000, botUsernames: [] },
  };
}

/** The daemon's process for a source (pure): the file, its arguments, its folder and its environment. */
export function daemonCommand({ from, root, payload, scratch, uiDist, base = process.env, node = process.execPath }) {
  const data = join(scratch, 'data');
  const env = { ...base, NAKAMA_DATA_DIR: data, VOICE_LIBRARY_ROOT: join(scratch, 'no-voice-library') };
  delete env.VOICEGEN_HOME;
  delete env.NAKAMA_UI_DIST;
  if (from === 'payload') {
    const shipped = { ...env, NODE_ENV: 'production', NAKAMA_LIBRARY: join(payload, 'library') };
    delete shipped.NODE_PATH;
    delete shipped.NODE_OPTIONS;
    return { file: join(payload, 'node.exe'), args: [join(payload, 'desktop-daemon.mjs')], cwd: data, env: shipped };
  }
  const daemonDir = join(root, 'packages', 'daemon');
  return {
    file: node,
    args: ['--conditions', 'nakama-source', '--import', 'tsx', join(root, 'scripts', 'film', 'lib', 'daemonChild.mjs')],
    cwd: daemonDir,
    env: { ...env, NAKAMA_LIBRARY: join(root, 'library'), FILM_DAEMON_ENTRY: pathToFileURL(join(daemonDir, 'src', 'index.ts')).href,
      // The overlay pages (the stage preview) from the walk's own ui build: a worktree has no packages/ui/dist.
      ...(uiDist ? { NAKAMA_UI_DIST: uiDist } : {}) },
  };
}

/** The ui build the walk serves: the payload's own, or the one built into scratch from the repo. */
export function uiDistFor({ from, payload, scratch }) {
  return from === 'payload' ? join(payload, 'packages', 'ui', 'dist') : join(scratch, 'ui');
}

export async function makeScratch(who) {
  const scratch = await mkdtemp(join(tmpdir(), `nakama-first-run-walk-${who}-`));
  await mkdir(join(scratch, 'data'), { recursive: true });
  return scratch;
}

/** The repo's ui, built into a scratch folder (never packages/ui/dist). */
export function buildUi(root, outDir) {
  const vite = join(root, 'packages', 'ui', 'node_modules', 'vite', 'bin', 'vite.js');
  const r = spawnSync(process.execPath, [vite, 'build', '--outDir', outDir, '--emptyOutDir', '--logLevel', 'warn'], {
    cwd: join(root, 'packages', 'ui'), encoding: 'utf8', windowsHide: true, timeout: UI_BUILD_TIMEOUT_MS, maxBuffer: 64 * 1024 * 1024,
  });
  if (r.status !== 0) throw new Error(`the ui build failed (${r.status}): ${(r.stderr || r.stdout || '').trim().split('\n').slice(-8).join('\n')}`);
}

/** Kill a process tree the walk started (Windows: taskkill /T), waiting for it to go. */
async function killTree(child) {
  if (child.exitCode !== null || child.signalCode) return;
  const exited = once(child, 'exit');
  if (process.platform === 'win32') spawnSync('taskkill', ['/T', '/F', '/PID', String(child.pid)], { windowsHide: true });
  else child.kill('SIGKILL');
  await Promise.race([exited, sleep(STOP_TIMEOUT_MS)]);
}

/** The daemon on the scratch home, up when its health answers; stop() asks it to shut down, then kills its tree. */
export async function startDaemon({ command, settings, scratch }) {
  await writeFile(join(scratch, 'data', 'settings.json'), JSON.stringify(settings, null, 2));
  const log = createWriteStream(join(scratch, 'daemon.log'));
  const child = spawn(command.file, command.args, { cwd: command.cwd, env: command.env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
  child.stdout.pipe(log);
  child.stderr.pipe(log);
  const url = `http://127.0.0.1:${settings.port}`;
  const stop = async () => {
    if (child.exitCode === null && !child.signalCode) {
      const exited = once(child, 'exit');
      child.stdin.end('shutdown\n');
      await Promise.race([exited, sleep(STOP_TIMEOUT_MS)]);
      await killTree(child);
    }
    await new Promise((ok) => log.end(ok));
  };
  const deadline = Date.now() + HEALTH_TIMEOUT_MS;
  for (;;) {
    if (child.exitCode !== null) { await stop(); throw new Error(`the scratch daemon exited (${child.exitCode}); its log: ${join(scratch, 'daemon.log')}`); }
    try { if ((await (await fetch(`${url}/api/health`)).json()).ok === true) break; } catch { /* not up yet */ }
    if (Date.now() > deadline) { await stop(); throw new Error(`the scratch daemon was not up within ${HEALTH_TIMEOUT_MS / 1000} s`); }
    await sleep(200);
  }
  return { url, pid: child.pid, stop };
}
