import { useEffect, useMemo, type ComponentType } from 'react';
import type { ChatEvent } from '../../api/events.ts';
import { fetchRecentChat } from '../../api/chat.ts';
import { DEFAULT_CHAT_WINDOW } from '@nakama/contracts/settings';
import { useDaemonWs } from '../../hooks/useDaemonWs.ts';
import { useChat } from '../../store/chat.ts';
import { selectStripCollapsed, useChatWindow } from '../../store/chatWindow.ts';
import { DeskLineFeed } from './DeskLineFeed.tsx';
import { mergeChatHistory, type ChatOverlayOptions } from '../chatOverlayOptions.ts';
import { ChatWindowHeader } from './ChatWindowHeader.tsx';
import { deskFeedOptions } from './deskOptions.ts';
import { CHAT_WINDOW_TITLE } from './route.ts';
import { CompanionStatus, EventsSection } from './Dashboard.tsx';
import { EMPTY_DASHBOARD, useDashboard, useDashboardFeed, type DashboardState } from './dashboard.ts';
import { SpokenStrip } from './SpokenStrip.tsx';
import type { StripReply } from './spokenStrip.ts';
import { usePersonaNames, useSpokenFeed } from './useSpokenStrip.ts';
import './chatWindow.css';

const CHAT_HISTORY_LINES = 500;

type DeskFeed = ComponentType<{ events: ChatEvent[]; options?: ChatOverlayOptions }>;

/** The page's shape, with no store or socket: the header, the companion's status, the merged feed, the events, the strip. */
export function ChatWindowView({ events, options, share, replies, names, collapsed, onToggleStrip, dashboard = EMPTY_DASHBOARD, Feed = DeskLineFeed }: {
  events: ChatEvent[];
  options: ChatOverlayOptions;
  share: number;
  replies: readonly StripReply[];
  names: ReadonlyMap<string, string>;
  collapsed: boolean;
  onToggleStrip: () => void;
  dashboard?: DashboardState | undefined;
  Feed?: DeskFeed | undefined;
}) {
  return <div className="chat-window" data-page="nakama-chat-desk">
    <ChatWindowHeader />
    <CompanionStatus ai={dashboard.ai} speaking={dashboard.speaking} names={names} />
    {/* `chat-overlay` gives the feed its typography tokens; chatWindow.css takes the fixed position and the glass back off. */}
    <main className="chat-overlay chat-window-feed" data-theme={options.theme} style={options.style}>
      <Feed events={events} options={options} />
    </main>
    <EventsSection alerts={dashboard.alerts} connected={dashboard.connected} history={dashboard.history} />
    <SpokenStrip replies={replies} names={names} collapsed={collapsed} onToggle={onToggleStrip} share={share} />
  </div>;
}

/** The desk window "Nakama Chat": every platform's chat, and the companion's words in their own strip. Never on the picture. */
export function ChatWindowPage() {
  useDaemonWs();
  useSpokenFeed();
  useDashboardFeed();
  const dashboard = useDashboard();
  const events = useChat(s => s.events);
  const desk = useChatWindow(s => s.settings) ?? DEFAULT_CHAT_WINDOW;
  const replies = useChatWindow(s => s.replies);
  const collapsed = useChatWindow(selectStripCollapsed);
  const toggleStrip = useChatWindow(s => s.toggleStrip);
  const names = usePersonaNames(replies);
  const options = useMemo(() => deskFeedOptions(desk, window.innerWidth, document.documentElement.dataset.theme), [desk]);
  useEffect(() => {
    const previous = document.title;
    document.title = CHAT_WINDOW_TITLE;
    return () => { document.title = previous; };
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    void fetchRecentChat(CHAT_HISTORY_LINES, controller.signal).then(history => {
      if (!controller.signal.aborted) useChat.getState().setAll(mergeChatHistory(history, useChat.getState().events));
    }).catch(() => { /* The live feed stays up during an HTTP outage. */ });
    return () => controller.abort();
  }, []);
  return <ChatWindowView events={events} options={options} share={desk.stripShare} replies={replies} names={names}
    collapsed={collapsed} onToggleStrip={toggleStrip} dashboard={dashboard} />;
}
