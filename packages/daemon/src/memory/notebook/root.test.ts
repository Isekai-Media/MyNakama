/**
 * The notes root: the notebook lives in the Settings notes folder, the old one is
 * copied once, a changed folder is followed, and a note written there by the Brain's own tools shows in the tree.
 * The spoken proof: "start a folder games and a file game-idea" lands on disk and in the notebook.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdir, mkdtemp, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mintSpokenTurn, settledLine } from './door.js';
import { createNotebook, type Notebook } from './index.js';
import { copyLegacyNotebook } from './legacy.js';

const log = { info: () => undefined, warn: () => undefined };
let base: string, nb: Notebook | undefined;
let notesFolder: string;
const exists = (p: string) => stat(p).then(() => true, () => false);

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-21T12:00:00'));
  base = await mkdtemp(join(tmpdir(), 'nakama-nbroot-'));
  notesFolder = join(base, 'Notes', 'notebook');
});
afterEach(async () => {
  await nb?.dispose(); nb = undefined;
  vi.useRealTimers();
  await rm(base, { recursive: true, force: true });
});
const make = async () => {
  const n = createNotebook({ dataDir: () => join(base, 'data'), root: () => notesFolder, log });
  await n.open();
  return n;
};

describe('the legacy copy', () => {
  it('copies the old notebook once, into a missing root only, and never follows a link', async () => {
    const from = join(base, 'old'), to = join(base, 'new');
    await mkdir(join(from, 'games'), { recursive: true });
    await writeFile(join(from, 'games', 'zelda.md'), 'zelda');
    await mkdir(join(base, 'outside'));
    await writeFile(join(base, 'outside', 'secret.md'), 'secret');
    await symlink(join(base, 'outside'), join(from, 'jx'), 'junction');
    expect(await copyLegacyNotebook(from, to)).toBe(1);
    expect(await readFile(join(to, 'games', 'zelda.md'), 'utf8')).toBe('zelda');
    expect(await exists(join(to, 'jx'))).toBe(false);
    await writeFile(join(from, 'games', 'mario.md'), 'mario');
    expect(await copyLegacyNotebook(from, to)).toBe(0);
    expect(await exists(join(to, 'games', 'mario.md'))).toBe(false);
  });
});

describe('the notebook in the notes folder', () => {
  it('opens in the notes folder, carrying the old <dataDir>/notebook over once', async () => {
    await mkdir(join(base, 'data', 'notebook', 'games'), { recursive: true });
    await writeFile(join(base, 'data', 'notebook', 'games', 'zelda.md'), 'zelda');
    nb = await make();
    expect(await nb.owner.root()).toBe(notesFolder);
    expect(await readFile(join(notesFolder, 'games', 'zelda.md'), 'utf8')).toBe('zelda');
  });
  it('follows a changed notes folder at its next use', async () => {
    nb = await make();
    notesFolder = join(base, 'Other', 'notebook');
    expect(await nb.owner.root()).toBe(notesFolder);
  });
  it('a folder and file the Brain writes with its own tools show in the tree with no rescan', async () => {
    nb = await make();
    await nb.owner.tree();
    await mkdir(join(notesFolder, 'games'), { recursive: true });
    await writeFile(join(notesFolder, 'games', 'game-idea.md'), '# Game idea\n');
    const tree = await nb.owner.tree();
    expect(tree.folders).toContain('games');
    expect(tree.files.map((f) => f.path)).toContain('games/game-idea');
  });
});

describe('the spoken proof: "start a folder games and a file game-idea"', () => {
  const SAID = 'start a folder games and a file game-idea, a kingdom game where chat votes every thirty minutes';
  it('through the door (a brain without file tools): asked, kept on his yes, on disk and in the tree', async () => {
    nb = await make();
    await nb.owner.setAskBeforeKeeping(false);
    const r = await nb.remember(mintSpokenTurn(SAID), '[games/game-idea] a kingdom game where chat votes every thirty minutes');
    expect(r).toMatchObject({ ok: true, path: 'games/game-idea', asked: expect.any(String) });
    expect(settledLine(mintSpokenTurn('yes'))).toBe('kept: games/game-idea');
    await nb.idle();
    expect(await readFile(join(notesFolder, 'games', 'game-idea.md'), 'utf8')).toContain('a kingdom game where chat votes every thirty minutes');
    const tree = await nb.owner.tree();
    expect(tree.folders).toContain('games');
    expect(tree.files.map((f) => f.path)).toContain('games/game-idea');
  });
});
