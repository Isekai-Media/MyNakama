/** The top strip is the ENVIRONMENT: the world, the lighting, the
 *  stage size and the shadow of this world, with no companion setting in it. */
import { expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';
vi.mock('../../components/FrameCapControl.tsx', () => ({ FrameCapControl: function FrameCapControl() { return null; } }));
import { DESKTOP_GREYED_LINE, StudioStrip, type StripProps } from './StudioStrip.tsx';
import { drawnOnDesktop } from './drawnOnDesktop.ts';
import { FrameCapControl } from '../../components/FrameCapControl.tsx';

function elements(node: any): ReactElement<any>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!node || typeof node !== 'object') return [];
  if (typeof node.type === 'function') return elements(node.type(node.props));
  return [node, ...elements(node.props?.children)];
}
const text = (node: any): string => (typeof node === 'string' || typeof node === 'number' ? String(node) : Array.isArray(node) ? node.map(text).join('') : node?.props ? text(node.props.children) : '');
const props = (over: Partial<StripProps> = {}): StripProps => ({
  stages: [{ id: 'facecam', name: 'Face cam' } as StripProps['stages'][number]],
  world: 'facecam',
  onWorld: () => undefined,
  lighting: 'clock',
  canLight: true,
  onLighting: () => undefined,
  size: '1920x1080',
  screen: null,
  onSize: () => undefined,
  shadow: true,
  onShadow: () => undefined,
  facecam: null,
  ...over,
});
const strip = (over?: Partial<StripProps>) => elements(StudioStrip(props(over)));
const shadowSwitch = (nodes: ReactElement<any>[]) => nodes.find((n) => n.props?.role === 'switch' && n.props['aria-label'] === 'Shadow')!;

it('reads as the environment: a group named so, holding world, lighting, stage size and shadow', () => {
  const nodes = strip();
  expect(nodes[0]!.props.role).toBe('group');
  expect(nodes[0]!.props['aria-label']).toBe('Environment');
  for (const label of ['World', 'Lighting', 'Stage size', 'Shadow']) expect(nodes.some((n) => n.type === 'span' && text(n) === label)).toBe(true);
});

it('the shadow switch shows this world\'s state and hands up the change', () => {
  const onShadow = vi.fn();
  expect(shadowSwitch(strip({ shadow: true })).props['aria-checked']).toBe(true);
  expect(shadowSwitch(strip({ shadow: false })).props['aria-checked']).toBe(false);
  shadowSwitch(strip({ shadow: true, onShadow })).props.onClick();
  expect(onShadow).toHaveBeenCalledWith(false);
});

it('the Face cam group shows only on a world with a face-cam frame: show or hide it, and Reset', () => {
  expect(strip().some((n) => n.props?.['data-group'] === 'facecam')).toBe(false);
  const onShown = vi.fn();
  const onReset = vi.fn();
  const nodes = strip({ facecam: { shown: true, onShown, onReset, custom: true } });
  expect(nodes.some((n) => n.type === 'span' && text(n) === 'Face cam')).toBe(true);
  const show = nodes.find((n) => n.props?.role === 'switch' && n.props['aria-label'] === 'Show the face-cam frame')!;
  expect(show.props['aria-checked']).toBe(true);
  show.props.onClick();
  expect(onShown).toHaveBeenCalledWith(false);
  const reset = nodes.find((n) => n.type === 'button' && text(n) === 'Reset')!;
  expect(reset.props.disabled).toBe(false);
  reset.props.onClick();
  expect(onReset).toHaveBeenCalled();
  const atDefault = strip({ facecam: { shown: false, onShown, onReset, custom: false } }).find((n) => n.type === 'button' && text(n) === 'Reset')!;
  expect(atDefault.props.disabled).toBe(true);
});

it('the scene carries the frame cap: the same FrameCapControl as Settings › Streamer, in its compact form', () => {
  const walk = (node: any): ReactElement<any>[] => {
    if (Array.isArray(node)) return node.flatMap(walk);
    if (!node || typeof node !== 'object') return [];
    return [node, ...walk(node.props?.children)];
  };
  const control = walk(StudioStrip(props())).find((n) => n.type === FrameCapControl);
  expect(control).toBeDefined();
  expect(control!.props.compact).toBe(true);
});

const stageSize = (nodes: ReactElement<any>[]) => nodes.find((n) => n.type === 'select' && n.props['aria-label'] === 'Stage size')!;
const optionsOf = (select: ReactElement<any>) => elements(select.props.children).filter((n) => n.type === 'option');

it('desktop mode shows the primary screen and does not offer the stream sizes', () => {
  const onSize = vi.fn();
  const nodes = strip({ desktop: true, size: '2560x1440', screen: { width: 3840, height: 2160 }, onSize });
  const size = stageSize(nodes);
  expect(size.props.disabled).toBe(true);
  expect(size.props.value).toBe('3840x2160');
  expect(optionsOf(size).map((n) => text(n))).toEqual(['3840 × 2160']);
  size.props.onChange({ target: { value: '1920x1080' } });
  expect(onSize).not.toHaveBeenCalled();
});

it('desktop mode reads 1080p until the screen is known', () => {
  const size = stageSize(strip({ desktop: true, size: '2560x1440', screen: null }));
  expect(size.props.value).toBe('1920x1080');
  expect(optionsOf(size).map((n) => text(n))).toEqual(['1920 × 1080']);
});

it('streamer mode keeps the chosen stream size on a 4K screen', () => {
  const nodes = strip({ size: '2560x1440', screen: { width: 3840, height: 2160 } });
  const size = stageSize(nodes);
  expect(size.props.disabled).toBeFalsy();
  expect(size.props.value).toBe('2560x1440');
  expect(optionsOf(size).map((n) => text(n))).toContain('2560 × 1440');
  expect(optionsOf(size).map((n) => text(n))).not.toContain('3840 × 2160');
});

it('desktop mode greys the stage size and the face cam, and leaves the world, lighting, shadow and frame rate alone', () => {
  const onShown = vi.fn();
  const facecam = { shown: true, onShown, onReset: vi.fn(), custom: true };
  const off = strip({ facecam });
  expect(off.find((n) => n.type === 'select' && n.props['aria-label'] === 'Stage size')!.props.disabled).toBeFalsy();
  const nodes = strip({ facecam, desktop: true });
  const size = nodes.find((n) => n.type === 'select' && n.props['aria-label'] === 'Stage size')!;
  expect(size.props.disabled).toBe(true);
  const sizeGroup = nodes.find((n) => n.props?.['data-group'] === 'stage-size')!;
  expect(sizeGroup.props.className).toContain('opacity-50');
  expect(sizeGroup.props.title).toBe(DESKTOP_GREYED_LINE);
  const show = nodes.find((n) => n.props?.role === 'switch' && n.props['aria-label'] === 'Show the face-cam frame')!;
  expect(show.props.disabled).toBe(true);
  show.props.onClick?.();
  expect(onShown).not.toHaveBeenCalled();
  expect(nodes.find((n) => n.type === 'button' && text(n) === 'Reset')!.props.disabled).toBe(true);
  expect(nodes.find((n) => n.props?.['data-group'] === 'facecam')!.props.title).toBe(DESKTOP_GREYED_LINE);
  for (const label of ['World', 'Lighting']) {
    expect(nodes.find((n) => n.type === 'select' && n.props['aria-label'] === label)!.props.disabled).toBeFalsy();
  }
  expect(shadowSwitch(nodes).props.disabled).toBeFalsy();
  const shallow = (node: any): ReactElement<any>[] => (Array.isArray(node) ? node.flatMap(shallow)
    : !node || typeof node !== 'object' ? [] : [node, ...shallow(node.props?.children)]);
  expect(shallow(StudioStrip(props({ facecam, desktop: true }))).some((n) => n.type === FrameCapControl && !n.props.disabled)).toBe(true);
});

it('desktop mode is the companion drawn on the desktop: the contract rule, or the desktop profile from an older daemon', () => {
  const facts = (streamingNow: boolean, streamDrawIn: 'obs-scene' | 'desktop') => ({ profile: 'streamer', facts: { streamerSetUp: true, streamingNow, streamDrawIn } }) as never;
  expect(drawnOnDesktop(undefined)).toBe(false);
  expect(drawnOnDesktop(facts(false, 'obs-scene'))).toBe(true);
  expect(drawnOnDesktop(facts(true, 'desktop'))).toBe(true);
  expect(drawnOnDesktop(facts(true, 'obs-scene'))).toBe(false);
  expect(drawnOnDesktop({ profile: 'desktop' } as never)).toBe(true);
  expect(drawnOnDesktop({ profile: 'streamer' } as never)).toBe(false);
});
