/**
 * The contact sheet (contract C2): 3 rows × 6 frames, one row per mode in calm, lively, hyper order, each frame
 * labelled with its mode and its time in the clip (mm:ss.f), so a reviewer can cite it.
 */
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { MODES, SHEET, clipPaths } from './args.mjs';

export function sheetTimes(duration, n = SHEET.columns) {
  return Array.from({ length: n }, (_, i) => Math.round(((i + 0.5) * duration / n) * 1000) / 1000);
}

/** Which rows exist. Without `partial` the sheet needs all three clips of its round. */
export function sheetRows(clipsDir, round, exists, partial) {
  const all = MODES.map((mode) => ({ mode, video: clipPaths(clipsDir, mode, round).video }));
  const missing = all.filter((r) => !exists(r.video)).map((r) => r.video);
  const rows = all.filter((r) => exists(r.video));
  return { rows, missing, ready: rows.length > 0 && (partial || missing.length === 0) };
}

export const stamp = (t) => {
  const m = Math.floor(t / 60);
  const s = t - m * 60;
  return `${String(m).padStart(2, '0')}:${s.toFixed(1).padStart(4, '0')}`;
};

const TILE = { w: 320, h: 180 };
/** The system's Arial, escaped for a filter argument; labels are skipped when it is not there. */
const FONT_FILE = join(process.env.WINDIR ?? 'C:\\Windows', 'Fonts', 'arial.ttf');
const FONT = FONT_FILE.replace(/\\/g, '/').replace(':', '\\:');
export const fontFile = () => FONT_FILE;

function ff(ffmpeg, args) {
  const r = spawnSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', ...args], { encoding: 'utf8', windowsHide: true });
  if (r.status !== 0) throw new Error(`ffmpeg failed: ${(r.stderr || '').trim().split('\n').slice(-4).join('\n')}`);
}

/** Renders the sheet to `out`; tiles go to `scratch` and are returned for the caller to delete by name. */
export function renderSheet({ ffmpeg, rows, duration, out, scratch, label = true }) {
  const tiles = [];
  for (const row of rows) {
    sheetTimes(duration(row.video)).forEach((t, i) => {
      const tile = join(scratch, `tile-${row.mode}-${i}.png`);
      const text = `${row.mode} ${stamp(t)}`.replace(/:/g, '\\:');
      const vf = `scale=${TILE.w}:${TILE.h}:flags=lanczos${label ? `,drawtext=fontfile='${FONT}':text='${text}':x=8:y=8:fontsize=18:fontcolor=white:box=1:boxcolor=black@0.55:boxborderw=4` : ''}`;
      ff(ffmpeg, ['-ss', String(t), '-i', row.video, '-frames:v', '1', '-vf', vf, tile]);
      tiles.push(tile);
    });
  }
  const inputs = tiles.flatMap((t) => ['-i', t]);
  ff(ffmpeg, [...inputs, '-filter_complex', `xstack=inputs=${tiles.length}:grid=${SHEET.columns}x${rows.length}`, '-frames:v', '1', out]);
  return tiles;
}
