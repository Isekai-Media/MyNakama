import { logger } from '../core/logger.js';
import { activePersona } from '../personas/activePersona.js';
import type { EventBus } from '../core/eventBus.js';
import type { AvatarHub } from './hub.js';
import type { PersonaManager } from '../personas/manager.js';
import type { PersonaConfig } from '../personas/types.js';
import type { AlertEvent } from '../core/events.js';
import { DEFAULT_ALERT_VOICE, type AvatarCommand } from './types.js';
import { gateVoiceConfig } from './voiceGate.js';
import { fitSpoken, sanitizeSpoken } from './spokenText.js';
import { PLUGIN_SAY_MAX_CHARS, PLUGIN_SOURCE } from '@nakama/contracts/plugin';
import type { Entitlement } from '../entitlement/entitlement.js';
import type { LatencyTracker } from './latencyTracker.js';
import { EVENT_REPLY_MAX_CHARS, type BrainEvent } from './brainTurns.js';
import { ASSIGNED_DANCES, DEFAULT_COMPANION_EVENTS, type CompanionEvent, type CompanionEvents, type EventReaction } from '@nakama/contracts/settings';
import { checkSpokenReply, type SpokenRefusal } from '../security/layer/spokenReply.js';
import { fitReplyLine } from '@nakama/contracts/avatar';

const brainLog = logger.child({ component: 'avatar-brain' });
/** A persona's saved voice config (provider, voice id, rate, pitch, volume, fx). */
type PersonaVoice = NonNullable<PersonaConfig['avatar']>['voice'];

/** Built-in alert-kind → reaction intent + cooldown, when a persona doesn't
 *  override it in `avatar.reactions`. */
const DEFAULT_REACTIONS: Record<string, { intent: string; cooldownMs: number }> = {
  follow: { intent: 'follow', cooldownMs: 1500 },
  sub: { intent: 'sub', cooldownMs: 1500 },
  resub: { intent: 'sub', cooldownMs: 1500 },
  giftsub: { intent: 'sub', cooldownMs: 1500 },
  raid: { intent: 'raid', cooldownMs: 4000 },
  cheer: { intent: 'cheer', cooldownMs: 2000 },
  kicks: { intent: 'follow', cooldownMs: 1500 },
  member: { intent: 'sub', cooldownMs: 1500 },
  superchat: { intent: 'cheer', cooldownMs: 2000 },
  host: { intent: 'raid', cooldownMs: 4000 },
  // Never from Streamer.bot (a mention is chat): the studio's Mention test button, the same silent cut-in as onMention.
  mention: { intent: 'mention', cooldownMs: 1500 },
  // A viewer's first line on the channel (stream/chat/dispatcher.ts): no dance of its own; it plays the one assigned to it in
  // the companion's event settings (`EventReaction.dance`, the sub dance until the streamer picks another).
  first_chatter: { intent: 'sub', cooldownMs: 1500 },
};

/**
 * THE WAKE CUE (answer 8: a body cue on wake, yes; sleep after inactivity, hold off).
 * A woken ask beginning (`wake.turn`) plays the mention's silent cut-in under its own `wake` kind (the renderer maps it
 * to the mention's reaction), with its own cooldown. A persona may switch it off or retime it in
 * `avatar.reactions.wake` (its `intent` is never read: the kind is always `wake`). Never a sleep.
 */
export const WAKE_CUE = { intent: 'wake', cooldownMs: 1500 } as const;
/** How many wake ids the brain remembers to play each one once; the oldest is forgotten past it. */
const WAKE_IDS_KEPT = 64;

/**
 * The streamer's event switch each alert kind answers to (Settings → the companion's events, `COMPANION_EVENTS`): the
 * same aliases as the renderer's v1 queue (ui `avatar/companion/reactionQueue.ts`). Off, the kind emits no dance intent, on every
 * body. `first_chatter` answers to its own switch (`assignedDance`), whatever dance it is assigned; `kicks` and the
 * wake cue answer to none.
 */
const EVENT_SWITCH_OF: Readonly<Record<string, CompanionEvent>> = {
  mention: 'mention', follow: 'follow',
  sub: 'sub_or_gift', resub: 'sub_or_gift', giftsub: 'sub_or_gift', member: 'sub_or_gift',
  raid: 'raid', host: 'raid', cheer: 'cheer', superchat: 'cheer',
};

/** An alert kind that plays another kind's body reaction. The bus event and its line keep the real kind.
 *  `kicks`: the renderer has no reaction of its own for a Kick gift, and its amount's field is unproven. */
const REACTION_KIND_ALIAS: Readonly<Record<string, string>> = { kicks: 'follow' };

/** Alert kind → a brief, gentle lighting flash (the avatar's "stage" reacting).
 *  Only the bigger celebratory moments — frequent follows/cheers stay calm. */
const FLASH_KIND: Record<string, 'warm' | 'bright'> = {
  sub: 'warm',
  resub: 'warm',
  giftsub: 'warm',
  member: 'warm',
  raid: 'bright',
  host: 'bright',
};

const FLASH_PRESETS: Record<'warm' | 'bright', Record<string, unknown>> = {
  warm: {
    name: 'flash-warm',
    rimLight: true,
    lights: [
      { type: 'hemi', sky: '#ffe6b0', ground: '#332a20', intensity: 1.1 },
      { type: 'dir', color: '#ffcc66', intensity: 3.4, dir: [-1, -1.2, -1] },
    ],
  },
  bright: {
    name: 'flash-bright',
    rimLight: true,
    lights: [
      { type: 'hemi', sky: '#ffffff', ground: '#445566', intensity: 1.5 },
      { type: 'dir', color: '#ffffff', intensity: 4.0, dir: [-1, -1.2, -1] },
    ],
  },
};

const FLASH_MS = 1400;
export const FOLLOW_VOICE_COOLDOWN_MS = 15_000;
/**
 * THE BURST WINDOW. Events of one kind that arrive within this long of the first are one brain turn with a count
 * (20 gift subs are one line, never 20). Every event turn waits it out, so it is short.
 */
export const EVENT_BURST_WINDOW_MS = 1_500;
/**
 * THE ANSWER BOUND. How long the brain has to answer an event turn before the kind's template line is spoken in
 * its place; an answer that lands later is never spoken. With the burst window it stays under the renderer's own
 * 10 s wait for a voice, so the reaction still lands with the line.
 */
export const EVENT_ANSWER_BOUND_MS = 6_000;
/**
 * THE QUEUE WAIT. How long an event turn may wait for its place in the conversation queue (behind the streamer's
 * own turn, or a mention) before its template line is spoken and the turn is withdrawn, never sent. The answer
 * bound starts only when the turn's place comes up. Window, queue wait and bound together stay under the
 * renderer's 10 s wait for a voice.
 */
export const EVENT_QUEUE_WAIT_MS = 2_000;

/**
 * A line the Chat helper drafted, as it may be spoken: cleaned for speech and held to one sentence's budget. Pure
 * text in, pure text out; '' when nothing speakable is left.
 */
function spokenChatLine(text: string): string {
  return fitSpoken(sanitizeSpoken((text ?? '').trim()), EVENT_REPLY_MAX_CHARS).text;
}

/** An amount the turn may print: a finite number of 0 or more, else null. */
const finiteAmount = (params: Record<string, unknown> | undefined): number | null => {
  const n = params?.amount;
  return typeof n === 'number' && Number.isFinite(n) && n >= 0 ? n : null;
};

/** The alert's params as the hub may carry them: everything but the viewer's own `message`. That string is the one
 *  outside text an alert holds, and only the event turn may read it, inside its fence (`brainTurns.ts`). The hub is an
 *  unfenced road to the renderer, so the message is stripped here, at that edge only; the alert itself is not touched. */
const hubAlertParams = (params: Record<string, unknown> | undefined): Record<string, unknown> | undefined => {
  if (!params || !('message' in params)) return params;
  const { message: _message, ...rest } = params;
  return rest;
};

/** One kind's events waiting to go up as one turn: inside the burst window, or held for a follow's voice cooldown. */
interface EventBurst {
  first: AlertEvent;
  persona: PersonaConfig;
  /** The template line spoken if the brain gives none. */
  template: string;
  viewers: string[];
  together: number;
  /** The finite `amount` values of every event in it, added up; null when none carried one. */
  amount: number | null;
  timer: ReturnType<typeof setTimeout>;
}

interface AvatarBrainDeps {
  isSilentCheck?: (personaId: string, chatId: string) => boolean;
  bus: EventBus;
  hub: AvatarHub;
  manager: PersonaManager;
  /** Event-reactive lighting flashes on big alerts. Default OFF (opt-in). */
  flashAtmosphere?: boolean;
  /**
   * Live entitlement accessor. When provided, the spoken alert voice is gated:
   * a pro/ultra voice config falls back to the lite provider unless the install
   * is entitled (`gateVoiceConfig`). Omitted in tests / free builds → no gating
   * (current behavior preserved), so the lite tier always speaks.
   */
  entitlement?: () => Entitlement;
  /** Optional round-trip latency tracker (s-voice-latency) — records event→reaction. */
  latency?: LatencyTracker;
  /**
   * The Chat helper, for stream events (the brain topology: the Brain no longer answers them). While `on` answers
   * true for the persona, each event's spoken line is asked of the Chat CLI (`answer`, one turn per event or burst)
   * and the template is only the fallback. Absent, or `on` false: the template line, as before.
   * `answer` gives back the CLI's RAW draft: it is spoken through `sayChatLine`, which cleans and bounds it and
   * never reads it for an act.
   */
  events?: {
    on: (personaId: string) => boolean;
    /** `turn.begin` is to be asked when the turn's place in the queue comes up: false means do not send it. */
    answer: (event: BrainEvent, turn: { begin: () => boolean }) => Promise<{ ok: boolean; reply?: string }>;
  };
  /** Hears each reply the spoken-reply check refused (its record id, turn, reason and rule; never the words). */
  onSpokenRefusal?: (refusal: SpokenRefusal) => void;
  /** STREAMER FIRST (stream/chat/streamerFirst.ts): while a streamer turn waits or runs, a Brain reply to a viewer is held and
   *  said when it clears, behind his answer. Absent: said at once. */
  streamerFirst?: { readonly busy: boolean; clear(): Promise<void> };
  /** WHAT THE CHAT HELPER SAID (found in a live test): each line said aloud in the companion's voice on the
   *  chat helper's lane, as said, so the Brain hears it on its next streamer turn (`ConversationService.chatSaid`).
   *  Words only: the receiver keeps them as fenced data. Absent: nothing is told. */
  onChatSaid?: (said: string) => void;
  /** The companion's per-event settings (the settings store's `companion.events`), read per alert: an event that is
   *  ASSIGNED a dance (the First-time chatter alert) is switched on or off, timed and danced from here. Absent: the
   *  defaults (on, the sub dance). Every other event's switch stays the renderer's. */
  companionEvents?: () => CompanionEvents;
  /**
   * ONE VOICE: THE DEFAULT PERSONA, read from the persona store (`personas/activePersona.ts`
   * `defaultPersonaId`). While no persona is On, every line is said in its saved voice, so switching the companion off
   * never changes the voice the streamer hears. Its voice unset, a line keeps the voice it had before; no persona voice
   * anywhere, the say names none and the engine's stock voice speaks. Never turns a persona on. Absent: as before.
   */
  defaultPersona?: () => Promise<PersonaConfig | undefined>;
}

/**
 * The avatar intent brain (architecture §4). Translates daemon events into
 * avatar intents and hands them to the renderer(s) via the hub. The BODY is
 * deliberately **scripted** — an alert's reaction never waits on the LLM (presence ≠
 * cognition; reacting to a follow must be free + instant). The renderer executes
 * the actual cross-faded motion. Reaction mapping + cooldowns are per-persona
 * (`PersonaConfig.avatar.reactions`) with the defaults above.
 *
 * The spoken LINE is the conversation brain's while it is On (`deps.events`): each event,
 * or a burst of one kind, is handed up as one turn and its answer is spoken on the say lane.
 * The kind's template line is the fallback (the brain Off, no line, or silent past the bound).
 */
export class AvatarBrain {
  private lastFired = new Map<string, number>();
  private lastFollowSpeech = new Map<string, number>();
  private seq = 0;
  private flashEnabled: boolean;
  /** chatId → what triggered the in-flight reply, so reply.draft knows whether the
   *  spoken-aloud gate is `commands` or `mentions`. */
  private replyTrigger = new Map<string, 'mention' | 'command'>();
  /** Say ids `sayBrainReply` spoke: a `reply.draft` under the same id is the memory link, not a second
   *  say, whatever `tts.mentions` reads. Bounded: the oldest id is dropped past 64. */
  private brainSaid = new Set<string>();
  private stoppedPersonas = new Set<string>();
  /** `persona:kind` → the burst open for it. */
  private bursts = new Map<string, EventBurst>();
  /** How many times each persona was stopped: an event turn speaks only if no stop came since it went up. */
  private stops = new Map<string, number>();
  /** ONE event turn in flight: set from the moment a turn is handed to the brain until the brain lets go of it
   *  (answered, failed, withdrawn or cancelled). A burst that closes meanwhile speaks its template. */
  private eventTurnOpen = false;
  /** The wake ids whose cue was played (or is past): a repeated `wake.turn` plays nothing. Bounded by WAKE_IDS_KEPT. */
  private wakesSeen = new Set<string>();
  /** The default persona as last read from the store (`deps.defaultPersona`); undefined until the first read lands. */
  private defaultVoicePersona: PersonaConfig | undefined;
  /** Each read's number: only the newest read's answer is kept, so a slow older one never undoes a newer one. */
  private defaultReads = 0;

  constructor(private deps: AvatarBrainDeps) {
    this.flashEnabled = deps.flashAtmosphere ?? false;
    this.readDefaultPersona();
    deps.bus.subscribe((e) => {
      // A persona saved, made, deleted, turned on or off: the default persona's voice is read again.
      if (e.type === 'persona.config' || e.type === 'persona.state') this.readDefaultPersona();
      if (e.type === 'alert') this.onAlert(e);
      else if (e.type === 'wake.turn') this.onWake(e.wakeId, e.personaId);
      // Thought bubble: the persona started generating (mention/command injected) →
      // show "thinking" instantly; any terminal reply event → hide it. The renderer
      // also self-hides on `say` + has a safety timeout, so a stuck CLI never strands it.
      else if (e.type === 'reply.working') {
        this.replyTrigger.set(`${e.personaId}:${e.chatId}`, e.trigger);
        this.setThinking(true);
        this.sendTask('working');
        if (e.trigger === 'mention') this.onMention(e.personaId);
      } else if (e.type === 'reply.draft') {
        this.setThinking(false);
        this.sendTask(null);
        if (!this.deps.isSilentCheck?.(e.personaId, e.chatId)) this.maybeSpeakReply(e.personaId, e.chatId, e.text, e.replyId);
        this.replyTrigger.delete(`${e.personaId}:${e.chatId}`);
      } else if (
        e.type === 'reply.sent' || e.type === 'reply.skipped' || e.type === 'reply.failed'
      ) {
        this.setThinking(false);
        this.sendTask(null);
        this.replyTrigger.delete(`${e.personaId}:${e.chatId}`);
      } else if ((e.type === 'persona.lifecycle' && e.entry.kind === 'stop_requested') ||
        (e.type === 'persona.state' && (e.state === 'stopped' || e.state === 'error'))) {
        this.stoppedPersonas.add(e.personaId);
        this.stops.set(e.personaId, (this.stops.get(e.personaId) ?? 0) + 1);
        for (const key of this.replyTrigger.keys()) if (key.startsWith(`${e.personaId}:`)) this.replyTrigger.delete(key);
        for (const [key, burst] of this.bursts) if (burst.persona.id === e.personaId) { clearTimeout(burst.timer); this.bursts.delete(key); }
        this.deps.hub.send({v:1,cmd:'silence'});
      } else if (e.type === 'persona.state' && e.state === 'spawning') {
        this.stoppedPersonas.delete(e.personaId);
      }
    });
  }

  /** Runtime identity follows the on persona, even with an older avatar module retained. */
  private activePersona(): PersonaConfig | undefined {
    return activePersona(this.deps.manager.list());
  }

  /** Read the default persona from the store again. A failed read keeps the persona last read. */
  private readDefaultPersona(): void {
    const read = this.deps.defaultPersona;
    if (!read) return;
    const n = ++this.defaultReads;
    read().then((persona) => { if (n === this.defaultReads) this.defaultVoicePersona = persona; },
      (err: unknown) => brainLog.warn({ err: String(err) }, 'default persona unreadable; its last read voice is kept'));
  }

  /**
   * THE VOICE A LINE IS SAID IN (one voice, 2026-12-10). A persona On: `persona`'s own, as always. None On: the default
   * persona's saved voice, else `persona`'s (a retained module), else none, which the page speaks in the stock voice.
   * A line said with none On reads the default again for the next one: a Settings choice of default has no bus event.
   */
  private voiceFor(persona: PersonaConfig | undefined): PersonaVoice | undefined {
    const own = persona?.avatar?.voice;
    if (!this.deps.defaultPersona || this.deps.manager.list().some((m) => m.state === 'running' || m.state === 'spawning')) return own;
    const chosen = this.defaultVoicePersona?.avatar?.voice;
    this.readDefaultPersona();
    return chosen?.voiceId || chosen?.voiceName ? chosen : own;
  }

  /** Voice a finished CONVERSATION reply — the ConversationService's speak hook
   *  (s-voice-in-convo). Same say path as alerts, so it serializes on the say lane and
   *  alerts queue behind it. A Studio `override` (the currently-AUDITIONED voice) is
   *  honored UN-GATED — like the alert preview override — so picking Pocket/Chatterbox
   *  in the picker changes the conversation voice immediately, no save required. */
  sayConversationReply(
    text: string,
    override?: { provider?: 'web-speech' | 'local' | 'cloud'; voiceId?: string; rate?: number; pitch?: number; volume?: number; fx?: string },
    /** The conversation's id for this spoken line; the hub keeps it as the say id. */
    sayId?: string,
  ): void {
    const line = (text ?? '').trim();
    if (!line || !this.deps.hub.connected) return;
    const id = sayId ? { sayId } : {};
    if (override) {
      this.deps.hub.send({
        v: 1, cmd: 'say', text: line, caption: line,
        provider: override.provider ?? 'web-speech',
        voice: override.voiceId,
        rate: override.rate, pitch: override.pitch, volume: override.volume, fx: override.fx, ...id,
      }, { personaId: this.activePersona()?.id, source: 'conversation' });
      return;
    }
    const persona = this.activePersona();
    this.deps.hub.send({ ...this.buildSay(line, persona), ...id }, { personaId: persona?.id, source: 'conversation' });
  }

  /** THE REPLY LINE: a conversation reply, whole, for a page that shows replies as text (the ConversationService's
   *  `show` hook). Not a `say`: it goes out at once, beside the reply's spoken lines, and speaks nothing. */
  showConversationReply(line: { text: string; spoken: readonly string[] }): void {
    const text = fitReplyLine(line.text ?? '');
    if (!text || !this.deps.hub.connected) return;
    this.deps.hub.send({ v: 1, cmd: 'replyLine', text, spoken: [...line.spoken] });
  }

  /**
   * THE CHAT HELPER'S MOUTH (ruling, brain topology): speak one line the Chat CLI drafted, such
   * as its reaction to an alert. It goes on the same say lane as every other line, tagged `source: 'chat'`, through
   * the same cleaning a spoken chat reply gets (`sanitizeSpoken`) and one sentence's budget (`spokenChatLine`).
   *
   * NEVER PARSED. The text is words to say and nothing else: this method and everything it calls hold no reader for a
   * skill line, a move line or a memory ask, and it reaches neither the body nor the brain bus. The words said are told
   * to the Brain's side (`onChatSaid`), which keeps them as fenced data for its next streamer turn. A draft that a viewer
   * talked into "SKILL dance" is spoken as those words, if at all, and nothing runs.
   * False: nothing was spoken (no words left, no window, or the persona was stopped).
   */
  sayChatLine(text: string, opts: { personaId?: string; sayId?: string } = {}): boolean {
    const line = spokenChatLine(text);
    if (!line || !this.deps.hub.connected) return false;
    const persona = opts.personaId ? this.deps.manager.list().find((m) => m.persona.id === opts.personaId)?.persona : this.activePersona();
    if (persona && this.stoppedPersonas.has(persona.id)) return false;
    this.sayOnChatLane(line, persona, opts.sayId);
    return true;
  }

  /**
   * A CONNECTED AGENT'S LINE (`companion_say`, through the plugin door): said word for word in the active persona's
   * voice on the same say lane as every other line, stamped `source: 'plugin'`, cleaned for speech and cut to the
   * door's cap. NEVER PARSED, like a chat line: nothing in it reaches the body, the brain bus or the Brain's turn.
   * Not said: the reason (no words left, no companion page open, the persona stopped).
   */
  sayPluginLine(text: string): { said: true } | { said: false; why: string } {
    const line = fitSpoken(sanitizeSpoken((text ?? '').trim()), PLUGIN_SAY_MAX_CHARS).text;
    if (!line) return { said: false, why: 'nothing speakable was left after cleaning the line' };
    if (!this.deps.hub.connected) return { said: false, why: 'no companion page is open to speak it' };
    const persona = this.activePersona();
    if (persona && this.stoppedPersonas.has(persona.id)) return { said: false, why: 'the companion is stopped' };
    this.deps.hub.send(this.buildSay(line, persona), { personaId: persona?.id, source: PLUGIN_SOURCE });
    return { said: true };
  }

  /**
   * THE BRAIN'S MOUTH TO A VIEWER: the ONE place a Brain-written reply to a viewer becomes speech (today the refused link's
   * turn, `stream/chat/linkRefusal.ts`).
   * The spoken-reply check (`checkSpokenReply`) reads it first, here, at the say: a blocked word, a link or a spelled
   * address, or a name a viewer claimed in the turn's lines (`opts.forbidden`), is not said, and the fixed line is said in its place, with the refusal logged under the record's id. A
   * streamer voice turn never comes here (`sayConversationReply`), so the check never reads one. Said as `source:
   * 'conversation'` (the Brain's own voice: no spoken source is `chat`), on the same say lane, cleaned for speech. Returns what was said, or null (no words, no window, stopped).
   */
  sayBrainReply(text: string, opts: { personaId?: string; sayId?: string; turn: 'chat' | 'event'; recordId: string; forbidden?: readonly string[] }): string | null {
    const verdict = checkSpokenReply({ reply: (text ?? '').trim(), turn: opts.turn, recordId: opts.recordId, forbidden: opts.forbidden }, (refusal) => {
      brainLog.warn({ evt: 'spoken.refused', ...refusal }, 'A reply to a viewer was not said: the spoken-reply check refused it, and the fixed line was said.');
      this.deps.onSpokenRefusal?.(refusal);
    });
    const line = sanitizeSpoken(verdict.say);
    if (!line || !this.deps.hub.connected) return null;
    const persona = opts.personaId ? this.deps.manager.list().find((m) => m.persona.id === opts.personaId)?.persona : this.activePersona();
    if (persona && this.stoppedPersonas.has(persona.id)) return null;
    const send = (): void => {
      if ((persona && this.stoppedPersonas.has(persona.id)) || !this.deps.hub.connected) return;
      this.deps.hub.send({ ...this.buildSay(line, persona), ...(opts.sayId ? { sayId: opts.sayId } : {}) }, { personaId: persona?.id, source: 'conversation' });
    };
    // The streamer first. His sentence waits or runs: this reply is said once his turn is done, so every
    // line of his answer is ahead of it on the say FIFO. The check already ran; what is said is decided now.
    const first = this.deps.streamerFirst;
    if (first?.busy) {
      brainLog.info({ evt: 'chat.reply-held', turn: opts.turn, recordId: opts.recordId }, 'A reply to a viewer waits for the streamer’s turn to be answered first.');
      void first.clear().then(send);
    } else send();
    if (opts.sayId) {
      this.brainSaid.add(opts.sayId);
      if (this.brainSaid.size > 64) this.brainSaid.delete(this.brainSaid.values().next().value!);
    }
    return line;
  }

  /** Thinking dots while the conversation CLI writes (ConversationService hook). */
  setConversationThinking(on: boolean): void {
    this.setThinking(on);
  }

  /** Speak a finished mention/command reply IF the persona opted that category into
   *  TTS. Mentions stay silent unless explicitly enabled (chat replies are noisy). */
  private maybeSpeakReply(personaId: string, chatId: string, text: string, replyId?: string): void {
    // A line `sayBrainReply` already said, published as a draft under its say id for the memory link: never said again.
    if (replyId && this.brainSaid.delete(replyId)) return;
    if (this.stoppedPersonas.has(personaId)) return;
    if (!this.deps.hub.connected) return;
    const trigger = this.replyTrigger.get(`${personaId}:${chatId}`);
    if (!trigger) return;
    const mod = this.deps.manager.list().find(m => m.persona.id === personaId);
    if (!mod || (mod.state !== undefined && mod.state !== 'running')) return;
    const persona = mod.persona;
    const tts = persona?.avatar?.tts;
    if (!tts?.enabled) return;
    if (persona.avatar.voice?.enabled === false) return;
    if (trigger === 'command' && !tts.commands) return;
    // The chat CLI's mention draft (the one chat road since 2026-12-07) is spoken only when opted in.
    if (trigger === 'mention' && !tts.mentions) return;
    // CLI text → speech: strip the "[Name] " reply prefix + markdown/emoji before TTS
    // (engines read them aloud — same sanitizer as conversation replies).
    const line = sanitizeSpoken((text ?? '').trim());
    if (!line) return;
    // The reply's own id is the say's id, so the spoken line can be traced to the chat line it answered (the
    // memory store keeps that link; the speech event's shape is untouched). Without one the hub numbers the say.
    const send = (): void => {
      if (this.stoppedPersonas.has(personaId) || !this.deps.hub.connected) return;
      // Presenting covers working until the say lane is idle. sayOnChatLane also says event lines, and those do not present.
      this.sendTask('presenting');
      this.sayOnChatLane(line, persona, replyId);
    };
    // The streamer first (the old road's rule, as in `sayBrainReply`): his sentence waits or runs, so this answer to a
    // viewer is said once his turn is done, every line of his answer ahead of it on the say FIFO.
    const first = this.deps.streamerFirst;
    if (first?.busy) {
      brainLog.info({ evt: 'chat.reply-held', turn: trigger, recordId: replyId }, 'A reply to a viewer waits for the streamer’s turn to be answered first.');
      void first.clear().then(send);
    } else send();
  }

  /** THE CHAT HELPER'S LANE, the one place a line is said as `source: 'chat'`: said, then told to the Brain's side
   *  (`onChatSaid`) as the very words said. A reply presents before it calls this. An event line uses this same
   *  lane through `sayChatLine` and does not present. */
  private sayOnChatLane(line: string, persona: PersonaConfig | undefined, sayId?: string): void {
    this.deps.hub.send({ ...this.buildSay(line, persona), ...(sayId ? { sayId } : {}) }, { personaId: persona?.id, source: 'chat' });
    this.deps.onChatSaid?.(line);
  }

  /** Build a `say` command from a persona's (gated) voice config — shared by alerts + replies. */
  private buildSay(text: string, persona: PersonaConfig | undefined): AvatarCommand {
    const voice = this.voiceFor(persona);
    const ent = this.deps.entitlement?.();
    const gated = ent && voice ? gateVoiceConfig(voice, ent) : null;
    return {
      v: 1, cmd: 'say', text,
      // Show the line as a CAPTION revealed in sync with the audio (dots while generating → text +
      // voice together) instead of popping the text before the voice (s-tts-architecture).
      caption: text,
      provider: gated?.provider ?? voice?.provider ?? 'web-speech',
      voice: voice?.voiceId ?? voice?.voiceName,
      rate: voice?.rate, pitch: voice?.pitch, volume: voice?.volume, fx: voice?.fx,
    };
  }

  /** Drive the avatar's thought bubble. No-op when nothing is watching. */
  private setThinking(on: boolean): void {
    if (!this.deps.hub.connected) return;
    this.deps.hub.send({ v: 1, cmd: 'think', on });
  }

  /** The Tasks layer. working beside the thought bubble, presenting when a reply is spoken, null when the work ends.
   *  The hub keeps presenting on top of working and restores working on sayDone when this is still on. */
  private sendTask(state: 'working' | 'presenting' | null): void {
    if (!this.deps.hub.connected) return;
    this.deps.hub.send({ v: 1, cmd: 'task', state });
  }

  /** A chat mention reaches the renderer on the alerts' path, as an `intent` of kind `mention`. Only a
   *  companion with a mapped interrupt reacts (the renderer keeps the avatar out of it); no voice. */
  private onMention(personaId: string): void {
    if (!this.deps.hub.connected || this.stoppedPersonas.has(personaId) || !this.dancesFor('mention')) return;
    this.deps.hub.send({ v: 1, cmd: 'intent', id: `mention_${++this.seq}`, kind: 'mention', speak: false });
  }

  /** A woken ask began: the mention's silent cut-in under the `wake` kind, once per wake id, on its own cooldown. A
   *  wake no renderer saw is not spent. Never a voice, never a sleep. */
  private onWake(wakeId: string, personaId?: string): void {
    if (!this.deps.hub.connected || this.wakesSeen.has(wakeId)) return;
    const persona = this.activePersona();
    const id = personaId ?? persona?.id;
    if (id && this.stoppedPersonas.has(id)) return;
    this.wakesSeen.add(wakeId);
    if (this.wakesSeen.size > WAKE_IDS_KEPT) this.wakesSeen.delete(this.wakesSeen.values().next().value!);
    const cfg = persona?.avatar?.reactions?.wake;
    if (cfg?.enabled === false) return;
    const key = `wake:${id ?? 'default'}`;
    const now = Date.now();
    if (now - (this.lastFired.get(key) ?? -Infinity) < (cfg?.cooldownMs ?? WAKE_CUE.cooldownMs)) return;
    this.lastFired.set(key, now);
    this.deps.hub.send({ v: 1, cmd: 'intent', id: `wake_${++this.seq}`, kind: WAKE_CUE.intent, speak: false }); // always `wake`: a persona retimes or switches it, never renames it
  }

  /** False when the streamer switched off the event this alert kind belongs to: it emits no dance intent. No saved
   *  switches (`companionEvents` absent) is everything on, as before. */
  private dancesFor(kind: string): boolean {
    if (!Object.hasOwn(EVENT_SWITCH_OF, kind)) return true;
    const events = this.deps.companionEvents?.() ?? DEFAULT_COMPANION_EVENTS;
    return events[EVENT_SWITCH_OF[kind]!]?.enabled !== false;
  }

  /** The settings of an event that is assigned a dance (`ASSIGNED_DANCES`), else null: the others keep their own. */
  private assignedDance(kind: string): EventReaction | null {
    if (!Object.hasOwn(ASSIGNED_DANCES, kind)) return null;
    const events = this.deps.companionEvents?.() ?? DEFAULT_COMPANION_EVENTS;
    return events[kind as CompanionEvent] ?? DEFAULT_COMPANION_EVENTS[kind as CompanionEvent];
  }

  private onAlert(alert: AlertEvent): void {
    // Nothing is watching → don't bother (and don't burn cooldowns).
    if (!this.deps.hub.connected) {
      brainLog.debug({ kind: alert.kind }, 'alert ignored — no avatar renderer connected');
      return;
    }

    const persona = this.activePersona();
    if (persona && this.stoppedPersonas.has(persona.id)) return;
    const state = this.deps.manager.list().find(m => m.persona.id === persona?.id)?.state;
    if (!alert.voice && state !== undefined && state !== 'running') return;
    const cfg = persona?.avatar?.reactions?.[alert.kind];
    if (cfg?.enabled === false) return;
    const assigned = this.assignedDance(alert.kind);
    if (assigned?.enabled === false) return;
    // Its event switch off: the alert still runs (its line, its turn, its light), the companion does not perform
    // (`EventReaction.enabled`): no dance intent reaches any body.
    const dances = this.dancesFor(alert.kind);

    const intentKind = cfg?.intent ?? assigned?.dance ?? DEFAULT_REACTIONS[alert.kind]?.intent;
    if (!intentKind) {
      brainLog.debug({ kind: alert.kind }, 'no reaction mapping for alert kind');
      return;
    }
    const cooldownMs = cfg?.cooldownMs ?? (assigned?.cooldownSeconds != null ? assigned.cooldownSeconds * 1000 : undefined)
      ?? DEFAULT_REACTIONS[alert.kind]?.cooldownMs ?? 1500;

    const key = `${persona?.id ?? 'default'}:${alert.kind}`;
    const now = Date.now();

    // Resolve the voice/TTS decision UP FRONT, before any cooldown is asked: the intent tells the renderer whether
    // a voice is coming — it then DEFERS the reaction animation until the audio starts (so the gesture lands WITH
    // the voice, not seconds early) — and an event that speaks is counted even when its reaction is on cooldown.
    // Studio AUDITION (override) always speaks.
    const override = alert.voice;
    const voiceEnabled = override ? true : persona?.avatar?.voice?.enabled !== false;
    const tts = persona?.avatar?.tts;
    const ttsOk = override ? true : !!tts?.enabled && tts.alerts !== false;
    const template = persona?.avatar?.alertVoice?.[alert.kind] || DEFAULT_ALERT_VOICE[alert.kind];
    // DOES THIS EVENT SPEAK: decided here and nowhere else, for the template line and the brain's turn alike (a
    // per-event Voice switch belongs in this one expression).
    // S1: a silent test alert plays the body only (and spends no line cooldown).
    const speaks = alert.speak !== false && voiceEnabled && ttsOk && !!template;
    // WHEN a follow speaks: how long its voice cooldown still runs (0 for every other kind and for an audition).
    const followKey = persona?.id ?? 'default';
    const followWait = alert.kind !== 'follow' || override ? 0
      : Math.max(0, FOLLOW_VOICE_COOLDOWN_MS - (now - (this.lastFollowSpeech.get(followKey) ?? -Infinity)));
    // A voice is coming now. A follow inside its voice cooldown is not silent while the brain is On: it is held.
    const willSpeak = speaks && followWait === 0;
    // While the brain is On, the line of an event that speaks is the brain's own: one turn per event or burst. An
    // audition is the studio trying a voice: its template is spoken at once and it never joins a turn.
    const viaBrain = speaks && !override && !!persona && !!this.deps.events?.on(persona.id);
    /** Count this event into the turn of its kind: the burst already open, or a new one. A follow inside its voice
     *  cooldown opens one that is held until the cooldown ends, so a follow flood is one turn and none is silent. */
    const toBrain = (): void => {
      if (!persona || !template || this.joinBurst(key, alert)) return;
      this.openBurst(key, alert, persona, template, Math.max(EVENT_BURST_WINDOW_MS, followWait));
    };

    const last = this.lastFired.get(key) ?? Number.NEGATIVE_INFINITY;
    if (now - last < cooldownMs) {
      brainLog.debug({ key }, 'alert reaction on cooldown');
      // No second reaction. An event that would speak is still a turn: never silent, never uncounted. One that
      // would not speak (a silent test alert, the voice off) joins nothing.
      if (viaBrain) toBrain();
      return;
    }
    this.lastFired.set(key, now);

    const id = `alert_${++this.seq}`;
    brainLog.info(
      { kind: alert.kind, intent: intentKind, user: alert.user, persona: persona?.id, platform: alert.platform },
      'avatar reacting to alert',
    );

    if (dances) this.deps.hub.send({
      v: 1,
      cmd: 'intent',
      // Send the GRANULAR alert kind so the renderer can play a distinct reaction per type
      // (sub vs resub vs giftsub vs member…). DEFAULT_REACTIONS above only gates whether to
      // react + the cooldown; a persona's explicit reactions[kind].intent still overrides.
      id,
      kind: cfg?.intent ?? assigned?.dance ?? REACTION_KIND_ALIAS[alert.kind] ?? alert.kind,
      user: alert.user,
      params: hubAlertParams(alert.params),
      intensity: this.alertIntensity(alert),
      // FACE genre for this alert (engine rotates within it). Keyed by the real alert kind so the
      // streamer configures by event; omit = the renderer's per-kind default.
      mood: persona?.avatar?.alertMoods?.[alert.kind],
      // When a voice IS coming, the renderer waits for the audio to start before reacting (so the
      // gesture syncs with the spoken line); when not, it reacts immediately.
      speak: willSpeak,
    });

    // Event-reactive lighting: a brief, auto-restoring flash on the big moments.
    const flash = FLASH_KIND[alert.kind];
    if (this.flashEnabled && flash) {
      this.deps.hub.send({ v: 1, cmd: 'atmosphere', preset: FLASH_PRESETS[flash], flashMs: FLASH_MS });
    }

    // The brain's turn: this event opens its kind's burst, or joins the one already open. Otherwise the template.
    if (viaBrain) toBrain();
    else if (willSpeak && template) {
      if (alert.kind === 'follow' && !override) this.lastFollowSpeech.set(followKey, now);
      this.sayAlertLine(this.renderLine(template, alert), alert, persona);
    }

    // Latency leg: how long from the event arriving to the avatar reacting (s-voice-latency).
    if (typeof alert.ts === 'number') this.deps.latency?.since('event_to_reaction', alert.ts, Date.now());
  }

  /** Speak one alert line on the say lane, in the audition voice when the alert carries one. */
  private sayAlertLine(line: string, alert: AlertEvent, persona: PersonaConfig | undefined): void {
    const override = alert.voice;
    // The saved voice: the persona's own while it is On, else the default persona's (`voiceFor`). An audition
    // override is spoken as picked, beside its persona's own saved fields, as before.
    const personaVoice = override ? persona?.avatar?.voice : this.voiceFor(persona);
    const v = override ?? personaVoice; // shared say fields: provider/voiceId/rate/pitch/volume/fx
    // Entitlement gate the SAVED voice (pro/ultra → lite when not entitled). Skipped for a
    // preview override — the user explicitly picked the voice they're auditioning.
    const ent = override ? null : this.deps.entitlement?.();
    const gated = ent && personaVoice ? gateVoiceConfig(personaVoice, ent) : null;
    if (gated?.downgraded) {
      brainLog.debug({ reason: gated.reason, to: gated.provider }, 'voice tier downgraded');
    }
    this.deps.hub.send({
      v: 1,
      cmd: 'say',
      text: line,
      // Caption revealed in sync with the audio (dots while generating → text + voice together).
      caption: line,
      provider: gated?.provider ?? v?.provider ?? 'web-speech',
      // prefer the voice id (Pocket/sidecar pack id); fall back to the legacy OS voice name.
      voice: v?.voiceId ?? personaVoice?.voiceName,
      rate: v?.rate,
      pitch: v?.pitch,
      volume: v?.volume ?? personaVoice?.volume,
      fx: v?.fx,
    }, { personaId: persona?.id, source: 'alert' });
  }

  /** Count one more event into the burst its kind has open. False when none is open. */
  private joinBurst(key: string, alert: AlertEvent): boolean {
    const burst = this.bursts.get(key);
    if (!burst) return false;
    burst.together++;
    if (alert.user && !burst.viewers.includes(alert.user)) burst.viewers.push(alert.user);
    const amount = finiteAmount(alert.params);
    if (amount !== null) burst.amount = (burst.amount ?? 0) + amount;
    return true;
  }

  /** Open a kind's burst on its first event: the turn goes up when `waitMs` is over (the window, or a follow's hold). */
  private openBurst(key: string, first: AlertEvent, persona: PersonaConfig, template: string, waitMs: number): void {
    const burst: EventBurst = {
      first, persona, template, viewers: [first.user || 'someone'], together: 1, amount: finiteAmount(first.params),
      timer: setTimeout(() => {
        this.bursts.delete(key);
        // The follow voice cooldown runs from the moment a follow turn goes up: the next follow is held behind it.
        if (first.kind === 'follow') this.lastFollowSpeech.set(persona.id, Date.now());
        this.answerEvent(burst);
      }, waitMs),
    };
    this.bursts.set(key, burst);
  }

  /**
   * Hand one event (or burst) to the conversation brain and speak ONE line for it: the brain's, or the template.
   * The template is spoken when another event turn is still in flight (ONE at a time, so the streamer's own turn
   * never waits behind more than one), when the turn waits past `EVENT_QUEUE_WAIT_MS` for its place in the queue
   * (it is then withdrawn and never sent), when the brain gives no line, and when it is silent past
   * `EVENT_ANSWER_BOUND_MS`, counted from the moment the turn's place came up. Whichever comes first is the line;
   * the other is dropped. Nothing is spoken for a persona that was stopped since the turn went up.
   */
  private answerEvent(burst: EventBurst): void {
    const { first, persona } = burst;
    const events = this.deps.events;
    const stops = this.stops.get(persona.id) ?? 0;
    const live = (): boolean => (this.stops.get(persona.id) ?? 0) === stops && !this.stoppedPersonas.has(persona.id);
    let settled = false;
    let clock: ReturnType<typeof setTimeout> | undefined;
    const speak = (line: string | undefined, why: string): void => {
      if (settled) {
        if (line) brainLog.info({ evt: 'event.answer-late', kind: first.kind }, 'The brain answered a stream event after its bound; the line was not spoken.');
        return;
      }
      settled = true;
      clearTimeout(clock);
      if (!live() || !this.deps.hub.connected) return;
      // The Chat helper's draft is spoken through its own entry (source chat, cleaned, never parsed). A draft with
      // nothing speakable left is no line: the template is spoken, on the alert's own lane.
      const drafted = !!line && this.sayChatLine(line, { personaId: persona.id });
      brainLog.info({ evt: drafted ? 'event.answered' : 'event.template', kind: first.kind, together: burst.together, why: line && !drafted ? 'nothing-speakable' : why },
        drafted ? 'The chat helper answered a stream event.' : 'A stream event was answered with its template line.');
      if (!drafted) this.sayAlertLine(this.renderLine(burst.template, first), first, persona);
    };
    if (!events || this.eventTurnOpen) { speak(undefined, events ? 'brain-busy' : 'no-brain'); return; }
    // A burst's numbers are all of it: the amounts added up, never the first event's alone.
    const params = burst.together > 1 && burst.amount !== null ? { ...first.params, amount: burst.amount } : first.params;
    const event: BrainEvent = {
      personaId: persona.id, kind: first.kind, platform: first.platform, at: first.ts, viewers: burst.viewers,
      together: burst.together, test: first.test === true, ...(params ? { params } : {}),
    };
    /** The turn's place in the queue came up: the answer bound starts now. False withdraws a turn already spoken for. */
    const begin = (): boolean => {
      if (settled || !live()) { settled = true; clearTimeout(clock); return false; }
      clearTimeout(clock);
      clock = setTimeout(() => speak(undefined, 'bound'), EVENT_ANSWER_BOUND_MS);
      return true;
    };
    this.eventTurnOpen = true;
    clock = setTimeout(() => speak(undefined, 'queued'), EVENT_QUEUE_WAIT_MS);
    events.answer(event, { begin }).then(
      (r) => { const line = r.ok ? (r.reply ?? '').trim() : ''; speak(line || undefined, line ? 'brain' : r.ok ? 'no-line' : 'failed'); },
      () => speak(undefined, 'failed'),
    ).finally(() => { this.eventTurnOpen = false; });
  }

  /** Map an alert → 0..5 intensity so the avatar emotes proportionally (a lone
   *  follow is calm; a 100-gift / big raid is a level-5 celebration). The renderer
   *  uses it to pick the level-appropriate reaction variant + scale the emote. */
  private alertIntensity(alert: AlertEvent): number {
    const p = (alert.params ?? {}) as Record<string, unknown>;
    const num = (k: string) => (typeof p[k] === 'number' ? (p[k] as number) : 0);
    switch (alert.kind) {
      case 'follow':
      case 'kicks':
        return 1;
      case 'cheer':
      case 'superchat': {
        const bits = num('amount') || num('bits');
        return bits >= 1000 ? 5 : bits >= 300 ? 4 : 2;
      }
      case 'giftsub':
        return Math.min(5, 3 + Math.floor((num('count') || num('amount') || 1) / 5));
      case 'raid':
      case 'host': {
        const v = num('viewers') || num('amount');
        return v >= 50 ? 5 : v >= 10 ? 4 : 3;
      }
      case 'sub':
      case 'resub':
      case 'member':
        return 3;
      default:
        return 3;
    }
  }

  /** Fill `{user}`/`{count}` in an alert line. `{count}` picks the most relevant
   *  numeric param (raid viewers / gift count / bits amount / resub months). */
  private renderLine(template: string, alert: AlertEvent): string {
    const p = (alert.params ?? {}) as Record<string, unknown>;
    const num = p.count ?? p.viewers ?? p.amount ?? p.bits ?? p.months ?? p.tier ?? '';
    return template
      .replace(/\{user\}/g, alert.user || 'friend')
      .replace(/\{count\}/g, String(num))
      .trim();
  }
}
