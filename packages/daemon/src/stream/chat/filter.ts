import type { ChatEvent } from './types.js';
import type { PersonaConfig } from '../../personas/types.js';

interface FilterDecision {
  /** True if the persona should respond to this chat event. */
  match: boolean;
  /** Stable reason code, useful for logs + UI tooltips. */
  reason:
    | 'ignored_sender'
    | 'ignored_prefix'
    | 'mention'
    | 'keyword'
    | 'question'
    | 'no_match';
  /** Human-readable detail (which mention/keyword matched, etc.). */
  detail?: string;
}

/**
 * Decide whether a persona should consider replying to a chat event.
 * Order matters — bot senders and `!command` style messages are skipped
 * first so they can't accidentally trip a mention/keyword rule.
 *
 * All substring checks are lowercase. The chat event's username field is
 * already lowercased by the parser; displayName / message preserve case
 * so we lowercase here at compare time.
 */
export function matches(persona: PersonaConfig, chat: ChatEvent): FilterDecision {
  const { filters } = persona;
  return ignoredBy(filters.ignoreSenders, filters.ignorePrefixes, chat.username, chat.message) ?? triggerMatch(persona, chat);
}

/**
 * Steps 1-2, the persona's noise rules. The security layer's noise stage decides these on the chat
 * path (security/layer/check.ts); `matches` keeps the same answer for every other caller.
 */
export function ignoredBy(
  ignoreSenders: readonly string[],
  ignorePrefixes: readonly string[],
  username: string,
  message: string,
): (FilterDecision & { match: false; reason: 'ignored_sender' | 'ignored_prefix' }) | null {
  const lc = username.toLowerCase();
  // 1. Ignore-list (bot accounts, etc.). Compare case-insensitively.
  for (const blocked of ignoreSenders) {
    if (blocked.toLowerCase() === lc) {
      return { match: false, reason: 'ignored_sender', detail: blocked };
    }
  }

  // 2. Ignore prefixes (commands like "!so", "!drop").
  for (const prefix of ignorePrefixes) {
    if (prefix && message.startsWith(prefix)) {
      return { match: false, reason: 'ignored_prefix', detail: prefix };
    }
  }
  return null;
}

/** Steps 3-5, the triggers: a mention, a keyword, the question heuristic. */
export function triggerMatch(persona: PersonaConfig, chat: ChatEvent): FilterDecision {
  const { filters } = persona;
  const messageLc = chat.message.toLowerCase();

  // 3. Mentions — substring match, lowercased.
  for (const mention of filters.respondToMentions) {
    if (!mention) continue;
    const needle = mention.toLowerCase();
    if (messageLc.includes(needle)) {
      return { match: true, reason: 'mention', detail: mention };
    }
  }

  // 4. Keyword triggers.
  for (const keyword of filters.respondToKeywords) {
    if (!keyword) continue;
    const needle = keyword.toLowerCase();
    if (messageLc.includes(needle)) {
      return { match: true, reason: 'keyword', detail: keyword };
    }
  }

  // 5. Question heuristic.
  if (filters.respondToQuestions && chat.message.trimEnd().endsWith('?')) {
    return { match: true, reason: 'question' };
  }

  return { match: false, reason: 'no_match' };
}
