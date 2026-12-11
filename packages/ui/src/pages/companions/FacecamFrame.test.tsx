/** The face-cam frame over the preview: drawn at the preview's scale; a drag moves it live and saves on the drop; a
 *  corner resizes it; the arrow keys nudge it. */
import { beforeEach, expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';
const h = vi.hoisted(() => ({ selected: false }));
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  useState: (init: unknown) => [typeof init === 'boolean' ? h.selected : init, vi.fn()],
  useRef: (init: unknown) => ({ current: init }),
  useEffect: () => undefined,
}));
import { FacecamFrame } from './FacecamFrame.tsx';

function elements(node: any): ReactElement<any>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!node || typeof node !== 'object') return [];
  return [node, ...elements(node.props?.children)];
}
const canvas = { w: 1920, h: 1080 };
const rect = { x: 1000, y: 500, w: 480, h: 270 };
const render = (over: Partial<Parameters<typeof FacecamFrame>[0]> = {}) =>
  elements(FacecamFrame({ rect, canvas, scale: 0.5, onChange: () => undefined, onCommit: () => undefined, ...over }));
const frame = (nodes: ReactElement<any>[]) => nodes.find((n) => n.props?.role === 'group')!;
const press = (x: number, y: number) => ({ button: 0, clientX: x, clientY: y, pointerId: 1, stopPropagation: () => undefined, currentTarget: { setPointerCapture: () => undefined } });

beforeEach(() => { h.selected = false; });

it('is drawn at the preview scale, and only the frame takes the pointer', () => {
  const nodes = render();
  expect(nodes[0]!.props.className).toContain('pointer-events-none');
  expect(frame(nodes).props.style).toEqual({ left: 500, top: 250, width: 240, height: 135 });
  expect(frame(nodes).props.className).toContain('pointer-events-auto');
});

it('a drag moves it live by the canvas distance, and the drop saves it once', () => {
  const onChange = vi.fn();
  const onCommit = vi.fn();
  const f = frame(render({ onChange, onCommit }));
  f.props.onPointerDown(press(100, 100));
  f.props.onPointerMove(press(150, 90));
  expect(onChange).toHaveBeenLastCalledWith({ x: 1100, y: 480, w: 480, h: 270 });
  expect(onCommit).not.toHaveBeenCalled();
  f.props.onPointerUp();
  expect(onCommit).toHaveBeenCalledWith({ x: 1100, y: 480, w: 480, h: 270 });
});

it('a click without a move saves nothing', () => {
  const onCommit = vi.fn();
  const f = frame(render({ onCommit }));
  f.props.onPointerDown(press(100, 100));
  f.props.onPointerUp();
  expect(onCommit).not.toHaveBeenCalled();
});

it('selected, it shows four corner handles; a corner drag resizes', () => {
  expect(render().some((n) => n.props?.['data-corner'])).toBe(false);
  h.selected = true;
  const onChange = vi.fn();
  const nodes = render({ onChange });
  expect(nodes.filter((n) => n.props?.['data-corner']).map((n) => n.props['data-corner'])).toEqual(['nw', 'ne', 'sw', 'se']);
  const se = nodes.find((n) => n.props?.['data-corner'] === 'se')!;
  se.props.onPointerDown(press(0, 0));
  se.props.onPointerMove(press(20, 10));
  expect(onChange).toHaveBeenLastCalledWith({ x: 1000, y: 500, w: 520, h: 290 });
});

it('the arrow keys nudge it by a pixel, ten with Shift, and save', () => {
  const onCommit = vi.fn();
  const f = frame(render({ onCommit }));
  f.props.onKeyDown({ key: 'ArrowLeft', shiftKey: false, preventDefault: () => undefined });
  f.props.onKeyDown({ key: 'ArrowDown', shiftKey: true, preventDefault: () => undefined });
  f.props.onKeyDown({ key: 'a', shiftKey: false, preventDefault: () => undefined });
  expect(onCommit.mock.calls.map((c) => c[0])).toEqual([{ x: 999, y: 500, w: 480, h: 270 }, { x: 1000, y: 510, w: 480, h: 270 }]);
});
