/** The one path builder under the knowledge root (KR0 contract rules 2-4; review findings 7a, 7b): every segment is a
 *  constant, the platform enum, or a Name from dateName / idName / slugName; the result stays under the real root. */
import { afterEach, beforeEach, expect, it } from 'vitest';
import { mkdir, mkdtemp, rm, symlink, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import { DEVICE_NAME, SEGMENT, dateName, idName, knowledgeFile, knowledgeWritePath, platformName, slugName, viewerId } from './paths.js';

let root: string;
beforeEach(async () => { root = await mkdtemp(join(tmpdir(), 'nakama-kpaths-')); });
afterEach(async () => { await rm(root, { recursive: true, force: true }); });

it('dateName is the daemon clock date, YYYY-MM-DD', () => {
  expect(dateName(new Date('2026-11-04T23:59:00Z'))).toBe('2026-11-04');
});

it('idName is a fixed prefix and 16 hex of sha256; viewerId keys on (platform, key), case-folded', () => {
  expect(idName('v', 'twitch', '152768710')).toMatch(/^v-[0-9a-f]{16}$/);
  expect(viewerId('twitch', 'AnimeFan42')).toBe(viewerId('twitch', 'animefan42'));
  expect(viewerId('twitch', 'x')).not.toBe(viewerId('kick', 'x'));
  for (const hostile of ['../../x', '..\\x', 'C:\\x', 'con', 'a/b', '\u0000', '[[x]]']) expect(viewerId('twitch', hostile)).toMatch(/^v-[0-9a-f]{16}$/);
});

it('the platform is an enum: anything else is "other", and no platform string reaches a path', () => {
  expect(platformName('Twitch')).toBe('twitch');
  expect(platformName(' youtube ')).toBe('youtube');
  for (const bad of ['../../escape', '..\\..\\escape', 'C:\\x', '/abs', '', null, 7]) expect(platformName(bad)).toBe('other');
});

it('F-SEC-7a: slugName is [a-z0-9-] and never a Windows device name', () => {
  for (const name of ['CON', 'nul', 'Aux', 'COM1', 'lpt9', 'prn']) {
    const s = slugName(name);
    expect(s).toMatch(SEGMENT);
    expect(s).not.toMatch(DEVICE_NAME);
  }
  expect(slugName('Tovar the Dragon')).toBe('tovar-the-dragon');
});

it('knowledgeFile builds <root>/<folders>/<name>.md and refuses a segment outside the rule', () => {
  const name = viewerId('twitch', 'x');
  expect(knowledgeFile(root, ['viewers', 'twitch'], name)).toBe(join(root, 'viewers', 'twitch', `${name}.md`));
  expect(() => knowledgeFile(root, ['viewers', '..' as never], name)).toThrow(/segment/);
  expect(() => knowledgeFile(root, ['viewers'], 'Bad Name' as never)).toThrow(/segment/);
  expect(() => knowledgeFile(root, ['viewers'], 'con' as never)).toThrow(/device/);
  expect(() => knowledgeFile(root, ['nonsense' as never], name)).toThrow(/folder/);
});

it('F-SEC-7b: the write path compares the REAL parent folder: a junction or link out of the root is refused', async () => {
  const outside = await mkdtemp(join(tmpdir(), 'nakama-kpaths-out-'));
  try {
    await symlink(outside, join(root, 'viewers'), 'junction');
    await expect(knowledgeWritePath(root, ['viewers', 'twitch'], viewerId('twitch', 'x'))).rejects.toThrow(/outside the knowledge root/);
    await unlink(join(root, 'viewers')); // the link itself, never through it
    await mkdir(join(root, 'streams'), { recursive: true });
    const ok = await knowledgeWritePath(root, ['streams'], dateName(new Date('2026-11-04T00:00:00Z')));
    expect(ok.startsWith(root + sep)).toBe(true);
  } finally {
    await rm(outside, { recursive: true, force: true });
  }
});
