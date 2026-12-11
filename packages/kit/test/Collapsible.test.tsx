/** The one collapsible section the studio's tabs share: open by default, its open state remembered per viewer through
 *  a store that may refuse (a blocked store only forgets). */
import { expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';
import { Collapsible, SECTION_KEY_PREFIX, loadSectionOpen, saveSectionOpen, type SectionStore } from '../src/components/Collapsible.tsx';

function memory(seed: Record<string, string> = {}): SectionStore & { data: Record<string, string> } {
  const data = { ...seed };
  return { data, getItem: (k) => (k in data ? data[k]! : null), setItem: (k, v) => { data[k] = v; } };
}
const broken: SectionStore = {
  getItem: () => { throw new Error('blocked'); },
  setItem: () => { throw new Error('blocked'); },
};
const text = (node: any): string => (typeof node === 'string' || typeof node === 'number' ? String(node) : Array.isArray(node) ? node.map(text).join('') : node?.props ? text(node.props.children) : '');

it('a section is open by default, with no store, an empty store, or a store that throws', () => {
  expect(loadSectionOpen('movement.events', null)).toBe(true);
  expect(loadSectionOpen('movement.events', memory())).toBe(true);
  expect(loadSectionOpen('movement.events', broken)).toBe(true);
});

it('a closed section is remembered by its id, and opening it again is remembered too', () => {
  const store = memory();
  saveSectionOpen('model.body', false, store);
  expect(store.data[`${SECTION_KEY_PREFIX}model.body`]).toBe('closed');
  expect(loadSectionOpen('model.body', store)).toBe(false);
  expect(loadSectionOpen('voice.pick', store)).toBe(true);
  saveSectionOpen('model.body', true, store);
  expect(loadSectionOpen('model.body', store)).toBe(true);
  expect(() => saveSectionOpen('model.body', false, broken)).not.toThrow();
});

it('renders a details element with its title in the summary and its body as children', () => {
  const node = Collapsible({ id: 'movement.events', title: 'Test stream events', children: <p>body</p>, store: memory() }) as ReactElement<any>;
  expect(node.type).toBe('details');
  expect(node.props['data-section']).toBe('movement.events');
  expect(node.props.open).toBe(true);
  const [summary, body] = node.props.children as ReactElement<any>[];
  expect(summary!.type).toBe('summary');
  expect(text(summary)).toContain('Test stream events');
  expect(text(body)).toBe('body');
});

it('reads its stored state, and a toggle writes the new state under its id', () => {
  const store = memory({ [`${SECTION_KEY_PREFIX}voice.pick`]: 'closed' });
  const node = Collapsible({ id: 'voice.pick', title: 'Voice', children: null, store }) as ReactElement<any>;
  expect(node.props.open).toBe(false);
  node.props.onToggle({ currentTarget: { open: true } });
  expect(loadSectionOpen('voice.pick', store)).toBe(true);
  const set = vi.fn();
  (Collapsible({ id: 'x', title: 'X', children: null, store: { getItem: () => null, setItem: set } }) as ReactElement<any>).props.onToggle({ currentTarget: { open: false } });
  expect(set).toHaveBeenCalledWith(`${SECTION_KEY_PREFIX}x`, 'closed');
});

it('an aside line sits in the summary beside the title', () => {
  const node = Collapsible({ id: 'movement.clips.stay', title: 'Stays', aside: 'Where it rests', children: null, store: null }) as ReactElement<any>;
  expect(text((node.props.children as ReactElement<any>[])[0])).toContain('Where it rests');
});
