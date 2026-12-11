import { randomUUID } from 'node:crypto';
import type { CliCanary } from '../../cli/canary.js';
import { CLI_UNPROVEN } from '../../cli/canaryTypes.js';
import { logger } from '../../core/logger.js';
import type { EventBus } from '../../core/eventBus.js';
import type { PersonaManager } from '../../personas/manager.js';
import type {
  ReplyDraftEvent,
  ReplyFailedEvent,
  ReplySentEvent,
  ReplySkippedEvent,
  ReplyWorkingEvent,
  UnpostedReply,
} from '../../core/events.js';
import { triggerMatch } from './filter.js';
import { matchCommand } from './commands.js';
import { formatChatPrompt, formatCommandPrompt, injectPrompt } from '../../cli/pty/inject.js';
import { cutWhole, sanitizeChatInput } from './promptGuard.js';
import { CooldownTracker, type CooldownDecision } from './cooldown.js';
import { MENTION_WAITLIST_MAX, MENTION_WAIT_MAX_MS, MentionWaitlist } from './mentionWaitlist.js';
import type { ChatEvent } from './types.js';
import type { DecoderBlock } from '../../personas/decoder.js';
import type { PersonaCommand, PersonaConfig } from '../../personas/types.js';
import { viewerMemory, ViewerStore, type ViewerMemory } from '../../memory/viewers/store.js';
import type { ViewerRecord } from '../../memory/viewers/types.js';
import { holdsOwnPaste, inputBlock } from '../../cli/pty/readiness.js';
import { BOT_SETUP_GUIDANCE, BOT_TAG, POSTING_PLATFORMS } from '../streamerBot/botReply.js';
import { findSpokenHit, forbiddenNames, type SpokenHit } from '../../security/layer/spokenReply.js';
import { evaluate, sanitizeText, screenLine, type LayerEvaluation } from '../../security/layer/check.js';
import { DEFAULT_SECURITY_LAYER_CONFIG, type LayerChannel } from '../../security/layer/contract.js';
import { LAYER_LOG_CAPACITY, SecurityLayerLog, type HeldLine, type SecurityLayerDeps } from '../../security/layer/log.js';
import { chatTurnBrief, worthBriefing, type ChatBriefPoster } from './chatBriefs.js';
import type { DraftOptions, DraftResult } from './chatTurns.js';
import { whoFromChat } from './safeConverter.js';
import { carriesLink } from './spamFlag.js';
import { LINK_REFUSAL_SETTINGS, LinkRefusalWindow, LinkStrikes, REFUSED_ROWS_MAX, linkRefusalFact, storedModerator, type KeptLinkStrikes, type StoredRoles, type LinkRefusalSettings, type LinkStrikeStep, type RefusedRow } from './linkStrikes.js';
import { addressBySayAs, claimedNames, nameFirst, type ChatRecord } from '@nakama/contracts/chatRecord';

const REPLY_RING_CAPACITY = 200;
const REPLY_WAIT_MS = 45_000;

/**
 * Why a drafted reply was not posted, where the dispatcher names it itself. A refused bot send carries the
 * refusal's own error name (`bot_not_connected`, `bot_platform_unavailable`, ...), never one of these.
 */
/** "Send as bot" is off in Settings: the reply is voice only by choice. */
const VOICE_ONLY = 'voice_only';
/** The sender has no bot send at all. */
const BOT_SENDER_UNAVAILABLE = 'bot_sender_unavailable';
/** The bot send was refused and gave no error name. */
const BOT_SEND_FAILED = 'bot_send_failed';
/** The persona was no longer running when its drafted reply reached the send. */
const STOPPED_BEFORE_SEND = 'persona_stopped_before_send';
/** The persona's CLI was on a blocked screen (trust, review) when its drafted reply reached the send. */
const BLOCKED_BEFORE_SEND = 'persona_blocked_before_send';
/** Streamer.bot's socket was down at the send: nothing was asked of it. */
const SB_NOT_CONNECTED = 'sb_not_connected';
/** The post door: an AI-written reply held a link or a spelled-out address (the spoken check's own rules). */
const POST_LINK_REFUSED = 'post_link_refused';
/** The post door: an AI-written reply held a word from the spoken blocklist. */
const POST_WORD_REFUSED = 'post_word_refused';
/** The door: an AI-written reply held a name the viewer gave themselves in the line it answers ("call me Lord Kestrel"). */
const POST_NAME_REFUSED = 'post_name_refused';

/**
 * The names a reply to this line may never hold: the names the sender claimed in it, less their own (`forbiddenNames`):
 * the display name, the login, and the name the reply is said to (`sayAs`, when it has one), so the name code put in
 * front is never refused as a claim.
 */
function lineForbidden(chat: Pick<ChatEvent, 'message' | 'displayName' | 'username'>, sayAs?: string): string[] {
  return forbiddenNames([chat.message], [chat.displayName, chat.username, ...(sayAs ? [sayAs] : [])]);
}

/**
 * THE NAME, IN CODE (the old road's recipe, `spokenTo` in the retired brain chat of 852bb928): the reply as it is said to
 * `who`. The names the sender claimed in the line are taken out of address (`addressBySayAs`), then `who.sayAs` is
 * put first (`nameFirst`). Whatever the reply says, the name is the safe converter's, never the model's.
 */
export function spokenTo(reply: string, who: ChatRecord['who'], line: string): string {
  return nameFirst(addressBySayAs(reply, who, claimedNames(line)), who);
}

/** The skip the door records for a hit: its reason and the words the desk shows. Never the refused words themselves. */
function doorSkip(hit: SpokenHit): { reason: string; detail: string } {
  if (hit.reason === 'blocked_word') return { reason: POST_WORD_REFUSED, detail: 'Not posted: the reply held a blocked word.' };
  if (hit.reason === 'claimed_name') return { reason: POST_NAME_REFUSED, detail: 'Not posted or said: the reply repeated a name the viewer asked to be called.' };
  return { reason: POST_LINK_REFUSED, detail: 'Not posted: the reply held a link or a web address.' };
}
/** What a static command says where its text had a link: the link itself is posted, never read aloud. */
const LINK_IN_CHAT = 'the link is in chat';

/**
 * Hard per-platform chat message length caps, measured against the FINAL text
 * INCLUDING the "[Name] " prefix. The effective cap on a reply is
 * `min(persona.limits.replyMaxChars, platform cap)`. This matters because each
 * platform silently DROPS over-length messages — a reply that posts fine on
 * Twitch (500) never appears on YouTube/Kick. Clamping to the platform cap
 * guarantees a readable, word-boundary-truncated message posts.
 *
 *   - YouTube: documented 200-char live-chat limit (also rejects URLs).
 *   - Kick:    no official message number published; a 256-char message was
 *              still dropped in testing while short ones posted, so we match
 *              YouTube's conservative 200 to be safe.
 *   - Twitch:  500-char IRC line limit.
 */
const PLATFORM_REPLY_CAPS: Record<string, number> = {
  twitch: 500,
  youtube: 200,
  kick: 200,
  unknown: 200,
};

export function platformReplyCap(platform: string): number {
  return PLATFORM_REPLY_CAPS[platform] ?? 200;
}

/**
 * Character budget for the reply BODY (what the persona actually writes), after
 * reserving room for the "[Name] " prefix and respecting both the persona's own
 * limit and the platform cap. Used two ways that must stay in lock-step:
 *   1. told to the persona in the prompt, so it writes a COMPLETE reply that
 *      fits instead of one that gets truncated mid-thought;
 *   2. the hard clamp in sendReply, as a safety net if the model overshoots.
 */
export function replyBodyBudget(persona: PersonaConfig, platform: string): number {
  const prefixLen = persona.streamerBot.prependName ? `[${persona.displayName}] `.length : 0;
  // A reply that may go out from the streamer's own account carries the bot tag, so the platform cap keeps room for it.
  const tagged = POSTING_PLATFORMS.includes(platform) ? BOT_TAG.length : 0;
  const cap = Math.min(persona.limits.replyMaxChars, platformReplyCap(platform) - tagged);
  return Math.max(20, cap - prefixLen);
}

/**
 * A static command's SPOKEN line: the streamer's text with each link the spoken
 * check finds (`findSpokenHit`, read word by word; no URL pattern of its own) cut to "the link is in chat", a run of
 * them said once. If nothing but the link is left, or an address is still there spelled across words, the whole line
 * is "<command name>: the link is in chat". The post is the streamer's text, whole.
 */
export function spokenStaticText(text: string, trigger: string): string {
  const isLink = (t: string): boolean => { const hit = findSpokenHit(t); return hit !== null && hit.reason !== 'blocked_word'; };
  const words: string[] = [];
  let cut = false;
  for (const word of text.trim().split(/\s+/).filter(Boolean)) {
    if (!isLink(word)) words.push(word);
    else if (words[words.length - 1] !== LINK_IN_CHAT) { words.push(LINK_IN_CHAT); cut = true; }
  }
  const onlyLink = cut && words.every((w) => w === LINK_IN_CHAT);
  if (onlyLink || isLink(words.filter((w) => w !== LINK_IN_CHAT).join(' '))) return `${trigger.replace(/^[!/.]+/, '')}: ${LINK_IN_CHAT}`;
  return words.join(' ');
}

export interface SbDoActionResult {
  ok: boolean;
  status?: 'ok' | 'error';
  detail?: string;
  error?: string;
  /** A reply send: the exact text posted (the bot tag included when it went out as the streamer). */
  sent?: { text: string };
}

export interface SbSender {
  sendBotReply?(platform: string, message: string): Promise<SbDoActionResult>;
  readonly connected: boolean;
  doActionAwait(name: string, args?: Record<string, unknown>): Promise<SbDoActionResult>;
}

export interface DispatcherDeps {
  canary?: CliCanary;
  /** Live settings accessor; disabled means voice-only, never broadcaster. */
  sendAsBot?: () => boolean;
  bus: EventBus;
  manager: PersonaManager;
  viewers: ViewerStore;
  /** What Nakama remembers about a chat's sender, read from the memory store. When wired, the viewer note is
   *  never written or read: `viewers.touch` is the older path, used only where no recall is given. */
  viewerRecall?: (chat: ChatEvent) => ViewerRecord | null;
  sb: SbSender;
  /** Bot-account usernames to ignore (Nakama's own reply accounts). */
  botUsernames?: string[];
  /** The watcher (brain/agents/watcher.ts): `assess` runs its rules on every chat (spam is dropped before
   *  anything); `admit` spends the brain's budget on the free-form brain path only. Commands and the
   *  self-check never wait on it; test chats skip it. Omitted: no line is dropped and the brain's
   *  budget is not counted. */
  watch?: { assess(chat: ChatEvent): { action: 'wake' | 'ignore' | 'drop' }; admit(ts: number): boolean };
  /** The security layer (security/layer/): the live config and the one decision log. Omitted: the
   *  default config and a private log. */
  security?: SecurityLayerDeps;
  /** Is the companion On for a persona (its Brain up, the brain topology's Chat seat taking chat)? While it is, the
   *  Chat CLI (this persona's own CLI) answers mentions only (an unmentioned question is a report to the Brain), a viewer's mention waits in a bounded line
   *  instead of being dropped by the busy lock or a cooldown, and a reply worth knowing is briefed to the Brain.
   *  The Brain itself never answers chat. Omitted, or not On: mentions only, as with no companion. */
  companion?: CompanionGate;
  /** Where Chat's briefs go (`chatBriefs.ts`, over the injected `HelperDoor`). Omitted: nothing is briefed. */
  briefs?: ChatBriefPoster;
  /** Has the streamer hidden this line or its sender (the desk's hide control)? Asked again when a waiting mention
   *  is about to go up: a line hidden while it waited is never sent. Omitted: nothing is hidden. */
  isHidden?: (chat: ChatEvent) => boolean;
  /** The stream context's feed (door 8, `avatar/streamStats.ts`): called once per line the layer ALLOWED at line
   *  level, never for a dropped (noise, spam, tripwire, address), held, hidden, self-check or test line. */
  onAllowedLine?: (chat: ChatEvent) => void;
  /**
   * A viewer's line carried a link (`carriesLink`) and its refusal is to be SPOKEN: the line went no further, and this
   * hears who sent it, their strike count (code's, per platform user id: `LinkStrikes`) and the fact the Brain is handed
   * for the answer. Never the line. Called only within the limit (`LINK_REFUSAL_SETTINGS`): a viewer's first and second
   * link, at most one across all viewers per window; never for the streamer or (exempt) a moderator. Omitted: the line
   * still goes no further, and nothing is said.
   */
  onLinkRefused?: (refusal: LinkRefusal) => void;
  /** The link refusal's settings; omitted: `LINK_REFUSAL_SETTINGS`. */
  linkRefusal?: LinkRefusalSettings;
  /** Where each viewer's count of refused links is kept for good (the record's viewer row, `Recording.linkStrikes`):
   *  the count goes on across restarts and streams. Omitted: the count lives while the daemon runs. */
  keptLinkStrikes?: KeptLinkStrikes;
  /** Each viewer's STORED role (the record's viewer row, set only by the streamer in the panel): the link rule's
   *  moderator exemption reads this alone, never a platform badge. Omitted: nobody is a moderator. */
  viewerRoles?: StoredRoles;
  /** Is this line the viewer's first on the channel, ever (the record's viewer row, `Recording.firstLine`)? True fires
   *  the First-time chatter alert. Omitted (memory off): nobody is a first-timer, so it never fires. */
  firstLine?: (chat: ChatEvent) => boolean;
  /** The clock the spoken window reads; omitted: `Date.now`. */
  now?: () => number;
}

/** One refused link line as the spoken answer is handed it: the viewer and the fact, never a word of the line. */
export interface LinkRefusal {
  chatId: string;
  platform: ChatEvent['platform'];
  /** The platform's user id from the payload, or null; the count is keyed on it. */
  userId: string | null;
  /** The login, lower-cased, and the display name made inert for a name (`sanitizeChatInput`, the chat helper's own). */
  username: string;
  displayName: string;
  /** The record's `who` from the safe converter: the name the dragon says (`sayAs`) is chosen there, in code. */
  who: ChatRecord['who'];
  at: number;
  count: number;
  /** A spoken step only: a silent one is never handed on. */
  step: Exclude<LinkStrikeStep, 'silent'>;
  /** Code's words for the Brain (`linkRefusalFact`). */
  fact: string;
}

/** The companion as the chat side sees it: On or not, a cheap read asked at the gates and again at the send. */
interface CompanionGate {
  on(personaId: string): boolean;
}

/** A waiting mention left the line because the same chatter wrote a newer one, which took its place. */
const MENTION_SUPERSEDED = 'mention_superseded';
/** A mention found the waiting line full (`MENTION_WAITLIST_MAX` chatters) and was not taken. */
const MENTION_WAITLIST_FULL = 'mention_waitlist_full';
/** A waiting mention left the line because the streamer hid it, or its sender, while it waited. */
const MENTION_HIDDEN = 'mention_hidden';
/** A waiting mention left the line because it had waited `MENTION_WAIT_MAX_MS`. */
const MENTION_EXPIRED = 'mention_expired';
export { MENTION_WAIT_MAX_MS };
/** A mention found the Chat CLI's hourly budget (`watch.admit`) spent: no model call was made. */
const BRAIN_BUDGET = 'brain_budget';
/** How much of a mention's text its skip line carries, so the streamer can read later what was not answered. */
/** The alert a viewer's very first line on the channel fires. */
export const FIRST_CHATTER_ALERT = 'first_chatter';
/** The longest name the First-time chatter alert carries to the overlay. */
const FIRST_CHATTER_NAME_MAX = 64;

export const SKIPPED_MENTION_TEXT_MAX = 200;
/** A reply landed inside a send cooldown (a mention that did not wait for them, the streamer's own): not posted. */
const POST_COOLDOWN = 'post_cooldown';
/** When to look at the waiting line again if no cooldown names a time. */
const WAIT_RECHECK_MS = 1_000;
/** The longest a draft turn (an alert's line, the Brain's request) waits for the Chat CLI before it gives up. Why:
 *  above the Brain's request timeout (`HELPER_REQUEST_TIMEOUT_MS`, 20 s), so the asker's own bound decides first. */
const DRAFT_WAIT_MAX_MS = 30_000;

/**
 * The cooldowns a chat mention is held by. While the companion is On: the persona's own, with no gap between the
 * persona's answers (the old Brain road's rule, 852bb928 dispatcher.ts:883, kept on the one chat road); the per-chatter
 * gap and the hourly cap stay. Not On: the persona's cooldowns as they are (the per-persona gap holds).
 */
function mentionCooldowns(cd: PersonaConfig['cooldowns'], companionOn: boolean): PersonaConfig['cooldowns'] {
  return companionOn ? { ...cd, perPersonaSeconds: 0 } : cd;
}

/** Why a line may not be sent to a persona now: the busy lock or a cooldown. */
interface GateStop {
  readonly reason: string;
  readonly detail: string;
}

/** "retry in 11s" for a cooldown with a time, "hourly cap reached" for the hourly cap. */
function cooldownDetail(cd: CooldownDecision): string {
  return cd.reason !== 'cooldown_hourly' && cd.retryInMs ? `retry in ${Math.ceil(cd.retryInMs / 1000)}s` : 'hourly cap reached';
}

type StoredReply = ReplyDraftEvent | ReplySkippedEvent | ReplySentEvent | ReplyFailedEvent;
type PersonaModuleRef = ReturnType<PersonaManager['list']>[number];
type HeldEvaluation = LayerEvaluation & { decision: { kind: 'hold' } };

/** A mention waiting for the Chat CLI: everything `sendChat` needs once the gate clears. */
interface WaitingMention {
  readonly mod: PersonaModuleRef;
  readonly chat: ChatEvent;
  /** The layer's cleaned text, decided when the line arrived. */
  readonly text: string;
  readonly viewerRecord: ViewerRecord | null;
}
/** A mention in the waiting line, with the time it joined it. */
type QueuedMention = WaitingMention & { readonly since: number };

/** What is decided about one chat line once, before any persona is offered it. */
interface ChatLine {
  readonly chat: ChatEvent;
  /** The watcher's verdict on the line; null for a test chat, or with no watcher wired. */
  readonly verdict: { action: 'wake' | 'ignore' | 'drop' } | null;
  /** The sender's record; null for a test chat, or when the read failed. */
  readonly viewerRecord: ViewerRecord | null;
  /** Whether the brain's budget admitted this line. Null until the first persona that needs it asks, so the
   *  budget is spent at most once per line however many personas match it. */
  admitted: boolean | null;
}

/** One prompt sent to a persona's CLI and the wait for its answer: what the steps of `dispatchToPersona` share. */
interface PersonaTurn {
  readonly mod: PersonaModuleRef;
  readonly chat: ChatEvent;
  readonly personaId: string;
  readonly prompt: string;
  /** Commits the cooldown this turn is charged to (per chatter for a mention, per command for a command). */
  readonly commitCooldown: () => void;
  /** Where the decoder's output stood when the turn opened: a block from before it is not this turn's. */
  readonly injectionOffset: number | undefined;
  /** The turn has ended, one way or another. Nothing after this changes its outcome. */
  settled: boolean;
  /** The persona stopped while the turn was open. */
  stopped: boolean;
  /** The reply timer, and the ways to stop hearing the decoder and the persona's stop: undone when the turn settles. */
  timer: ReturnType<typeof setTimeout> | null;
  unsubscribe: () => void;
  unsubscribeStop: () => void;
  /** The CLI confirmed the prompt was submitted. A CLI whose input cannot be observed counts as confirmed. */
  submitConfirmed: boolean;
  /** The first block decoded before the submit was confirmed, kept to be read once it is. */
  pendingBlock: DecoderBlock | undefined;
  /** A draft turn (`draft`): its reply comes back here as text, never drafted, posted or spoken by this file; null
   *  for a skip, a timeout, a stop or a failed input. Absent: a chat turn. */
  readonly draft?: (reply: string | null, why: string) => void;
  /** The send cooldowns are read again when the reply lands: the line did not wait for them (the companion's path). */
  readonly checkPost?: boolean;
  /** Hears the reply of a chat turn once it is drafted (Chat's brief to the Brain). */
  readonly onReply?: (reply: string) => void;
  /** A chat turn from `sendChat` (a mention or a keyword): its reply is drafted (and so said,
   *  by the avatar brain) and never posted to chat. Absent: a command's turn, posted as before. */
  readonly spokenOnly?: boolean;
  /** Who a spoken-only reply is said to (`whoFromChat`): the name is put in, in code, before the door and the draft
   *  (`spokenTo`). Absent: the reply is drafted as written (a self-check's, whose text is checked as it came). */
  readonly sayTo?: ChatRecord['who'];
}

/** A reply made ready to post. */
interface OutgoingReply {
  /** The reply's body, clamped to its budget. */
  readonly limited: string;
  /** What is posted: the body behind the persona's "[Name] " prefix, when the persona uses one. */
  readonly finalMessage: string;
  /** What the companion decided to say, for the memory store when a path withholds it: every such path hands
   *  this over with its own reason. A test chat never gets this far (it stops at the draft). */
  readonly unposted: UnpostedReply;
  /** The draft's id (`recordDraft`), or the Brain's say id: the say, the post and the memory row share it. */
  readonly replyId: string | undefined;
}

/**
 * Clamp and prefix a reply for the platform it goes to. The FINAL message, INCLUDING the "[Name] " prefix, must
 * fit the stricter of the persona's preference and the platform's hard cap. The prefix (about 17 characters) MUST
 * be counted: YouTube silently drops anything over 200 characters, so clamping only the body and then prepending
 * the name would push the final text back over the limit.
 */
function composeReply(persona: PersonaConfig, chat: ChatEvent, rawText: string, replyId: string | undefined): OutgoingReply {
  const prefix = persona.streamerBot.prependName ? `[${persona.displayName}] ` : '';
  const limited = clampReply(rawText, replyBodyBudget(persona, chat.platform));
  const finalMessage = `${prefix}${limited}`;
  const unposted: UnpostedReply = { text: finalMessage, platform: chat.platform, ...(replyId ? { replyId } : {}) };
  return { limited, finalMessage, unposted, replyId };
}

/** How many (persona, note) findings the replay log remembers before it starts over. */
const LOGGED_VIEWER_FORGERIES_MAX = 500;
/** The log's words for what a saved note tried to forge. */
const VIEWER_FORGERY_WORDS: Readonly<Record<ViewerMemory['forgeries'][number], string>> = {
  marker: 'a forged reply marker',
  viewer_header: 'a forged viewer header',
  fence_tag: 'a fence tag',
};

/** The persona's reply markers, which every piece of viewer text is sanitized WITH. */
function markerObject(persona: PersonaConfig): { open: string; close: string; skip: string } {
  return { open: persona.responseFormat.openMarker, close: persona.responseFormat.closeMarker, skip: persona.responseFormat.skipMarker };
}
function personaMarkers(persona: PersonaConfig): string[] {
  const mk = markerObject(persona);
  return [mk.open, mk.close, mk.skip];
}

/**
 * The chat → persona orchestrator and the place the loop closes.
 *
 * Per chat.message event, for each enabled+running persona:
 *   1. filter match? (mismatch is silent — logged debug + lifecycle only)
 *   2. busy lock — if a dispatch for this persona is already in flight, skip
 *      (persona_busy). Prevents a burst of mentions all slipping through
 *      before the first reply lands.
 *   3. cooldown gate (read-only) — perPersona / perChatter / hourly.
 *      While the companion is On, 2 and 3 never drop a mention: it waits in a
 *      bounded line for the Chat CLI, and the streamer's own is held by no
 *      cooldown (`holdOrSend`).
 *   4. inject prompt (+ viewer context) via the paste-detection writer.
 *   5. decoder emits Reply or Skip.
 *   6. Reply → length-limit + prependName + SB DoAction → reply.sent / reply.failed.
 *      Cooldown timestamp is committed only on a successful send.
 */
/** A persona's posted reply echoes back as a chat event from the bot
 *  account a moment later. We remember recently-sent message texts so we can
 *  drop those echoes before they hit the filter — otherwise the bot can reply
 *  to itself (loop risk if a reply contains the persona name) and the
 *  lifecycle floods with `no_match` skips. */
const ECHO_TTL_MS = 90_000;
/** Recently-dispatched chat ids — guards against double-dispatch from any
 *  cause (double SB emission, double bus delivery). */
const DISPATCHED_TTL_MS = 30_000;

export class ChatDispatcher {
  private replies: StoredReply[] = [];
  private cooldowns = new Map<string, CooldownTracker>();
  /** persona id → how many turns it has open. The chat CLI takes one at a time. */
  private busy = new Map<string, number>();
  /** persona id → the mentions waiting for its Chat CLI while the companion is On. */
  private waiting = new Map<string, MentionWaitlist<QueuedMention>>();
  /** persona id → the draft turns (an alert's line, the Brain's request) waiting for the CLI, oldest first. Each
   *  returns true when it opened a turn. They go before the waiting mentions: their askers time them out. */
  private drafts = new Map<string, Array<() => boolean>>();
  /** persona id → the timer that looks at a busy input box again for a waiting draft. */
  private draftTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private draftSeq = 0;
  /** `<persona>|<chatter>` → the line that chatter has held for review from inside a closed gate. One per chatter,
   *  and never more entries than the layer's own held queue: each leaves when its hold is released or discarded. */
  private closedGateHolds = new Map<string, { heldId: string; chatId: string }>();
  /** `<persona>|<chatter>` → when the tripwire last logged a line of theirs from inside a closed gate. */
  private closedGateUnsafe = new Map<string, number>();
  /** persona id → the timer that looks at its waiting line again when a cooldown clears. */
  private waitTimers = new Map<string, ReturnType<typeof setTimeout>>();
  /** `<persona>|<note path>` → the forgeries last logged for it (see `noteViewerForgeries`). */
  private loggedViewerForgeries = new Map<string, string>();
  /** message text → expiry epoch, for self-echo suppression. */
  private sentEchoes = new Map<string, number>();
  /** chat id → expiry epoch, for double-dispatch suppression. */
  private dispatchedChats = new Map<string, number>();
  /** Lowercased bot-account usernames from settings (user-managed). */
  private configuredBots = new Set<string>();
  /** Lowercased bot usernames auto-learned from reply echoes this session. */
  private learnedBots = new Set<string>();
  /** `${personaId}:${trigger}` → last-fired epoch, for per-command cooldowns. */
  private commandCooldowns = new Map<string, number>();
  /** Link lines per platform user id (`linkStrikes.ts`): code's count, never a model's. */
  private readonly linkStrikes: LinkStrikes;
  /** One spoken refusal per window across all viewers. */
  private readonly linkWindow: LinkRefusalWindow;
  /** The refused link lines, newest last, for the chat helper's digest (`refusedRows`). */
  private readonly refused: RefusedRow[] = [];

  private readonly security: SecurityLayerDeps;

  constructor(private deps: DispatcherDeps) {
    const linkSettings = deps.linkRefusal ?? LINK_REFUSAL_SETTINGS;
    this.linkStrikes = new LinkStrikes(linkSettings.spokenPerViewer, deps.keptLinkStrikes);
    this.linkWindow = new LinkRefusalWindow(linkSettings.spokenEveryMs, deps.now ?? Date.now);
    this.security = deps.security ?? { config: () => DEFAULT_SECURITY_LAYER_CONFIG, log: new SecurityLayerLog() };
    for (const u of deps.botUsernames ?? []) this.configuredBots.add(u.toLowerCase());
    deps.bus.subscribe((event) => {
      if (event.type === 'chat.message') {
        void this.handleChat(event.chat);
      } else if (event.type === 'persona.state' && (event.state === 'stopped' || event.state === 'error')) {
        // The stop is recorded at the stop: a persona turned On again does not answer mentions from before.
        this.releaseWaiting(event.personaId, true);
      }
    });
  }

  private isOwnEcho(message: string): boolean {
    const now = Date.now();
    // Opportunistic prune.
    for (const [text, exp] of this.sentEchoes) if (exp < now) this.sentEchoes.delete(text);
    return this.sentEchoes.has(message.trim());
  }

  private rememberSent(message: string): void {
    this.sentEchoes.set(message.trim(), Date.now() + ECHO_TTL_MS);
  }

  /** Returns true if this chat id was already dispatched recently. */
  private alreadyDispatched(chatId: string): boolean {
    const now = Date.now();
    for (const [id, exp] of this.dispatchedChats) if (exp < now) this.dispatchedChats.delete(id);
    if (this.dispatchedChats.has(chatId)) return true;
    this.dispatchedChats.set(chatId, now + DISPATCHED_TTL_MS);
    return false;
  }

  recent(limit = REPLY_RING_CAPACITY): StoredReply[] {
    if (limit >= this.replies.length) return [...this.replies].reverse();
    return this.replies.slice(this.replies.length - limit).reverse();
  }

  private cooldownFor(personaId: string): CooldownTracker {
    let t = this.cooldowns.get(personaId);
    if (!t) {
      t = new CooldownTracker();
      this.cooldowns.set(personaId, t);
    }
    return t;
  }

  private isBusy(personaId: string): boolean {
    return this.busy.has(personaId);
  }

  private enterTurn(personaId: string): void {
    this.busy.set(personaId, (this.busy.get(personaId) ?? 0) + 1);
  }

  /** A turn ended. When it was the persona's last open one, the waiting line is looked at. */
  private leaveTurn(personaId: string): void {
    const open = (this.busy.get(personaId) ?? 1) - 1;
    if (open > 0) {
      this.busy.set(personaId, open);
      return;
    }
    this.busy.delete(personaId);
    this.pump(personaId);
  }

  /**
   * The CLI has no turn open: a waiting draft turn goes in first (its asker times it out, a viewer's mention does
   * not), else the waiting line is looked at. A draft waits for a fresh empty input box: the box is looked at again
   * every `WAIT_RECHECK_MS` until it is, or the draft's own wait runs out.
   */
  private pump(personaId: string): void {
    if (this.isBusy(personaId)) return;
    const queued = this.drafts.get(personaId);
    if (queued?.length) {
      if (!this.inputFree(personaId)) {
        if (!this.draftTimers.has(personaId)) {
          const t = setTimeout(() => { this.draftTimers.delete(personaId); this.pump(personaId); }, WAIT_RECHECK_MS);
          t.unref?.();
          this.draftTimers.set(personaId, t);
        }
        return;
      }
      while (queued.length) if (queued.shift()!()) return;
    }
    this.drafts.delete(personaId);
    this.releaseWaiting(personaId);
  }

  /** Can a prompt go into this persona's CLI now? A persona that is not running counts as free: what waits for it
   *  goes in, finds it stopped, and ends as a recorded skip or an empty draft. */
  private inputFree(personaId: string): boolean {
    const mod = this.deps.manager.list().find((m) => m.persona.id === personaId);
    if (!mod || mod.state !== 'running') return true;
    return !inputBlock(mod) && !mod.chatInputPending;
  }

  /** Replace the user-configured bot-username list (from a settings save). */
  setBotUsernames(list: string[]): void {
    this.configuredBots = new Set(list.map((u) => u.trim().toLowerCase()).filter(Boolean));
  }

  /** Snapshot for the Settings UI — explicitly configured accounts vs accounts
   *  we've seen this persona's replies echo back from this session. */
  getBotUsernames(): { configured: string[]; learned: string[] } {
    return {
      configured: [...this.configuredBots],
      learned: [...this.learnedBots].filter((u) => !this.configuredBots.has(u)),
    };
  }

  /**
   * One chat line, from the bus to each persona that may answer it. What is decided once for the line comes
   * first (the line-level noise, the watcher's rules, the sender's record); then every persona is offered the
   * line in turn, in the manager's order.
   */
  private async handleChat(chat: ChatEvent): Promise<void> {
    if (this.droppedAsNoise(chat)) return;
    // A flagged chatter is Data's to know about while a companion is On: the name and the flags, never the line.
    if (!chat.test && this.deps.briefs && this.deps.manager.list().some((m) => this.deps.companion?.on(m.persona.id) === true)) this.deps.briefs.flagged(chat);
    // A line that carries a link is never read by any CLI: it goes no further, the streamer's own included.
    if (carriesLink(chat.message)) {
      this.refuseLink(chat);
      return;
    }
    // The watcher's rule pass, once per chat: spam goes no further.
    const verdict = !chat.test && this.deps.watch ? this.deps.watch.assess(chat) : null;
    if (verdict?.action === 'drop') {
      logger.debug({ chatId: chat.id }, 'watcher: spam dropped');
      return;
    }
    this.welcomeFirstLine(chat);
    if (this.deps.onAllowedLine && this.allowedForContext(chat)) this.deps.onAllowedLine(chat);

    // The viewer's record, read once per chat. Its prompt block is built later, per persona (sendChat): it is
    // defanged with that persona's own markers, so it can never be built once for all of them.
    let viewerRecord: ViewerRecord | null = null;
    // Test events never touch viewer records — keeps test usernames out of
    // the persistent viewer store.
    if (!chat.test) {
      try {
        viewerRecord = this.deps.viewerRecall ? this.deps.viewerRecall(chat) : await this.deps.viewers.touch(chat);
      } catch (err) {
        logger.warn({ err, chatId: chat.id }, 'viewer touch failed');
      }
    }

    const line: ChatLine = { chat, verdict, viewerRecord, admitted: null };
    for (const mod of this.deps.manager.list()) this.offerToPersona(mod, line);
  }

  /**
   * May this line feed the stream context (door 8)? Only a line the layer ALLOWS at line level: the noise and the
   * watcher already passed (`handleChat`), and here it is not a test or a self-check, not hidden, and `evaluate`
   * with no persona's markers or ignore filters returns allow (the address rule, the tripwire, the hold). Anything
   * else, a missing decision included, is not allowed. Nothing is logged: the personas' own decides log the line.
   */
  private allowedForContext(chat: ChatEvent): boolean {
    if (chat.test === true || this.deps.canary?.isCheck(chat) || this.deps.isHidden?.(chat) === true) return false;
    const layered = evaluate({
      channel: 'chat', text: chat.message,
      sender: { role: chat.senderRole ?? 'unknown', id: chat.userId, isSelfCheck: false },
      markers: [], test: false, names: [chat.username, chat.displayName],
    }, this.security.config());
    return layered.decision.kind === 'allow';
  }

  /**
   * The security layer's line-level noise (security/layer/check.ts screenLine), checked before any persona sees
   * the line; test events skip it. True when the line was dropped. The state stays here; the layer decides and
   * its log keeps the reason.
   *  - bot_sender: explicitly-configured bot accounts only ever post bot output.
   *  - own_echo: our reply echoing back (exact text within the TTL). We note the sender for the
   *    Settings UI but never blanket-ignore the account: on a SHARED broadcaster+bot account
   *    (common on Kick / YouTube) that would silence the streamer's own chat.
   *  - duplicate: the same chat dispatched twice (double SB emission, double bus delivery).
   */
  /**
   * The refused link lines the chat helper's digest reads (`ask_chat`), newest last: when, and who (made inert for a
   * name). Never a word of the line: the digest prints `LINK_REFUSED_LINE` for each.
   */
  refusedRows(): RefusedRow[] { return [...this.refused]; }

  /**
   * A link line, never read: kept for the digest, then counted. The streamer's own and (exempt) a moderator's earn no
   * strike and no spoken answer. A moderator is one the streamer promoted in Nakama (the stored role); a platform's
   * moderator badge (`senderRole: 'moderator'`) is a viewer here, struck like any other. A viewer's earns one strike: the no or the warning is handed on only within the limit
   * (`LINK_REFUSAL_SETTINGS`), and every other is counted in silence.
   */
  private refuseLink(chat: ChatEvent): void {
    const displayName = this.deps.manager.list().reduce(
      (name, m) => sanitizeChatInput(name, markerObject(m.persona), { name: true }), sanitizeChatInput(chat.displayName || chat.username, undefined, { name: true }));
    this.refused.push({ at: chat.ts, user: displayName });
    if (this.refused.length > REFUSED_ROWS_MAX) this.refused.shift();
    const settings = this.deps.linkRefusal ?? LINK_REFUSAL_SETTINGS;
    const moderator = settings.moderatorsExempt && chat.senderRole !== 'streamer' && storedModerator(this.deps.viewerRoles, chat);
    const exempt = chat.senderRole === 'streamer' || moderator;
    if (exempt) {
      logger.info({ evt: 'chat.link_refused', chatId: chat.id, platform: chat.platform, role: moderator ? 'moderator' : chat.senderRole, spoken: false, why: 'exempt' }, 'A chat line with a link was not read (exempt: no strike, nothing said).');
      return;
    }
    const { count, step } = this.linkStrikes.strike(chat);
    const spoken = step !== 'silent' && this.linkWindow.take();
    const why = step === 'silent' ? 'past the spoken count' : spoken ? 'spoken' : 'another refusal was spoken inside the window';
    logger.info({ evt: 'chat.link_refused', chatId: chat.id, platform: chat.platform, count, step, spoken, why }, 'A chat line with a link was not read.');
    if (step === 'silent' || !spoken) return;
    const markers = this.deps.manager.list().map((m) => markerObject(m.persona))[0];
    this.deps.onLinkRefused?.({
      chatId: chat.id, platform: chat.platform, userId: chat.userId || null, username: chat.username.toLowerCase(), displayName,
      who: whoFromChat(chat, markers), at: chat.ts, count, step, fact: linkRefusalFact(step),
    });
  }

  /**
   * The First-time chatter alert: a viewer's first line on the channel, ever, fires one `first_chatter` alert with the
   * name and the platform and never a word of the line (no params). Reached only past the noise screen, the link rule
   * (a link line never fires it) and the watcher's spam drop. Never for a test or self-check line, the streamer's own
   * line, a bot account, our own echo or a hidden line; a moderator's first line fires it like anyone's. "First" is the
   * record's answer (`deps.firstLine`): with no record, never.
   */
  private welcomeFirstLine(chat: ChatEvent): void {
    const firstLine = this.deps.firstLine;
    if (!firstLine || chat.test === true || chat.senderRole === 'streamer') return;
    if (this.deps.canary?.isCheck(chat) || this.configuredBots.has(chat.username.toLowerCase()) || this.isOwnEcho(chat.message)) return;
    if (this.deps.isHidden?.(chat) === true) return;
    let first = false;
    try { first = firstLine(chat); } catch (err) { logger.warn({ err, chatId: chat.id }, 'first line: the record could not answer'); }
    if (!first) return;
    const user = (chat.displayName || chat.username).slice(0, FIRST_CHATTER_NAME_MAX);
    this.deps.bus.publish({ type: 'alert', kind: FIRST_CHATTER_ALERT, platform: chat.platform, user, ts: this.deps.now?.() ?? Date.now() });
  }

  private droppedAsNoise(chat: ChatEvent): boolean {
    const uname = chat.username.toLowerCase();
    const screened = screenLine({
      text: chat.message,
      test: chat.test,
      probes: {
        botSender: () => this.configuredBots.has(uname),
        ownEcho: () => this.isOwnEcho(chat.message),
        duplicate: () => this.alreadyDispatched(chat.id),
      },
    });
    if (screened && screened.decision.kind === 'drop') {
      const reason = screened.decision.reason;
      if (reason === 'own_echo') this.learnedBots.add(uname);
      logger.debug({ chatId: chat.id, username: chat.username, reason }, 'security layer: line dropped before the personas');
      this.security.log.record('chat', screened);
      return true;
    }
    return false;
  }

  /**
   * One persona's look at one chat line. The gates run in a fixed order, and each one that stops the line says
   * why where the streamer can see it: the CLI's state, the persona's own echo, a command, the ignore filters and
   * the trigger, the address rule, the watcher's budget, the busy lock and the cooldowns, the tripwire, the hold.
   * A line that passes them all is sent.
   */
  private offerToPersona(mod: PersonaModuleRef, line: ChatLine): void {
    const { chat } = line;
    const persona = mod.persona;
    // A persona participates in chat when its CLI is RUNNING — whether it
    // was auto-started (enabled=true at boot) or hand-started via Open CLI →
    // Start. `enabled` only governs auto-start; it does NOT gate replies.
    // Stopped personas stay quiet; booting ones explain why input is held.
    if (mod.state === 'stopped' || mod.state === 'error') return;
    const ownedCheck = this.deps.canary?.owns(mod, chat) === true;
    const cmd = matchCommand(persona, chat.message);
    // While the companion is On a mention WAITS for the Chat CLI: a busy input box, the busy lock or a cooldown
    // never drops one (`holdOrSend`). A command and the self-check keep the plain road.
    const waits = !ownedCheck && !cmd && this.deps.companion?.on(persona.id) === true;
    if (this.heldByCli(mod, chat, ownedCheck, waits)) return;

    // Shared-account echo guard: a message that begins with THIS persona's
    // own reply prefix ("[Name] ") is its post echoing back — common when the
    // bot shares the streamer's account. Skip it without replying. This
    // catches reformatted echoes the exact-text cache can miss, and a real
    // viewer would never type the persona's bracketed name prefix.
    if (!chat.test && persona.streamerBot.prependName) {
      if (chat.message.startsWith(`[${persona.displayName}] `)) return;
    }

    // Commands run before the mention filter — they start with "!" which the
    // mention filter's ignorePrefixes would otherwise drop.
    if (cmd && !ownedCheck) {
      void this.handleCommand(mod, chat, cmd);
      return;
    }

    // The security layer decides this line for this persona once (its markers, its filters, the
    // live config). Each reason is applied where its guard sits below: the ignore filters with the
    // trigger, the address rule after a trigger matched, the tripwire and the hold after busy and the
    // cooldowns.
    const layered = evaluate({
      channel: 'chat',
      text: chat.message,
      sender: { role: chat.senderRole ?? 'unknown', id: chat.userId, isSelfCheck: ownedCheck },
      markers: personaMarkers(persona),
      test: chat.test,
      names: [chat.username, chat.displayName],
      ignore: { username: chat.username, senders: persona.filters.ignoreSenders, prefixes: persona.filters.ignorePrefixes },
    }, this.security.config());
    const layerDrop = layered.decision.kind === 'drop' ? layered.decision.reason : null;

    const decision = this.matchedTrigger(mod, chat, layered, ownedCheck);
    if (!decision) return;
    // The address rule: a matched line from a sender the config does not admit stops here, before
    // the brain's budget is spent.
    if (layerDrop === 'sender_not_allowed') {
      this.refuseSender(mod, chat, layered, 'chat');
      return;
    }
    if (!this.watcherWakes(mod, line, ownedCheck)) return;
    logger.info(
      { personaId: persona.id, chatId: chat.id, reason: decision.reason, detail: decision.detail },
      'filter match',
    );
    mod.recordChatLifecycle('filter_match', `matched: ${decision.reason}`, {
      chatId: chat.id,
      username: chat.username,
      reason: decision.reason,
      detail: decision.detail,
    });
    const stop = this.gateStop(mod, chat, ownedCheck);
    if (stop && !waits) {
      this.recordSkip({ personaId: persona.id, chatId: chat.id, ...stop });
      return;
    }

    // GUARDRAIL (the layer's tripwire): blunt "make the machine do X" attempts (delete a drive,
    // run a shell command) are skipped BEFORE reaching the CLI — the message never gets injected.
    // A viewer's line that meets a closed gate on the brain path: what the layer writes for it is bounded per chatter.
    const closedGate = waits && stop !== null && chat.senderRole !== 'streamer';
    if (layerDrop === 'blocked_unsafe') {
      this.recordUnsafe(mod, chat, layered, 'chat', !(closedGate && this.tripwireRepeat(persona.id, chat)));
      return;
    }
    // The budget is asked after the tripwire, so a hostile line is counted whether or not the hour's budget is spent.
    if (!this.budgetAdmits(mod, line, ownedCheck)) return;

    const useViewerContext = persona.memory.viewerMemoryEnabled ? line.viewerRecord : null;
    // Hold for review: parked until the streamer releases it; nothing releases it on a timer.
    if (layered.decision.kind === 'hold') {
      const release = () => this.sendHeldChat(mod, chat, layered.text, useViewerContext);
      if (closedGate) this.holdOnePerChatter(mod, chat, layered as HeldEvaluation, release);
      else this.holdLine(mod, chat, layered as HeldEvaluation, 'chat', release);
      return;
    }
    if (layered.decision.kind !== 'allow') return;
    if (waits) this.holdOrSend({ mod, chat, text: layered.decision.text, viewerRecord: useViewerContext }, stop);
    else this.sendChat(mod, chat, layered.decision.text, useViewerContext);
  }

  /**
   * A mention on its way to the Chat CLI while the companion is On, past every other gate. The CLI takes one turn
   * at a time, so a line goes in now only when no turn is open and the input box is free. The streamer's own
   * mention (the role the chat event carries, never a name) is held by no cooldown: it goes first when the CLI is
   * free. A viewer's goes in now when the cooldowns are clear too, and otherwise waits in the persona's line. The line is bounded:
   * a chatter's newer line takes their older one's place, and a new chatter finding it full is not taken. Both
   * of those are recorded skips with their own reasons.
   */
  private holdOrSend(line: WaitingMention, stop: GateStop | null): void {
    const { mod, chat } = line;
    const personaId = mod.persona.id;
    const free = !this.isBusy(personaId) && this.inputFree(personaId) && !this.drafts.get(personaId)?.length;
    if (free && (!stop || chat.senderRole === 'streamer')) {
      this.sendChat(mod, chat, line.text, line.viewerRecord);
      return;
    }
    let list = this.waiting.get(personaId);
    if (!list) this.waiting.set(personaId, list = new MentionWaitlist<QueuedMention>());
    const added = list.add(chat.username, { ...line, since: Date.now() });
    if (added.outcome === 'full') {
      this.skipWaiting(line, MENTION_WAITLIST_FULL, `${MENTION_WAITLIST_MAX} chatters already have a mention waiting`);
      return;
    }
    if (added.outcome === 'replaced') {
      this.skipWaiting(added.older, MENTION_SUPERSEDED, 'the same chatter wrote a newer mention, which took its place in the line');
    }
    logger.info({ personaId, chatId: chat.id, reason: stop?.reason ?? 'cli_busy', detail: stop?.detail ?? 'the chat CLI has a turn open or its input box is not free', waiting: list.size },
      'mention waiting: it goes to the chat CLI when the gate clears');
    this.releaseWaiting(personaId);
  }

  /**
   * A mention that left the waiting line without going up. It is one line the streamer can read later, in the
   * persona's lifecycle record and in the daemon log: who wrote it, what they wrote, when, and why it was not
   * answered. The name and the text are the cleaned ones (plain text, the persona's markers made inert), and the
   * text is cut at `SKIPPED_MENTION_TEXT_MAX`.
   */
  private skipWaiting(line: WaitingMention, reason: string, detail: string): void {
    const { chat } = line;
    const viewer = sanitizeChatInput(chat.username, markerObject(line.mod.persona), { name: true });
    const text = line.text.length > SKIPPED_MENTION_TEXT_MAX ? `${cutWhole(line.text, SKIPPED_MENTION_TEXT_MAX)}…` : line.text;
    const review = { viewer, text, at: new Date(chat.ts).toISOString() };
    this.recordSkip({ personaId: line.mod.persona.id, chatId: chat.id, reason, detail, review });
    line.mod.recordChatLifecycle('reply_skipped', `mention from ${viewer} not answered: "${text}" (${detail})`, { chatId: chat.id, reason, ...review });
  }

  /**
   * Look at a persona's waiting line. First, what may no longer go up leaves it as recorded skips: every line when
   * the persona stopped (`personaStopped`, said by the stop itself, or the persona's state), a line the streamer
   * hid (or whose sender they hid) while it waited, and a line that has waited `MENTION_WAIT_MAX_MS`. Then, with
   * no turn open, the earliest mention whose cooldowns have cleared goes up; that opens a turn, and the line is
   * looked at again when it ends (`leaveTurn`). A timer looks again when the first cooldown clears or the first
   * line's wait runs out.
   */
  private releaseWaiting(personaId: string, personaStopped = false): void {
    const timer = this.waitTimers.get(personaId);
    if (timer) clearTimeout(timer);
    this.waitTimers.delete(personaId);
    const list = this.waiting.get(personaId);
    if (!list) return;
    const now = Date.now();
    const leave = (gone: (line: QueuedMention) => boolean, reason: string, detail: string) => {
      for (const line of list.takeAll(gone)) this.skipWaiting(line, reason, detail);
    };
    leave((line) => personaStopped || line.mod.state === 'stopped' || line.mod.state === 'error', 'persona_stopped', 'the persona stopped while the mention waited');
    leave((line) => this.deps.isHidden?.(line.chat) === true, MENTION_HIDDEN, 'the streamer hid the line or its sender while the mention waited');
    leave((line) => now - line.since >= MENTION_WAIT_MAX_MS, MENTION_EXPIRED, `waited ${MENTION_WAIT_MAX_MS / 60_000} minutes for the chat CLI; not answered`);
    const streamer = (line: WaitingMention) => line.chat.senderRole === 'streamer';
    const cooldown = (line: WaitingMention) => streamer(line) ? { ok: true } as CooldownDecision : this.cooldownFor(personaId).check(line.chat.username, mentionCooldowns(line.mod.persona.cooldowns, this.deps.companion?.on(personaId) === true));
    // A draft waiting for the box goes first (`pump`): a mention never slips in ahead of it on this timer.
    const free = !this.isBusy(personaId) && this.inputFree(personaId) && !this.drafts.get(personaId)?.length;
    if (free) {
      const next = list.take(streamer) ?? list.take((line) => cooldown(line).ok);
      if (next) {
        logger.info({ personaId, chatId: next.chat.id, waitedMs: Date.now() - next.chat.ts, waiting: list.size }, 'mention released: the gate cleared');
        this.sendChat(next.mod, next.chat, next.text, next.viewerRecord);
      }
    }
    if (list.size === 0) {
      this.waiting.delete(personaId);
      return;
    }
    // With a turn open, its end looks at the line again; the timer is only for a wait that runs out before that. A
    // busy input box with no turn open is looked at again in `WAIT_RECHECK_MS`.
    const busy = this.isBusy(personaId);
    const soonest = Math.min(...list.all().map((line) => {
      const runsOut = line.since + MENTION_WAIT_MAX_MS - now;
      return busy ? runsOut : Math.min(runsOut, free ? cooldown(line).retryInMs ?? WAIT_RECHECK_MS : WAIT_RECHECK_MS);
    }));
    const again = setTimeout(() => this.releaseWaiting(personaId), Math.max(soonest, 1));
    again.unref?.();
    this.waitTimers.set(personaId, again);
  }

  /**
   * The persona's CLI cannot take this line now. True when the line stops here: it is another persona's
   * self-check, this CLI has not passed its own check yet, or its input box is not free. The last two are
   * recorded as a skip with the reason; a self-check that belongs elsewhere is passed over in silence.
   * `ownedCheck` is true when the line is this persona's own self-check, which none of these stop except a
   * busy input box. `waits` is true when the line waits for this CLI (the companion is On): its input box does not
   * stop it here, the waiting line waits for the box (`inputFree`).
   */
  private heldByCli(mod: PersonaModuleRef, chat: ChatEvent, ownedCheck: boolean, waits: boolean): boolean {
    const persona = mod.persona;
    // An owned synthetic message belongs to exactly one persona.
    if (this.deps.canary?.isSilent(mod.id, chat.id) && !ownedCheck) return true;
    if (this.deps.canary?.isCheck(chat) && !ownedCheck) return true;
    if (!ownedCheck && this.deps.canary?.status(mod).held) {
      const detail = this.deps.canary.status(mod).detail;
      this.recordSkip({ personaId: persona.id, chatId: chat.id, reason: CLI_UNPROVEN, detail });
      mod.recordChatLifecycle('reply_skipped', detail, { chatId: chat.id, reason: CLI_UNPROVEN });
      return true;
    }
    if (waits) return false;
    const blocked = inputBlock(mod) ?? (mod.chatInputPending ? 'persona_turn_unsettled: waiting for a fresh empty CLI input box' : undefined);
    if (blocked) {
      const reason = blocked.startsWith('persona_input_held:') ? 'persona_input_held'
        : blocked.startsWith('persona_turn_unsettled:') ? 'persona_turn_unsettled' : 'not_ready';
      this.recordSkip({ personaId: persona.id, chatId: chat.id, reason, detail: blocked });
      mod.recordChatLifecycle('reply_skipped', blocked, { chatId: chat.id, reason });
      return true;
    }
    return false;
  }

  /**
   * Does this line call on this persona? The layer's ignore filters come first (an ignored sender or prefix is
   * logged in the layer and never matches); the persona's own self-check always matches; anything else is the
   * trigger filter's word (a mention, a keyword, the question heuristic). Returns the match with its reason, or
   * null when the line is not for this persona.
   */
  private matchedTrigger(mod: PersonaModuleRef, chat: ChatEvent, layered: LayerEvaluation, ownedCheck: boolean): { reason: string; detail?: string } | null {
    const persona = mod.persona;
    const layerDrop = layered.decision.kind === 'drop' ? layered.decision.reason : null;
    const ignored = layerDrop === 'ignored_sender' || layerDrop === 'ignored_prefix' ? layerDrop : null;
    if (ignored) this.security.log.record('chat', layered);

    const decision = ignored ? { match: false, reason: ignored, detail: undefined }
      : ownedCheck ? { match: true, reason: 'self_check', detail: 'owned test viewer' } : triggerMatch(persona, chat);
    if (decision.match) return decision;
    // Debug-log only for real chats — recording a lifecycle entry per
    // non-matching message floods the persona's log during a busy stream.
    // Test events DO emit a skip so the "Test persona" panel can show
    // which scenarios were filtered out.
    logger.debug(
      { personaId: persona.id, chatId: chat.id, reason: decision.reason },
      'filter skip',
    );
    if (chat.test) {
      this.recordSkip({
        personaId: persona.id,
        chatId: chat.id,
        reason: 'filter_mismatch',
        detail: decision.reason,
      });
    }
    return null;
  }

  /**
   * The brain on demand, the watcher's half: with a watcher, only a line it wakes for goes on. A self-check never
   * waits on the watcher. False when the line stops here (a line the watcher does not wake for is no one's turn).
   */
  private watcherWakes(mod: PersonaModuleRef, line: ChatLine, ownedCheck: boolean): boolean {
    const { chat, verdict } = line;
    if (!verdict || ownedCheck) return true;
    if (verdict.action !== 'wake') {
      logger.debug({ personaId: mod.persona.id, chatId: chat.id }, 'watcher: not waking the brain');
      return false;
    }
    return true;
  }

  /**
   * The brain on demand, the budget's half: a woken line goes up only within the Chat CLI's hourly budget. It is
   * asked once per line, by the first persona that gets this far, and the answer is kept on the line for the rest.
   * A line the budget refuses is a recorded skip (`BRAIN_BUDGET`), never a silent drop. A self-check is never refused.
   */
  private budgetAdmits(mod: PersonaModuleRef, line: ChatLine, ownedCheck: boolean): boolean {
    const { chat, verdict } = line;
    if (!verdict || ownedCheck) return true;
    line.admitted ??= this.deps.watch!.admit(chat.ts);
    if (line.admitted) return true;
    const detail = 'the chat budget for this hour was spent; the mention got no turn';
    this.recordSkip({ personaId: mod.persona.id, chatId: chat.id, reason: BRAIN_BUDGET, detail });
    mod.recordChatLifecycle('reply_skipped', detail, { chatId: chat.id, reason: BRAIN_BUDGET });
    return false;
  }

  /**
   * The two gates on how often a persona answers, read only: what stops the line now, or null. Busy: one
   * dispatch in flight per persona, so a burst of mentions cannot all slip through before the first reply lands.
   * Cooldown: it is committed when a reply is sent or the decoder times out. A self-check is never stopped by a
   * cooldown. The caller decides what a stop means: a skip on the chat CLI path, a wait on the brain path.
   */
  private gateStop(mod: PersonaModuleRef, chat: ChatEvent, ownedCheck: boolean): GateStop | null {
    const persona = mod.persona;
    if (this.isBusy(persona.id)) return { reason: 'persona_busy', detail: 'already replying to another message' };
    const cd = this.cooldownFor(persona.id).check(chat.username, mentionCooldowns(persona.cooldowns, this.deps.companion?.on(persona.id) === true));
    if (!cd.ok && !ownedCheck) return { reason: cd.reason ?? 'cooldown_persona', detail: cooldownDetail(cd) };
    return null;
  }

  /**
   * Build the chat prompt and dispatch it to this persona's CLI (the Chat CLI). GUARDRAIL: `text` is the layer's
   * sanitized message (control chars stripped, capped, the persona's reply markers defanged); the names are
   * sanitized here with the same markers, so a chatter (or a crafted display name) can't forge reply structure.
   *
   * While the companion is On the reply is Chat's alone: it is spoken only, never posted to chat, and never read for a skill line, and a reply worth knowing is briefed
   * to the Brain as data (`chatBriefs.ts`). The Brain is never written a viewer's line.
   */
  private sendChat(mod: PersonaModuleRef, chat: ChatEvent, text: string, viewerRecord: ViewerRecord | null): void {
    const persona = mod.persona;
    const mk = markerObject(persona);
    const companionOn = this.deps.companion?.on(persona.id) === true;
    const canaryPrompt = this.deps.canary?.prompt(mod, chat);
    const own = canaryPrompt === undefined || canaryPrompt === null;
    // What Nakama remembers about the sender, fenced as data and defanged with THIS persona's markers.
    const memory = own ? viewerMemory(viewerRecord, mk) : null;
    if (memory && viewerRecord) this.noteViewerForgeries(mod, chat, viewerRecord, memory);
    const username = sanitizeChatInput(chat.username, mk);
    const prompt = canaryPrompt ?? formatChatPrompt({
      username,
      displayName: sanitizeChatInput(chat.displayName, mk),
      platform: chat.platform,
      message: text,
      maxChars: replyBodyBudget(persona, chat.platform),
      viewerMemory: memory?.block,
    });
    const briefs = this.deps.briefs;
    // A mention is the only chat turn (B-3): an unmentioned question is a report to the Brain, never a Chat CLI turn.
    const onReply = own && companionOn && briefs && !chat.test && worthBriefing(chat, false)
      ? (reply: string) => briefs.brief('brain', chatTurnBrief({ username, platform: chat.platform, text, reply, asked: false }))
      : undefined;
    void this.dispatchToPersona(mod, chat, prompt, () => this.cooldownFor(persona.id).record(chat.username), 'mention',
      { checkPost: own && companionOn, ...(onReply ? { onReply } : {}), spokenOnly: true, ...(own ? { sayTo: whoFromChat(chat, mk) } : {}) });
  }

  /**
   * ONE CHAT CLI TURN WHOSE REPLY COMES BACK AS TEXT (`chatTurns.ts`: an alert's spoken line, the Brain's request).
   * It takes the same one-at-a-time turn as a chat line and goes before the waiting mentions; it waits for a free
   * input box at most `DRAFT_WAIT_MAX_MS`, and `begin` is asked when its place comes up (false: withdrawn, unsent).
   * The reply is handed back and nothing else: no `reply.draft`, no post, no say from here, and never a skill line
   * read out of it. `{ ok: false }` when the persona is not running, the wait ran out, or the turn gave no reply.
   */
  draft(personaId: string, prompt: string, opts: DraftOptions): Promise<DraftResult> {
    const mod = this.deps.manager.list().find((m) => m.persona.id === personaId);
    if (!mod || mod.state !== 'running') return Promise.resolve({ ok: false, error: 'persona_not_running' });
    if (this.deps.canary?.status(mod).held) return Promise.resolve({ ok: false, error: CLI_UNPROVEN });
    return new Promise<DraftResult>((resolve) => {
      let done = false;
      const finish = (r: DraftResult) => { if (!done) { done = true; clearTimeout(cap); resolve(r); } };
      const start = (): boolean => {
        if (done) return false;
        if (mod.state !== 'running') { finish({ ok: false, error: 'persona_not_running' }); return false; }
        if (opts.begin && !opts.begin()) { finish({ ok: false, error: 'withdrawn' }); return false; }
        clearTimeout(cap);
        const chat: ChatEvent = { id: `${opts.kind}-${++this.draftSeq}`, ts: Date.now(), platform: opts.platform, username: 'nakama', displayName: 'Nakama', message: '', ...(opts.test ? { test: true } : {}) };
        void this.dispatchToPersona(mod, chat, prompt, () => undefined, 'mention', {
          draft: (reply, why) => finish(reply ? { ok: true, reply } : { ok: false, error: why }),
        });
        return true;
      };
      const cap = setTimeout(() => {
        const list = this.drafts.get(personaId);
        if (list) this.drafts.set(personaId, list.filter((w) => w !== start));
        finish({ ok: false, error: 'draft_wait' });
      }, DRAFT_WAIT_MAX_MS);
      cap.unref?.();
      const list = this.drafts.get(personaId) ?? [];
      list.push(start);
      this.drafts.set(personaId, list);
      this.pump(personaId);
    });
  }

  /**
   * A marker, a forged `[viewer]` header or a fence tag found in a saved viewer note on replay is a hostile line:
   * it goes into the security layer's log, the way a live one does, and is never obeyed. The note is still replayed
   * (inside the fence, made inert), never dropped. Logged once per persona and note for the same finding, so a
   * poisoned note does not fill the log on every later message from that viewer.
   */
  private noteViewerForgeries(mod: PersonaModuleRef, chat: ChatEvent, record: ViewerRecord, memory: ViewerMemory): void {
    if (memory.forgeries.length === 0) return;
    const key = `${mod.persona.id}|${record.path}`;
    const found = memory.forgeries.join(',');
    if (this.loggedViewerForgeries.get(key) === found) return;
    if (this.loggedViewerForgeries.size >= LOGGED_VIEWER_FORGERIES_MAX) this.loggedViewerForgeries.clear();
    this.loggedViewerForgeries.set(key, found);
    const what = memory.forgeries.map((kind) => VIEWER_FORGERY_WORDS[kind]).join(', ');
    const text = sanitizeText(`viewer memory: the saved note of ${chat.username} held ${what}; made inert and replayed as data`, personaMarkers(mod.persona));
    this.security.log.record('chat', { decision: { kind: 'allow', text }, text });
    logger.warn({ personaId: mod.persona.id, chatId: chat.id, found: memory.forgeries }, 'viewer memory: forged text in a saved note was made inert on replay');
  }

  /**
   * A released chat line goes back to its path. While the companion is On it is a mention like any other: it goes
   * to the Chat CLI now, or waits in the line when the CLI is busy or a cooldown is open. On the chat CLI path a
   * stopped or busy persona says so instead.
   */
  private sendHeldChat(mod: PersonaModuleRef, chat: ChatEvent, text: string, viewerRecord: ViewerRecord | null): void {
    const running = mod.state !== 'stopped' && mod.state !== 'error';
    if (running && this.deps.companion?.on(mod.persona.id) === true) {
      this.holdOrSend({ mod, chat, text, viewerRecord }, this.gateStop(mod, chat, false));
      return;
    }
    if (this.unavailableForRelease(mod, chat)) return;
    this.sendChat(mod, chat, text, viewerRecord);
  }

  private unavailableForRelease(mod: PersonaModuleRef, chat: ChatEvent): boolean {
    const persona = mod.persona;
    if (mod.state === 'stopped' || mod.state === 'error') {
      this.recordSkip({ personaId: persona.id, chatId: chat.id, reason: 'persona_stopped', detail: 'released after the persona stopped' });
      return true;
    }
    if (this.isBusy(persona.id)) {
      this.recordSkip({ personaId: persona.id, chatId: chat.id, reason: 'persona_busy', detail: 'released while replying to another message' });
      return true;
    }
    return false;
  }

  /** Park a held line in the layer's log; `path` runs only on the streamer's release, `onDiscard` if it is
   *  discarded instead. */
  private holdLine(mod: PersonaModuleRef, chat: ChatEvent, ev: HeldEvaluation, channel: LayerChannel, path: () => void, onDiscard?: () => void): HeldLine {
    const held = this.security.log.hold(channel, ev, path, onDiscard);
    this.recordSkip({ personaId: mod.persona.id, chatId: chat.id, reason: 'held_for_review', detail: 'waiting for the streamer' });
    mod.recordChatLifecycle('reply_skipped', `held for review (${channel})`, { chatId: chat.id, reason: 'held_for_review' });
    return held;
  }

  /**
   * Hold a viewer's mention for review from inside a closed gate (a busy brain or a cooldown). The held queue is
   * the streamer's, and a viewer writing many mentions while the gate is closed must not fill it: a chatter keeps
   * one held line there, the same rule as the waiting line. The newer one takes the older one's place; the older
   * is discarded from the queue and recorded as `mention_superseded`.
   */
  private holdOnePerChatter(mod: PersonaModuleRef, chat: ChatEvent, ev: HeldEvaluation, path: () => void): void {
    const personaId = mod.persona.id;
    const key = `${personaId}|${chat.username}`;
    const forget = (chatId: string) => { if (this.closedGateHolds.get(key)?.chatId === chatId) this.closedGateHolds.delete(key); };
    const older = this.closedGateHolds.get(key);
    if (older && this.security.log.discard(older.heldId)) {
      const detail = 'the same chatter wrote a newer mention, which took its place in the review queue';
      this.recordSkip({ personaId, chatId: older.chatId, reason: MENTION_SUPERSEDED, detail });
      mod.recordChatLifecycle('reply_skipped', detail, { chatId: older.chatId, reason: MENTION_SUPERSEDED });
    }
    const held = this.holdLine(mod, chat, ev, 'chat', () => { forget(chat.id); path(); }, () => forget(chat.id));
    this.closedGateHolds.set(key, { heldId: held.id, chatId: chat.id });
  }

  /**
   * Has the tripwire already logged a line from this chatter, from inside a closed gate, in the last
   * `MENTION_WAIT_MAX_MS`? The first such line is logged in the layer; a repeat is still refused and still a
   * recorded skip, and adds no entry to the layer's log, so one viewer cannot push the log's other entries out
   * from behind a cooldown.
   */
  private tripwireRepeat(personaId: string, chat: ChatEvent): boolean {
    const now = Date.now();
    for (const [k, at] of this.closedGateUnsafe) if (now - at >= MENTION_WAIT_MAX_MS) this.closedGateUnsafe.delete(k);
    const key = `${personaId}|${chat.username}`;
    if (this.closedGateUnsafe.has(key)) return true;
    if (this.closedGateUnsafe.size >= LAYER_LOG_CAPACITY) this.closedGateUnsafe.clear();
    this.closedGateUnsafe.set(key, now);
    return false;
  }

  /** The address rule refused the sender: logged in the layer and visible as a skip. */
  private refuseSender(mod: PersonaModuleRef, chat: ChatEvent, ev: LayerEvaluation, channel: LayerChannel): void {
    this.security.log.record(channel, ev);
    this.recordSkip({ personaId: mod.persona.id, chatId: chat.id, reason: 'sender_not_allowed', detail: `${channel} is not open to this sender` });
    mod.recordChatLifecycle('reply_skipped', `sender not allowed (${channel})`, { chatId: chat.id, reason: 'sender_not_allowed' });
  }

  /**
   * Inject a prompt, wait for the decoder's reply/skip, and post the reply.
   * Shared by the mention path and the AI-command path — they differ only in
   * the prompt and which cooldown `commitCooldown` commits on send or timeout.
   *
   * The turn ends exactly once (`settleTurn`), by whichever comes first: a block of this turn from the decoder
   * (`receiveBlock`), the persona stopping (`watchForStop`), the reply timer (`startReplyTimer`), or the prompt
   * failing to go in (`injectTurn`). The persona is busy from here until then.
   */
  private async dispatchToPersona(
    mod: PersonaModuleRef,
    chat: ChatEvent,
    prompt: string,
    commitCooldown: () => void,
    trigger: 'mention' | 'command' = 'mention',
    extra: Pick<PersonaTurn, 'draft' | 'checkPost' | 'onReply' | 'spokenOnly' | 'sayTo'> = {},
  ): Promise<void> {
    const personaId = mod.persona.id;
    this.enterTurn(personaId);

    // Tell the UI we're on it (live spinner) — resolves when a terminal reply
    // event lands or the decoder times out. A draft turn's reply is not a chat reply: no spinner.
    if (!extra.draft) this.recordWorking(personaId, chat.id, trigger, chat.platform);

    const turn: PersonaTurn = {
      mod, chat, personaId, prompt, commitCooldown,
      injectionOffset: mod.decoderOffset,
      settled: false,
      stopped: false,
      timer: null,
      unsubscribe: () => undefined,
      unsubscribeStop: () => undefined,
      submitConfirmed: !mod.observeInput,
      pendingBlock: undefined,
      ...extra,
    };
    turn.unsubscribe = mod.onDecoderBlock((block) => this.receiveBlock(turn, block));
    turn.unsubscribeStop = this.watchForStop(turn);
    turn.timer = this.startReplyTimer(turn);
    await this.injectTurn(turn);
  }

  /** End a turn, once: stop its timer and its listeners, run what the ending does, and free the persona. A turn
   *  that has already ended ignores every later ending. */
  private settleTurn(turn: PersonaTurn, action: () => void): void {
    if (turn.settled) return;
    turn.settled = true;
    if (turn.timer) clearTimeout(turn.timer);
    turn.unsubscribe();
    turn.unsubscribeStop();
    action();
    this.leaveTurn(turn.personaId);
  }

  /**
   * A block the persona's decoder read. It ends the turn only when it is this turn's: decoded while the CLI is
   * running on a screen that is not blocked, after the prompt went in, and after the submit was confirmed (one
   * that arrives before the confirmation is kept and read again once it comes). A reply is drafted and, for a
   * real chat, posted; a skip is recorded as the persona's choice.
   */
  private receiveBlock(turn: PersonaTurn, block: DecoderBlock): void {
    const { mod, chat, personaId } = turn;
    // Running output still belongs to this sole owner; input readiness only
    // gates the next paste. Trust/review screens cannot contribute a reply.
    if (mod.state !== 'running' || mod.readiness?.state === 'blocked') return;
    if (turn.injectionOffset !== undefined && (block.startOffset === undefined || block.startOffset <= turn.injectionOffset)) return;
    if (!turn.submitConfirmed) { turn.pendingBlock ??= block; return; }
    // Even a complete Reply is not proof that the CLI turn ended. A new
    // empty repaint must follow this block before another viewer can own it.
    mod.markChatInput?.(block.endOffset);
    const draft = turn.draft;
    if (draft) {
      this.settleTurn(turn, () => draft(block.kind === 'reply' && block.text.trim() ? block.text.trim() : null, block.kind === 'reply' ? 'empty' : 'decoder_skip'));
      return;
    }
    if (block.kind === 'reply') {
      this.settleTurn(turn, () => {
        // THE NAME, before the door and the draft (B-1): a spoken-only reply is said to the viewer by name, in code.
        const sayTo = turn.spokenOnly ? turn.sayTo : undefined;
        const text = sayTo ? spokenTo(block.text, sayTo, chat.message) : block.text;
        // THE DOOR, before the draft: a draft is what the avatar brain says (`maybeSpeakReply`, which
        // reads nothing), so a reply the door refuses never becomes one: neither said nor posted.
        const hit = findSpokenHit(text, lineForbidden(chat, sayTo?.sayAs));
        if (hit) {
          turn.commitCooldown();
          const skip = doorSkip(hit);
          logger.warn({ personaId, chatId: chat.id, reason: skip.reason, rule: hit.rule }, 'the door refused a chat CLI reply before its draft');
          this.recordSkip({ personaId, chatId: chat.id, ...skip, unposted: composeReply(mod.persona, chat, text, undefined).unposted });
          mod.recordChatLifecycle('reply_skipped', skip.detail, { chatId: chat.id, reason: skip.reason });
          return;
        }
        const replyId = this.recordDraft({ personaId, chatId: chat.id, text, fallback: block.fallback, platform: chat.platform });
        mod.recordChatLifecycle(
          'reply_drafted',
          `draft (${text.length} chars${block.fallback ? ', fallback' : ''})`,
          { chatId: chat.id, fallback: block.fallback, textLen: text.length },
        );
        turn.onReply?.(text);
        // Test events stop at the draft — never post to chat.
        if (chat.test) return;
        // A chat answer is spoken only (only a `!` command writes back): its draft is the say; the chatter's cooldown is charged as a post's would be.
        if (turn.spokenOnly) { turn.commitCooldown(); return; }
        const limiter = turn.checkPost ? this.cooldownFor(personaId).check(chat.username, mod.persona.cooldowns) : null;
        if (!limiter || limiter.ok) {
          void this.sendReply(mod, chat, text, turn.commitCooldown, replyId);
          return;
        }
        const detail = `answered; not posted to chat (${limiter.reason ?? 'cooldown'}, ${cooldownDetail(limiter)})`;
        this.recordSkip({ personaId, chatId: chat.id, reason: POST_COOLDOWN, detail, unposted: composeReply(mod.persona, chat, text, replyId).unposted });
        mod.recordChatLifecycle('reply_skipped', detail, { chatId: chat.id, reason: POST_COOLDOWN });
      });
    } else {
      this.settleTurn(turn, () => {
        this.recordSkip({ personaId, chatId: chat.id, reason: 'decoder_skip', detail: block.text });
        mod.recordChatLifecycle('reply_skipped', 'persona chose to skip', {
          chatId: chat.id,
          reason: 'decoder_skip',
          detail: block.text.slice(0, 200),
        });
      });
    }
  }

  /** End the turn when its persona is asked to stop, stops, or fails while the turn is open. Returns the way to
   *  stop watching. `turn.stopped` also tells a prompt still being typed to stop writing. */
  private watchForStop(turn: PersonaTurn): () => void {
    const { mod, chat, personaId } = turn;
    return this.deps.bus.subscribe((event) => {
      if (!('personaId' in event) || event.personaId !== personaId) return;
      if ((event.type === 'persona.lifecycle' && event.entry.kind === 'stop_requested') ||
        (event.type === 'persona.state' && (event.state === 'stopped' || event.state === 'error'))) {
        turn.stopped = true;
        if (turn.draft) { const draft = turn.draft; this.settleTurn(turn, () => draft(null, 'persona_stopped')); return; }
        this.settleTurn(turn, () => {
          this.recordSkip({ personaId, chatId: chat.id, reason: 'persona_stopped' });
          mod.recordChatLifecycle('reply_skipped', 'persona stopped before replying', {
            chatId: chat.id, reason: 'persona_stopped',
          });
        });
      }
    });
  }

  /** End the turn when no reply or skip block came within the wait. A real chat is still charged its cooldown,
   *  so a CLI that does not answer is not asked again at once. */
  private startReplyTimer(turn: PersonaTurn): ReturnType<typeof setTimeout> {
    const { mod, chat, personaId } = turn;
    return setTimeout(() => {
      // Discard any earlier empty repaint from the timed-out turn. Recovery
      // needs a boundary after the timeout, not the old boot/input screen.
      mod.markChatInput?.();
      if (turn.draft) { const draft = turn.draft; this.settleTurn(turn, () => draft(null, 'decoder_timeout')); return; }
      this.settleTurn(turn, () => {
        if (!chat.test) turn.commitCooldown();
        this.recordSkip({
          personaId,
          chatId: chat.id,
          reason: 'decoder_timeout',
          detail: `no Reply/Skip block within ${REPLY_WAIT_MS}ms`,
        });
      });
    }, REPLY_WAIT_MS);
  }

  /**
   * Type the turn's prompt into the persona's CLI and wait for the submit to be confirmed. Confirmed: a block
   * that arrived early is read now. Failed: the turn ends as a skip that names why (the submit was never
   * confirmed, the input box was not ready, or the write failed), and a paste left sitting in the input box is
   * also told on the persona's page, because chat stays held until someone clears it.
   */
  private async injectTurn(turn: PersonaTurn): Promise<void> {
    const { mod, chat, personaId, prompt } = turn;
    try {
      await injectPrompt({ write: (data) => {
        if (turn.stopped) throw new Error('persona stopped during input');
        mod.write(data);
      }, id: personaId, inputBlock: (pendingText) => turn.settled ? 'persona_input_not_ready: turn ended' : inputBlock(mod, pendingText), onInput: () => mod.markChatInput?.(),
      observeInput: mod.observeInput?.bind(mod), submitPrompt: mod.submitPrompt }, prompt);
      if (turn.settled) return;
      turn.submitConfirmed = true;
      mod.recordChatLifecycle('chat_injected', `submit confirmed (${prompt.length} chars)`, {
        chatId: chat.id, promptChars: prompt.length, streamOffset: turn.injectionOffset,
      });
      if (turn.pendingBlock) this.receiveBlock(turn, turn.pendingBlock);
    } catch (err) {
      if (turn.settled) return;
      const detail = err instanceof Error ? err.message : String(err);
      const unconfirmed = detail.startsWith('persona_submit_unconfirmed:');
      if (unconfirmed || holdsOwnPaste(mod.readiness, prompt)) {
        mod.recordChatLifecycle('reply_skipped',
          'Nakama input is held for review. Open the persona terminal in the Studio and inspect the input; chat resumes after an empty prompt.',
          { chatId: chat.id, reason: 'persona_input_held_alert' });
      }
      const reason = unconfirmed ? 'persona_submit_unconfirmed' : detail.startsWith('persona_input_not_ready:') ? 'persona_input_not_ready' : 'inject_failed';
      if (turn.draft) { const draft = turn.draft; this.settleTurn(turn, () => draft(null, reason)); return; }
      this.settleTurn(turn, () =>
        this.recordSkip({
          personaId,
          chatId: chat.id,
          reason: unconfirmed ? 'persona_submit_unconfirmed' : detail.startsWith('persona_input_not_ready:') ? 'persona_input_not_ready' : 'inject_failed',
          detail,
        }),
      );
    }
  }

  /** Both dispatch paths share the same observable block; the decision is the layer's tripwire. `logged` false
   *  leaves the layer's log alone (`tripwireRepeat`); the skip is recorded either way. */
  private recordUnsafe(mod: PersonaModuleRef, chat: ChatEvent, ev: LayerEvaluation, channel: LayerChannel, logged = true): void {
    if (logged) this.security.log.record(channel, ev);
    this.recordSkip({
      personaId: mod.persona.id,
      chatId: chat.id,
      reason: 'blocked_unsafe',
      detail: 'system-manipulation attempt blocked before CLI',
    });
    mod.recordChatLifecycle('reply_skipped', 'blocked: system-manipulation attempt', {
      chatId: chat.id,
      reason: 'blocked_unsafe',
      username: chat.username,
    });
  }

  /** Handle a matched chat command: the security layer first (channel `command`), then the command. */
  private async handleCommand(mod: PersonaModuleRef, chat: ChatEvent, cmd: PersonaCommand): Promise<void> {
    const layered = evaluate({
      channel: 'command',
      text: chat.message,
      sender: { role: chat.senderRole ?? 'unknown', id: chat.userId },
      markers: personaMarkers(mod.persona),
      test: chat.test,
      names: [chat.username, chat.displayName],
    }, this.security.config());
    const d = layered.decision;
    if (d.kind === 'drop') {
      if (d.reason === 'blocked_unsafe') this.recordUnsafe(mod, chat, layered, 'command');
      else this.refuseSender(mod, chat, layered, 'command');
      return;
    }
    if (d.kind === 'hold') {
      this.holdLine(mod, chat, layered as HeldEvaluation, 'command', () => {
        if (!this.unavailableForRelease(mod, chat)) void this.runCommand(mod, chat, cmd);
      });
      return;
    }
    await this.runCommand(mod, chat, cmd);
  }

  /** A command the layer allowed (or the streamer released) — static post or AI-generated reply. */
  private async runCommand(mod: PersonaModuleRef, chat: ChatEvent, cmd: PersonaCommand): Promise<void> {
    const persona = mod.persona;
    const cdKey = `${persona.id}:${cmd.trigger.toLowerCase()}`;
    if (this.commandCoolingDown(mod, chat, cmd, cdKey)) return;
    if (this.commandBlockedByBusy(mod, chat, cmd)) return;

    mod.recordChatLifecycle('filter_match', `command ${cmd.trigger} (${cmd.aiMode ? 'ai' : 'static'})`, {
      chatId: chat.id,
      username: chat.username,
      command: cmd.trigger,
    });

    // The command's own cooldown starts when its reply is sent (or its AI turn times out).
    const commit = () => { this.commandCooldowns.set(cdKey, Date.now()); };
    if (cmd.aiMode) await this.askCommand(mod, chat, cmd, commit);
    else await this.postStaticCommand(mod, chat, cmd, commit);
  }

  /** The command fired too recently (its own cooldown, read only here). True when it stops, recorded as a skip. */
  private commandCoolingDown(mod: PersonaModuleRef, chat: ChatEvent, cmd: PersonaCommand, cdKey: string): boolean {
    if (cmd.cooldownSeconds <= 0) return false;
    const last = this.commandCooldowns.get(cdKey) ?? Number.NEGATIVE_INFINITY;
    if (Date.now() - last >= cmd.cooldownSeconds * 1000) return false;
    const detail = `${cmd.trigger} retry in ${Math.ceil((cmd.cooldownSeconds * 1000 - (Date.now() - last)) / 1000)}s`;
    this.recordSkip({ personaId: mod.persona.id, chatId: chat.id, reason: 'command_cooldown', detail });
    // Surface in the persona's lifecycle too — commands are explicit user
    // actions, so "why didn't my command fire?" deserves a visible answer.
    mod.recordChatLifecycle('reply_skipped', `command ${cmd.trigger} on cooldown`, {
      chatId: chat.id,
      reason: 'command_cooldown',
      detail,
    });
    return true;
  }

  /** The persona is already answering something. True when the command stops, recorded as a skip. */
  private commandBlockedByBusy(mod: PersonaModuleRef, chat: ChatEvent, cmd: PersonaCommand): boolean {
    if (!this.isBusy(mod.persona.id)) return false;
    this.recordSkip({ personaId: mod.persona.id, chatId: chat.id, reason: 'persona_busy', detail: cmd.trigger });
    mod.recordChatLifecycle('reply_skipped', `command ${cmd.trigger} skipped — persona busy`, {
      chatId: chat.id,
      reason: 'persona_busy',
      detail: cmd.trigger,
    });
    return true;
  }

  /** A static command: post its fixed text directly, no CLI. A test run stops at the draft and posts nothing. */
  private async postStaticCommand(mod: PersonaModuleRef, chat: ChatEvent, cmd: PersonaCommand, commit: () => void): Promise<void> {
    const persona = mod.persona;
    if (chat.test) {
      this.recordDraft({ personaId: persona.id, chatId: chat.id, text: cmd.staticText, fallback: false, platform: chat.platform });
      return;
    }
    this.recordWorking(persona.id, chat.id, 'command', chat.platform);
    // Spoken as well as posted: the draft is the spoken line, the post is the streamer's text whole.
    const replyId = this.recordDraft({ personaId: persona.id, chatId: chat.id, text: spokenStaticText(cmd.staticText, cmd.trigger), fallback: false, platform: chat.platform });
    await this.sendReply(mod, chat, cmd.staticText, commit, replyId, { streamerText: true });
  }

  /**
   * An AI command: inject a command prompt and run the normal reply flow. The viewer's name is
   * attacker-controlled, so it is sanitized with the persona's markers; `aiContext` is written by the streamer
   * and trusted.
   */
  private async askCommand(mod: PersonaModuleRef, chat: ChatEvent, cmd: PersonaCommand, commit: () => void): Promise<void> {
    const persona = mod.persona;
    const mk = markerObject(persona);
    const prompt = formatCommandPrompt({
      trigger: cmd.trigger,
      username: sanitizeChatInput(chat.username, mk),
      displayName: sanitizeChatInput(chat.displayName, mk),
      platform: chat.platform,
      context: cmd.aiContext,
      maxChars: replyBodyBudget(persona, chat.platform),
    });
    await this.dispatchToPersona(mod, chat, prompt, commit, 'command');
  }

  /**
   * THE POST DOOR: every reply that goes to chat comes through here, to the platform the chat line came from
   * (`chat.platform`) and no other. Commands use it; a mention's reply never comes here (spoken only).
   * `onSent` commits the caller's cooldown (per-chatter for mentions, per-command for commands).
   * AI-written text is read first by the spoken check's rules (`findSpokenHit`): a link, a spelled-out address, a
   * blocked word or a name the viewer claimed in the line (`lineForbidden`) is never posted, and the skip names why. The streamer's own static text is exempt.
   * There are two roads and the setting's presence picks one: with "Send as bot" wired the reply goes out through the
   * bot account (`postAsBot`); without it, through the persona's Streamer.bot action (`postThroughAction`).
   */
  private async sendReply(
    mod: PersonaModuleRef,
    chat: ChatEvent,
    rawText: string,
    onSent: () => void,
    /** The draft's id (`recordDraft`), or the Brain's say id. */
    replyId?: string,
    how: { streamerText?: boolean; brain?: boolean } = {},
  ): Promise<void> {
    const reply = composeReply(mod.persona, chat, rawText, replyId);
    const hit = how.streamerText ? null : findSpokenHit(rawText, lineForbidden(chat));
    if (hit) {
      onSent();
      const { reason, detail } = doorSkip(hit);
      logger.warn({ personaId: mod.persona.id, chatId: chat.id, reason, rule: hit.rule }, 'the post door refused a reply');
      this.recordSkip({ personaId: mod.persona.id, chatId: chat.id, reason, detail, unposted: reply.unposted });
      return;
    }
    if (this.deps.sendAsBot) await this.postAsBot(mod, chat, reply, onSent, () => this.deps.sendAsBot!(), how.brain === true);
    else await this.postThroughAction(mod, chat, reply, onSent);
  }

  /**
   * Post a reply as the bot account. Nothing is sent when the persona stopped, or its CLI went to a blocked
   * screen, between the draft and the send. The cooldown is charged at the draft, before waiting on the bot's
   * identity and send. A reply that is not posted is recorded as a skip that says which it was: the setting is
   * off (`voice_only`), or the bot send was refused (its own error name).
   */
  private async postAsBot(mod: PersonaModuleRef, chat: ChatEvent, reply: OutgoingReply, onSent: () => void, sendAsBot: () => boolean, brain = false): Promise<void> {
    const persona = mod.persona;
    const { finalMessage, unposted, replyId } = reply;
    // The Brain's reply never went through the Chat CLI, so that CLI's blocked screen does not hold it.
    const halted = mod.state !== 'running' ? STOPPED_BEFORE_SEND : !brain && mod.readiness?.state === 'blocked' ? BLOCKED_BEFORE_SEND : null;
    if (halted) {
      const detail = halted === STOPPED_BEFORE_SEND ? `persona is ${mod.state}, not running; the drafted reply was not sent` : 'the persona CLI is on a blocked screen; the drafted reply was not sent';
      this.recordSkip({ personaId: persona.id, chatId: chat.id, reason: halted, detail, unposted });
      mod.recordChatLifecycle('reply_skipped', detail, { chatId: chat.id, reason: halted });
      return;
    }
    onSent();
    const result: SbDoActionResult = !sendAsBot()
      ? { ok: false, error: VOICE_ONLY }
      : !this.deps.sb.connected
        ? { ok: false, error: SB_NOT_CONNECTED }
        : await this.deps.sb.sendBotReply?.(chat.platform, finalMessage) ?? { ok: false, error: BOT_SENDER_UNAVAILABLE };
    if (result.ok) {
      // Its echo is the Streamer.bot client's to drop (stream/streamerBot/ownLines.ts), by account and text, before the store.
      this.recordSent({ personaId: persona.id, chatId: chat.id, text: result.sent?.text ?? finalMessage, action: 'SendMessage (bot)', platform: chat.platform, replyId });
      return;
    }
    const reason = result.error ?? BOT_SEND_FAILED;
    const detail = reason === VOICE_ONLY
      ? 'Voice only: Send as bot is disabled in Settings.'
      : reason === SB_NOT_CONNECTED ? `Not posted to ${chat.platform}: Streamer.bot is not connected.` : BOT_SETUP_GUIDANCE;
    logger.warn({ personaId: persona.id, reason }, detail);
    this.recordSkip({ personaId: persona.id, chatId: chat.id, reason, detail, unposted });
  }

  /**
   * Post a reply through the persona's Streamer.bot action. `onSent` runs only on a confirmed send. A send that
   * cannot be made (Streamer.bot is not connected) or is refused is recorded as a failed reply with its reason.
   */
  private async postThroughAction(mod: PersonaModuleRef, chat: ChatEvent, reply: OutgoingReply, onSent: () => void): Promise<void> {
    const persona = mod.persona;
    const { limited, finalMessage, unposted, replyId } = reply;
    if (!this.deps.sb.connected) {
      this.recordFailed({
        personaId: persona.id,
        chatId: chat.id,
        reason: 'sb_not_connected',
        detail: 'Streamer.bot WebSocket is not connected',
        unposted,
      });
      return;
    }

    // A `{platform}` token in the action name is substituted with the source
    // platform so a multi-streamer can route each platform to its own trivial
    // SB action — guaranteeing a Twitch mention only replies on Twitch, etc.
    // Without a token the name is used as-is (the single-platform setup).
    const action = resolveActionName(persona.streamerBot.replyActionName, chat.platform);
    const args: Record<string, unknown> = {
      [persona.streamerBot.messageArgName]: finalMessage,
      rawMessage: limited,
      personaName: persona.displayName,
      personaId: persona.id,
      platform: chat.platform,
      chatUser: chat.displayName,
    };

    const result = await this.deps.sb.doActionAwait(action, args);
    if (result.ok) {
      onSent();
      // Remember the exact text so the platform echo of this reply is dropped
      // when it comes back as a chat event from the bot account.
      this.rememberSent(finalMessage);
      this.recordSent({ personaId: persona.id, chatId: chat.id, text: finalMessage, action, platform: chat.platform, replyId });
      mod.recordChatLifecycle('reply_drafted', `SB queued "${result.detail ?? action}"`, {
        chatId: chat.id,
        action,
        chars: finalMessage.length,
        sbStatus: result.status,
      });
    } else {
      this.recordFailed({
        personaId: persona.id,
        chatId: chat.id,
        reason: result.error === 'not_connected' ? 'sb_not_connected' : 'doaction_failed',
        detail:
          result.error === 'no_response_timeout'
            ? `SB did not respond to DoAction "${action}" within 5s`
            : result.error ?? `SB rejected action "${action}"`,
        unposted,
      });
      mod.recordChatLifecycle('reply_skipped', `send failed: ${result.error ?? 'sb error'}`, {
        chatId: chat.id,
        action,
        error: result.error,
      });
    }
  }

  /** Live-only "persona is working on it" signal — published, never stored,
   *  so a page reload never shows a stale spinner. */
  private recordWorking(personaId: string, chatId: string, trigger: 'mention' | 'command', platform: ChatEvent['platform']): void {
    const event: ReplyWorkingEvent = { type: 'reply.working', personaId, chatId, trigger, platform, ts: Date.now() };
    this.deps.bus.publish(event);
  }

  /** Publishes the draft under an id of its own and returns it: the say, the post and the memory row share it. */
  private recordDraft(args: { personaId: string; chatId: string; text: string; fallback: boolean; platform: ChatEvent['platform'] }): string {
    const replyId = `r-${randomUUID()}`;
    const event: ReplyDraftEvent = {
      type: 'reply.draft',
      personaId: args.personaId,
      chatId: args.chatId,
      text: args.text,
      ts: Date.now(),
      replyId,
      platform: args.platform,
    };
    this.append(event);
    this.deps.bus.publish(event);
    logger.info({ personaId: args.personaId, chatId: args.chatId, len: args.text.length, fallback: args.fallback }, 'reply draft');
    return replyId;
  }

  private recordSent(args: { personaId: string; chatId: string; text: string; action: string; platform: ChatEvent['platform']; replyId?: string }): void {
    const event: ReplySentEvent = {
      type: 'reply.sent',
      personaId: args.personaId,
      chatId: args.chatId,
      text: args.text,
      action: args.action,
      platform: args.platform,
      ts: Date.now(),
      ...(args.replyId ? { replyId: args.replyId } : {}),
    };
    this.append(event);
    this.deps.bus.publish(event);
    logger.info({ personaId: args.personaId, chatId: args.chatId, action: args.action }, 'reply sent');
  }

  private recordFailed(args: { personaId: string; chatId: string; reason: string; detail?: string; unposted?: UnpostedReply }): void {
    const event: ReplyFailedEvent = {
      type: 'reply.failed',
      personaId: args.personaId,
      chatId: args.chatId,
      reason: args.reason,
      detail: args.detail,
      ts: Date.now(),
      ...(args.unposted ? { unposted: args.unposted } : {}),
    };
    this.append(event);
    this.deps.bus.publish(event);
    logger.warn({ personaId: args.personaId, chatId: args.chatId, reason: args.reason }, 'reply failed');
  }

  /** `review` is for the daemon log line only (who wrote the skipped mention, what, when); the event is unchanged. */
  private recordSkip(args: { personaId: string; chatId: string; reason: string; detail?: string; unposted?: UnpostedReply; review?: { viewer: string; text: string; at: string } }): void {
    const event: ReplySkippedEvent = {
      type: 'reply.skipped',
      personaId: args.personaId,
      chatId: args.chatId,
      reason: args.reason,
      detail: args.detail,
      ts: Date.now(),
      ...(args.unposted ? { unposted: args.unposted } : {}),
    };
    this.append(event);
    this.deps.bus.publish(event);
    logger.info({ personaId: args.personaId, chatId: args.chatId, reason: args.reason, detail: args.detail, ...args.review }, 'reply skipped');
  }

  private append(reply: StoredReply): void {
    this.replies.push(reply);
    if (this.replies.length > REPLY_RING_CAPACITY) this.replies.shift();
  }
}

/**
 * Resolve a reply-action-name template for the platform a chat came from.
 * Streamer.bot matches action names exactly (case-sensitive), so we support
 * three placeholder casings — the user picks whichever matches how they named
 * their SB actions:
 *
 *   {platform} → twitch / youtube / kick   (lowercase)
 *   {Platform} → Twitch / Youtube / Kick   (Capitalised — most common in SB)
 *   {PLATFORM} → TWITCH / YOUTUBE / KICK    (UPPER)
 *
 * A template with no placeholder is returned unchanged — that's the simplest
 * single-platform setup (one SB action, no routing).
 */
export function resolveActionName(template: string, platform: string): string {
  const lower = platform.toLowerCase();
  const capitalised = lower.charAt(0).toUpperCase() + lower.slice(1);
  return template
    .replace(/\{platform\}/g, lower)
    .replace(/\{Platform\}/g, capitalised)
    .replace(/\{PLATFORM\}/g, lower.toUpperCase());
}

/**
 * Clamp a reply to maxChars, breaking on a word boundary when possible and
 * appending an ellipsis. Twitch's hard cap is 500; personas default to 400.
 */
export function clampReply(text: string, maxChars: number): string {
  const trimmed = text.trim();
  if (trimmed.length <= maxChars) return trimmed;
  const slice = trimmed.slice(0, maxChars - 1);
  const lastSpace = slice.lastIndexOf(' ');
  // Only break on a word boundary if it's not absurdly early.
  const cut = lastSpace > maxChars * 0.6 ? slice.slice(0, lastSpace) : slice;
  return `${cut.trimEnd()}…`;
}
