import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import type { ChatEvent, ChatPlatform } from '../api/events.ts';
import { fetchRecentChat } from '../api/chat.ts';
import { useDaemonWs } from '../hooks/useDaemonWs.ts';
import { useChat } from '../store/chat.ts';
import { useChatOverlay } from '../store/chatOverlay.ts';
import { sanitizeChatInput } from '@nakama/contracts/chatText';
import { chatOverlayOptions, mergeChatHistory, visibleChat, withCssTiming } from './chatOverlayOptions.ts';
import type { ChatOverlayOptions } from './chatOverlayOptions.ts';
import { nameColor } from './chatOverlayColors.ts';
import type { OverlayStyle } from './chatOverlayOptions.ts';
import './chatOverlay.css';

const PLATFORM_LABELS: Record<ChatPlatform, string> = {
  twitch: 'Twitch', youtube: 'YouTube', kick: 'Kick', unknown: 'Chat',
};
const PLATFORM_GLYPHS: Record<ChatPlatform, string> = { twitch: 'T', kick: 'K', youtube: '▶', unknown: '?' };

export function ChatOverlayFeed({ events, options = chatOverlayOptions(new URLSearchParams('lifetime=0')), now = Date.now() }:
  { events: ChatEvent[]; options?: ChatOverlayOptions; now?: number }) {
  const list = useRef<HTMLUListElement>(null);
  useLayoutEffect(() => {
    const element = list.current;
    if (!element) return;
    const fit = () => {
      const top = element.getBoundingClientRect().top;
      for (const row of element.children) {
        const item = row as HTMLElement;
        item.style.visibility = item.getBoundingClientRect().top < top ? 'hidden' : 'visible';
      }
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(element);
    for (const row of element.children) observer.observe(row);
    return () => observer.disconnect();
  });
  return <ul ref={list} className="chat-overlay-lines" aria-label="Chat messages">
    {visibleChat(events, options, now).map(({ event, opacity }) => <li key={event.id} style={{ opacity,
      '--chat-user-color': nameColor(sanitizeChatInput(event.username || event.displayName, undefined, { name: true }), event.platform, event.color, options.theme),
    } as OverlayStyle}>
      {options.showPlatform && <span className="chat-overlay-platform" data-platform={event.platform} aria-label={PLATFORM_LABELS[event.platform] ?? 'Chat'} title={PLATFORM_LABELS[event.platform] ?? 'Chat'}>{PLATFORM_GLYPHS[event.platform] ?? '?'}</span>}
      <span className="chat-overlay-content"><strong>{sanitizeChatInput(event.displayName || event.username, undefined, { name: true })}{':'}</strong>
      {' '}{sanitizeChatInput(event.message)}</span>
    </li>)}
  </ul>;
}

/**
 * The events the OBS chat page renders, and the only ones its socket carries (`/ws?only=`): a reply draft, persona
 * state or anything else on the bus never reaches a page that sits in the stream's picture.
 */
export const CHAT_OVERLAY_EVENTS = ['chat.message', 'chat.hidden', 'chat.restored', 'chat.overlay.settings'] as const;

/** Read-only OBS surface; uses exactly the panel's store, on a socket narrowed to the chat it shows. */
export function ChatOverlay() {
  useDaemonWs(CHAT_OVERLAY_EVENTS);
  const events = useChat(s => s.events);
  const saved = useChatOverlay(s => s.settings);
  const root = useRef<HTMLElement>(null);
  const { search } = useLocation();
  const [width, setWidth] = useState(window.innerWidth);
  const options = useMemo(() => chatOverlayOptions(new URLSearchParams(search), width, saved), [search, width, saved]);
  const [frame, setFrame] = useState({ now: Date.now(), options });
  useEffect(() => {
    const resize = () => setWidth(window.innerWidth);
    window.addEventListener('resize', resize);
    return () => window.removeEventListener('resize', resize);
  }, []);
  useLayoutEffect(() => {
    const tick = () => setFrame({ now: Date.now(), options: root.current
      ? withCssTiming(options, getComputedStyle(root.current)) : options });
    tick();
    const timer = window.setInterval(tick, 100);
    return () => window.clearInterval(timer);
  }, [options]);
  useEffect(() => {
    const controller = new AbortController();
    void fetchRecentChat(500, controller.signal).then(history => {
      if (!controller.signal.aborted) {
        useChat.getState().setAll(mergeChatHistory(history, useChat.getState().events));
      }
    }).catch(() => { /* Live feed remains available during an HTTP outage. */ });
    return () => controller.abort();
  }, []);
  useEffect(() => {
    const html = document.documentElement.style.background;
    const body = document.body.style.background;
    document.documentElement.style.background = 'transparent';
    document.body.style.background = 'transparent';
    return () => {
      document.documentElement.style.background = html;
      document.body.style.background = body;
    };
  }, []);
  return <main className="chat-overlay" data-overlay="nakama-chat" data-theme={options.theme} style={options.style} ref={root}>
    <ChatOverlayFeed events={events} options={frame.options} now={frame.now} />
  </main>;
}
