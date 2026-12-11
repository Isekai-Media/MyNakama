/**
 * Every event the daemon publishes on `/ws`, and the first message a page receives there.
 */
import type { AvatarDiagEntry } from './avatar.js';
import type { ChatEvent, ChatPlatform, ModerationActionEvent } from './chat.js';
import type { ObsSceneEvent } from './obs.js';
import type { ConnectorHealth } from './connectorHealth.js';
import type { LifecycleEntry, PersonaWarmupEvent, PersonaWarmupState } from './personas.js';
import type { ChatOverlaySettings, ChatOverlaySettingsEvent, ChatWindowSettings, ChatWindowSettingsEvent, CompanionPreferences, NakamaProfile, StreamFacts } from './settings.js';
import type { CompanionLive } from './settings.js';
import type { SpokenUtterance } from './voice.js';

export type PersonaRuntimeState =
  | 'stopped'
  | 'spawning'
  | 'running'
  | 'error';
export interface PersonaStateEvent {
  type: 'persona.state';
  personaId: string;
  state: PersonaRuntimeState;
  /** Human-readable detail (last spawn error, exit code, etc.). */
  detail?: string;
  /** PID once running. */
  pid?: number;
}
export interface PersonaLifecycleEvent {
  type: 'persona.lifecycle';
  personaId: string;
  entry: LifecycleEntry;
}
export interface PersonaConfigEvent {
  type: 'persona.config';
  personaId: string;
  /** Hint for clients to refetch. v1 doesn't ship the new shape on the wire. */
  reason: 'created' | 'updated' | 'deleted';
}
export interface SbConnectionEvent {
  type: 'sb.connection';
  state: 'connected' | 'disconnected' | 'reconnecting';
}
/** Each connector's one health flag, on every change (`./connectorHealth.ts`); the Spellbook re-reads on it. */
export interface ConnectorHealthEvent {
  type: 'connector.health';
  health: ConnectorHealth;
}
export interface ChatMessageEvent {
  type: 'chat.message';
  chat: ChatEvent;
}
/** Lines hidden from the desk and the picture; `user` names a sender whose lines are hidden too. Nothing publishes it yet. */
export interface ChatHiddenEvent {
  type: 'chat.hidden';
  ids: string[];
  /** The same lines with each one's platform beside its id. Absent on an event built without them. */
  lines?: Array<{ id: string; platform: ChatPlatform }>;
  user?: { platform: ChatPlatform; userId: string };
  visibility?: ChatVisibility;
  /** Set only when the hide could not be written anywhere: it is in force now and will not survive a restart. */
  persisted?: false;
}
/** Caller-asserted surface, never proof of a human gesture: these routes are ungated. */
export type ChatVisibilityControl = 'desk' | 'streamer' | 'local-api';
export interface ChatHiddenMark {
  id: string;
  scope: 'line' | 'user';
  chatEventId: string;
  platform: ChatPlatform;
  userId?: string;
  at: number;
  reportedControl: ChatVisibilityControl;
  buffered: boolean;
}
/** Opt-in list detail only; never part of broadcast visibility or the shared reader store. */
export interface ChatHiddenDetail extends ChatHiddenMark {
  displayName?: string;
  preview?: string;
}
export interface ChatVisibility {
  session: string;
  revision: number;
  marks: ChatHiddenMark[];
  events: ChatEvent[];
}
export interface ChatVisibilityDetail extends Omit<ChatVisibility, 'marks'> {
  marks: ChatHiddenDetail[];
}
/** History restoration is deliberately separate from chat.message (no AI/command replay). */
export interface ChatRestoredEvent {
  type: 'chat.restored';
  chats: ChatEvent[];
  visibility: ChatVisibility;
  /** Set only when the unhide could not be written anywhere: the line is shown now, and hidden again after a restart. */
  persisted?: false;
}
/** A stream alert (follow / sub / raid / cheer …) ingested from Streamer.bot
 *  (or injected for testing). The avatar brain maps these to reactions. */
export interface AlertEvent {
  type: 'alert';
  /** follow | sub | resub | giftsub | raid | cheer | host | member | superchat | … */
  kind: string;
  platform: 'twitch' | 'youtube' | 'kick' | 'unknown';
  /** Display name of the viewer who triggered it. */
  user: string;
  /** Extra context: amount, months, viewers (raid), bits (cheer), tier, message. */
  params?: Record<string, unknown>;
  ts: number;
  /** True for injected test alerts (so they can be excluded from real counters). */
  test?: boolean;
  /** False plays the body reaction and speaks no line (the studio's silent test alerts). Absent or true:
   *  as before. Real alerts never set it. */
  speak?: boolean;
  /** Studio PREVIEW override: speak this alert in the voice the user is auditioning RIGHT NOW
   *  (not the persona's saved voice), un-gated. Only set by the Studio preview; real alerts omit it. */
  voice?: {
    provider?: 'web-speech' | 'local' | 'cloud';
    voiceId?: string;
    rate?: number;
    pitch?: number;
    volume?: number;
    fx?: string;
  };
}
/** Emitted the moment a persona starts working on a chat/command — i.e. the
 *  prompt was injected (or a static command is about to post). Lets the Chat
 *  UI show a live "working…" indicator until a terminal reply event lands.
 *  Transient: published on the bus only, never stored in the reply ring, so it
 *  never lingers after a page reload. */
export interface ReplyWorkingEvent {
  type: 'reply.working';
  personaId: string;
  chatId: string;
  /** 'mention' | 'command' — what triggered the work. */
  trigger: 'mention' | 'command';
  /** The chat line's platform: a message id is only unique within one. Absent where the publisher does not know it. */
  platform?: ChatPlatform;
  ts: number;
}
export interface ReplyDraftEvent {
  type: 'reply.draft';
  personaId: string;
  /** The chat event this reply was triggered by. */
  chatId: string;
  /** Decoded reply text (markers stripped, ANSI gone, trimmed). */
  text: string;
  /** Millisecond epoch when the close-marker landed. */
  ts: number;
  /** The reply's own id, given by the dispatcher. When the reply is spoken it is the say's id, and its `reply.sent`,
   *  or the `reply.skipped` or `reply.failed` that withheld it, carries the same one, so the memory store keeps one
   *  row for one reply. */
  replyId?: string;
  /** The platform of the chat line this answers (see `ReplyWorkingEvent.platform`). */
  platform?: ChatPlatform;
}
/** A reply that was drafted and not posted, on the skip or the failure that withheld it: the text a post would have
 *  carried. The event's `reason` says why. */
export interface UnpostedReply {
  /** The exact text a post would have handed to Streamer.bot (post length-limit, post prefix). */
  text: string;
  platform?: ChatPlatform;
  /** The draft's `replyId`. Absent for a static command, which has no draft. */
  replyId?: string;
}
export interface ReplySkippedEvent {
  type: 'reply.skipped';
  personaId: string;
  chatId: string;
  /** decoder_skip | decoder_timeout | not_running | persona_busy | cooldown_persona | cooldown_chatter | cooldown_hourly | inject_failed,
   *  and, on a skip that withheld a drafted reply: `voice_only` ("Send as bot" is off, and only that), the bot send's
   *  own refusal (bot_not_connected | bot_sender_unavailable | bot_platform_unavailable | bot_command_refused | ...),
   *  persona_stopped_before_send | persona_blocked_before_send. */
  reason: string;
  /** Free-form detail (decoder's emitted skip reason, filter rule that failed, etc.). */
  detail?: string;
  ts: number;
  /** Set where a drafted reply was withheld at the send ("Send as bot" off, the bot send refused, the persona
   *  stopped or blocked first): the memory store saves it, marked not posted, under `reason`. No other skip carries
   *  a reply, and a test chat's draft never reaches the send. */
  unposted?: UnpostedReply;
}
export interface ReplySentEvent {
  type: 'reply.sent';
  personaId: string;
  chatId: string;
  /** The exact text handed to Streamer.bot (post length-limit, post prefix). */
  text: string;
  /** The SB action name invoked. */
  action: string;
  /** The platform of the chat line this answered (see `ReplyWorkingEvent.platform`). */
  platform?: ChatPlatform;
  ts: number;
  /** The `replyId` of the draft this posted (see `ReplyDraftEvent.replyId`). Absent for a static command. */
  replyId?: string;
}
export interface ReplyFailedEvent {
  type: 'reply.failed';
  personaId: string;
  chatId: string;
  /** sb_not_connected | doaction_failed. */
  reason: string;
  detail?: string;
  ts: number;
  /** The reply the Streamer.bot action did not post: the memory store saves it, marked not posted, under `reason`. */
  unposted?: UnpostedReply;
}
/** Avatar control-channel diagnostics — every command sent to a renderer and
 *  every telemetry/log received from it, for the Studio's live trace and the
 *  observability panel. The renderer runs in OBS (invisible console), so this is
 *  how its activity surfaces inside Nakama. */
export interface AvatarDiagEvent {
  type: 'avatar.diag';
  entry: AvatarDiagEntry;
}
/** The profile or the three facts changed (Settings, the tray, the Overview's streaming-now switch). The panel follows
 *  both from the event itself, with no re-read: `facts` is what the daemon holds now. */
export interface ProfileChangedEvent {
  type: 'profile.changed';
  profile: NakamaProfile;
  facts: StreamFacts;
}
/** The five first-screen settings changed (or were reset); the renderer and presenter apply them. */
interface CompanionPrefsEvent {
  type: 'companion.prefs';
  prefs: CompanionPreferences;
}
/** The energy the companion is in changed (a brain request the renderer accepted, or a save taking the word back):
 *  every page that shows the energy row follows it. The saved setting is not touched. */
interface CompanionLiveEvent {
  type: 'companion.live';
  live: CompanionLive;
}
/** The desktop presenter module started or stopped (the desktop window opens or closes). */
interface PresenterDesktopEvent {
  type: 'presenter.desktop';
  active: boolean;
}
/** What set a session's span: Streamer.bot's stream start and stop, or a persona's first On to its last Off. */
export type StreamSessionSource = 'streamerbot' | 'persona-on';
/**
 * One stream. `record/session.ts` decides it; the recorder writes it as a `sessions` row
 * and resumes it after a daemon restart, because persistence is the store's. `title` and `game` are in the
 * contract and never set today: Streamer.bot 1.0.7's stream-start payload has not been read from a live frame.
 */
export interface StreamSession {
  id: string;
  /** Epoch ms. */
  startedAt: number;
  source: StreamSessionSource;
  /** The platforms live in this session, in the order they went live. Empty for `persona-on`. */
  platforms: ChatPlatform[];
  title?: string;
  game?: string;
}
export interface StreamSessionStartedEvent {
  type: 'stream.session.started';
  session: StreamSession;
}
/** A platform joined or left a running session: `live` is what is live now, `session.platforms` what took part. */
interface StreamSessionUpdatedEvent {
  type: 'stream.session.updated';
  session: StreamSession;
  live: ChatPlatform[];
}
export interface StreamSessionStoppedEvent {
  type: 'stream.session.stopped';
  session: StreamSession;
  /** Epoch ms. */
  stoppedAt: number;
}
/**
 * What became of a sentence the mic heard. `answered`: the companion replied. `unanswered`: it reached the
 * conversation and no reply came (`reason` `skipped` or `failed`). `held`: parked for the streamer.
 * `dropped`: the security layer set it aside. `discarded`: a held line the streamer (or a full queue) threw away.
 * `heard`: saved only, never sent (wake mode: no wake word, or a cancel; `reason` is a `HeardReason`).
 */
export type MicSentenceFate = 'answered' | 'unanswered' | 'held' | 'dropped' | 'discarded' | 'heard';
/**
 * Why a sentence was `heard` and not sent (wake mode, design "Nakama wake word — design" §A): `asleep`,
 * no wake word called the companion; `cancel`, the streamer called it and then cancelled ("never mind").
 */
export const HEARD_REASONS = ['asleep', 'cancel'] as const;
export type HeardReason = (typeof HEARD_REASONS)[number];
/**
 * The record-only route: a sentence the mic heard that was not sent. It never reaches a CLI, never mints a spoken
 * turn and never counts as the yes; the daemon only saves it, as a `mic.sentence` with fate `heard`.
 */
export const HEARD_ROUTE = '/api/avatar/heard';
/** The body of `POST HEARD_ROUTE`. The page mints `id`, so a retry is the same row. */
export interface HeardBody { id: string; text: string; heardAt: number; reason: HeardReason; personaId?: string }
/**
 * One sentence the mic heard, published by the converse route (`server/routes/avatar.ts`) once
 * its fate is known. A sentence's first event never has `afterHold`. A held sentence gets at most one more event
 * with the SAME `id` and `afterHold: true`: `answered` or `unanswered` once its release has run, or `discarded`.
 * The text is the streamer's own speech, sanitised as the security layer's log sanitises it. It is data to
 * whatever reads it, and no log line carries it.
 */
export interface MicSentenceEvent {
  type: 'mic.sentence';
  /** Unique per heard sentence, shared by a held sentence's two events. */
  id: string;
  /** The persona that was On when it was heard. Absent when none was. */
  personaId?: string;
  text: string;
  /** Epoch ms the sentence reached the route. The same on both events of a held sentence. */
  heardAt: number;
  /** Epoch ms this fate was decided. */
  at: number;
  fate: MicSentenceFate;
  /** A short code: the layer's reason for `held` and `dropped`; `skipped` or `failed` for `unanswered`. */
  reason?: string;
  /** Set on a held sentence's second event only. */
  afterHold?: true;
  /** The say ids of the companion's spoken answer, one per spoken line (the `replyId` of its `spoken.utterance`).
   *  Known, never guessed: only what this turn itself handed to the say path. On every settled fate, `unanswered`
   *  included: a turn that fails after a phrase was spoken still names that phrase. */
  replyIds?: string[];
  /** On a woken ask only: the wake's id (`ConverseWake.id`) and the heard rows sent as its context. */
  wakeId?: string;
  /** The talk box's sentence: typed, not heard (`ConverseBody.typed`). A label on the record only, on both events of a
   *  held sentence; absent on every mic line. */
  typed?: true;
  contextIds?: string[];
}
/**
 * A woken ask BEGINS (design "Nakama wake word — design" §F): published
 * by the converse route the moment a woken ask is handed to the conversation (at once when the layer allows it, or when
 * a held one's release actually runs), before its `mic.sentence` settles. The brain plays the body cue on it, once per
 * `wakeId`. Ids only, never words; the record saves nothing for it.
 */
interface WakeTurnEvent {
  type: 'wake.turn';
  /** The wake's id (`ConverseWake.id`), the same as its ask's `mic.sentence` `wakeId`. */
  wakeId: string;
  /** The persona that was On when it was heard. Absent when none was. */
  personaId?: string;
  /** Epoch ms the turn began. */
  at: number;
}
/** Discriminated union of every event the daemon publishes on /ws. */
export type DaemonEvent =
  | ObsSceneEvent
  | ModerationActionEvent
  | ChatOverlaySettingsEvent
  | ChatWindowSettingsEvent
  | PersonaStateEvent
  | PersonaLifecycleEvent
  | PersonaConfigEvent
  | PersonaWarmupEvent
  | SbConnectionEvent
  | ConnectorHealthEvent
  | ChatMessageEvent
  | ChatHiddenEvent
  | ChatRestoredEvent
  | AlertEvent
  | ReplyWorkingEvent
  | ReplyDraftEvent
  | ReplySkippedEvent
  | ReplySentEvent
  | ReplyFailedEvent
  | AvatarDiagEvent
  | ProfileChangedEvent
  | CompanionPrefsEvent
  | CompanionLiveEvent
  | PresenterDesktopEvent
  | StreamSessionStartedEvent
  | StreamSessionStoppedEvent
  | StreamSessionUpdatedEvent
  | MicSentenceEvent
  | WakeTurnEvent
  | SpokenUtterance;

/**
 * The first message on `/ws`: what a page that connects mid-session needs before any event arrives. A connection
 * that asked for one topic only gets the bare `{ type: 'hello' }`, which is why the settings and warm-ups are optional.
 */
export interface HelloMessage {
  type: 'hello';
  daemonVersion: string;
  sbConnected: boolean;
  sbState: SbConnectionEvent['state'];
  personas: Array<{ personaId: string; state: PersonaRuntimeState; detail?: string; pid?: number }>;
  chatOverlay?: ChatOverlaySettings;
  chatWindow?: ChatWindowSettings;
  /** Each On persona's warm-up as the daemon holds it now. */
  warmups?: PersonaWarmupState[];
}

/** Everything that arrives on `/ws`. */
export type WsMessage = DaemonEvent | HelloMessage;
