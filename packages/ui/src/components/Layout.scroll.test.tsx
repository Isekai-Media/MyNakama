/** One scroll owner per region (the Overview scrolled twice): the frame never overflows the window, the nav
 *  scrolls inside itself, the section scrolls inside `main`, and `main` contains every absolute descendant so a
 *  section's `sr-only` text can never stretch the document into a second scroll. */
import { expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';

vi.mock('react', async (original) => ({ ...(await original<typeof import('react')>()), useEffect: () => undefined }));
vi.mock('../hooks/useHealthPoll.ts', () => ({ useHealthPoll: () => undefined }));
vi.mock('../hooks/useDaemonWs.ts', () => ({ useDaemonWs: () => undefined }));
vi.mock('../store/connection.ts', () => ({ useConnection: (pick: (s: unknown) => unknown) => pick({ daemon: 'connected', health: null }) }));
vi.mock('../store/profile.ts', () => ({ useProfile: (pick: (s: unknown) => unknown) => pick({ profile: 'streamer' }) }));
vi.mock('../pages/PersonaCli.tsx', () => ({ PersonaCli: () => null }));
import { AppNav } from '../shell/AppNav.tsx';
import { FRAME_CLASS, Layout, NAV_SCROLL_CLASS, SECTION_SCROLL_CLASS } from './Layout.tsx';

function elements(node: any): ReactElement<any>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!node || typeof node !== 'object') return [];
  return [node, ...elements(node.props?.children)];
}
const classes = (c: string) => c.split(/\s+/);

it('the frame is exactly the window and clips, never scrolls', () => {
  const frame = elements(Layout()).find((n) => n.props?.className === FRAME_CLASS)!;
  expect(frame).toBeDefined();
  expect(classes(FRAME_CLASS)).toEqual(expect.arrayContaining(['h-full', 'flex', 'overflow-hidden']));
  expect(FRAME_CLASS).not.toMatch(/overflow-(?:auto|scroll|y-auto)|h-screen|min-h-screen|vh/);
});

it('main owns the section scroll and is the containing block of its absolute descendants', () => {
  const main = elements(Layout()).find((n) => n.type === 'main')!;
  expect(main.props.className).toBe(SECTION_SCROLL_CLASS);
  expect(classes(SECTION_SCROLL_CLASS)).toEqual(expect.arrayContaining(['relative', 'flex-1', 'min-h-0', 'min-w-0', 'overflow-auto', 'overscroll-contain']));
});

it('the nav scrolls inside itself on a wide window and never scrolls the document', () => {
  const nodes = elements(Layout());
  const wrap = nodes.find((n) => n.props?.className === NAV_SCROLL_CLASS)!;
  expect(elements(wrap.props.children).some((n) => n.type === AppNav)).toBe(true);
  expect(classes(NAV_SCROLL_CLASS)).toEqual(expect.arrayContaining(['shrink-0', 'lg:h-full', 'lg:overflow-y-auto', 'overscroll-contain']));
  // The section stays the only scroll owner below lg (the nav is a top row there).
  expect(NAV_SCROLL_CLASS).not.toMatch(/(?:^|\s)overflow-(?:auto|y-auto|scroll)/);
});
