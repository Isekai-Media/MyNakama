/** The notebook's safe-name rule (§ D1, § D8.5): a brain-named path is parsed before any disk call. */
import { describe, expect, it } from 'vitest';
import { foldNotePath, NOTEBOOK_PATH_MAX } from './names.js';

describe('foldNotePath: what passes', () => {
  it.each([
    ['games/zelda', 'games/zelda'],
    ['Games/Zelda', 'games/zelda'],
    ['projects/chat   game', 'projects/chat game'],
    ['about-companion', 'about-companion'],
    ['notes/2026-11-14 1803', 'notes/2026-11-14 1803'],
    ['a/b/c/d', 'a/b/c/d'],
    ['under_score', 'under_score'],
  ])('%s folds to %s', (raw, folded) => {
    expect(foldNotePath(raw)).toBe(folded);
  });
});

describe('foldNotePath: every class of D8.5 is refused', () => {
  it.each([
    ['a traversal', '../x'],
    ['a deep traversal', 'a/../../outside-made/z'],
    ['a dot segment', 'a/./b'],
    ['a backslash', 'a\\b'],
    ['a drive letter', 'C:/x'],
    ['a UNC path', '\\\\server\\share'],
    ['an alternate data stream', 'a:stream'],
    ['an 8.3 short name', 'PROGRA~1'],
    ['a device name', 'con'],
    ['a device name, any case', 'NUL'],
    ['a device name as a folder', 'aux/x'],
    ['com0', 'com0'],
    ['lpt9', 'lpt9'],
    ['a trailing dot', 'x.'],
    ['a trailing space', 'x '],
    ['a dot-leading folder', '.obsidian/x'],
    ['any dot in a name', 'x.js'],
    ['a named extension', 'notes/a.md'],
    ['.canvas', '.canvas'],
    ['.md.exe', 'a.md.exe'],
    ['a Unicode lookalike', 'zеlda'],
    ['a 5-segment path', 'a/b/c/d/e'],
    ['a 121-char path', 'a'.repeat(NOTEBOOK_PATH_MAX + 1)],
    ['a 41-char segment', 'a'.repeat(41)],
    ['an empty segment', 'a//b'],
    ['an empty path', ''],
    ['a leading slash', '/a'],
    ['a trailing slash', 'a/'],
    ['a NUL', 'a\u0000b'],
    ['a control character', 'a\u0007b'],
    ['a leading space', ' a'],
    ['not a string', 42],
  ])('%s', (_label, raw) => {
    expect(foldNotePath(raw)).toBeNull();
  });
});

it('a folder path is checked by the same rule (list_notes)', () => {
  expect(foldNotePath('games', { folder: true })).toBe('games');
  expect(foldNotePath('', { folder: true })).toBe('');
  expect(foldNotePath('.obsidian', { folder: true })).toBeNull();
});
