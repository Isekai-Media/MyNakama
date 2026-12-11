import type { ChatEvent, ChatEventFlag } from './types.js';
import { findSpokenHit } from '../../security/layer/spokenReply.js';

const normalizedText = (text: string) => text.trim().replace(/\s+/g, ' ').toLowerCase();
const SEEN_SENDER_CAP = 5_000;

/**
 * Does a chat line carry a link anywhere in it (a scheme, `www.`, an IP address, or a word on a web ending)? The spoken
 * check's own link rules (`findSpokenHit`, reason `link`), so the chat side and the say side agree on what a link is.
 * Past those, a host on any ending followed by a path (`name.anything/…`) is one too. A link spelled out in words
 * ("dot com") is not one here: nothing in it can be clicked.
 */
export function carriesLink(text: string): boolean {
  const lower = String(text ?? '').toLowerCase();
  return findSpokenHit(lower)?.reason === 'link' || HOST_WITH_PATH.test(lower);
}
const HOST_WITH_PATH = /\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}\/\S/;

/** Advisory only. First-time means first seen this daemon session, not a platform account's age. */
export class SpamFlagger {
  private seenSenders = new Set<string>();

  flags(event: ChatEvent, recent: readonly ChatEvent[]): ChatEventFlag[] {
    const flags: ChatEventFlag[] = [];
    const text = event.message.trim();
    // `bare-link` is the desk's advisory flag for a line that is nothing but a URL. A link inside other words is not
    // flagged here (moderation.test.ts pins that); every such line is still refused unread by `carriesLink`.
    if (/^https?:\/\/[^\s<>]+$/i.test(text)) {
      try { if (new URL(text).hostname) flags.push('bare-link'); } catch { /* Not a URL. */ }
    }
    const normalized = normalizedText(text);
    if (normalized && recent.some(e => e.platform === event.platform && normalizedText(e.message) === normalized)) flags.push('repeated');
    // A missing platform id may identify first observation by login, never a hide target.
    const sender = JSON.stringify([event.platform, event.userId ? 'id' : 'login', event.userId || event.username]);
    if (!this.seenSenders.has(sender)) flags.push('first-time');
    this.seenSenders.add(sender);
    // Oldest-out bounds viewer-driven memory; an evicted sender may earn another advisory flag.
    if (this.seenSenders.size > SEEN_SENDER_CAP) this.seenSenders.delete(this.seenSenders.values().next().value!);
    return flags;
  }
}
