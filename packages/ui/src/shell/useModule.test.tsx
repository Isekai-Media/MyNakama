/** C2: every streamer surface asks for its module, never the profile (desktop mode § 3, C0 decisions 1 and 2). */
import { afterEach, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import type { ProfileSnapshotV2 } from '@nakama/contracts/modules';
// A server render reads a store's initial state, so the store's state is handed to the hook here.
const h = vi.hoisted(() => ({ state: { profile: undefined, snapshot: undefined } as Record<string, unknown> }));
vi.mock('../store/profile.ts', () => ({ useProfile: (pick: (s: unknown) => unknown) => pick(h.state) }));
const useProfile = { setState: (next: Record<string, unknown>) => { h.state = { ...h.state, ...next }; } };
import { STREAMER_HUB } from '../lib/profile.ts';
import { needState, useModule } from './useModule.ts';
import { lazyBehind, Needs } from './Needs.tsx';

const STREAMER_MODULES = ['streamer-bot', 'chat-watcher', 'alerts', 'obs-overlay'] as const;
const snap = (profile: 'streamer' | 'desktop' | null): ProfileSnapshotV2 => ({
  profile,
  profiles: ['streamer', 'desktop'],
  modules: [
    ...STREAMER_MODULES.map((id) => ({ id, profiles: ['streamer' as const], state: 'stopped' as const })),
    { id: 'desktop-presenter', profiles: ['desktop' as const], state: 'stopped' as const },
    { id: 'companion-brain', profiles: ['streamer' as const, 'desktop' as const], state: 'running' as const },
  ],
}) as unknown as ProfileSnapshotV2;

afterEach(() => useProfile.setState({ profile: undefined, snapshot: undefined }));

it('the streamer hub is the four streamer modules, one named list', () => {
  expect([...STREAMER_HUB].sort()).toEqual([...STREAMER_MODULES].sort());
});

it('waits before the daemon answers, shows a module that belongs, hides one that does not', () => {
  expect(needState(undefined, 'chat-watcher')).toBe('waiting');
  expect(needState(snap('streamer'), 'chat-watcher')).toBe('shown');
  expect(needState(snap('desktop'), 'chat-watcher')).toBe('hidden');
  expect(needState(snap('desktop'), STREAMER_HUB)).toBe('hidden');
  expect(needState(snap('streamer'), STREAMER_HUB)).toBe('shown');
});

it('before a profile is chosen nothing gated shows (decision 2)', () => {
  expect(needState(snap(null), 'obs-overlay')).toBe('hidden');
});

it('a module that belongs shows even when it is not running (decision 1)', () => {
  expect(snap('streamer').modules.find((m) => m.id === 'streamer-bot')!.state).toBe('stopped');
  expect(needState(snap('streamer'), 'streamer-bot')).toBe('shown');
});

function Probe() {
  return <span>{useModule('chat-watcher') ? 'yes' : 'no'}</span>;
}

it('useModule reads the profile store: false until the daemon answers', () => {
  expect(renderToStaticMarkup(<Probe />)).toContain('no');
  useProfile.setState({ snapshot: snap('streamer'), profile: 'streamer' });
  expect(renderToStaticMarkup(<Probe />)).toContain('yes');
  useProfile.setState({ snapshot: snap('desktop'), profile: 'desktop' });
  expect(renderToStaticMarkup(<Probe />)).toContain('no');
});

const guarded = () =>
  renderToStaticMarkup(
    <MemoryRouter initialEntries={['/streamer']}>
      <Routes>
        <Route path="/" element={<p>home</p>} />
        <Route path="/streamer" element={<Needs need={STREAMER_HUB}><p>streamer page</p></Needs>} />
      </Routes>
    </MemoryRouter>,
  );

it('the guard renders nothing before the daemon answers, never the page', () => {
  const html = guarded();
  expect(html).not.toContain('streamer page');
  expect(html).not.toContain('home');
});

it('the guard shows the page on a profile its module belongs to', () => {
  useProfile.setState({ snapshot: snap('streamer'), profile: 'streamer' });
  expect(guarded()).toContain('streamer page');
});

it('the guard never shows the page where the module does not belong', () => {
  useProfile.setState({ snapshot: snap('desktop'), profile: 'desktop' });
  expect(guarded()).not.toContain('streamer page');
  useProfile.setState({ snapshot: snap(null), profile: null });
  expect(guarded()).not.toContain('streamer page');
});

it('a lazy entry point behind a need never asks for its module where the need is not met', () => {
  let loads = 0;
  const Page = lazyBehind('chat-watcher', () => {
    loads += 1;
    return new Promise<{ default: () => null }>(() => undefined);
  });
  const render = () => renderToStaticMarkup(<MemoryRouter><Page /></MemoryRouter>);
  render();
  useProfile.setState({ snapshot: snap('desktop'), profile: 'desktop' });
  render();
  expect(loads).toBe(0);
});
