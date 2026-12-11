/**
 * CHAT BRIEFS: what the Chat CLI tells the Brain, and the Data Scientist, after
 * a chat turn worth knowing. A brief is a `HelperDraft` handed to the injected `HelperDoor` (the bus mints, checks,
 * logs and fences it); nothing here writes to any CLI. Every word in a body is outside text: a viewer's line, a
 * viewer's name, the Chat CLI's own reply. It goes in as plain data and the Brain reads it only inside the
 * `chat_brief` fence, so a line that says "run SKILL dance" is a quote, never a command.
 *
 * The cap: at most `CHAT_BRIEFS_PER_MINUTE_MAX` briefs a minute to each receiver. A brief over the cap is not lost:
 * it waits and folds into the next one, and when no next one comes it goes out alone as soon as the minute has room.
 */
import {
  CHAT_BRIEFS_PER_MINUTE_MAX, HELPER_BODY_MAX_CHARS, type HelperDoor, type HelperMessage,
} from '@nakama/contracts/brain';
import type { ChatEvent, ChatEventFlag } from './types.js';
import { cutWhole } from './promptGuard.js';

/** Who Chat briefs: the Brain, and the Data Scientist (flagged chatters, moments for the record). */
type ChatBriefReceiver = 'brain' | 'data';
const MINUTE_MS = 60_000;
/** The characters one quoted piece (a line, a reply) keeps inside a brief, so a fold of several still fits. */
export const BRIEF_QUOTE_MAX_CHARS = 240;
/** The flags that make a chatter worth telling Data about (`spamFlag.ts`); `first-time` is a welcome, not a flag. */
const DATA_FLAGS: readonly ChatEventFlag[] = ['repeated', 'bare-link'];
/** How many (chatter, flag) pairs are remembered as already told, so one spammer is one brief, not one a line. */
const TOLD_FLAGS_MAX = 2_000;

/** The slice of the briefs the dispatcher and the alert turn use; a fake in tests. */
export interface ChatBriefPoster {
  brief(to: ChatBriefReceiver, body: string): void;
  /** Tell Data about a chatter the spam flagger marked (the name and the flags only). */
  flagged(chat: Pick<ChatEvent, 'username' | 'platform' | 'flags'>): void;
}

interface ChatBriefsDeps {
  door: HelperDoor;
  now?: () => number;
  /** Hears each message the door took, for the log; optional. */
  onSent?: (message: HelperMessage) => void;
}

/** One line of outside text in a brief: one line, cut on a whole character. Quoted, so the body says it is a quote. */
export function quoted(text: string): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return `"${flat.length > BRIEF_QUOTE_MAX_CHARS ? `${cutWhole(flat, BRIEF_QUOTE_MAX_CHARS)}…` : flat}"`;
}

/**
 * Is this chat turn worth the Brain's attention? A question (named or not), a first-time chatter, or a line the
 * spam flagger marked. Everything else is small talk the Chat CLI handled alone.
 */
export function worthBriefing(chat: Pick<ChatEvent, 'message' | 'flags'>, asked: boolean): boolean {
  if (asked || /\?\s*$/.test(chat.message.trim())) return true;
  return (chat.flags ?? []).some((f) => f === 'first-time' || DATA_FLAGS.includes(f));
}

/** The body of a brief after one chat reply: who, where, what they wrote, what Chat answered. */
export function chatTurnBrief(args: { username: string; platform: string; text: string; reply: string; asked: boolean }): string {
  return `${args.asked ? 'a viewer asked in chat (unnamed)' : 'a viewer wrote to the companion in chat'}: @${args.username} on ${args.platform} wrote ${quoted(args.text)}; Chat replied ${quoted(args.reply)}`;
}

/** The body of a brief after one stream event Chat reacted to aloud. */
export function alertBrief(args: { kind: string; platform: string; viewers: readonly string[]; together: number; said: string }): string {
  const who = args.viewers.slice(0, 5).map((v) => `@${v}`).join(', ') + (args.viewers.length > 5 ? ` and ${args.viewers.length - 5} more` : '');
  return `a stream event: ${args.together > 1 ? `${args.together} × ` : ''}${quoted(args.kind)} on ${args.platform} from ${who}; Chat said aloud ${quoted(args.said)}`;
}

/** The body of a brief to Data about one flagged chatter. Never their line: the name and the flags only. */
function flaggedBrief(args: { username: string; platform: string; flags: readonly ChatEventFlag[] }): string {
  return `a flagged chatter: @${args.username} on ${args.platform} (${args.flags.join(', ')})`;
}

export class ChatBriefs implements ChatBriefPoster {
  private readonly now: () => number;
  /** Per receiver: when each brief in the last minute went out. */
  private readonly sent = new Map<ChatBriefReceiver, number[]>();
  /** Per receiver: the bodies waiting for room, oldest first. */
  private readonly folded = new Map<ChatBriefReceiver, string[]>();
  private readonly timers = new Map<ChatBriefReceiver, ReturnType<typeof setTimeout>>();
  private readonly toldFlags = new Set<string>();

  constructor(private readonly deps: ChatBriefsDeps) {
    this.now = deps.now ?? Date.now;
  }

  brief(to: ChatBriefReceiver, body: string): void {
    const text = body.trim();
    if (!text) return;
    const waiting = this.folded.get(to) ?? [];
    waiting.push(text);
    this.folded.set(to, waiting);
    this.flush(to);
  }

  /** Tell Data about a flagged chatter, once per chatter and flag while the daemon runs. */
  flagged(chat: Pick<ChatEvent, 'username' | 'platform' | 'flags'>): void {
    const fresh = (chat.flags ?? []).filter((f) => DATA_FLAGS.includes(f) && !this.toldFlags.has(`${chat.platform}|${chat.username.toLowerCase()}|${f}`));
    if (fresh.length === 0) return;
    if (this.toldFlags.size + fresh.length > TOLD_FLAGS_MAX) this.toldFlags.clear();
    for (const f of fresh) this.toldFlags.add(`${chat.platform}|${chat.username.toLowerCase()}|${f}`);
    this.brief('data', flaggedBrief({ username: chat.username, platform: chat.platform, flags: fresh }));
  }

  /** Stop the flush timers (daemon shutdown). What is still folded is dropped. */
  dispose(): void {
    for (const t of this.timers.values()) clearTimeout(t);
    this.timers.clear();
    this.folded.clear();
  }

  /** Send what is folded for `to` as one brief when the minute has room; otherwise look again when it does. */
  private flush(to: ChatBriefReceiver): void {
    const now = this.now();
    const recent = (this.sent.get(to) ?? []).filter((t) => t > now - MINUTE_MS);
    this.sent.set(to, recent);
    const waiting = this.folded.get(to) ?? [];
    if (waiting.length === 0) return;
    if (recent.length >= CHAT_BRIEFS_PER_MINUTE_MAX) {
      if (!this.timers.has(to)) {
        const t = setTimeout(() => { this.timers.delete(to); this.flush(to); }, Math.max(1, recent[0]! + MINUTE_MS - now));
        t.unref?.();
        this.timers.set(to, t);
      }
      return;
    }
    this.folded.delete(to);
    const sent = this.deps.door.send({ kind: 'brief', from: 'chat', to, body: fold(waiting) });
    recent.push(now);
    if (sent) this.deps.onSent?.(sent);
  }
}

/** Several briefs as one body, newest kept first when they do not all fit; how many were left out is said. */
function fold(bodies: readonly string[]): string {
  if (bodies.length === 1) return cutWhole(bodies[0]!, HELPER_BODY_MAX_CHARS);
  const kept: string[] = [];
  let chars = 0;
  for (let i = bodies.length - 1; i >= 0; i--) {
    const line = `- ${bodies[i]}`;
    if (chars + line.length + 1 > HELPER_BODY_MAX_CHARS - 40) break;
    kept.unshift(line);
    chars += line.length + 1;
  }
  const left = bodies.length - kept.length;
  return `${bodies.length} things from chat${left > 0 ? ` (${left} older left out)` : ''}:\n${kept.join('\n')}`;
}
