/** The name in General: saved through PUT /api/settings/user-name; an empty field clears it. */
import { beforeEach, expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';
const h = vi.hoisted(() => ({ state: [] as any[], slot: 0, name: 'Sam' as string | undefined, save: vi.fn(), load: vi.fn() }));
vi.mock('react', async (original) => ({ ...(await original<typeof import('react')>()),
  useState: (initial: any) => { const i = h.slot++; if (!(i in h.state)) h.state[i] = typeof initial === 'function' ? initial() : initial; return [h.state[i], (v: any) => { h.state[i] = v; }]; },
}));
vi.mock('../../../api/userName.ts', async (original) => ({ ...(await original<typeof import('../../../api/userName.ts')>()), saveUserName: h.save }));
vi.mock('../../../store/settings.ts', () => ({
  useSettings: Object.assign((pick: (s: any) => unknown) => pick({ snapshot: { settings: { userName: h.name } } }), { getState: () => ({ load: h.load }) }),
}));
import { Btn, TextField } from '@nakama/kit';
import { NameRow, NAME_NEUTRAL_HINT } from './NameRow.tsx';

function elements(node: any): ReactElement<any>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!node || typeof node !== 'object') return [];
  return [node, ...elements(node.props?.children), ...(node.props?.control ? elements(node.props.control) : [])];
}
const render = () => { h.slot = 0; return elements(NameRow()); };
const field = () => render().find((n) => n.type === TextField)!;
const saveBtn = () => render().find((n) => n.type === Btn && n.props.children === 'Save')!;

beforeEach(() => { h.state = []; h.name = 'Sam'; h.save.mockReset().mockResolvedValue(undefined); h.load.mockReset().mockResolvedValue(undefined); });

it('shows the stored name', () => {
  expect(field().props.value).toBe('Sam');
});

it('saves the typed name, then reads the settings again', async () => {
  field().props.onChange('  Sam Rivers ');
  saveBtn().props.onClick();
  await vi.waitFor(() => expect(h.save).toHaveBeenCalledWith('Sam Rivers'));
  await vi.waitFor(() => expect(h.load).toHaveBeenCalledTimes(1));
});

it('an empty field clears the name to the neutral wording', async () => {
  field().props.onChange('');
  saveBtn().props.onClick();
  await vi.waitFor(() => expect(h.save).toHaveBeenCalledWith(null));
  expect(field().props.hint).toBe(NAME_NEUTRAL_HINT);
});
