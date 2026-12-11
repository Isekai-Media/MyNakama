import { EmptyState } from '@nakama/kit';
import { ChatMessageRow } from '../../components/ChatMessageRow.tsx';
import { useChatHistory } from '../../hooks/useChatHistory.ts';
import { useChat } from '../../store/chat.ts';

/** The latest chat lines with their route, newest first, read only: Overview's Streamer card and the chat CLI's
 *  Chat tab. `seed` reads the retained history on mount (a view that may open before Streamer has). */
export function RecentChat({ limit, seed = false }: { limit: number; seed?: boolean }) {
  return seed ? <Seeded limit={limit} /> : <Lines limit={limit} />;
}

function Seeded({ limit }: { limit: number }) {
  useChatHistory();
  return <Lines limit={limit} />;
}

function Lines({ limit }: { limit: number }) {
  const events = useChat((s) => s.events);
  const latest = events.slice(-limit).reverse();
  if (latest.length === 0) {
    return <EmptyState icon="chat" title="No chat yet" body="Connect Streamer.bot and start your next stream to see chat here." />;
  }
  return <ul aria-label="Latest chat lines" className="flex flex-col min-w-0">{latest.map((e) => <ChatMessageRow key={e.id} event={e} controls={false} />)}</ul>;
}
