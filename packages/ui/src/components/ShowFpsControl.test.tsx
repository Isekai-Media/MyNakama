/** Show FPS counter: ONE switch, one stored value (companion prefs `showFps`, off by default), shown in Settings ›
 *  Desktop (as a desktop row, locked with the others) and beside Frame rate in Settings › Streamer (from the store). */
import { beforeEach, expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';
const h = vi.hoisted(() => ({ settings: {} as Record<string, any> }));
vi.mock('react', async (original) => ({ ...(await original<typeof import('react')>()), useEffect: () => undefined }));
vi.mock('../store/settings.ts', () => {
  const useSettings = (pick: (s: any) => unknown) => pick(h.settings);
  useSettings.getState = () => h.settings;
  return { useSettings };
});
import { ShowFpsControl } from './ShowFpsControl.tsx';
import { DEFAULT_COMPANION_PREFS } from '../lib/companionPrefs.ts';

function elements(node: any): ReactElement<any>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!node || typeof node !== 'object') return [];
  return [node, ...elements(node.props?.children), ...elements(node.props?.control)];
}
const row = (props: Parameters<typeof ShowFpsControl>[0] = {}) => ShowFpsControl(props) as ReactElement<any>;
const toggle = (props: Parameters<typeof ShowFpsControl>[0] = {}) => elements(row(props)).find((n) => n.props && 'checked' in n.props)!;

beforeEach(() => {
  h.settings = { snapshot: { settings: { companion: { ...DEFAULT_COMPANION_PREFS } } }, save: vi.fn(), load: vi.fn() };
});

it('is a labelled switch, "Show FPS counter", with one plain sentence, off by default', () => {
  expect(row().props.label).toBe('Show FPS counter');
  expect(row().props.help).toMatch(/frame rate/i);
  expect(toggle().props.checked).toBe(false);
  expect(toggle().props.label).toBe('Show FPS counter');
});

it('Streamer (no props): reads the store, and a flip saves the companion patch', () => {
  h.settings.snapshot.settings.companion.showFps = true;
  expect(toggle().props.checked).toBe(true);
  toggle().props.onChange(false);
  expect(h.settings.save).toHaveBeenCalledWith({ companion: { showFps: false } });
});

it('Streamer before the settings are read: off, and nothing to save yet', () => {
  h.settings.snapshot = null;
  expect(toggle().props.checked).toBe(false);
});

it('Desktop (a desktop row): the prefs and the save the tab hands it', () => {
  const save = vi.fn();
  const t = toggle({ prefs: { ...DEFAULT_COMPANION_PREFS, showFps: true }, save });
  expect(t.props.checked).toBe(true);
  t.props.onChange(false);
  expect(save).toHaveBeenCalledWith({ showFps: false });
  expect(h.settings.save).not.toHaveBeenCalled();
});

it('locked: shows its value and the line that unlocks it, and saves nothing', () => {
  const save = vi.fn();
  const r = row({ prefs: { ...DEFAULT_COMPANION_PREFS, showFps: true }, save, locked: 'Unlocks with desktop mode.' });
  expect(r.props.note).toBe('Unlocks with desktop mode.');
  const t = toggle({ prefs: { ...DEFAULT_COMPANION_PREFS, showFps: true }, save, locked: 'Unlocks with desktop mode.' });
  expect(t.props.disabled).toBe(true);
  expect(t.props.onChange).toBeUndefined();
});
