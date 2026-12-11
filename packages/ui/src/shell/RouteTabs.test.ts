/** Which tab is in use for an address: the Settings tabs' rule (General only on its own address). */
import { expect, it } from 'vitest';
import { activeTab } from './RouteTabs.tsx';
import { SETTINGS_TABS } from '../pages/settings/tabs.ts';

it('General is in use only on /settings itself; a section is in use on its address and under it', () => {
  expect(activeTab(SETTINGS_TABS, '/settings')).toBe('general');
  expect(activeTab(SETTINGS_TABS, '/settings/streamer')).toBe('streamer');
  expect(activeTab(SETTINGS_TABS, '/settings/desktop')).toBe('desktop');
  expect(activeTab(SETTINGS_TABS, '/settings/desktop/x')).toBe('desktop');
});

it('a page under Settings that is no tab (More, a panel) marks no tab', () => {
  expect(activeTab(SETTINGS_TABS, '/settings/more')).toBeNull();
  expect(activeTab(SETTINGS_TABS, '/settings/more/knowledge')).toBeNull();
});
