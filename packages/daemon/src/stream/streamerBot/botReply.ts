interface BotRequestResult {
  ok: boolean;
  error?: string;
  data?: Record<string, unknown>;
  /**
   * Set by the request when no answer came in time (`no_response_timeout`). Not hearing back is not knowing the
   * send failed: the request went out and may have posted, so `sendBotReply` keeps its own-line entry.
   */
  timedOut?: true;
  /** On a confirmed send: the account it went out as and the exact text posted (tag included). */
  sent?: SentReply;
}

/** The account a reply went out as, as `GetBroadcaster` named it just before the send. */
interface ReplyAccount {
  /** `bot` when a separate bot account is connected, else `broadcaster` (the streamer's own account). */
  as: 'bot' | 'broadcaster';
  /** The platform user id of that account. Never empty. */
  userId: string;
  /** Its login, lowercased, when Streamer.bot gave one. */
  login?: string;
}

export interface SentReply {
  platform: string;
  account: ReplyAccount;
  text: string;
}

/**
 * THE BOT TAG: a reply sent from the streamer's own account begins with it, so chat can tell the
 * companion's line from the streamer's. It marks a line for people only: Nakama never trusts or ignores a line for
 * carrying it (`ownLines.ts` keys on the account and the sent text).
 */
export const BOT_TAG = '[bot] ';

/** The Chat seat's sentence, in every chat turn (`cli/pty/inject.ts` `formatChatPrompt`). */
export const REPLY_ACCOUNT_RULE =
  `Your reply goes out in chat from the stream's bot account when one is connected in Streamer.bot, otherwise from the streamer's own account with "${BOT_TAG.trim()}" put first by Nakama: never write that tag yourself. Your own sent replies are never shown back to you as chat.`;
/** The Brain's sentence, in its self-brief (`avatar/body.ts`). */
export const BRAIN_REPLY_ACCOUNT_NOTE =
  `Its replies post from the bot account, or from the streamer's account tagged ${BOT_TAG.trim()}; their echo is never shown to you as chat.`;

/**
 * The platforms a reply can be posted to: Streamer.bot's WebSocket `SendMessage` takes `platform: "twitch | kick | youtube"`
 * (docs.streamer.bot/api/websocket/requests, read 2026-12-01). Twitch and YouTube name a bot account in `GetBroadcaster`;
 * Kick names only its broadcaster (`broadcasterUserId`), so a Kick reply always goes out as the streamer, tagged.
 */
export const POSTING_PLATFORMS: readonly string[] = ['twitch', 'youtube', 'kick'];

export const BOT_SETUP_GUIDANCE = 'Voice only: Streamer.bot did not name the account to send from (connect the Broadcaster Account under Platforms), or refused the send; enable WebSocket authentication for SendMessage.';
const BOT_COMMAND_PREFIX = /^[!/.]/;
const BOT_LEADING_INVISIBLE = /^[\s\p{Default_Ignorable_Code_Point}\p{Cf}\p{Cc}]+/u;

/**
 * Which account a reply goes out as, from a `GetBroadcaster` answer: the bot when one is connected (a non-empty
 * `botUserId` that is not the broadcaster's), else the broadcaster. Null when the broadcaster itself is not named, or
 * when the answer's `connected` list is given and does not hold the platform: a platform that is not connected is
 * never posted to. The broadcaster is `broadcastUserId` (Twitch, YouTube) or `broadcasterUserId` (Kick).
 */
export function replyAccount(platform: string, answer: Record<string, unknown> | undefined): ReplyAccount | null {
  const platforms = answer?.platforms as Record<string, Record<string, unknown>> | undefined;
  if (Array.isArray(answer?.connected) && !answer.connected.includes(platform)) return null;
  const account = platforms?.[platform];
  const text = (v: unknown) => (typeof v === 'string' || typeof v === 'number' ? String(v).trim() : '');
  const owner = text(account?.broadcastUserId) || text(account?.broadcasterUserId);
  if (!owner) return null;
  const bot = text(account?.botUserId);
  const login = (v: unknown) => text(v).toLowerCase() || undefined;
  if (bot && bot !== owner) return { as: 'bot', userId: bot, ...withLogin(login(account?.botUser)) };
  return { as: 'broadcaster', userId: owner, ...withLogin(login(account?.broadcastUser) ?? login(account?.broadcasterLogin)) };
}

function withLogin(login: string | undefined): { login?: string } {
  return login ? { login } : {};
}

/**
 * Send one reply. The bot account speaks when Streamer.bot names one; otherwise the streamer's own account speaks
 * and the line begins with `BOT_TAG`. The account is asked for before every send, and a failed send is never retried
 * as the other account. `beforeSend` sees the decided reply before `SendMessage` goes out and returns the undo. The
 * undo runs only when the send is KNOWN to have failed: Streamer.bot answered with a failure (or the request never
 * left: not connected, the socket refused it), or the request threw. A timeout (`timedOut`) keeps the entry until
 * `OWN_LINE_TTL_MS`, because the reply may have posted and its late echo must still drop (a timeout is
 * not a failure). Never through an arbitrary DoAction, whose Send Message sub-action picks its own account.
 */
export async function sendBotReply(
  request: (name: string, fields: Record<string, unknown>) => Promise<BotRequestResult>,
  platform: string,
  message: string,
  beforeSend?: (planned: SentReply) => () => void,
): Promise<BotRequestResult> {
  if (message.split(/\r\n|[\r\n\u2028\u2029]/).some(line =>
    BOT_COMMAND_PREFIX.test(line.replace(BOT_LEADING_INVISIBLE, '')))) {
    return { ok: false, error: 'bot_command_refused' };
  }
  if (!POSTING_PLATFORMS.includes(platform)) return { ok: false, error: 'bot_platform_unavailable' };
  const accounts = await request('GetBroadcaster', {});
  if (!accounts.ok) return accounts;
  const account = replyAccount(platform, accounts.data);
  if (!account) return { ok: false, error: 'bot_not_connected' };
  const text = account.as === 'bot' ? message : `${BOT_TAG}${message}`;
  const planned: SentReply = { platform, account, text };
  // Decided; now recorded before the request goes out (an echo can beat the confirmation). A known failure undoes it.
  const forget = beforeSend?.(planned);
  let result: BotRequestResult;
  try {
    result = await request('SendMessage', { platform, message: text, bot: account.as === 'bot', internal: false });
  } catch (err) {
    forget?.();
    throw err;
  }
  if (!result.ok) {
    if (!result.timedOut) forget?.();
    return result;
  }
  return { ...result, sent: planned };
}
