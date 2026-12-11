/** Frame rate, a dropdown (30 / 60 / 120 / Uncapped): 60 shown while unset, a pick saved to companion prefs (the feed
 *  sends it to every renderer). One component, rendered on Settings › Streamer and in the Companion Studio's scene. */
import { beforeEach, expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';
const h = vi.hoisted(() => ({ settings: {} as Record<string, any> }));
vi.mock('react', async (original) => ({ ...(await original<typeof import('react')>()), useEffect: () => undefined }));
vi.mock('../store/settings.ts', () => {
  const useSettings = (pick: (s: any) => unknown) => pick(h.settings);
  useSettings.getState = () => h.settings;
  return { useSettings };
});
import { FrameCapControl } from './FrameCapControl.tsx';
import { FRAME_CAP_UNCAPPED } from '../lib/companionPrefs.ts';

function elements(node: any): ReactElement<any>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!node || typeof node !== 'object') return [];
  if (typeof node.type === 'function') return elements(node.type(node.props));
  return [node, ...elements(node.props?.children)];
}
const text = (node: any): string => (typeof node === 'string' ? node : Array.isArray(node) ? node.map(text).join('') : node?.props ? text(node.props.children) : '');
const select = (props: Parameters<typeof FrameCapControl>[0] = {}) => elements(FrameCapControl(props)).find((n) => n.type === 'select')!;
const options = () => elements(select().props.children).filter((n) => n.type === 'option');
const pick = (value: string) => select().props.onChange({ target: { value } });

beforeEach(() => {
  h.settings = { snapshot: { settings: { companion: { frameCap: null } } }, save: vi.fn(), load: vi.fn() };
});

it('is a labelled dropdown of 30 fps, 60 fps, 120 fps and Uncapped, with 60 chosen while unset', () => {
  const label = elements(FrameCapControl({})).find((n) => n.type === 'label')!;
  expect(text(label)).toContain('Frame rate');
  expect(options().map(text)).toEqual(['30 fps', '60 fps', '120 fps', 'Uncapped']);
  expect(select().props.value).toBe('60');
});

it('shows a saved 30 (the old default) and a saved uncapped', () => {
  h.settings.snapshot.settings.companion.frameCap = 30;
  expect(select().props.value).toBe('30');
  h.settings.snapshot.settings.companion.frameCap = FRAME_CAP_UNCAPPED;
  expect(select().props.value).toBe(String(FRAME_CAP_UNCAPPED));
});

it('a pick is saved to companion prefs as a number, uncapped as its number', () => {
  pick('120');
  expect(h.settings.save).toHaveBeenCalledWith({ companion: { frameCap: 120 } });
  pick(String(FRAME_CAP_UNCAPPED));
  expect(h.settings.save).toHaveBeenCalledWith({ companion: { frameCap: FRAME_CAP_UNCAPPED } });
  pick('30');
  expect(h.settings.save).toHaveBeenCalledWith({ companion: { frameCap: 30 } });
});

it('a value outside the four saves nothing', () => {
  pick('144');
  expect(h.settings.save).not.toHaveBeenCalled();
});

it('says in one plain sentence what the chosen cap does and that an overlay link can set its own', () => {
  const sentence = elements(FrameCapControl({})).find((n) => n.type === 'p');
  expect(text(sentence)).toMatch(/fps=/);
  expect(text(sentence)).toMatch(/60/);
});

it('compact (the Studio scene strip): no paragraph, the sentence rides as the title', () => {
  const nodes = elements(FrameCapControl({ compact: true }));
  expect(nodes.some((n) => n.type === 'p')).toBe(false);
  expect(nodes.some((n) => typeof n.props?.title === 'string' && /fps=/.test(n.props.title))).toBe(true);
});
