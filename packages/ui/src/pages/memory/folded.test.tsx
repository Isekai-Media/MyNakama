/** The General card's sections start collapsed; a person opens them by hand, and that stays. */
import { expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { Collapsible, SECTION_KEY_PREFIX, type SectionStore } from '@nakama/kit';
import type { GeneralView } from '../../api/secondBrain.ts';

const GENERAL = {
  core: { protocol: [{ name: 'SKILL', what: 'a move' }], rules: ['One rule.'] },
  about: {
    you: { which: 'you', text: 'Likes tea.', updatedAt: null, by: null },
    companion: { which: 'companion', text: '', updatedAt: null, by: null },
  },
  map: ['Mind: thinking.'],
  home: { root: 'R', notes: 'R/memories/notes' },
} as unknown as GeneralView;

// The card's state, served in the order it asks: general, book, error, draft, clearing, busy.
const h = vi.hoisted(() => ({ calls: 0 }));
vi.mock('react', async (original) => {
  const real = await original<typeof import('react')>();
  return {
    ...real,
    useState: (v: unknown) => { const i = h.calls++ % 6; return [i === 0 ? GENERAL : v, () => undefined]; },
    useEffect: () => undefined,
    useCallback: (fn: unknown) => fn,
  };
});
vi.mock('./generalView.ts', async (original) => {
  const real = await original<typeof import('./generalView.ts')>();
  return {
    ...real,
    aboutViews: () => [
      { which: 'you', title: 'About you', text: 'Likes tea.', facts: ['Likes tea.'], locked: [], updatedAt: null, by: null },
      { which: 'companion', title: 'About companion', text: '', facts: [], locked: [], updatedAt: null, by: null },
    ],
  };
});
import { GeneralCard } from './GeneralCard.tsx';
import { closedFirst } from './folded.ts';

const memory = (): SectionStore & { held: Map<string, string> } => {
  const held = new Map<string, string>();
  return { held, getItem: (k) => held.get(k) ?? null, setItem: (k, v) => { held.set(k, v); } };
};

it('a section under the store starts closed, and opens once the person opened it (the kit\'s own fold, read as it is)', () => {
  const m = memory();
  const fold = () => renderToStaticMarkup(<Collapsible id="x" title="X" store={closedFirst(m)}><p>inside</p></Collapsible>);
  expect(fold()).not.toContain('open=""');
  closedFirst(m).setItem(`${SECTION_KEY_PREFIX}x`, 'open');
  expect(m.held.get(`${SECTION_KEY_PREFIX}x`)).toBe('open');
  expect(fold()).toContain('open=""');
});

it('with no store at all (a private window), it still starts closed', () => {
  expect(renderToStaticMarkup(<Collapsible id="y" title="Y" store={closedFirst(null)}><p>inside</p></Collapsible>)).not.toContain('open=""');
});

it('Locked core, About you, About companion and Pillars map all start collapsed', () => {
  h.calls = 0;
  const html = renderToStaticMarkup(<GeneralCard />);
  const top = [...html.matchAll(/<details data-kit="collapsible" data-section="(memory\.general\.section\.[a-z.]+)"( open="")?/g)].map((m) => [m[1], !!m[2]]);
  expect(top).toEqual([
    ['memory.general.section.core', false],
    ['memory.general.section.about.you', false],
    ['memory.general.section.about.companion', false],
    ['memory.general.section.map', false],
  ]);
});

it('the "Where it lives" block is gone from General; the folder opens from the Memories card', () => {
  h.calls = 0;
  const html = renderToStaticMarkup(<GeneralCard />);
  expect(html).not.toContain('Where it lives');
  expect(html).not.toContain('Open folder');
});
