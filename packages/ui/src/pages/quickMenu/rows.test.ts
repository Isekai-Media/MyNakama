import { describe, expect, it } from 'vitest';
import { energySentence, quickMenuRows } from './rows.ts';

const walker = { energy: { idle: 'rests', calm: 'sits', lively: 'plays', hyper: 'runs' } };
const flier = { locomotion: { flight: { forward: 'fly' } }, energy: walker.energy };
const twoLevels = { energy: { idle: 'rests', calm: 'sits' } };

const labels = (manifest: unknown, group: 'actions' | 'energy') =>
  quickMenuRows(manifest).filter((row) => row.group === group).map((row) => row.label);

describe('quick menu rows', () => {
  it('a flier gets the six actions, fly and land included, each with its sentence', () => {
    const actions = quickMenuRows(flier).filter((row) => row.group === 'actions');
    expect(actions.map((row) => row.label)).toEqual(['Move left', 'Move right', 'Fly up', 'Land', 'Come here', 'Do a trick']);
    expect(actions.map((row) => row.sentence)).toEqual([
      'Move left a little.', 'Move right a little.', 'Fly up.', 'Land.', 'Come here.', 'Do a trick.',
    ]);
  });

  it('a companion whose package does not say it flies has no Fly up and no Land', () => {
    expect(labels(walker, 'actions')).toEqual(['Move left', 'Move right', 'Come here', 'Do a trick']);
    expect(labels(null, 'actions')).toEqual(['Move left', 'Move right', 'Come here', 'Do a trick']);
  });

  it('energy rows are the package levels in Studio order, and never a fifth', () => {
    expect(labels(walker, 'energy')).toEqual(['Idle', 'Calm', 'Lively', 'Hyper']);
    expect(labels(twoLevels, 'energy')).toEqual(['Idle', 'Calm']);
    const rows = quickMenuRows({ ...walker, energy: { ...walker.energy, any: 'picks its own', jet: 'proof' } });
    expect(rows.map((row) => row.id)).not.toContain('energy-any');
    expect(rows.map((row) => row.id)).not.toContain('energy-jet');
    expect(rows.filter((row) => row.group === 'energy')).toHaveLength(4);
  });

  it('an energy sentence names the level the Brain already knows', () => {
    expect(energySentence('calm')).toBe('Set your energy to calm.');
    expect(quickMenuRows(walker).find((row) => row.id === 'energy-hyper')?.sentence).toBe('Set your energy to hyper.');
  });
});
