import { beforeEach, expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';
const h = vi.hoisted(() => ({ path: '/', phase: 'loading' as string, load: vi.fn(), effects: [] as Array<() => unknown> }));
vi.mock('react', async (original) => ({ ...(await original<typeof import('react')>()),
  useEffect: (fn: () => unknown) => { h.effects.push(fn); },
}));
vi.mock('../store/onboarding.ts', () => ({
  useOnboarding: Object.assign((pick: (s: any) => unknown) => pick({ phase: h.phase }), { getState: () => ({ load: h.load }) }),
}));
vi.mock('./Onboarding.tsx', () => ({ Onboarding: function Onboarding() { return null; } }));
vi.mock('./ArriveStep.tsx', () => ({ ArriveStep: function ArriveStep() { return null; } }));
vi.mock('react-router-dom', () => ({ useLocation: () => ({ pathname: h.path }) }));
import { OnboardingGate } from './OnboardingGate.tsx';
import { Onboarding } from './Onboarding.tsx';
import { ArriveStep } from './ArriveStep.tsx';

const APP = { type: 'div', props: { 'data-app': true } } as unknown as ReactElement;
const render = () => OnboardingGate({ children: APP }) as any;

beforeEach(() => { h.effects = []; h.load.mockReset(); h.path = '/'; });
/** The shown children of the gate's fragment (a hidden wrapper counts as not shown). */
const shown = (node: any): any[] => [node?.props?.children].flat().filter((c: any) => c && !c.props?.hidden);
const firstRunShown = (node: any) => shown(node).some((c: any) => c.props?.children?.type === Onboarding);

it('reads the daemon once on mount', () => {
  h.phase = 'loading';
  render();
  h.effects[0]!();
  expect(h.load).toHaveBeenCalledTimes(1);
});

it('shows nothing while it asks, so a fresh install never flashes the app first', () => {
  h.phase = 'loading';
  expect(render()).toBeNull();
});

it('a first run (or a re-run from Settings) shows the whole-window onboarding', () => {
  h.phase = 'active';
  expect(firstRunShown(render())).toBe(true);
  expect(shown(render())).not.toContain(APP);
});

it('otherwise the app', () => {
  h.phase = 'off';
  expect(render()).toBe(APP);
});

it('a desktop first run just finished: the Arrive card fills the window', () => {
  h.phase = 'arrive';
  expect(render()?.type).toBe(ArriveStep);
});

it('a Brain asking during the first run: its CLI page shows, the first run stays mounted behind it', () => {
  h.phase = 'active';
  h.path = '/personas/dragon/cli';
  const tree = render();
  expect(shown(tree)).toContain(APP);
  expect(firstRunShown(tree)).toBe(false);
  // The same structure both ways, so the first run is never remounted.
  h.path = '/';
  const back = render();
  expect([back.props.children].flat().length).toBe([tree.props.children].flat().length);
  expect(firstRunShown(back)).toBe(true);
});
