import { ChatLine } from '@nakama/kit';
import type { ChatEvent } from '../api/events.ts';
import { chatLineProps } from '../adapters/chatRoute.ts';
import { usePersonaNameMap } from '../hooks/usePersonaNameMap.ts';
import { useChat } from '../store/chat.ts';
import { useReplies } from '../store/replies.ts';
import { ChatModeration } from './moderation/ChatModeration.tsx';
import { PlatformModeration } from './moderation/PlatformModeration.tsx';

/**
 * One chat line with its route (slice D): the kit's ChatLine, fed by `adapters/chatRoute.ts` from the line's replies
 * and the hidden marks. `controls` adds the line's own hide and platform controls (the Streamer chat card); a
 * read-only list (Overview, the chat CLI's tab) leaves them out.
 */
export function ChatMessageRow({ event, controls = true }: { event: ChatEvent; controls?: boolean }) {
  const replies = useReplies((s) => s.byChatId[event.id]);
  const hidden = useChat((s) => s.hiddenIds.has(event.id));
  const names = usePersonaNameMap();
  return (
    <li className="list-none min-w-0">
      <ChatLine
        {...chatLineProps(event, replies, { hidden, names })}
        actions={controls ? <><ChatModeration event={event} /><PlatformModeration event={event} /></> : undefined}
      />
    </li>
  );
}
