import { useLayoutEffect, useRef } from 'react';
import type { ChatEvent, ChatPlatform } from '../../api/events.ts';
import { sanitizeChatInput } from '@nakama/contracts/chatText';
import { ChatModeration } from '../../components/moderation/ChatModeration.tsx';
import { SpamFlags } from '../../components/moderation/SpamFlags.tsx';
import { PlatformModeration } from '../../components/moderation/PlatformModeration.tsx';
import { ModerationScope } from '../../components/moderation/ModerationStatus.tsx';
import { HiddenList, VisibilityControl } from '../../components/moderation/HiddenList.tsx';
import { chatOverlayOptions, visibleChat, type ChatOverlayOptions, type OverlayStyle } from '../chatOverlayOptions.ts';
import { nameColor } from '../chatOverlayColors.ts';
import '../chatOverlay.css';
import './DeskLineFeed.css';

const PLATFORMS: Record<ChatPlatform, { label: string; glyph: string }> = {
  twitch: { label: 'Twitch', glyph: 'T' }, youtube: { label: 'YouTube', glyph: '▶' },
  kick: { label: 'Kick', glyph: 'K' }, unknown: { label: 'Chat', glyph: '?' },
};

/** The desk owns interactive rows; OBS keeps its existing read-only feed. */
export function DeskLineFeed({ events, options = chatOverlayOptions(new URLSearchParams('lifetime=0')) }:
  { events: ChatEvent[]; options?: ChatOverlayOptions }) {
  const list = useRef<HTMLUListElement>(null);
  useLayoutEffect(() => {
    const element = list.current;
    if (!element) return;
    const fit = () => {
      const top = element.getBoundingClientRect().top;
      for (const row of element.children) {
        const item = row as HTMLElement;
        const clipped = item.getBoundingClientRect().top < top;
        item.style.visibility = clipped ? 'hidden' : 'visible';
        item.inert = clipped;
      }
    };
    fit(); const observer = new ResizeObserver(fit);
    observer.observe(element); for (const row of element.children) observer.observe(row);
    return () => observer.disconnect();
  });
  return <div className="desk-moderation-feed"><VisibilityControl value="desk"><HiddenList /><ModerationScope><ul ref={list} className="chat-overlay-lines" aria-label="Chat messages">
    {visibleChat(events, options, Date.now()).map(({ event, opacity }) => {
      const platform = PLATFORMS[event.platform] ?? PLATFORMS.unknown;
      return <li key={event.id} data-chat-id={event.id} style={{ opacity,
        '--chat-user-color': nameColor(sanitizeChatInput(event.username || event.displayName, undefined, { name: true }), event.platform, event.color, options.theme),
      } as OverlayStyle}>
        {options.showPlatform && <span className="chat-overlay-platform" data-platform={event.platform} aria-label={platform.label} title={platform.label}>{platform.glyph}</span>}
        <div className="desk-line-body">
          <span className="chat-overlay-content"><strong>{sanitizeChatInput(event.displayName || event.username, undefined, { name: true })}:</strong>{' '}{sanitizeChatInput(event.message)}</span>
          <div className="desk-line-actions"><SpamFlags flags={event.flags} /><ChatModeration event={event} /><PlatformModeration event={event} /></div>
        </div>
      </li>;
    })}
  </ul></ModerationScope></VisibilityControl></div>;
}
