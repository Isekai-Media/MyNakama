import { beforeEach, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import {
  OPEN_CHAT_DAEMON_DOWN, OPEN_CHAT_FAILED, OPEN_CHAT_HINT_BROWSER, OPEN_CHAT_HINT_SHELL, OPEN_CHAT_LABEL,
  OPEN_STREAM_CHAT_LABEL, OpenStreamChatButton, openChatState, runOpenChat,
} from './OpenChatButton.tsx';

const mocks = vi.hoisted(() => ({ shell: false, daemon: 'connected', sb: 'connected' }));
vi.mock('../lib/daemon.ts', () => ({ isTauri: () => mocks.shell, daemonHttpUrl: (path: string) => `http://127.0.0.1:4372${path}` }));
vi.mock('../store/connection.ts', async (original) => {
  const real = await original<typeof import('../store/connection.ts')>();
  return { ...real, useConnection: (pick: (s: unknown) => unknown) => real.useConnection((s) => pick({ ...s, daemon: mocks.daemon })) };
});
vi.mock('../store/chat.ts', async (original) => {
  const real = await original<typeof import('../store/chat.ts')>();
  return { ...real, useChat: (pick: (s: unknown) => unknown) => real.useChat((s) => pick({ ...s, sb: mocks.sb })) };
});

beforeEach(() => { mocks.shell = false; mocks.daemon = 'connected'; mocks.sb = 'connected'; });
const render = () => renderToStaticMarkup(<MemoryRouter><OpenStreamChatButton /></MemoryRouter>);

it('names every wording once, as a constant', () => {
  // The companion's "Open chat" keeps its name and value (the Personas page imports it); the stream's window has its own.
  expect(OPEN_CHAT_LABEL).toBe('Open chat');
  expect(OPEN_STREAM_CHAT_LABEL).toBe('Open stream chat');
  expect(OPEN_CHAT_DAEMON_DOWN).toBe('Chat opens once Nakama reaches its daemon.');
  expect(OPEN_CHAT_FAILED).toBe('Could not open Nakama Chat.');
  expect(OPEN_CHAT_HINT_SHELL).toMatch(/brings it forward/);
  expect(OPEN_CHAT_HINT_BROWSER).toMatch(/browser/);
});

it('is enabled with no note when the daemon and a chat platform are up', () => {
  expect(openChatState('connected')).toEqual({ disabled: false, note: null });
  const html = render();
  expect(html).toContain(`>${OPEN_STREAM_CHAT_LABEL}</button>`);
  expect(html).not.toContain(`>${OPEN_CHAT_LABEL}</button>`);
  expect(html).not.toMatch(/<button[^>]*disabled=""/);
  expect(html).not.toContain('No chat platform');
});

it.each(['connecting', 'disconnected'])('is disabled and says why while the daemon is %s', (daemon) => {
  mocks.daemon = daemon;
  expect(openChatState(daemon as 'disconnected')).toEqual({ disabled: true, note: 'daemon' });
  const html = render();
  expect(html).toMatch(/<button[^>]*disabled=""/);
  expect(html).toContain(OPEN_CHAT_DAEMON_DOWN);
  expect(html).toContain(`title="${OPEN_CHAT_DAEMON_DOWN}"`);
});

// The red Streamer.bot card already says no platform is connected, so the button
// still opens and says nothing of it, and links nowhere.
it.each(['disconnected', 'reconnecting'])('still opens, and adds no platform note, when Streamer.bot is %s', (sb) => {
  mocks.sb = sb;
  const html = render();
  expect(html).not.toMatch(/<button[^>]*disabled=""/);
  expect(html).not.toContain('No chat platform is connected');
  expect(html).not.toContain('Stream connections');
  expect(html).not.toContain('href=');
});

it('says which door it opens: the window in the shell, the browser outside it', () => {
  expect(render()).toContain(`title="${OPEN_CHAT_HINT_BROWSER}"`);
  mocks.shell = true;
  expect(render()).toContain(`title="${OPEN_CHAT_HINT_SHELL}"`);
});

it('shows a thrown error by its message, a non-Error by the fallback, and clears it on the next try', async () => {
  const status = vi.fn();
  await runOpenChat(() => Promise.reject(new Error('Cannot open Nakama Chat: no display')), status);
  expect(status.mock.calls).toEqual([[''], ['Cannot open Nakama Chat: no display']]);
  status.mockClear();
  await runOpenChat(() => Promise.reject('nope'), status);
  expect(status).toHaveBeenLastCalledWith(OPEN_CHAT_FAILED);
  status.mockClear();
  await runOpenChat(() => Promise.resolve(), status);
  expect(status.mock.calls).toEqual([['']]);
});
