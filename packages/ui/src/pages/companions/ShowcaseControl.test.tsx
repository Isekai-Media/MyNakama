/** The Showcase button: off until the preview can, it starts and stops through the bridge, and shows the readout. */
import { beforeEach, expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';
const h = vi.hoisted(() => ({ state: [] as any[], slot: 0 }));
vi.mock('react', async (original) => ({ ...(await original<typeof import('react')>()),
  useState: (initial: any) => { const i = h.slot++; if (!(i in h.state)) h.state[i] = initial; return [h.state[i], (v: any) => { h.state[i] = v; }]; },
  useEffect: () => undefined,
}));
import { ShowcaseControl } from './ShowcaseControl.tsx';
import { NOTHING } from '../../lib/previewBridge.ts';

function elements(node: any): ReactElement<any>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!node || typeof node !== 'object') return [];
  return [node, ...elements(node.props?.children)];
}
const text = (node: any): string => (typeof node === 'string' ? node : Array.isArray(node) ? node.map(text).join('') : node?.props ? text(node.props.children) : '');
const bridge = (over: Record<string, unknown> = {}) => ({ can: { ...NOTHING, showcase: true }, readout: null, showcase: vi.fn(), ...over }) as any;
const render = (b: any) => { h.slot = 0; return elements(ShowcaseControl({ bridge: b })); };
const button = (nodes: ReactElement<any>[]) => nodes.find((n) => typeof n.type === 'function')!;

beforeEach(() => { h.state = []; });

it('is off until the preview says it can run a showcase', () => {
  expect(button(render(bridge({ can: NOTHING }))).props.disabled).toBe(true);
  expect(button(render(bridge())).props.disabled).toBe(false);
});

it('a click starts it through the bridge, a second stops it', () => {
  const b = bridge();
  button(render(b)).props.onClick();
  expect(b.showcase).toHaveBeenLastCalledWith(true);
  expect(text(button(render(b)))).toBe('Stop showcase');
  button(render(b)).props.onClick();
  expect(b.showcase).toHaveBeenLastCalledWith(false);
});

it('while it runs, the readout sits beside it', () => {
  const b = bridge({ readout: { running: true, fps: 30, behavioursPerMinute: 18, workMsPerSecond: 12 } });
  button(render(b)).props.onClick();
  const status = render(b).find((n) => n.props?.role === 'status');
  expect(text(status)).toBe('30 fps · 18 behaviours/min · 1.2% of a core');
});
