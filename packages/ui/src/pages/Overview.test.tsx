/**
 * Overview, streamer parts only for a streamer: the app's health for everyone; the Streamer.bot
 * and OBS tiles only once streamer is set up, reading Off while Stream mode is off; no Streamer card; the stream's chat window never opens from here
 * (it lives in the Streamer section's header as "Open stream chat").
 */
import { beforeEach, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { Overview } from './Overview.tsx';
import { factsSnapshot, profileSnapshot } from '../shell/moduleSnapshot.fixture.ts';
import type { KnownSnapshot } from '../lib/profile.ts';

// A store read during renderToStaticMarkup is its initial state, so the profile's answer is served from here.
const mocks = vi.hoisted(() => ({ snapshot: undefined as unknown }));
vi.mock('../store/profile.ts', async (original) => {
  const real = await original<typeof import('../store/profile.ts')>();
  const snap = () => mocks.snapshot as KnownSnapshot;
  return { ...real, useProfile: (pick: (s: unknown) => unknown) => real.useProfile((s) => pick({ ...s, profile: snap()?.profile, snapshot: snap() })) };
});
vi.mock('../lib/daemon.ts', () => ({ isTauri: () => false, daemonHttpUrl: (path: string) => `http://127.0.0.1:4372${path}` }));

const NON_STREAMER = factsSnapshot({ streamerSetUp: false, streamingNow: false });
const STREAMER_OFF = factsSnapshot({ streamerSetUp: true, streamingNow: false });
const STREAMER_ON = factsSnapshot({ streamerSetUp: true, streamingNow: true });

beforeEach(() => { mocks.snapshot = NON_STREAMER; });
const render = () => renderToStaticMarkup(<MemoryRouter><Overview /></MemoryRouter>);
const header = (html: string) => html.slice(html.indexOf('data-kit="page-header"'), html.indexOf('</header>'));
const tiles = (html: string) => ['App', 'Streamer.bot', 'OBS'].filter((name) => html.includes(`>${name}<`));

it.each([
  ['a non-streamer', NON_STREAMER, ['App']],
  ['before the daemon answers', undefined, ['App']],
  ['an older daemon on desktop', profileSnapshot('desktop'), ['App']],
  ['a set-up streamer, streaming off', STREAMER_OFF, ['App', 'Streamer.bot', 'OBS']],
  ['a set-up streamer, streaming on', STREAMER_ON, ['App', 'Streamer.bot', 'OBS']],
])('the header keeps the app health for everyone; Streamer.bot and OBS only once streamer is set up (%s)', (_who, snapshot, shown) => {
  mocks.snapshot = snapshot;
  expect(tiles(render())).toEqual(shown);
});

it.each([
  ['a non-streamer', NON_STREAMER],
  ['a set-up streamer, streaming off', STREAMER_OFF],
  ['a set-up streamer, streaming on', STREAMER_ON],
])('the Overview has no Streamer card: live connection and chat live in the Streamer section (%s)', (_who, snapshot) => {
  mocks.snapshot = snapshot;
  const html = render();
  expect(html).not.toContain('>Live connection and chat activity.<');
  expect(html).not.toContain('Open Streamer');
});

/** Each connection tile's name and the word on its pill, in order. */
const tileStates = (html: string) => [...html.matchAll(/data-kit="connection-tile".*?text-card-title[^>]*>([^<]+)<.*?data-kit="status-pill"[^>]*>(?:<span[^>]*><\/span>)?([^<]+)</g)].map((m) => [m[1], m[2]]);

it('Stream mode off: the Streamer.bot and OBS tiles read Off, never Disconnected or Unknown', () => {
  mocks.snapshot = STREAMER_OFF;
  expect(tileStates(render()).slice(1)).toEqual([['Streamer.bot', 'Off'], ['OBS', 'Off']]);
});

it('Stream mode on: today\'s states return, with no Off', () => {
  mocks.snapshot = STREAMER_ON;
  const states = tileStates(render());
  expect(states.map(([name]) => name)).toEqual(['App', 'Streamer.bot', 'OBS']);
  expect(states.some(([, word]) => word === 'Off')).toBe(false);
});

it.each([NON_STREAMER, STREAMER_OFF, STREAMER_ON, profileSnapshot('streamer')])('never offers the stream chat window: it lives in the Streamer header only (%#)', (snapshot) => {
  mocks.snapshot = snapshot;
  const html = render();
  expect(html).not.toContain('data-open-chat');
  expect(html).not.toContain('Open stream chat');
  expect(header(html)).not.toContain('Open chat');
});

it.each([NON_STREAMER, STREAMER_OFF, STREAMER_ON])('carries the "Connect an agent" place for every user (%#)', (snapshot) => {
  mocks.snapshot = snapshot;
  expect(render()).toContain('data-connect-agent');
});
