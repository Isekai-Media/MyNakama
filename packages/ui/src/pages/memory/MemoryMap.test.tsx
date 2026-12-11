/** The map, drawn by the kit DotMap: a dot per note in its domain's colour, a line per link or shared tag, and
 *  hovering a dot shows the note's title and first line. Colours are theme tokens (dark and light). */
import { beforeEach, expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';
const h = vi.hoisted(() => ({ state: [] as any[], slot: 0, effects: [] as Array<() => unknown>, graph: vi.fn() }));
vi.mock('react', async (original) => ({ ...(await original<typeof import('react')>()),
  useState: (initial: any) => { const i = h.slot++; if (!(i in h.state)) h.state[i] = initial; return [h.state[i], (v: any) => { h.state[i] = typeof v === 'function' ? v(h.state[i]) : v; }]; },
  useEffect: (fn: () => unknown) => { h.effects.push(fn); },
  useMemo: (fn: () => unknown) => fn(),
}));
vi.mock('../../api/memory.ts', () => ({ getMemoryGraph: h.graph }));
import { MemoryMap } from './MemoryMap.tsx';

function elements(node: any): ReactElement<any>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!node || typeof node !== 'object') return [];
  // The kit's DotMap is called, so the dots and lines it draws are found too.
  if (typeof node.type === 'function') return [node, ...elements(node.type(node.props))];
  return [node, ...elements(node.props?.children)];
}
const text = (n: ReactElement<any>): string => [n.props?.children].flat().filter((c) => typeof c === 'string').join('');
const open = vi.fn();
function render() { h.slot = 0; return elements(MemoryMap({ onOpen: open })); }

beforeEach(async () => {
  h.state = []; h.effects = []; open.mockReset();
  h.graph.mockReset().mockResolvedValue({
    nodes: [
      { path: 'people/sam.md', title: 'Sam', category: 'people', firstLine: 'Chatted twice.', updated: null },
      { path: 'games/hades.md', title: 'Hades', category: 'games', firstLine: 'Escaped once.', updated: null },
    ],
    edges: [{ from: 'people/sam.md', to: 'games/hades.md', kind: 'tag' }],
  });
  render(); h.effects[0]!();
  await vi.waitFor(() => expect(h.graph).toHaveBeenCalled());
  for (let i = 0; i < 5; i++) await Promise.resolve();
});

it('a dot per note, a line per edge, drawn by the kit DotMap', () => {
  const nodes = render();
  expect(nodes.some((n) => n.type === 'svg')).toBe(true);
  expect(nodes.filter((n) => n.type === 'circle')).toHaveLength(2);
  expect(nodes.filter((n) => n.type === 'line')).toHaveLength(1);
});

it('colours come from the theme tokens, so dark and light both work', () => {
  const dots = render().filter((n) => n.type === 'circle');
  for (const d of dots) expect(String(d.props.className)).toMatch(/fill-(accent|accent-2|ok|attention|action|ink-muted) /);
  const line = render().find((n) => n.type === 'line')!;
  expect(String(line.props.className)).toMatch(/stroke-(accent|line) /);
});

it('hovering a dot shows its title and first line; a click opens the note', () => {
  const sam = render().find((n) => n.type === 'circle' && n.props['aria-label'] === 'Sam')!;
  sam.props.onMouseEnter();
  const nodes = render();
  expect(nodes.some((n) => text(n) === 'Sam')).toBe(true);
  expect(nodes.some((n) => text(n) === 'Chatted twice.')).toBe(true);
  sam.props.onClick();
  expect(open).toHaveBeenCalledWith('people/sam.md');
});

it('the domain names label their patches', () => {
  const nodes = render();
  expect(nodes.some((n) => n.type === 'text' && text(n) === 'People')).toBe(true);
  expect(nodes.some((n) => n.type === 'text' && text(n) === 'Days')).toBe(true);
});
