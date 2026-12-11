/**
 * Slice D: where each chat line went, in the kit's `ChatRoute` words. Pure: the reply views of a line (`store/replies`,
 * from the daemon's `reply.*` events by chatId) and whether a `chat.hidden` mark covers it come in as arguments.
 * The Streamer chat card, Overview's Streamer card and the chat CLI's Chat tab all read the route from here.
 */
import type { ChatLine, ChatRoute } from '@nakama/kit';
import type { ComponentProps } from 'react';
import type { ChatEvent } from '../api/events.ts';
import type { ChatEventFlag } from '@nakama/contracts/chat';
import type { ReplyStatus, ReplyView } from '../store/replies.ts';

interface LineRoute {
  route: ChatRoute;
  reason?: string;
  reply?: { by: string; text: string };
}

/** A later, more final status wins (the reply store's own order); between equals, the latest. */
const RANK: Record<ReplyStatus, number> = { working: 0, draft: 1, skipped: 2, failed: 3, sent: 4 };

/** The daemon's skip and failure codes in words (was `components/ReplyBubble.tsx`). An unknown code shows as itself. */
export const SKIP_REASON_LABEL: Readonly<Record<string, string>> = {
  not_running: 'persona was not running',
  persona_busy: 'busy with another reply',
  decoder_skip: 'persona chose to skip',
  decoder_timeout: 'no reply within timeout',
  inject_failed: 'prompt injection failed',
  cooldown_persona: 'on cooldown (per-persona)',
  cooldown_chatter: 'on cooldown (per-chatter)',
  cooldown_hourly: 'hourly reply cap reached',
  command_cooldown: 'command on cooldown',
  sb_not_connected: 'Streamer.bot not connected',
  doaction_failed: 'Streamer.bot action failed',
  bot_not_connected: 'the bot account is not connected',
  bot_sender_unavailable: 'the bot account cannot post right now',
  bot_platform_unavailable: 'the bot cannot post on this platform',
  bot_command_refused: 'the platform refused the bot command',
  persona_stopped_before_send: 'persona stopped before sending',
  persona_blocked_before_send: 'persona was blocked before sending',
  brain_chat_silent: 'the Brain gave no reply',
};
/** Only these skips carry a detail meant for the streamer; the others' detail is internal. */
const SKIP_DETAIL_SHOWN = new Set(['decoder_skip', 'command_cooldown']);
/** A Brain chat turn's detail is shown only when it is a safety stop's own words (the daemon's `SAFETY_STOPPED_TURN`
 *  prefix): they name the tool and say Nakama needs an update. Any other detail of it is internal. */
const SAFETY_STOP_PREFIX = 'Safety stop:';
const detailShown = (code: string | undefined, detail: string): boolean =>
  SKIP_DETAIL_SHOWN.has(code ?? '') || (code === 'brain_chat_silent' && detail.startsWith(SAFETY_STOP_PREFIX));
const VOICE_ONLY = 'voice_only';
const HELD = 'held_for_review';

export const ROUTE_REASON = {
  seen: 'No reply was started for this line',
  hidden: 'Hidden from the desk and the stream picture',
  thinking: 'Thinking of a reply',
  command: 'Running the command',
  drafted: 'Reply drafted, not sent yet',
  posted: 'Posted to chat by Streamer.bot',
  spoken: 'Spoken only: "Send as bot" is off, so it was not posted',
  held: 'Held for your review',
} as const;

const label = (code: string | undefined) => (code && Object.hasOwn(SKIP_REASON_LABEL, code) ? SKIP_REASON_LABEL[code]! : code ?? 'unknown');

function decisive(views: readonly ReplyView[]): ReplyView {
  return views.reduce((best, v) => (RANK[v.status] > RANK[best.status] || (RANK[v.status] === RANK[best.status] && v.ts > best.ts) ? v : best));
}

/** The route of one line from its replies. A hidden line is hidden whatever its replies say. */
export function chatRoute(
  views: readonly ReplyView[] | undefined,
  { hidden = false, names = new Map() }: { hidden?: boolean; names?: ReadonlyMap<string, string> } = {},
): LineRoute {
  if (hidden) return { route: 'hidden', reason: ROUTE_REASON.hidden };
  if (!views || views.length === 0) return { route: 'seen', reason: ROUTE_REASON.seen };
  const v = decisive(views);
  const reply = v.text ? { by: names.get(v.personaId) ?? v.personaId, text: v.text } : undefined;
  const withReply = (r: LineRoute): LineRoute => (reply ? { ...r, reply } : r);
  switch (v.status) {
    case 'working': return { route: 'working', reason: v.trigger === 'command' ? ROUTE_REASON.command : ROUTE_REASON.thinking };
    case 'draft': return withReply({ route: 'working', reason: ROUTE_REASON.drafted });
    case 'sent': return withReply({ route: 'posted', reason: ROUTE_REASON.posted });
    case 'failed':
      return withReply({ route: 'dropped', reason: `Send failed: ${label(v.reason)}${v.detail ? ` (${v.detail})` : ''}` });
    case 'skipped':
      if (v.reason === VOICE_ONLY) return withReply({ route: 'spoken', reason: ROUTE_REASON.spoken });
      if (v.reason === HELD) return withReply({ route: 'held', reason: ROUTE_REASON.held });
      return withReply({
        route: 'dropped',
        reason: `Skipped: ${label(v.reason)}${v.detail && detailShown(v.reason, v.detail) ? `: ${v.detail}` : ''}`,
      });
  }
}

/** The advisory flags in words (was `components/moderation/SpamFlags.tsx`'s list), in this order. */
const FLAG_LABEL: Readonly<Record<ChatEventFlag, string>> = { 'bare-link': 'Bare link', repeated: 'Repeated', 'first-time': 'First time' };
const BOT = 'Bot';

/** One chat event as the kit's `ChatLine` (all but `actions`, which are the screen's controls). */
export function chatLineProps(
  event: ChatEvent,
  views: readonly ReplyView[] | undefined,
  options: { hidden?: boolean; names?: ReadonlyMap<string, string> } = {},
): Omit<ComponentProps<typeof ChatLine>, 'actions'> {
  const flags = (Object.keys(FLAG_LABEL) as ChatEventFlag[]).filter((f) => event.flags?.includes(f)).map((f) => FLAG_LABEL[f]);
  if (event.isBot) flags.push(BOT);
  return {
    displayName: event.displayName,
    platform: event.platform,
    message: event.message,
    ts: event.ts,
    flags,
    ...chatRoute(views, options),
  };
}
