/** The persistent studio's wiring (Nakama talks A): the Companion Studio is not a route element (a route change would
 *  unmount it); the Layout holds its host beside the section outlet, so a section change only hides it. */
import { expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';

vi.mock('react', async (original) => ({ ...(await original<typeof import('react')>()), useEffect: () => undefined }));
vi.mock('../hooks/useHealthPoll.ts', () => ({ useHealthPoll: () => undefined }));
vi.mock('../hooks/useDaemonWs.ts', () => ({ useDaemonWs: () => undefined }));
vi.mock('../store/connection.ts', () => ({ useConnection: (pick: (s: unknown) => unknown) => pick({ daemon: 'connected', health: null }) }));
vi.mock('../store/profile.ts', () => ({ useProfile: (pick: (s: unknown) => unknown) => pick({ profile: 'streamer' }) }));
// The terminal page loads xterm, which needs a browser; the routes are what is read here.
vi.mock('../pages/PersonaCli.tsx', () => ({ PersonaCli: () => null }));
import { Outlet, Route } from 'react-router-dom';
import { Layout } from './Layout.tsx';
import { App } from '../App.tsx';
import { StudioHost } from '../pages/companions/StudioHost.tsx';
import { VoicePlayer } from '../voice/VoicePlayer.tsx';
import { TalkHost } from '../voice/TalkHost.tsx';

function elements(node: any): ReactElement<any>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!node || typeof node !== 'object') return [];
  return [node, ...elements(node.props?.children)];
}

it('the Layout holds the studio host beside the outlet, inside the main area', () => {
  const main = elements(Layout()).find((n) => n.type === 'main')!;
  const kids = elements(main.props.children);
  expect(kids.some((n) => n.type === Outlet)).toBe(true);
  expect(kids.some((n) => n.type === StudioHost)).toBe(true);
  expect(kids.filter((n) => n.type === VoicePlayer)).toHaveLength(1);
  expect(kids.filter((n) => n.type === TalkHost)).toHaveLength(1);
  expect(elements(kids.find(n => n.type === Outlet)?.props.children).some(n => n.type === TalkHost)).toBe(false);
});

it('the companions route only claims the address; the Humanoid studio left with VRM, so it has no route', () => {
  const routes = elements(App()).filter((n) => n.type === Route);
  const companions = routes.find((r) => r.props.path === 'companions')!;
  expect(companions.props.element).toBeNull();
  // The Humanoid studio left with VRM (V1 ships companions only); its old address falls to Not found.
  expect(routes.some((r) => r.props.path === 'companions/humanoid')).toBe(false);
  expect(routes.find((r) => r.props.path === 'avatar')!.props.element.props.to).toBe('/companions');
});
