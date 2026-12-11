import { beforeEach, expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';

const h = vi.hoisted(() => ({ profile: 'desktop' as any, path: '/settings', load: vi.fn(), effects: [] as Array<() => unknown> }));

vi.mock('react', async (original) => ({ ...(await original<typeof import('react')>()), useEffect: (fn: () => unknown) => { h.effects.push(fn); } }));
vi.mock('../../store/profile.ts', async () => {
  const { profileSnapshot } = await import('../../shell/moduleSnapshot.fixture.ts');
  return { useProfile: (pick: (s: any) => unknown) => pick({ profile: h.profile, snapshot: profileSnapshot(h.profile) }) };
});
vi.mock('../../store/settings.ts', () => ({ useSettings: Object.assign(() => null, { getState: () => ({ load: h.load }) }) }));
vi.mock('react-router-dom', () => ({ Outlet: function Outlet() { return null; }, useLocation: () => ({ pathname: h.path }) }));
vi.mock('./StreamerSetupPlace.tsx', () => ({ StreamerSetupPlace: function StreamerSetupPlace() { return null; } }));
vi.mock('../../shell/AppPage.tsx', () => ({ AppPage: function AppPage() { return null; } }));
vi.mock('../../shell/AppLink.tsx', () => ({ AppLink: function AppLink() { return null; } }));
vi.mock('../../shell/RouteTabs.tsx', () => ({ RouteTabs: function RouteTabs() { return null; } }));

import { SettingsLayout } from './SettingsLayout.tsx';
import * as tabsModule from './tabs.ts';
import { AppPage } from '../../shell/AppPage.tsx';
import { AppLink } from '../../shell/AppLink.tsx';
import { RouteTabs } from '../../shell/RouteTabs.tsx';
import { Outlet } from 'react-router-dom';
import { StreamerSetupPlace } from './StreamerSetupPlace.tsx';

function elements(node: any): ReactElement<any>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!node || typeof node !== 'object') return [];
  return [node, ...elements(node.props?.lead), ...elements(node.props?.children), ...(node.props?.status ? elements(node.props.status) : [])];
}

const page = () => SettingsLayout() as ReactElement<any>;
const tabList = () => elements(page()).find((n) => n.type === RouteTabs)!.props.tabs as Array<{ to: string; label: string; end?: boolean }>;
const tabs = () => tabList().map((t) => t.to);
const labels = () => tabList().map((t) => t.label);

beforeEach(() => { h.effects = []; h.load.mockReset(); h.path = '/settings'; });

it('is one AppPage titled Settings', () => {
  expect(page().type).toBe(AppPage);
  expect(page().props.title).toBe('Settings');
});

it('loads the settings once', () => {
  SettingsLayout();
  h.effects[0]!();
  expect(h.load).toHaveBeenCalledTimes(1);
});

it('the tabs are one list: General, Desktop, Streamer, each one entry', () => {
  const { SETTINGS_TABS } = tabsModule as unknown as { SETTINGS_TABS: ReadonlyArray<{ id: string; label: string; to: string }> };
  expect(SETTINGS_TABS.map((t) => t.id)).toEqual(['general', 'desktop', 'streamer']);
  expect(SETTINGS_TABS.map((t) => t.to)).toEqual(['/settings', '/settings/desktop', '/settings/streamer']);
});

it.each(['streamer', 'desktop', null, undefined] as const)('every user has General, Desktop and Streamer (profile %j); Streamer is last', (profile) => {
  h.profile = profile;
  expect(tabs()).toEqual(['/settings', '/settings/desktop', '/settings/streamer']);
  expect(labels()).toEqual(['General', 'Desktop', 'Streamer']);
  expect(tabList()[0]!.end).toBe(true); // General is active only on its own address
});

it('a desktop user on the Streamer tab gets the setup place, not the streamer settings', () => {
  h.profile = 'desktop';
  h.path = '/settings/streamer';
  const nodes = elements(page());
  expect(nodes.some((n) => n.type === StreamerSetupPlace)).toBe(true);
  expect(nodes.some((n) => n.type === Outlet)).toBe(false);
});

it('a streamer on the Streamer tab gets the full settings (the route), and every other tab is the route too', () => {
  h.profile = 'streamer';
  h.path = '/settings/streamer';
  expect(elements(page()).some((n) => n.type === Outlet)).toBe(true);
  h.profile = 'desktop';
  for (const path of ['/settings', '/settings/desktop', '/settings/more/voice']) {
    h.path = path;
    const nodes = elements(page());
    expect(nodes.some((n) => n.type === Outlet)).toBe(true);
    expect(nodes.some((n) => n.type === StreamerSetupPlace)).toBe(false);
  }
});

it.each(['streamer', 'desktop', null] as const)('the header carries no profile link, and nothing leads to a profile panel (profile %j)', (profile) => {
  h.profile = profile;
  const page_ = page();
  expect(page_.props.status).toBeUndefined();
  expect(elements(page_).some((n) => n.type === AppLink)).toBe(false);
});

it('the tabs lead the page, so a banner (the stream\'s, on the Streamer tab only) sits under them, never above', () => {
  expect((page().props.lead as ReactElement<any>).type).toBe(RouteTabs);
});
