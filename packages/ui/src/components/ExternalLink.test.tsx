/** Outside links open in the user's own browser from the desktop app (the Tauri opener plugin); in a
 *  plain browser they are ordinary links in a new tab. */
import { beforeEach, expect, it, vi } from 'vitest';
const h = vi.hoisted(() => ({ tauri: false, openUrl: vi.fn() }));
vi.mock('../lib/daemon.ts', () => ({ isTauri: () => h.tauri }));
vi.mock('@tauri-apps/plugin-opener', () => ({ openUrl: h.openUrl }));
import { renderToStaticMarkup } from 'react-dom/server';
import { TextLink } from '@nakama/kit';
import { ExternalLink } from './ExternalLink.tsx';
import { openExternal } from '../lib/openLink.ts';

beforeEach(() => { h.tauri = false; h.openUrl.mockReset().mockResolvedValue(undefined); });

it('is always a real link, in a new tab, with no referrer', () => {
  const a = ExternalLink({ href: 'https://streamer.bot', children: 'streamer.bot' }) as any;
  expect(a.type).toBe(TextLink);
  expect(a.props).toMatchObject({ href: 'https://streamer.bot', external: true });
  const html = renderToStaticMarkup(a);
  expect(html).toContain('target="_blank"');
  expect(html).toContain('rel="noreferrer"');
});

it('in the desktop app a click opens the default browser instead', () => {
  h.tauri = true;
  const a = ExternalLink({ href: 'https://streamer.bot', children: 'streamer.bot' }) as any;
  const preventDefault = vi.fn();
  a.props.onClick({ preventDefault });
  expect(preventDefault).toHaveBeenCalled();
  expect(h.openUrl).toHaveBeenCalledWith('https://streamer.bot');
});

it('in a plain browser the click is left to the link', () => {
  const a = ExternalLink({ href: 'https://streamer.bot', children: 'x' }) as any;
  const preventDefault = vi.fn();
  a.props.onClick({ preventDefault });
  expect(preventDefault).not.toHaveBeenCalled();
  expect(h.openUrl).not.toHaveBeenCalled();
});

it('only web, mail and phone links are ever opened', async () => {
  h.tauri = true;
  await openExternal('file:///C:/Windows/notepad.exe');
  await openExternal('javascript:alert(1)');
  expect(h.openUrl).not.toHaveBeenCalled();
  await openExternal('mailto:hi@example.com');
  expect(h.openUrl).toHaveBeenCalledWith('mailto:hi@example.com');
});
