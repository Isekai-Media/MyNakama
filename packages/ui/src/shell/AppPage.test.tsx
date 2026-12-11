/** The Streamer.bot banner shows on the Streamer section and Settings › Streamer only. */
import { beforeEach, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import type { SystemIssue } from '../adapters/issues.ts';

const h = vi.hoisted(() => ({ issues: [] as SystemIssue[] }));
vi.mock('./useSystemIssues.ts', () => ({ useSystemIssues: () => h.issues }));
import { AppPage } from './AppPage.tsx';

const STREAMER_BOT: SystemIssue = {
  id: 'streamer-bot', severity: 'action', stream: true, title: 'Streamer.bot is not connected', detail: 'd',
  fix: { label: 'Set up', icon: 'link', to: '/settings/streamer' },
};
const DAEMON: SystemIssue = { id: 'daemon', severity: 'action', title: 'Nakama is not running in the background', detail: 'd' };

const render = (path: string) => renderToStaticMarkup(<MemoryRouter initialEntries={[path]}><AppPage title="T">body</AppPage></MemoryRouter>);
const banner = (html: string) => html.includes('data-kit="action-banner"');

beforeEach(() => { h.issues = [STREAMER_BOT]; });

it('the Streamer section and Settings › Streamer show the stream\'s banner', () => {
  for (const path of ['/streamer', '/settings/streamer']) {
    const html = render(path);
    expect(banner(html)).toBe(true);
    expect(html).toContain('Streamer.bot is not connected');
  }
});

it('Overview, Personas, Memory and the other Settings tabs never show it: it waits behind the bell', () => {
  for (const path of ['/', '/personas', '/memory', '/settings', '/settings/desktop']) {
    const html = render(path);
    expect(banner(html)).toBe(false);
    expect(html).toContain('data-kit="notification-bell"');
  }
});

it('an app issue (the daemon away) is still the banner on every screen', () => {
  h.issues = [DAEMON];
  for (const path of ['/', '/memory', '/settings']) expect(banner(render(path))).toBe(true);
});
