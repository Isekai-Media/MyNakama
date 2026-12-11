/**
 * THE SAFE CONVERTER (the chat design, "The safe converter"): the ONE writer of a `ChatRecord`'s `who`. It
 * is plain code, never a model. The names are cleaned for a name, `role` comes from the payload only, and the spoken
 * name (`who.sayAs`) is chosen here, once, by `sayAs` with this file's safety read (`unsafeName`).
 * Docs: docs/stream/README.md.
 */
import { platformUserId, sayAs, type ChatRecord } from '@nakama/contracts/chatRecord';
import { isSystemManipulationAttempt, sanitizeChatInput } from './promptGuard.js';
import { findSpokenHit } from '../../security/layer/spokenReply.js';
import type { ChatEvent, ChatPlatform } from './types.js';

type Markers = { open?: string; close?: string; skip?: string };

const collapse = (s: string): string => s.replace(/\s+/g, ' ').trim();
const PLATFORMS: readonly ChatPlatform[] = ['twitch', 'youtube', 'kick'];
const asPlatform = (p: string): ChatPlatform => (PLATFORMS as readonly string[]).includes(p) ? (p as ChatPlatform) : 'unknown';

/**
 * Is a name unsafe to say? The converter changed it (a respelled frame, a marker, a `(name)` prefix, a folded look-alike),
 * the tripwire reads it, or the spoken-reply check does (a blocked word or an address). `sayAs` also asks this of the
 * spoken and the squashed forms.
 */
export function unsafeName(name: string): boolean {
  const raw = String(name ?? '');
  if (collapse(sanitizeChatInput(raw, undefined, { name: true })) !== collapse(raw)) return true;
  return isSystemManipulationAttempt(raw) || findSpokenHit(raw) !== null;
}

/** The record's `who`: the cleaned names, the spoken one, and the payload's user id (shape-checked, else null). `display`,
 *  `login` and `userId` are the payload's own. */
function whoOf(login: string, display: string, platform: ChatPlatform, userId: unknown, markers?: Markers): ChatRecord['who'] {
  const username = collapse(String(login ?? '').toLowerCase());
  const displayName = sanitizeChatInput(String(display ?? ''), markers, { name: true });
  const said = sayAs({ username, displayName: String(display ?? ''), platform }, unsafeName);
  return { username, displayName, platform, userId: platformUserId(userId), sayAs: said.sayAs, sayFrom: said.sayFrom };
}

/** A chat line's sender as a record's `who`, with no words: the link refusal's turn names only this (`linkStrikes.ts`). */
export function whoFromChat(chat: Pick<ChatEvent, 'username' | 'displayName' | 'platform' | 'userId'>, markers?: Markers): ChatRecord['who'] {
  return whoOf(chat.username, chat.displayName, asPlatform(chat.platform), chat.userId, markers);
}
