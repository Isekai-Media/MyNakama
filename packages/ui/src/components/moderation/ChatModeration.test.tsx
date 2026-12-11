import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, expect, it, vi } from 'vitest';
import type { ChatEvent } from '../../api/events.ts';
import { ChatModeration } from './ChatModeration.tsx';
import { Btn } from '@nakama/kit';
import { ChatMessageRow } from '../ChatMessageRow.tsx';
import { ChatWindowView } from '../../pages/chatWindow/ChatWindowPage.tsx';
import { deskFeedOptions } from '../../pages/chatWindow/deskOptions.ts';
import { DEFAULT_CHAT_WINDOW } from '@nakama/contracts/settings';
import { useChat } from '../../store/chat.ts';

vi.mock('../../lib/daemon.ts', () => ({ daemonHttpUrl: (p: string) => p }));
// Keep the mic reader independent of this suite's deliberately null useState fixture.
vi.mock('../../voice/useMicControl.ts', () => ({ useMicControl: () => ({
  status: { known: false, micOn: false, starting: false, canStart: false, pending: false }, request: vi.fn(),
}) }));
const setters = vi.hoisted(() => ({ state: vi.fn() }));
vi.mock('react', async original => ({ ...await original<typeof import('react')>(), useContext: () => 'local-api', useState: () => [null, setters.state], useRef: (current: unknown) => ({ current }) }));
const hostile = '<img src=x onerror=alert(1)>';
const event: ChatEvent = { id: 'a', ts: 1, platform: 'twitch', userId: 'u1', username: 'viewer', displayName: hostile, message: '<script>delete system32</script>', flags: ['bare-link', 'repeated', 'first-time'] };
beforeEach(() => { vi.restoreAllMocks(); setters.state.mockClear(); useChat.setState(useChat.getInitialState()); });

it('renders hostile names and text only as text, with visible flags and native keyboard buttons on both surfaces', () => {
  const row = renderToStaticMarkup(<ChatMessageRow event={event} />);
  const desk = renderToStaticMarkup(<MemoryRouter><ChatWindowView events={[event]} options={deskFeedOptions(DEFAULT_CHAT_WINDOW, 520, 'dark')}
    share={20} replies={[]} names={new Map()} collapsed={false} onToggleStrip={() => {}} /></MemoryRouter>);
  for (const html of [row, desk]) {
    expect(html).not.toMatch(/<img|<script/);
    expect(html).toContain('&lt;img'); expect(html).toContain('&lt;script&gt;');
    expect(html).toContain('Hide line'); expect(html).toContain('Hide user');
    expect(html).toContain('Bare link'); expect(html).toContain('Repeated'); expect(html).toContain('First time');
    expect(html.match(/<button /g)?.length).toBeGreaterThanOrEqual(2);
  }
});
it('uses only event id and scope for a click, and applies the daemon hide response', async () => {
  const fetcher = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ type: 'chat.hidden', ids: ['a'] }), { status: 200 }));
  useChat.getState().push(event);
  const element = ChatModeration({ event });
  const buttons = React.Children.toArray(element.props.children).filter((child): child is React.ReactElement<{ onClick: () => Promise<void> }> => React.isValidElement(child) && child.type === Btn);
  expect(buttons).toHaveLength(2);
  await buttons[0]!.props.onClick();
  expect(fetcher).toHaveBeenCalledWith('/api/chat/hide', expect.objectContaining({ method: 'POST', body: JSON.stringify({ chatEventId: 'a', scope: 'line', control: 'local-api' }) }));
  expect(useChat.getState().events).toEqual([]);
});
it('refuses a second click while pending and surfaces a failed request without hiding the line', async () => {
  let resolve!: (response: Response) => void;
  const fetcher = vi.spyOn(globalThis, 'fetch').mockReturnValue(new Promise(r => { resolve = r; }));
  useChat.getState().push(event);
  const element = ChatModeration({ event });
  const buttons = React.Children.toArray(element.props.children).filter((child): child is React.ReactElement<{ onClick: () => Promise<void> }> => React.isValidElement(child) && child.type === Btn);
  const first = buttons[1]!.props.onClick(); await buttons[0]!.props.onClick();
  expect(fetcher).toHaveBeenCalledTimes(1); resolve(new Response('', { status: 500 })); await first;
  expect(useChat.getState().events).toHaveLength(1);
  expect(setters.state).toHaveBeenCalledWith('Could not hide this chat. The local record must be writable. Try again.');
});
it('explains missing user identity and keeps line hide available', () => {
  const noId = { ...event }; delete noId.userId;
  const html = renderToStaticMarkup(<ChatModeration event={noId} />);
  expect(html).toContain('Platform user ID unavailable'); expect(html.match(/disabled=/g)).toHaveLength(1);
});
