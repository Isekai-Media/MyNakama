import type { ChatEvent } from '../chat/types.js';
import type { SentReply } from './botReply.js';

/**
 * How long a sent reply waits for its echo, and how many wait at once. 90 s: the echo
 * normally lands within a second or two (Streamer.bot relays the platform's own chat event), but a platform under
 * load or a Streamer.bot reconnect can hold it far longer, and a missed echo is read as the streamer's word. A stale
 * entry can hide only a line from the SAME account with the SAME text, once: the streamer typing `[bot] ` plus the
 * companion's exact words by hand (main-account mode), or the bot account itself (bot mode). A send that timed out
 * (5 s, no answer) keeps its entry for this whole window, since it may have posted; only a failure answer or a throw
 * forgets one early (`sendBotReply`).
 */
export const OWN_LINE_TTL_MS = 90_000;
export const OWN_LINE_CAPACITY = 32;

/** The compare form: Unicode NFC, outer space trimmed, inner runs of space as one (a platform may re-space). */
function normal(text: string): string {
  return text.normalize('NFC').trim().replace(/\s+/g, ' ');
}

/**
 * THE OWN-LINE RULE. A chat line is
 * Nakama's own only when BOTH hold: it comes from the account the reply went out as (its user id, or its login when
 * the line carries no id), AND its text is a reply Nakama sent within `OWN_LINE_TTL_MS`. Each sent reply matches
 * one echo, then is forgotten. The tag decides nothing: a viewer's `[bot] …`, a viewer copying a reply, and the
 * streamer typing on their own account with no matching send are all ordinary chat.
 *
 * Why it is a security rule: a reply sent as the broadcaster and read back as the streamer's word would let
 * whoever steered the reply speak with the streamer's authority. The memory is bounded and in process only.
 */
export class OwnLineMemory {
  private sent: Array<SentReply & { key: string; expires: number }> = [];

  constructor(private readonly now: () => number = Date.now) {}

  /**
   * Record a reply about to be sent, BEFORE the `SendMessage` request goes out, so its echo matches whether it
   * arrives before or after Streamer.bot's confirmation. Returns `forget`, which removes exactly this entry (a no-op
   * once its echo was taken or it expired): the caller runs it when the send fails, times out or throws.
   */
  remember(reply: SentReply): () => void {
    this.prune();
    const entry = { ...reply, key: normal(reply.text), expires: this.now() + OWN_LINE_TTL_MS };
    this.sent.push(entry);
    if (this.sent.length > OWN_LINE_CAPACITY) this.sent.splice(0, this.sent.length - OWN_LINE_CAPACITY);
    return () => {
      const index = this.sent.indexOf(entry);
      if (index >= 0) this.sent.splice(index, 1);
    };
  }

  /** True, and the sent reply is spent, when `chat` is the echo of one. */
  takeIfOwn(chat: ChatEvent): boolean {
    if (chat.test) return false;
    this.prune();
    const key = normal(chat.message);
    const index = this.sent.findIndex(s => s.platform === chat.platform && s.key === key && fromAccount(chat, s.account));
    if (index < 0) return false;
    this.sent.splice(index, 1);
    return true;
  }

  get size(): number {
    this.prune();
    return this.sent.length;
  }

  private prune(): void {
    const now = this.now();
    this.sent = this.sent.filter(s => s.expires > now);
  }
}

function fromAccount(chat: ChatEvent, account: SentReply['account']): boolean {
  const id = chat.userId?.trim();
  if (id) return id === account.userId;
  return Boolean(account.login) && chat.username.toLowerCase() === account.login;
}
