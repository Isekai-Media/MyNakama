import type { ChatEvent } from '../../api/events.ts';
import type { ModerationRequest } from '../../lib/moderationSign.ts';
import { LOGIN_SHAPE, MESSAGE_ID_SHAPE, YOUTUBE_ID_SHAPE, TIMEOUT_DURATIONS_SEC } from '@nakama/contracts/chat';

export const PLATFORM_MODERATION_LINKS = {
  twitch: 'https://www.twitch.tv/moderator',
  kick: 'https://dashboard.kick.com/',
  youtube: 'https://studio.youtube.com/',
} as const;

/** Fail closed on legacy/synthetic rows. No cleaning, coercion or display-name fallback. */
export function requestForRow(event: ChatEvent, action: ModerationRequest['action'], durationSec?: number): ModerationRequest | null {
  if (event.test || event.platform === 'unknown') return null;
  const request: ModerationRequest = { action, platform: event.platform };
  if (event.platform === 'youtube') {
    if (action === 'delete-message' || !event.userId || !YOUTUBE_ID_SHAPE.test(event.userId)
      || !event.broadcastId || !YOUTUBE_ID_SHAPE.test(event.broadcastId)) return null;
    request.targetId = event.userId;
    request.broadcastId = event.broadcastId;
  } else {
    if (event.realLogin !== true || !LOGIN_SHAPE.test(event.username)) return null;
    request.targetName = event.username;
  }
  if (action === 'delete-message') {
    if (!event.msgId || !MESSAGE_ID_SHAPE.test(event.msgId)) return null;
    request.messageId = event.msgId;
  }
  if (action === 'timeout') {
    if (durationSec === undefined || !TIMEOUT_DURATIONS_SEC.includes(durationSec)) return null;
    request.durationSec = durationSec;
  }
  return request;
}
