/**
 * The watcher: a rule pass over chat that decides whether the chat CLI is worth waking, and with
 * what short context. No model call. The rules are data, tried in order: spam is dropped; a
 * mention, a question to the streamer or a first-time chatter wakes the chat CLI, within its budget
 * (`CHAT_BUDGET`: the brain topology moved chat off the brain, and its budget with it).
 * (Alerts never wake anything here: the avatar brain hands them to the chat CLI itself.)
 */
import type { ChatEvent } from '../../stream/chat/types.js';
import { CHAT_BUDGET } from './roles.js';
import type { AgentUsage } from './usage.js';

export const CHAT_CALLS_PER_HOUR = CHAT_BUDGET.callsPerHour;
/** Lines of recent chat a wake carries. */
const CONTEXT_LINES = 5;
/** The same line again from the same chatter inside this window is spam. */
const REPEAT_WINDOW_MS = 60_000;
/** A line mostly in capitals, at least this many letters long, is shouting. */
const SHOUT_MIN_LETTERS = 12;
const SHOUT_RATIO = 0.8;
/** A question has at least this many letters before its question mark. */
const QUESTION_MIN_LETTERS = 3;
const LINK = /\bhttps?:\/\/|\bwww\.|\.(?:com|net|gg|ly|xyz)\b/i;

type WatchAction = 'wake' | 'ignore' | 'drop';
type Check = 'spam' | 'mention' | 'question' | 'firstTime';

interface WatchRule {
  id: string;
  check: Check;
  action: WatchAction;
}

export const WATCH_RULES: readonly WatchRule[] = [
  { id: 'spam', check: 'spam', action: 'drop' },
  { id: 'mention', check: 'mention', action: 'wake' },
  { id: 'question', check: 'question', action: 'wake' },
  { id: 'first-time', check: 'firstTime', action: 'wake' },
];

interface WatchDecision {
  action: WatchAction;
  /** The rule that decided it; null = no rule matched; 'budget' = a wake held back by the budget. */
  rule: string | null;
  /** For a wake: the last few lines, oldest first. */
  context: string[];
}

interface WatcherDeps {
  /** Names the companion answers to (its persona names), or a live accessor for them. */
  names: readonly string[] | (() => readonly string[]);
  usage: AgentUsage;
  callsPerHour?: number;
}

const letters = (text: string) => text.replace(/[^\p{L}]/gu, '');

export class Watcher {
  private readonly seen = new Set<string>();
  private readonly lastLine = new Map<string, { text: string; ts: number }>();
  private readonly recent: string[] = [];

  constructor(private readonly deps: WatcherDeps) {}

  /** The rules and the budget together (one chat, one decision). */
  decide(chat: ChatEvent): WatchDecision {
    const d = this.assess(chat);
    if (d.action !== 'wake') return d;
    return this.admit(chat.ts) ? d : { action: 'ignore', rule: 'budget', context: [] };
  }

  /** The chat CLI's budget: room for one more call this hour? Spends it when there is (counted as the `chat` role). */
  admit(ts: number): boolean {
    if (!this.deps.usage.allow('chat', this.deps.callsPerHour ?? CHAT_CALLS_PER_HOUR, ts)) return false;
    this.deps.usage.record('chat', ts);
    return true;
  }

  /** The rule pass only, for every chat (seen chatters, repeats and recent lines update here). */
  assess(chat: ChatEvent): WatchDecision {
    const user = chat.username.toLowerCase();
    const text = chat.message.trim();
    const facts: Record<Check, boolean> = {
      spam: this.isSpam(user, text, chat.ts),
      mention: this.mentions(text),
      question: text.endsWith('?') && letters(text).length >= QUESTION_MIN_LETTERS,
      firstTime: !this.seen.has(user),
    };
    this.seen.add(user);
    this.lastLine.set(user, { text: text.toLowerCase(), ts: chat.ts });
    this.recent.push(`${chat.displayName || chat.username}: ${text}`);
    if (this.recent.length > CONTEXT_LINES) this.recent.shift();

    const rule = WATCH_RULES.find((r) => facts[r.check]);
    if (!rule) return { action: 'ignore', rule: null, context: [] };
    if (rule.action !== 'wake') return { action: rule.action, rule: rule.id, context: [] };
    return { action: 'wake', rule: rule.id, context: [...this.recent] };
  }

  private isSpam(user: string, text: string, ts: number): boolean {
    if (LINK.test(text)) return true;
    const last = this.lastLine.get(user);
    if (last && last.text === text.toLowerCase() && ts - last.ts < REPEAT_WINDOW_MS) return true;
    const l = letters(text);
    if (l.length >= SHOUT_MIN_LETTERS) {
      const upper = l.replace(/[^\p{Lu}]/gu, '').length;
      if (upper / l.length >= SHOUT_RATIO) return true;
    }
    return false;
  }

  private mentions(text: string): boolean {
    const lower = text.toLowerCase();
    const names = typeof this.deps.names === 'function' ? this.deps.names() : this.deps.names;
    return names.some((name) => {
      const n = name.toLowerCase().trim();
      if (!n) return false;
      const escaped = n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      return new RegExp(`(^|[^\\p{L}\\p{N}])@?${escaped}($|[^\\p{L}\\p{N}])`, 'u').test(lower);
    });
  }
}
