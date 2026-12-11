/**
 * What the recipe takes from the machine: the workspace NAKAMA_FILM_WORKSPACE names (its streamer-mode marker) and
 * the contact-sheet folder NAKAMA_FILM_SHEET_DIR names, both only when set; ffmpeg from NAKAMA_FFMPEG_DIR or PATH
 * (never downloaded, never a second copy), the installed Playwright (playwright-cli's
 * playwright-core and its Chromium), free ports, and named-file cleanup (a lane never deletes recursively).
 */
import { existsSync, lstatSync, readdirSync, rmdirSync, unlinkSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { delimiter, dirname, join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

/** The workspace whose take flag holds a take: NAKAMA_FILM_WORKSPACE, or null (unset: no flag check). Never searched for. */
export function workspaceRoot(env = process.env) {
  return env.NAKAMA_FILM_WORKSPACE ? resolve(env.NAKAMA_FILM_WORKSPACE) : null;
}

/** Heavy jobs yield to the stream: the marker's presence holds the take. With no workspace, nothing is checked. */
export function streamerModeHeld(root, exists = existsSync) {
  return !!root && exists(join(root, '.system', 'streamer-mode'));
}

/** Where contact sheets go: NAKAMA_FILM_SHEET_DIR, or `scripts/film/sheets/` in the checkout (gitignored). */
export function sheetDir(checkout, env = process.env) {
  return env.NAKAMA_FILM_SHEET_DIR ? resolve(env.NAKAMA_FILM_SHEET_DIR) : join(checkout, 'scripts', 'film', 'sheets');
}

/** ffmpeg and ffprobe (8.1.1) from the folder NAKAMA_FFMPEG_DIR names, else the first PATH folder holding both.
 *  Never downloaded here. */
export function resolveFfmpeg(env = process.env, platform = process.platform, exists = existsSync) {
  const exe = platform === 'win32' ? '.exe' : '';
  const path = env.PATH ?? env.Path ?? '';
  const dirs = [env.NAKAMA_FFMPEG_DIR, ...path.split(delimiter)].filter(Boolean);
  for (const dir of dirs) {
    const ffmpeg = join(dir, `ffmpeg${exe}`);
    const ffprobe = join(dir, `ffprobe${exe}`);
    if (exists(ffmpeg) && exists(ffprobe)) return { ffmpeg, ffprobe };
  }
  throw new Error('ffmpeg and ffprobe were not found in NAKAMA_FFMPEG_DIR or on PATH; set NAKAMA_FFMPEG_DIR, never install a second copy');
}

/** playwright-core from the machine's playwright-cli (Tech Stack row "Playwright CLI"), or PLAYWRIGHT_CORE_DIR. */
export function resolvePlaywright(env = process.env) {
  const candidates = [
    env.PLAYWRIGHT_CORE_DIR,
    join(dirname(process.execPath), 'node_modules', '@playwright', 'cli', 'node_modules', 'playwright-core'),
    join(dirname(process.execPath), 'node_modules', 'playwright-core'),
  ].filter(Boolean);
  for (const dir of candidates) {
    if (existsSync(join(dir, 'package.json'))) return createRequire(join(dir, 'package.json'))('./index.js');
  }
  throw new Error(`playwright-core not found (looked in ${candidates.join(', ')}); set PLAYWRIGHT_CORE_DIR to the installed one`);
}

/** The user's own Nakama daemon (3737) and the desktop UI's dev port (1421): a scratch stack never takes either. */
export const RESERVED_PORTS = Object.freeze(new Set([3737, 1421]));
export const isReservedPort = (port) => RESERVED_PORTS.has(port);

export async function freePort() {
  for (;;) {
    const server = createServer();
    await new Promise((ok, fail) => { server.once('error', fail); server.listen(0, '127.0.0.1', ok); });
    const { port } = server.address();
    await new Promise((ok) => server.close(ok));
    if (!isReservedPort(port)) return port;
  }
}

/** The tree a take films: HEAD and whether packages/ui differs from it. */
export function treeOf(nakamaRoot) {
  const git = (...args) => spawnSync('git', args, { cwd: nakamaRoot, encoding: 'utf8', windowsHide: true });
  const head = git('rev-parse', '--short', 'HEAD').stdout.trim() || null;
  const dirty = git('status', '--porcelain', '--', 'packages/ui').stdout.trim().length > 0;
  return { head, uiDirty: dirty };
}

/** Deletes a scratch folder file by named file, then its folders bottom-up. Refuses anything outside `under`. */
export function removeScratch(dir, under) {
  const root = resolve(dir);
  if (!root.startsWith(resolve(under)) || root === resolve(under)) throw new Error(`refusing to clean ${root}: not a scratch folder under ${under}`);
  if (!existsSync(root)) return 0;
  let files = 0;
  const walk = (d) => {
    for (const name of readdirSync(d)) {
      const p = join(d, name);
      const st = lstatSync(p, { throwIfNoEntry: false });
      if (!st) continue;
      // A link (a junction on Windows) is removed as a link, never followed into what it points at.
      if (st.isSymbolicLink()) { try { unlinkSync(p); } catch { rmdirSync(p); } continue; }
      if (st.isDirectory()) walk(p);
      else { unlinkSync(p); files++; }
    }
    rmdirSync(d);
  };
  walk(root);
  return files;
}
