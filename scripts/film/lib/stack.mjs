/**
 * The stack a take films: a UI snapshot (one fixed tree per run), a scratch daemon (its own data dir and free port,
 * never the user's daemon or ~/.nakama), and `vite preview` serving the snapshot with the repo's own proxy to that
 * daemon. The overlay needs the daemon: the persona and its scene, the worlds, the species, the clips and the /avatar
 * control channel all come from it.
 */
import { spawn, spawnSync } from 'node:child_process';
import { createWriteStream } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { RANGE, SIZE, WORLD_ID } from './args.mjs';

const PERSONA = { id: 'film', name: 'Film' };
const HEALTH_TIMEOUT_MS = 60_000;
const STOP_TIMEOUT_MS = 10_000;

const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
const viteBin = (nakamaRoot) => join(nakamaRoot, 'packages', 'ui', 'node_modules', 'vite', 'bin', 'vite.js');

export function buildSnapshot(nakamaRoot, outDir) {
  const r = spawnSync(process.execPath, [viteBin(nakamaRoot), 'build', '--outDir', outDir, '--emptyOutDir', '--logLevel', 'warn'], {
    cwd: join(nakamaRoot, 'packages', 'ui'), encoding: 'utf8', windowsHide: true, timeout: 10 * 60_000, maxBuffer: 64 * 1024 * 1024,
  });
  if (r.status !== 0) throw new Error(`the UI snapshot build failed (${r.status}): ${(r.stderr || r.stdout || '').trim().split('\n').slice(-8).join('\n')}`);
}

async function until(what, probe, timeoutMs, child) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (child && child.exitCode !== null) throw new Error(`${what}: the process exited (${child.exitCode})`);
    try { if (await probe()) return; } catch { /* not up yet */ }
    await sleep(200);
  }
  throw new Error(`${what}: not up within ${timeoutMs / 1000} s`);
}

async function stopChild(child, graceful) {
  if (!child || child.exitCode !== null || child.signalCode) return;
  const exited = new Promise((ok) => child.once('exit', ok));
  graceful?.();
  const done = await Promise.race([exited.then(() => true), sleep(STOP_TIMEOUT_MS).then(() => false)]);
  if (!done) { child.kill(); await exited; }
}

/** The companion prefs the take needs: the named energy, range Everywhere, the natural size, the world held still
 *  (the face-cam stage has no variants), and nothing unprompted from the daemon's day (no bedtime, greeting or stretch). */
export function scratchSettings({ port, panelPort, energy, world = WORLD_ID, size = SIZE }) {
  return {
    // The streamer setup done, its overlay world the take's (parity: the studio and every link on one stage).
    streamerSetup: { due: false, done: [], overlayWorld: world, overlaySize: null },
    host: '127.0.0.1',
    port,
    // The page is served by `vite preview` on panelPort; the daemon's local-control gate admits that origin.
    panelPort,
    // A dead port: the scratch daemon never reaches the user's Streamer.bot.
    streamerBot: { url: 'ws://127.0.0.1:1/', password: '', sendAsBot: false, reconnectIntervalMs: 600_000, botUsernames: [] },
    profile: 'streamer',
    companion: {
      size, energy, range: RANGE,
      bedtime: false, goodMorning: false, stretchReminder: false, quietWhileGaming: false,
      quietHours: { enabled: false, start: '22:00', end: '08:00' },
    },
  };
}

/**
 * The scratch daemon's environment (pure): its own data, the repo's library, the pinned clock, and the UI build
 * it serves the overlay from, the take's own snapshot (`NAKAMA_UI_DIST`, parity: never `packages/ui/dist`).
 */
export function daemonEnv({ base, dataDir, library, uiDist, timezone, entry }) {
  return { ...base, NAKAMA_DATA_DIR: dataDir, NAKAMA_LIBRARY: library, NAKAMA_UI_DIST: uiDist, NAKAMA_LOG_LEVEL: 'warn', TZ: timezone, FILM_DAEMON_ENTRY: entry };
}

export async function startDaemon({ nakamaRoot, scratch, port, panelPort, energy, timezone, world = WORLD_ID, uiDist, size = SIZE }) {
  const dataDir = join(scratch, 'data');
  await mkdir(dataDir, { recursive: true });
  await writeFile(join(dataDir, 'settings.json'), JSON.stringify(scratchSettings({ port, panelPort, energy, world, size }), null, 2));
  const daemonDir = join(nakamaRoot, 'packages', 'daemon');
  const logFile = join(scratch, 'daemon.log');
  const log = createWriteStream(logFile);
  // The daemon's source imports the contracts package, which is read from its source under this condition.
  const child = spawn(process.execPath, ['--conditions', 'nakama-source', '--import', 'tsx', join(import.meta.dirname, 'daemonChild.mjs')], {
    cwd: daemonDir,
    env: daemonEnv({ base: process.env, dataDir, library: join(nakamaRoot, 'library'), uiDist, timezone, entry: pathToFileURL(join(daemonDir, 'src', 'index.ts')).href }),
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
  });
  child.stdout.pipe(log);
  child.stderr.pipe(log);
  const url = `http://127.0.0.1:${port}`;
  const stop = async () => { await stopChild(child, () => child.stdin.end('shutdown\n')); log.end(); };
  try {
    await until('the scratch daemon', async () => (await (await fetch(`${url}/api/health`)).json()).ok === true, HEALTH_TIMEOUT_MS, child);
    await seedPersona(url, world);
  } catch (e) {
    await stop();
    throw new Error(`${e.message} (its log: ${logFile})`);
  }
  return { url, child, stop, logFile };
}

async function api(url, path, method, body) {
  const res = await fetch(`${url}${path}`, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${await res.text()}`);
  return res.status === 204 ? null : res.json();
}

/** The companion persona, made through the daemon's own routes (its defaults, its validation): no brain started
 *  (enabled false), the avatar on with no humanoid model (the species package is the companion), the one world. */
async function seedPersona(url, world) {
  const created = await api(url, '/api/personas', 'POST', { id: PERSONA.id, name: PERSONA.name, enabled: false });
  const avatar = { ...created.avatar, enabled: true, scene: { world, atmosphere: '', props: [] } };
  await api(url, `/api/personas/${PERSONA.id}`, 'PUT', { avatar });
}

/** Someone at the keys, as the desktop shell reports it (no foreground kind): a live stream's overlay hears this. */
export const reportActive = (url) => api(url, '/api/wellbeing/activity', 'POST', { idleMs: 0 });

export async function startPreview({ nakamaRoot, snapshotDir, port, daemonPort, scratch }) {
  const log = createWriteStream(join(scratch, 'preview.log'));
  const child = spawn(process.execPath, [viteBin(nakamaRoot), 'preview', '--outDir', snapshotDir, '--port', String(port), '--strictPort', '--host', '127.0.0.1'], {
    cwd: join(nakamaRoot, 'packages', 'ui'),
    env: { ...process.env, NAKAMA_DAEMON_PORT: String(daemonPort) },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  child.stdout.pipe(log);
  child.stderr.pipe(log);
  const origin = `http://127.0.0.1:${port}`;
  const stop = async () => { await stopChild(child); log.end(); };
  try {
    await until('the snapshot server', async () => (await fetch(`${origin}/overlay/avatar`)).ok, HEALTH_TIMEOUT_MS, child);
  } catch (e) { await stop(); throw e; }
  return { origin, child, stop };
}

/** The OBS overlay link a streamer would paste, with the frame cap (`fps`, the app's param; contract C1). `preview`:
 *  the same page as the Companion Studio's preview (`preview=1`: its local hooks answer the parent frame; the chain). */
export function overlayUrl(origin, fps, { preview = false, world = WORLD_ID } = {}) {
  return `${origin}/overlay/avatar?${new URLSearchParams({ persona: PERSONA.id, world, fps: String(fps), ...(preview ? { preview: '1' } : {}) })}`;
}
