import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, relative } from 'node:path';
import {
  SCENE_SLUG_FALLBACK, SCENE_SLUG_MAX_CHARS, SCREENSHOTS_SUBDIR, dayName, directlyInside, keepLook, pruneDays, sceneSlug,
  screenshotStats, screenshotsRoot, shotPath, timeName,
} from './screenshotHome.js';

let home: string;
let root: string;
let looks: string;
const logs: Array<{ fields: Record<string, unknown>; msg: string }> = [];
const log = (fields: Record<string, unknown>, msg: string) => { logs.push({ fields, msg }); };
/** 2026-11-20 21:07:05 local. */
const AT = new Date(2026, 10, 20, 21, 7, 5).getTime();

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'nk-shots-test-'));
  root = screenshotsRoot(home);
  looks = join(home, 'scene-look');
  mkdirSync(looks, { recursive: true });
  logs.length = 0;
});
afterEach(() => rmSync(home, { recursive: true, force: true }));

const look = (name = 'scene-look-1.jpg', bytes = 'jpeg-bytes'): string => {
  const p = join(looks, name);
  writeFileSync(p, bytes);
  return p;
};
const day = (name: string, files: Record<string, string> = { '120000-scene.jpg': 'x' }): string => {
  const d = join(root, name);
  mkdirSync(d, { recursive: true });
  for (const [f, body] of Object.entries(files)) writeFileSync(join(d, f), body);
  return d;
};

describe('the path builder', () => {
  it('is <dataDir>/screenshots/obs/YYYY-MM-DD/<HHmmss>-<scene>.jpg, in local time', () => {
    expect(root).toBe(join(home, 'screenshots', 'obs'));
    expect(SCREENSHOTS_SUBDIR).toBe(join('screenshots', 'obs'));
    expect(dayName(AT)).toBe('2026-11-20');
    expect(timeName(AT)).toBe('210705');
    expect(shotPath(root, AT, 'Gaming')).toBe(join(root, '2026-11-20', '210705-Gaming.jpg'));
    expect(shotPath(root, AT, 'Gaming', 3)).toBe(join(root, '2026-11-20', '210705-Gaming-3.jpg'));
  });

  it('pads the day and the time', () => {
    const early = new Date(2027, 0, 2, 3, 4, 5).getTime();
    expect(dayName(early)).toBe('2027-01-02');
    expect(timeName(early)).toBe('030405');
  });
});

describe('the scene name sanitiser', () => {
  const hostile = [
    '../../../Windows/System32/evil', '..\\..\\x', 'C:\\Users\\x\\a', '/etc/passwd', 'a\u0000b', 'line\nbreak\r\x1b[31m',
    'game.jpg.exe', 'scene:stream', 'CON', '   ', '...', '', '💀💀💀', 'x'.repeat(600), 'a/../../b', '\\\\server\\share',
  ];
  it.each(hostile)('keeps %j inside its day folder with one .jpg extension', (scene) => {
    const slug = sceneSlug(scene);
    expect(slug).toMatch(/^[\p{L}\p{N}_-]+$/u);
    expect(Array.from(slug).length).toBeLessThanOrEqual(SCENE_SLUG_MAX_CHARS);
    const p = shotPath(root, AT, scene);
    expect(dirname(p)).toBe(join(root, '2026-11-20'));
    expect(directlyInside(join(root, '2026-11-20'), p)).toBe(true);
    expect(basename(p).endsWith('.jpg')).toBe(true);
    expect(basename(p).split('.').length).toBe(2);
  });

  it('keeps a plain name as written and folds other runs to one dash', () => {
    expect(sceneSlug('Just Chatting')).toBe('Just-Chatting');
    expect(sceneSlug('BRB  --  back soon!')).toBe('BRB-back-soon');
    expect(sceneSlug('ゲーム 配信')).toBe('ゲーム-配信');
    expect(sceneSlug('!!!')).toBe(SCENE_SLUG_FALLBACK);
  });

  it('directlyInside refuses the folder itself, a parent, and a nested path', () => {
    const d = join(root, '2026-11-20');
    expect(directlyInside(d, d)).toBe(false);
    expect(directlyInside(d, join(d, '..', 'x.jpg'))).toBe(false);
    expect(directlyInside(d, join(d, 'a', 'x.jpg'))).toBe(false);
    expect(directlyInside(d, join(d, 'x.jpg'))).toBe(true);
  });
});

describe('the move-or-delete', () => {
  it('moves the look into today\'s folder: one copy, none left in scene-look', async () => {
    const src = look();
    const kept = await keepLook(src, root, AT, 'Gaming', log);
    expect(kept).toBe(join(root, '2026-11-20', '210705-Gaming.jpg'));
    expect(readFileSync(kept!, 'utf8')).toBe('jpeg-bytes');
    expect(existsSync(src)).toBe(false);
    expect(readdirSync(looks)).toEqual([]);
    expect(logs).toEqual([]);
  });

  it('never replaces a picture already there: the second of the same second gets -2', async () => {
    const first = await keepLook(look('a.jpg', 'one'), root, AT, 'Gaming', log);
    const second = await keepLook(look('b.jpg', 'two'), root, AT, 'Gaming', log);
    expect(basename(second!)).toBe('210705-Gaming-2.jpg');
    expect(readFileSync(first!, 'utf8')).toBe('one');
    expect(readFileSync(second!, 'utf8')).toBe('two');
  });

  it('deletes the look and logs when the move fails (the root is a file)', async () => {
    mkdirSync(dirname(root), { recursive: true });
    writeFileSync(root, 'not a folder');
    const src = look();
    expect(await keepLook(src, root, AT, 'secret scene words', log)).toBeNull();
    expect(existsSync(src)).toBe(false);
    expect(logs).toHaveLength(1);
    expect(logs[0]!.msg).toMatch(/could not be kept and was deleted/);
    expect(JSON.stringify(logs[0]!.fields)).not.toContain('secret scene words');
    expect(logs[0]!.fields.removed).toBe(true);
  });

  it('never writes through a day folder that is a junction: the look is deleted, the target untouched', async () => {
    const outside = mkdtempSync(join(tmpdir(), 'nk-shots-outside-'));
    try {
      mkdirSync(root, { recursive: true });
      symlinkSync(outside, join(root, '2026-11-20'), 'junction');
      const src = look();
      expect(await keepLook(src, root, AT, 'Gaming', log)).toBeNull();
      expect(existsSync(src)).toBe(false);
      expect(readdirSync(outside)).toEqual([]);
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });

  it('a look already gone (a missing source) leaves nothing and logs once', async () => {
    expect(await keepLook(join(looks, 'gone.jpg'), root, AT, 'Gaming', log)).toBeNull();
    expect(logs).toHaveLength(1);
    expect(readdirSync(join(root, '2026-11-20'))).toEqual([]);
  });
});

describe('the counts', () => {
  it('counts the .jpg files in day folders only, never through a link', async () => {
    day('2026-11-19', { '1-a.jpg': '12345', '2-b.jpg': '123' });
    day('2026-11-20', { '1-a.jpg': '1', 'notes.txt': 'xxxxxxxx' });
    day('not-a-day', { '1-a.jpg': '1234567890' });
    const outside = mkdtempSync(join(tmpdir(), 'nk-shots-outside-'));
    try {
      writeFileSync(join(outside, 'big.jpg'), 'y'.repeat(1000));
      symlinkSync(outside, join(root, '2026-11-01'), 'junction');
      expect(await screenshotStats(root)).toEqual({ count: 3, bytes: 9, days: 2 });
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });

  it('is nothing for a folder that does not exist yet', async () => {
    expect(await screenshotStats(root)).toEqual({ count: 0, bytes: 0, days: 0 });
  });
});

describe('the keep-the-last-N-days prune', () => {
  const NOW = new Date(2026, 10, 20, 9, 0, 0).getTime();

  it('keeps everything by default (null)', async () => {
    day('2020-01-01');
    expect(await pruneDays(root, null, NOW, log)).toEqual([]);
    expect(existsSync(join(root, '2020-01-01'))).toBe(true);
  });

  it('keeps the last N calendar days, today counted, and removes older day folders whole', async () => {
    for (const d of ['2026-11-17', '2026-11-18', '2026-11-19', '2026-11-20']) day(d);
    expect(await pruneDays(root, 2, NOW, log)).toEqual(['2026-11-17', '2026-11-18']);
    expect(readdirSync(root).sort()).toEqual(['2026-11-19', '2026-11-20']);
  });

  it('keeps 1 day as today only, across a month and a year boundary', async () => {
    day('2026-12-31');
    day('2027-01-01');
    expect(await pruneDays(root, 1, new Date(2027, 0, 1, 0, 30).getTime(), log)).toEqual(['2026-12-31']);
  });

  it('never touches a name that is not a day, a file, or anything outside the root', async () => {
    day('2019-01-01');
    day('keep-me');
    writeFileSync(join(root, '2018-01-01'), 'a file named like a day');
    const sibling = join(dirname(root), '2017-01-01');
    mkdirSync(sibling, { recursive: true });
    expect(await pruneDays(root, 1, NOW, log)).toEqual(['2019-01-01']);
    expect(existsSync(join(root, 'keep-me'))).toBe(true);
    expect(existsSync(join(root, '2018-01-01'))).toBe(true);
    expect(existsSync(sibling)).toBe(true);
  });

  it('never follows a junction named like an old day, and never removes it', async () => {
    const outside = mkdtempSync(join(tmpdir(), 'nk-shots-outside-'));
    try {
      writeFileSync(join(outside, 'precious.txt'), 'keep');
      mkdirSync(root, { recursive: true });
      symlinkSync(outside, join(root, '2001-01-01'), 'junction');
      expect(await pruneDays(root, 1, NOW, log)).toEqual([]);
      expect(readFileSync(join(outside, 'precious.txt'), 'utf8')).toBe('keep');
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });

  it('removing an old day folder never follows a junction inside it', async () => {
    const outside = mkdtempSync(join(tmpdir(), 'nk-shots-outside-'));
    try {
      writeFileSync(join(outside, 'precious.txt'), 'keep');
      const old = day('2001-01-01');
      symlinkSync(outside, join(old, 'inner'), 'junction');
      expect(await pruneDays(root, 1, NOW, log)).toEqual(['2001-01-01']);
      expect(existsSync(old)).toBe(false);
      expect(readFileSync(join(outside, 'precious.txt'), 'utf8')).toBe('keep');
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });

  it('prunes nothing when the root itself is a junction', async () => {
    const outside = mkdtempSync(join(tmpdir(), 'nk-shots-outside-'));
    try {
      mkdirSync(join(outside, '2001-01-01'));
      mkdirSync(dirname(root), { recursive: true });
      symlinkSync(outside, root, 'junction');
      expect(await pruneDays(root, 1, NOW, log)).toEqual([]);
      expect(existsSync(join(outside, '2001-01-01'))).toBe(true);
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });

  it('refuses a keepDays that is not a whole day count', async () => {
    day('2001-01-01');
    for (const bad of [0, -1, 1.5, Number.NaN]) expect(await pruneDays(root, bad, NOW, log)).toEqual([]);
    expect(relative(root, join(root, '2001-01-01'))).toBe('2001-01-01');
    expect(existsSync(join(root, '2001-01-01'))).toBe(true);
  });
});
