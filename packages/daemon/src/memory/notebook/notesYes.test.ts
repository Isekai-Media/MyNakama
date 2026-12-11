/**
 * PROMISE 3 WIRED: the second brain's held delete is settled
 * by the same spoken-turn mint the notebook's keep is, with the daemon's own transcript of the mic, and its line rides
 * that turn beside the notebook's. No stand-in for the mic: the real `mintSpokenTurn`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { NoteRoot } from '@nakama/contracts/secondBrain';
import { MemoryReader } from '../record/reader.js';
import { MemoryDb } from '../record/store.js';
import { createSecondBrain, type SecondBrain } from '../secondBrain/index.js';
import { endSpokenTurn, mintSpokenTurn, settledLine } from './token.js';

const log = vi.hoisted(() => { const l: Record<string, unknown> = { info: vi.fn(), warn: vi.fn(), debug: vi.fn(), error: vi.fn() }; l.child = () => l; return l; });
vi.mock('../../core/logger.js', () => ({ logger: log }));

let dir: string;
let db: MemoryDb;
let brain: SecondBrain;
const roots = (): Record<NoteRoot, string> => ({ notes: join(dir, 'notes'), notebook: join(dir, 'notebook') });
const chess = () => join(roots().notes, 'mind', 'games', 'chess.md');

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'nakama-notes-yes-'));
  mkdirSync(roots().notebook, { recursive: true });
  mkdirSync(join(roots().notes, 'mind', 'games'), { recursive: true });
  db = MemoryDb.open({ path: join(dir, 'nakama-memory.db') });
  brain = createSecondBrain({
    dataDir: join(dir, 'data'), roots, store: () => db, reader: () => new MemoryReader(db.db), isOn: () => true,
    submit: async () => ({ ok: true, reply: 'OP {"do":"delete","in":"notes","path":"mind/games/chess"}\nSAY Deleted.' }),
  });
  await brain.start();
  writeFileSync(chess(), '# Chess\n\nThe Sicilian.\n');
  await brain.rebuild();
  brain.scientist.ask('delete the chess note');
  await brain.scientist.idle();
});
afterEach(async () => {
  brain.stop();
  await brain.scientist.idle();
  try { db.close(); } catch { /* closed */ }
  rmSync(dir, { recursive: true, force: true });
});

describe('the mint settles the second brain\'s held delete', () => {
  it('a minted "Yes, delete it." deletes the held note, and the turn carries the line', async () => {
    expect(existsSync(chess())).toBe(true);
    const turn = mintSpokenTurn('Yes, delete it.');
    expect(settledLine(turn)).toMatch(/yes heard, deleting notes\/mind\/games\/chess/);
    endSpokenTurn(turn);
    await vi.waitFor(() => expect(existsSync(chess())).toBe(false));
  });

  it('a minted sentence that is not a yes drops it, and a stopped second brain hears nothing', async () => {
    const turn = mintSpokenTurn('I would say maybe add it for like nine PM, ten AM.');
    expect(settledLine(turn)).toMatch(/not a yes/);
    endSpokenTurn(turn);
    brain.stop();
    expect(settledLine(mintSpokenTurn('Yes.'))).toBeNull();
    await new Promise((r) => setTimeout(r, 150));
    expect(existsSync(chess())).toBe(true);
  });
});
