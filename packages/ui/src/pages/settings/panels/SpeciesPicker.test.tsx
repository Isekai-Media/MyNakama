import { beforeEach, expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';
const h = vi.hoisted(() => ({ effects: [] as Array<() => unknown>, store: {} as Record<string, any> }));
vi.mock('react', async (original) => ({ ...(await original<typeof import('react')>()),
  useEffect: (fn: () => unknown) => { h.effects.push(fn); },
}));
// The one species store (the Companion Studio's picker reads the same one).
vi.mock('../../../store/species.ts', () => {
  const useSpecies = (pick: (s: any) => unknown) => pick(h.store);
  useSpecies.getState = () => h.store;
  return { useSpecies };
});
import { SpeciesPicker } from './SpeciesPicker.tsx';

function elements(node: any): ReactElement<any>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!node || typeof node !== 'object') return [];
  // A kit component is called, so the elements it draws are found too.
  if (typeof node.type === 'function') return [node, ...elements(node.type(node.props))];
  return [node, ...elements(node.props?.children)];
}
const snap = { species: [{ id: 'alpha', propId: '', name: 'Alpha pup', family: null, birth: null, manifest: 2 }, { id: 'beta', propId: '', name: 'Beta owl', family: null, birth: null, manifest: 2 }], chosen: 'alpha' };
const render = () => elements(SpeciesPicker());

beforeEach(() => {
  h.effects = [];
  h.store = {
    snapshot: snap,
    error: null,
    load: vi.fn(),
    choose: vi.fn(async (id: string) => { h.store.snapshot = { ...snap, chosen: id }; }),
  };
});

it('loads the store on open', () => {
  render(); h.effects[0]!();
  expect(h.store.load).toHaveBeenCalled();
});

it('lists the installed species by their own names, the companion selected', () => {
  const select = render().find((n) => n.type === 'select')!;
  expect(select.props.value).toBe('alpha');
  const options = render().filter((n) => n.type === 'option');
  expect(options.map((o) => o.props.children)).toEqual(['Alpha pup', 'Beta owl']);
});

it('offers only what the daemon lists, each by its own name with no engine mark; the one in use is the selected one (port S10, Part A)', () => {
  const fox = { id: 'fox', propId: '', name: 'Fox', family: 'ground-quadruped', birth: null, manifest: 2 };
  h.store.snapshot = { species: [...snap.species, fox], chosen: 'fox' };
  const options = render().filter((n) => n.type === 'option');
  expect(options.map((o) => o.props.children)).toEqual(['Alpha pup', 'Beta owl', 'Fox']);
  expect(options.map((o) => o.props.value)).toEqual(['alpha', 'beta', 'fox']);
  expect(render().find((n) => n.type === 'select')!.props.value).toBe('fox');
});

it('choosing one saves it by id, through the one store', async () => {
  await render().find((n) => n.type === 'select')!.props.onChange({ target: { value: 'beta' } });
  expect(h.store.choose).toHaveBeenCalledWith('beta');
  expect(render().find((n) => n.type === 'select')!.props.value).toBe('beta');
});

it('a refusal is said under the picker', () => {
  h.store.error = 'choose one of the installed species';
  expect(render().some((n) => n.type === 'p' && n.props.children === 'choose one of the installed species')).toBe(true);
});
