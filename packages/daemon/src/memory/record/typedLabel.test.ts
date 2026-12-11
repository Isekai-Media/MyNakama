/**
 * The talk box's typed line is saved as typed (the ruling on the talk box app):
 * `MicSentenceEvent.typed` is a label on the record, kept in the `mic` row's data on both events of a held sentence,
 * and absent on every spoken line. A label only: nothing else about the row changes.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { MicSentenceFate } from '@nakama/contracts/events';
import { MemoryReader } from './reader.js';
import { MemoryDb } from './store.js';

let dir: string, db: MemoryDb;
let at = 1_000;
const mic = (id: string, text: string, fate: MicSentenceFate, more: Record<string, unknown> = {}) => {
  at += 10;
  db.mic({ type: 'mic.sentence', id, at, heardAt: 1_000, fate, text, personaId: 'p1', ...more });
};
const rows = () => new MemoryReader(db.db).since(0);

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'nakama-typed-record-'));
  db = MemoryDb.open({ path: join(dir, 'nakama-memory.db') });
  at = 1_000;
});
afterEach(() => { db.close(); rmSync(dir, { recursive: true, force: true }); });

describe('a typed line is saved with its typed label', () => {
  it('keeps typed: true beside the fate of a typed sentence', () => {
    mic('t1', 'add milk to the shopping note', 'answered', { typed: true });
    const [t1] = rows();
    expect(t1!.text).toBe('add milk to the shopping note');
    expect(t1!.data).toEqual({ fate: 'answered', at: t1!.data!.at, typed: true });
  });

  it('keeps the label on both events of a held typed sentence', () => {
    mic('t2', 'what is that', 'held', { typed: true, reason: 'busy' });
    expect(rows()[0]!.data).toMatchObject({ fate: 'held', typed: true });
    mic('t2', 'what is that', 'answered', { typed: true, afterHold: true });
    const all = rows();
    expect(all).toHaveLength(1);
    expect(all[0]!.data).toMatchObject({ fate: 'answered', afterHold: true, typed: true });
  });

  it('a spoken line carries no typed key, so the old shape stands', () => {
    mic('s1', 'hello there', 'answered');
    const [s1] = rows();
    expect(s1!.data).not.toHaveProperty('typed');
    expect(s1!.data).toEqual({ fate: 'answered', at: s1!.data!.at });
  });
});
