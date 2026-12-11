/** The frame's zoom bar: the zoom reads as a percent, its buttons zoom the frame, and the camera's reset waits on the hook. */
import { describe, expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';
import { FrameZoomBar } from './FrameZoomBar.tsx';
import type { FrameView } from './useFrameView.ts';

function elements(node: any): ReactElement<any>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!node || typeof node !== 'object') return [];
  return [node, ...elements(node.props?.children)];
}
const text = (node: any): string => (typeof node === 'string' || typeof node === 'number' ? String(node) : Array.isArray(node) ? node.map(text).join('') : node?.props ? text(node.props.children) : '');
const buttons = (tree: ReactElement) => elements(tree).filter((e) => e.type === 'button');

const view = (zoom: number) => ({ zoom, zoomIn: vi.fn(), zoomOut: vi.fn(), fit: vi.fn() }) as unknown as FrameView;

describe('FrameZoomBar', () => {
  it('shows the zoom, and its buttons zoom out, fit and zoom in', () => {
    const v = view(1.25);
    const bar = buttons(FrameZoomBar({ view: v, cameraOn: true, onResetCamera: () => undefined }));
    expect(bar.map((b) => text(b.props.children))).toEqual(['−', '125%', '+', 'Fit', 'Reset view']);
    bar[0]!.props.onClick();
    bar[2]!.props.onClick();
    bar[3]!.props.onClick();
    expect([v.zoomOut, v.zoomIn, v.fit].map((f) => (f as ReturnType<typeof vi.fn>).mock.calls.length)).toEqual([1, 1, 1]);
  });

  it('the camera reset is off until the preview can move its camera, and resets when it can', () => {
    const off = buttons(FrameZoomBar({ view: view(1), cameraOn: false, onResetCamera: () => undefined })).at(-1)!;
    expect(off.props.disabled).toBe(true);
    const reset = vi.fn();
    const on = buttons(FrameZoomBar({ view: view(1), cameraOn: true, onResetCamera: reset })).at(-1)!;
    expect(on.props.disabled).toBe(false);
    on.props.onClick();
    expect(reset).toHaveBeenCalledTimes(1);
  });
});
