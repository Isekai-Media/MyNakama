/**
 * The base rows the Movement tab shows (energyMoves and the Movement tab read the one rule): a kept clip that
 * stands for a base-set row under its own name is shown with that row. Read from the clips the engine holds
 * (`CompanionEngine.clips`, filled by the same reader), proved on the labelled fixture: the dragon's `spin` is `tail_chase`.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { readManifest } from '../avatar/companion/package/manifestV2.ts';
import { baseRows, baseRowsOf } from './baseRows.ts';
import { movementLabel } from './companionStudio.ts';

const labelled = (): Record<string, unknown> => JSON.parse(readFileSync(new URL('../avatar/companion/fixtures/winged-quadruped/labelled/companion.json', import.meta.url), 'utf8'));

describe('baseRows', () => {
  it('the labelled fixture reads cleanly, and its spin is the row tail_chase; no other clip has a row', () => {
    expect(readManifest(labelled()).reasons).toEqual([]);
    expect([...baseRows(labelled())]).toEqual([['spin', 'tail_chase']]);
  });

  it('reads the engine clips shape: only the clips that carry a row', () => {
    expect([...baseRowsOf([{ name: 'spin', baseRow: 'tail_chase' }, { name: 'walk' }])]).toEqual([['spin', 'tail_chase']]);
  });

  it('a file the engine cannot read has no rows', () => {
    expect(baseRows(null).size).toBe(0);
    expect(baseRows({ manifest: 2, clips: 'nope' }).size).toBe(0);
  });
});

describe('movementLabel with a row', () => {
  it('a kept clip reads as its row beside its own name; without one the label is unchanged', () => {
    expect(movementLabel('spin', 'tail_chase')).toBe('Spin · Tail chase');
    expect(movementLabel('spin')).toBe('Spin');
    expect(movementLabel('stand_to_sit')).toBe('Stand → sit');
  });
});
