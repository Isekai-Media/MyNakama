/** The setup place's screens and its leave: offer, then the first run's own StreamerSetup, reused; leaving the place
 *  mid-setup closes the test connection. */
import { beforeEach, expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';
const h = vi.hoisted(() => ({ state: [] as any[], slot: 0, effects: [] as Array<() => unknown>, open: vi.fn(), finish: vi.fn(), leave: vi.fn(), load: vi.fn() }));
vi.mock('react', async (original) => ({ ...(await original<typeof import('react')>()),
  useState: (initial: any) => { const i = h.slot++; if (!(i in h.state)) h.state[i] = initial; return [h.state[i], (v: any) => { h.state[i] = v; }]; },
  useEffect: (fn: () => unknown) => { h.effects.push(fn); },
}));
vi.mock('../../api/streamerSetup.ts', () => ({ openSetupTrial: h.open, finishSetupTrial: h.finish, leaveSetupTrial: h.leave }));
vi.mock('../../store/profile.ts', () => ({ useProfile: Object.assign(() => null, { getState: () => ({ load: h.load }) }) }));
vi.mock('../../onboarding/streamer/StreamerSetup.tsx', () => ({ StreamerSetup: function StreamerSetup() { return null; } }));
import { Btn } from '@nakama/kit';
import { StreamerSetupPlace, SET_UP_LABEL } from './StreamerSetupPlace.tsx';
import { StreamerSetup } from '../../onboarding/streamer/StreamerSetup.tsx';

function elements(node: any): ReactElement<any>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!node || typeof node !== 'object') return [];
  return [node, ...elements(node.props?.children)];
}
const render = () => { h.slot = 0; h.effects = []; return elements(StreamerSetupPlace()); };

beforeEach(() => {
  h.state = [];
  for (const f of [h.open, h.finish, h.leave, h.load]) f.mockReset().mockResolvedValue(undefined);
  h.open.mockResolvedValue({ open: true, setUp: false, passed: [] });
});

it('shows only "Set up streamer mode" until pressed', () => {
  const nodes = render();
  expect(nodes.filter((n) => n.type === Btn).map((n) => n.props.children)).toEqual([SET_UP_LABEL]);
  expect(nodes.some((n) => n.type === StreamerSetup)).toBe(false);
  expect(h.open).not.toHaveBeenCalled();
});

it('pressing opens the test session and shows the first run setup itself, reused', async () => {
  render().find((n) => n.type === Btn)!.props.onClick();
  await vi.waitFor(() => expect(h.open).toHaveBeenCalledTimes(1));
  await vi.waitFor(() => expect(render().some((n) => n.type === StreamerSetup)).toBe(true));
  expect(typeof render().find((n) => n.type === StreamerSetup)!.props.onDone).toBe('function');
});

it('a fail shows the sentence and the offer again; a leave closes the test connection', async () => {
  render().find((n) => n.type === Btn)!.props.onClick();
  await vi.waitFor(() => expect(render().some((n) => n.type === StreamerSetup)).toBe(true));
  h.finish.mockRejectedValue(new Error('Nothing connected yet.'));
  render().find((n) => n.type === StreamerSetup)!.props.onDone();
  await vi.waitFor(() => expect(elements(render()).some((n) => n.props?.role === 'alert' && n.props.children === 'Nothing connected yet.')).toBe(true));
  expect(render().filter((n) => n.type === Btn).map((n) => n.props.children)).toEqual([SET_UP_LABEL]);
  // The place mid-setup, then gone (the user clicked another tab): its effect's cleanup leaves the trial.
  render().find((n) => n.type === Btn)!.props.onClick();
  await vi.waitFor(() => expect(render().some((n) => n.type === StreamerSetup)).toBe(true));
  render();
  const cleanups = h.effects.map((fn) => fn()).filter((c): c is () => void => typeof c === 'function');
  cleanups.forEach((c) => c());
  expect(h.leave).toHaveBeenCalled();
});
