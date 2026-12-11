import { beforeEach, expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';
const h = vi.hoisted(() => ({ snapshot: null as any, save: vi.fn(), profile: 'streamer' as any, desktop: false as boolean | undefined }));
vi.mock('../../store/settings.ts', () => ({
  useSettings: (pick: (s: any) => unknown) => pick({ snapshot: h.snapshot, save: h.save, error: null }),
}));
/** The daemon's answer: `desktop` undefined = not read from the daemon yet. */
const offerOf = () => (h.desktop === undefined ? undefined : { profile: h.profile, profiles: ['streamer', 'desktop'], modules: [],
  choices: [{ id: 'streamer', available: true }, { id: 'desktop', available: h.desktop }] });
vi.mock('../../store/profile.ts', () => ({ useProfile: (pick: (s: any) => unknown) => pick({ profile: h.profile, snapshot: offerOf() }) }));
import { DesktopTab, DESKTOP_ROWS } from './DesktopTab.tsx';
import { DESKTOP_UNLOCK_LINE } from '../../lib/profile.ts';

function elements(node: any): ReactElement<any>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!node || typeof node !== 'object') return [];
  return [node, ...elements(node.props?.children)];
}
const text = (n: ReactElement<any>): string => [n.props?.children].flat().filter((c) => typeof c === 'string').join('');
const prefs = { size: 1, monitor: 'D2', quietHours: { enabled: false, start: '22:00', end: '08:00' }, sleepWhenFullscreen: false };
const rows = () => elements(DesktopTab()).filter((n) => DESKTOP_ROWS.includes(n.type as never));

beforeEach(() => {
  h.snapshot = { settings: { companion: prefs } };
  h.profile = 'streamer';
  h.desktop = false; // most tests describe a daemon that does not offer desktop
  h.save.mockReset();
});

it('holds every desktop setting: Monitor, Sleep when fullscreen and Show FPS counter, each one entry', () => {
  expect(DESKTOP_ROWS.map((r) => r.name)).toEqual(['MonitorRow', 'SleepRow', 'ShowFpsControl']);
  expect(rows()).toHaveLength(3);
});

it('Show FPS counter is the same one control Settings › Streamer shows, handed the tab\'s prefs, save and lock', () => {
  h.desktop = true;
  const fps = rows()[2]!;
  expect(fps.props.prefs).toEqual(prefs);
  fps.props.save({ showFps: true });
  expect(h.save).toHaveBeenCalledWith({ companion: { showFps: true } });
});

it('the daemon offers desktop on this branch: the settings are live for a streamer too', () => {
  h.desktop = true;
  for (const row of rows()) expect(row.props.locked).toBeUndefined();
  rows()[1]!.props.save({ sleepWhenFullscreen: true });
  expect(h.save).toHaveBeenCalledWith({ companion: { sleepWhenFullscreen: true } });
});

it('before the daemon answers, the settings are locked', () => {
  h.desktop = undefined;
  for (const row of rows()) expect(row.props.locked).toBe(DESKTOP_UNLOCK_LINE);
});

it('shows each setting with its saved value, locked, with the one line saying what unlocks it, when the daemon does not offer desktop', () => {
  expect(DESKTOP_UNLOCK_LINE).toBe('Unlocks with desktop mode, which is coming soon.');
  for (const row of rows()) {
    expect(row.props.prefs).toEqual(prefs); // the saved values, as they are
    expect(row.props.locked).toBe(DESKTOP_UNLOCK_LINE);
  }
});

it('a locked setting saves nothing', () => {
  for (const row of rows()) row.props.save({ monitor: 'D9', sleepWhenFullscreen: true });
  expect(h.save).not.toHaveBeenCalled();
});

it('says in one plain line that these wait for desktop mode', () => {
  // The line is the Desktop group's own sentence (the kit's RowGroup), under its heading.
  const group = elements(DesktopTab()).find((n) => n.props?.title === 'Desktop')!;
  expect(String(group.props.description)).toContain('desktop mode');
  expect(elements(DesktopTab()).some((n) => text(n).includes('desktop mode'))).toBe(false);
});

it('on a saved desktop profile the settings are live, so they stay editable', () => {
  h.profile = 'desktop';
  for (const row of rows()) expect(row.props.locked).toBeUndefined();
  rows()[0]!.props.save({ monitor: 'D1' });
  expect(h.save).toHaveBeenCalledWith({ companion: { monitor: 'D1' } });
});

it('waits for the settings before showing the controls', () => {
  h.snapshot = null;
  expect(rows()).toHaveLength(0);
});
