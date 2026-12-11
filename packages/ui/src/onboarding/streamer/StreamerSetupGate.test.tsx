import { beforeEach, expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';
const h = vi.hoisted(() => ({ profile: 'streamer' as any, snapshot: undefined as any, view: null as any, opened: false, load: vi.fn(), effects: [] as Array<() => unknown> }));
vi.mock('react', async (original) => ({ ...(await original<typeof import('react')>()), useEffect: (fn: () => unknown) => { h.effects.push(fn); } }));
vi.mock('../../store/profile.ts', () => ({ useProfile: (pick: (s: any) => unknown) => pick({ profile: h.profile, snapshot: h.snapshot }) }));
vi.mock('../../store/streamerSetup.ts', () => ({
  useStreamerSetup: Object.assign((pick: (s: any) => unknown) => pick({ view: h.view, opened: h.opened }), { getState: () => ({ load: h.load }) }),
}));
vi.mock('./StreamerSetup.tsx', () => ({ StreamerSetup: function StreamerSetup() { return null; } }));
import { StreamerSetupGate } from './StreamerSetupGate.tsx';
import { StreamerSetup } from './StreamerSetup.tsx';
import { factsSnapshot } from '../../shell/moduleSnapshot.fixture.ts';

// The daemon's facts: set up and not live reads profile 'desktop' under A1, and the gate must still open.
const SET_UP_NOT_LIVE = () => { h.profile = 'desktop'; h.snapshot = factsSnapshot({ streamerSetUp: true, streamingNow: false }); };
const NOT_SET_UP = () => { h.profile = 'desktop'; h.snapshot = factsSnapshot({ streamerSetUp: false, streamingNow: false }); };

const APP = { type: 'div', props: { 'data-app': true } } as unknown as ReactElement;
const render = () => StreamerSetupGate({ children: APP }) as any;
const shows = (node: any) => node?.type === StreamerSetup || node?.props?.children?.type === StreamerSetup;
const due = { due: true, done: [], overlayWorld: null, overlaySize: null, remaining: ['stage', 'obs', 'chat'] };

beforeEach(() => { h.effects = []; h.load.mockReset(); h.opened = false; h.view = null; SET_UP_NOT_LIVE(); });

it('asks the daemon once, after the first run', () => {
  render();
  h.effects[0]!();
  expect(h.load).toHaveBeenCalledTimes(1);
});

it('a due setup fills the window for a streamer who set up but is not live', () => {
  h.view = due;
  expect(shows(render())).toBe(true);
});

it('the app otherwise: not due, unknown, not set up, or no answer from the daemon yet', () => {
  expect(render()).toBe(APP);
  h.view = { ...due, due: false };
  expect(render()).toBe(APP);
  h.view = due;
  h.opened = true;
  NOT_SET_UP();
  expect(render()).toBe(APP);
  h.profile = undefined;
  h.snapshot = undefined;
  expect(render()).toBe(APP);
});

it('opened from the Streamer tab, it shows again for a streamer who set up but is not live', () => {
  h.view = { ...due, due: false };
  h.opened = true;
  expect(shows(render())).toBe(true);
});
