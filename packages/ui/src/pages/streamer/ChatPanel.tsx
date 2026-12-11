import { useEffect, useMemo, useRef, useState } from 'react';
import { Btn, EmptyState, FilterChips, Icon, StatusPill } from '@nakama/kit';
import { sendTestChatMessage } from '../../api/chat.ts';
import type { ChatPlatform } from '../../api/events.ts';
import { CHAT_SETUP_DOC, SB_PILL, TEST_EVENT_HINT, chatEmpty, platformChips } from '../../adapters/streamer.ts';
import { useChatHistory } from '../../hooks/useChatHistory.ts';
import { useChat } from '../../store/chat.ts';
import { useConnection } from '../../store/connection.ts';
import { ChatMessageRow } from '../../components/ChatMessageRow.tsx';
import { ChatDoors } from '../../components/ChatDoors.tsx';
import { OpenStreamChatButton } from '../../components/OpenChatButton.tsx';
import { ModerationScope } from '../../components/moderation/ModerationStatus.tsx';
import { HiddenList, VisibilityControl } from '../../components/moderation/HiddenList.tsx';

/** How close to the bottom (px) still counts as following the feed. */
const FOLLOW_SLACK_PX = 40;

/** The Streamer chat card's body: the buffered lines with their route (slice D), the platform filter, the test
 *  event, the desk's doors, and the hide and moderation controls. */
export function ChatPanel() {
  const events = useChat((s) => s.events);
  const sb = useChat((s) => s.sb);
  const setSbState = useChat((s) => s.setSbState);
  const health = useConnection((s) => s.health);
  const daemon = useConnection((s) => s.daemon);
  const [filter, setFilter] = useState<ChatPlatform | 'all'>('all');
  const [autoScroll, setAutoScroll] = useState(true);
  const [testBusy, setTestBusy] = useState(false);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  useChatHistory();

  // Hydrate SB state from /api/health when this page mounts — covers the
  // case where the daemon connected to SB before the UI's /ws hello fired.
  useEffect(() => {
    if (health?.sbState) setSbState(health.sbState);
  }, [health?.sbState, setSbState]);

  async function handleSendTest() {
    setTestBusy(true);
    try {
      await sendTestChatMessage();
    } catch (err) {
      alert(err instanceof Error ? err.message : 'test message failed');
    } finally {
      setTestBusy(false);
    }
  }

  const filtered = useMemo(() => (filter === 'all' ? events : events.filter((e) => e.platform === filter)), [events, filter]);

  useEffect(() => {
    if (!autoScroll) return;
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [filtered, autoScroll]);

  function onScroll() {
    const el = scrollRef.current;
    if (el) setAutoScroll(el.scrollHeight - el.scrollTop - el.clientHeight < FOLLOW_SLACK_PX);
  }
  function jumpToBottom() {
    setAutoScroll(true);
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }
  const empty = chatEmpty(sb, daemon);

  return (
    <div className="flex flex-col gap-3 min-w-0">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-caption text-ink-muted">{events.length} events buffered</span>
        <span className="flex flex-wrap items-center gap-2">
          <StatusPill {...SB_PILL[sb]} />
          <Btn variant="primary" loading={testBusy} title={TEST_EVENT_HINT} onClick={() => void handleSendTest()}>
            {testBusy ? 'Injecting…' : 'Inject test event'}
          </Btn>
          {!autoScroll && <Btn icon={<Icon name="chevronDown" />} onClick={jumpToBottom}>Jump to bottom</Btn>}
        </span>
      </div>
      <OpenStreamChatButton />
      <FilterChips label="Platform" chips={platformChips(events)} value={filter} onPick={setFilter} />
      <ChatDoors />
      <VisibilityControl value="streamer">
        <HiddenList />
        <ModerationScope>
          <div ref={scrollRef} onScroll={onScroll} className="max-h-160 overflow-auto min-w-0">
            {filtered.length === 0 ? (
              <EmptyState icon="chat" title={empty.title} body={empty.body}
                action={daemon === 'connected' ? <span className="text-caption text-ink-muted font-mono">{CHAT_SETUP_DOC}</span> : undefined} />
            ) : (
              <ul aria-label="Chat lines" className="flex flex-col min-w-0">
                {filtered.map((event) => <ChatMessageRow key={event.id} event={event} />)}
              </ul>
            )}
          </div>
        </ModerationScope>
      </VisibilityControl>
    </div>
  );
}
