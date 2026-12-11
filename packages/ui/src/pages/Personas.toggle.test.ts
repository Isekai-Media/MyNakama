/** One persona on at a time (Nakama talks D): the daemon turns the others off when one comes on, so the cards read the
 *  list again after either toggle outcome, including a failed stop. */
import { expect, it, vi } from 'vitest';
vi.mock('../store/personas.ts', () => ({ usePersonas: () => undefined }));
vi.mock('./personas/PersonaTile.tsx', () => ({ PersonaTile: () => null }));
import { setEnabled } from './Personas.tsx';

it('turned on: saved, then the list is read again (the others went off)', async () => {
  const calls: string[] = [];
  const update = vi.fn(async () => { calls.push('update'); });
  const refresh = vi.fn(async () => { calls.push('refresh'); });
  await setEnabled('b', true, { update, refresh });
  expect(update).toHaveBeenCalledWith('b', { enabled: true });
  expect(calls).toEqual(['update', 'refresh']);
});

it('turned off: awaits the saved outcome and refreshes actual state', async () => {
  const refresh = vi.fn(async () => undefined);
  await setEnabled('b', false, { update: vi.fn(async () => undefined), refresh });
  expect(refresh).toHaveBeenCalledOnce();
});
it('a failed stop is reported and actual state is refreshed', async () => {
  const refresh = vi.fn(async () => undefined);
  await expect(setEnabled('b', false, { update: async () => { throw Error('CLI exit timeout'); }, refresh })).rejects.toThrow('CLI exit timeout');
  expect(refresh).toHaveBeenCalledOnce();
});

it('a refused turn-on still reads the list (the daemon put the others back) and reports the refusal', async () => {
  const refresh = vi.fn(async () => undefined);
  const update = vi.fn(async () => { throw new Error('b: no usable companion CLI'); });
  await expect(setEnabled('b', true, { update, refresh })).rejects.toThrow('b: no usable companion CLI');
  expect(refresh).toHaveBeenCalled();
});
