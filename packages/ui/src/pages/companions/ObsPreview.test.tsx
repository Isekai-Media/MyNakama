/** The Studio's frame: the preview link is rendered in the frame once the link
 *  and the box it fits in are both known, and only then; the waiting words stand in until both are. */
import { beforeEach, expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';

const h = vi.hoisted(() => ({ room: { width: 0, height: 0 } }));
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  useState: (init: unknown) => [typeof init === 'object' && init !== null && 'width' in init ? h.room : init, vi.fn()],
  useRef: (init: unknown) => ({ current: init }),
  useEffect: () => undefined,
}));
vi.mock('./useFrameView.ts', () => ({
  useFrameView: (fit: number) => ({ scale: fit, zone: null, drag: null, frame: { current: null }, layer: { current: null }, layerHandlers: {}, onFramePointerMove: () => undefined, onFramePointerLeave: () => undefined }),
}));
vi.mock('./FrameZoomBar.tsx', () => ({ FrameZoomBar: () => null }));
import { ObsPreview } from './ObsPreview.tsx';
import type { PreviewBridge } from './usePreviewBridge.ts';

function elements(node: any): ReactElement<any>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!node || typeof node !== 'object') return [];
  return [node, ...elements(node.props?.children)];
}
const LINK = 'http://127.0.0.1:3947/overlay/avatar?persona=tovar&world=obs_stage_stone&preview=1';
const bridge = { frame: { current: null }, can: { camera: false }, onLoad: () => undefined, resetCamera: () => undefined } as unknown as PreviewBridge;
const render = (src: string | null, attempt = 0) => elements(ObsPreview({ src, stage: { width: 2560, height: 1440 }, bridge, waiting: 'Waiting for the link…', attempt }));
const frame = (nodes: ReactElement<any>[]) => nodes.find((n) => n.type === 'iframe');

beforeEach(() => { h.room = { width: 0, height: 0 }; });

it('renders the preview link in the frame once the link and the box are known', () => {
  h.room = { width: 1280, height: 720 };
  const f = frame(render(LINK));
  expect(f?.props.src).toBe(LINK);
  expect(f?.props.style).toMatchObject({ width: 2560, height: 1440, transform: 'scale(0.5)' });
});

it('waits, with no frame, while the link or the box is not known yet', () => {
  expect(frame(render(LINK))).toBeUndefined();
  h.room = { width: 1280, height: 720 };
  expect(frame(render(null))).toBeUndefined();
  expect(render(null).some((n) => n.type === 'p' && n.props.children === 'Waiting for the link…')).toBe(true);
});

it('a Retry on the preview is a new frame for the same link', () => {
  h.room = { width: 1280, height: 720 };
  expect(frame(render(LINK, 0))?.key).not.toBe(frame(render(LINK, 1))?.key);
});
