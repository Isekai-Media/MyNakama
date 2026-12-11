/** One store for the chosen companion: the studio's picker and Settings › Companion read and write the same one. */
import { beforeEach, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({ get: vi.fn(), choose: vi.fn() }));
vi.mock('../api/species.ts', () => ({ getSpecies: api.get, chooseSpecies: api.choose }));

import { useSpecies } from './species.ts';

const snap = (chosen: string) => ({ species: [{ id: 'alpha' }, { id: 'beta' }], chosen });

beforeEach(() => {
  api.get.mockReset();
  api.choose.mockReset();
  useSpecies.setState({ snapshot: null, error: null });
});

it('loads the installed companions and the chosen one', async () => {
  api.get.mockResolvedValue(snap('alpha'));
  await useSpecies.getState().load();
  expect(useSpecies.getState().snapshot?.chosen).toBe('alpha');
});

it('choosing goes to the daemon, and every reader sees the daemon answer', async () => {
  api.choose.mockResolvedValue(snap('beta'));
  await useSpecies.getState().choose('beta');
  expect(api.choose).toHaveBeenCalledWith('beta');
  expect(useSpecies.getState().snapshot?.chosen).toBe('beta');
  expect(useSpecies.getState().error).toBeNull();
});

it('a refused choice keeps the last good answer and says why', async () => {
  useSpecies.setState({ snapshot: snap('alpha') as never });
  api.choose.mockRejectedValue(new Error('choose one of the installed species'));
  await useSpecies.getState().choose('gamma');
  expect(useSpecies.getState().snapshot?.chosen).toBe('alpha');
  expect(useSpecies.getState().error).toBe('choose one of the installed species');
});

it('a manifest v2 companion is chosen by its id like any other, and the store keeps the daemon answer with its mark', async () => {
  const answer = { species: [{ id: 'd3' }, { id: 'fox', manifest: 2 }], chosen: 'fox' };
  api.choose.mockResolvedValue(answer);
  await useSpecies.getState().choose('fox');
  expect(api.choose).toHaveBeenCalledWith('fox');
  expect(useSpecies.getState().snapshot).toBe(answer);
  api.get.mockResolvedValue(answer);
  await useSpecies.getState().load();
  expect(useSpecies.getState().snapshot?.chosen).toBe('fox');
});
