/** The persistent studio (2026-11-03: "load the studio and let it stay persistent throughout the app"): mounted the
 *  first time Companions is shown, then kept for the session, hidden (never unmounted) while another section shows. */
import { beforeEach, expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';

const h = vi.hoisted(() => ({ path: '/', seed: [] as unknown[], set: vi.fn() }));
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  useState: (init: unknown) => [h.seed.length > 0 ? h.seed.shift() : init, h.set],
}));
vi.mock('react-router-dom', () => ({ useLocation: () => ({ pathname: h.path }) }));
import { CompanionStudioLazy, StudioHost, studioShown } from './StudioHost.tsx';

function elements(node: any): ReactElement<any>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!node || typeof node !== 'object') return [];
  return [node, ...elements(node.props?.children)];
}
/** Render the host at a path, `visited` being what an earlier render stored. */
function at(path: string, visited: boolean): ReactElement<any> | null {
  h.path = path;
  h.seed = [visited];
  return StudioHost() as ReactElement<any> | null;
}
const studio = (tree: ReactElement<any> | null) => elements(tree).find((n) => n.type === CompanionStudioLazy);

beforeEach(() => { h.seed = []; h.set.mockReset(); });

it('shows on Companions only: the Humanoid studio and the popped-out preview are other routes', () => {
  expect(studioShown('/companions')).toBe(true);
  expect(studioShown('/companions/')).toBe(true);
  for (const p of ['/', '/chat', '/personas', '/personas/tovar', '/companions/humanoid', '/companions/preview', '/settings']) expect(studioShown(p)).toBe(false);
});

it('never visited: nothing is mounted (the studio and three.js load on the first visit, a deep link included)', () => {
  expect(at('/chat', false)).toBeNull();
  const first = at('/companions', false);
  expect(studio(first)?.props.hidden).toBe(false);
  expect(h.set).toHaveBeenCalledWith(true);
});

it('a section change hides the same studio instead of unmounting it, and the return shows it again', () => {
  const shown = at('/companions', true);
  const away = at('/chat', true);
  const back = at('/companions', true);
  // The same element at the same place in every render: React keeps the instance (and its preview iframe) alive.
  for (const tree of [shown, away, back]) {
    expect(tree?.type).toBe('div');
    expect(studio(tree)).toBeDefined();
  }
  expect([shown, away, back].map((t) => t?.props.hidden)).toEqual([false, true, false]);
  expect([shown, away, back].map((t) => studio(t)?.props.hidden)).toEqual([false, true, false]);
  expect(shown?.key).toBe(away?.key);
});
