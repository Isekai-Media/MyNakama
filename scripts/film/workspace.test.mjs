/**
 * Where the film tool looks outside its checkout: only where two environment variables say.
 * NAKAMA_FILM_WORKSPACE names the workspace whose take flag holds a take; unset, there is no flag check
 * and nothing climbs above the checkout. NAKAMA_FILM_SHEET_DIR names the contact-sheet folder; unset, sheets go to
 * `scripts/film/sheets/` inside the checkout, which git ignores.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { delimiter, join, resolve } from 'node:path';
import * as machine from './lib/machine.mjs';
import * as args from './lib/args.mjs';

const here = import.meta.dirname;
const SHEET_NAME = `${args.SHEET.series} — contact sheet r3.png`;

test('set: the flag is read in the named workspace, and the sheet goes to the named folder', () => {
  const env = { NAKAMA_FILM_WORKSPACE: 'ws', NAKAMA_FILM_SHEET_DIR: 'sheets-out' };
  const root = machine.workspaceRoot(env);
  assert.equal(root, resolve('ws'));
  const asked = [];
  const held = machine.streamerModeHeld(root, (p) => { asked.push(p); return true; });
  assert.equal(held, true);
  assert.deepEqual(asked, [join(resolve('ws'), '.system', 'streamer-mode')]);
  assert.equal(args.sheetPath(machine.sheetDir('checkout', env), 3), join(resolve('sheets-out'), SHEET_NAME));
});

test('unset: no flag check at all, and the sheet goes to the gitignored folder in the checkout', () => {
  const root = machine.workspaceRoot({});
  assert.equal(root, null);
  const asked = [];
  assert.equal(machine.streamerModeHeld(root, (p) => { asked.push(p); return true; }), false);
  assert.deepEqual(asked, []);
  assert.equal(args.sheetPath(machine.sheetDir('checkout', {}), 3), join('checkout', 'scripts', 'film', 'sheets', SHEET_NAME));
  assert.match(readFileSync(join(here, '.gitignore'), 'utf8'), /^sheets\/$/m);
});

test('the tool names no one: no workspace finder, no vault path, no personal name in its source', () => {
  // The one root the tool knows is the variable's; nothing else in machine.mjs finds a root.
  assert.deepEqual(Object.keys(machine).filter((k) => /root/i.test(k)), ['workspaceRoot']);
  // The old workspace's owner name, built from char codes so this file carries no name of its own.
  const owner = new RegExp(String.fromCharCode(114, 117, 100, 121), 'i');
  for (const file of ['lib/machine.mjs', 'lib/args.mjs', 'energy-clip.mjs']) {
    const source = readFileSync(join(here, file), 'utf8');
    assert.doesNotMatch(source, owner, file);
    assert.doesNotMatch(source, /notes\//, file);
  }
});

test('ffmpeg: the named folder first, then PATH; never a fallback under another product\'s folder', () => {
  const env = { NAKAMA_FFMPEG_DIR: 'ff', PATH: ['p1', 'p2'].join(delimiter), LOCALAPPDATA: 'lad' };
  const asked = [];
  const only = (dir) => (p) => { asked.push(p); return p.startsWith(join(dir, 'ff')); };
  assert.deepEqual(machine.resolveFfmpeg(env, 'win32', only('ff')), { ffmpeg: join('ff', 'ffmpeg.exe'), ffprobe: join('ff', 'ffprobe.exe') });
  assert.deepEqual(machine.resolveFfmpeg(env, 'linux', only('p2')), { ffmpeg: join('p2', 'ffmpeg'), ffprobe: join('p2', 'ffprobe') });
  asked.length = 0;
  assert.throws(() => machine.resolveFfmpeg(env, 'win32', only('none')), /NAKAMA_FFMPEG_DIR or on PATH/);
  assert.ok(asked.every((p) => !p.startsWith('lad')), 'LOCALAPPDATA is never looked in');
});
