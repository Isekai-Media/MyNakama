/**
 * The app's settings as they are stored and served: the shapes, their defaults and limits, and the pure functions
 * that normalise what a page or a file hands in.
 */
import type { CompanionEnergy, CompanionRange } from './avatar.js';
import type { CompanionCliChoice } from './cli.js';
import type { ObsSceneEnergies, ObsSceneMapping, ObsSceneSource } from './obs.js';
import type { VoiceMode, VoiceOutput } from './voice.js';
import type { DistanceLevel } from './skillBook.js';
import type { CompanionReach } from './companionReach.js';
import type { ArrivalState } from './onboarding.js';
import type { AgentUpdates } from './plugin.js';

/**
 * Keys a settings file may still hold from before the brain topology. Each is
 * dropped on read and ignored in a patch, never an error: `agents` held only the memory analyst's model switch, and
 * the analyst is gone.
 */
export const RETIRED_SETTINGS_KEYS = ['agents'] as const;

/** Shared saved controls and wire contract. Durations are seconds; font size is pixels. */
export interface ChatOverlaySettings {
  sizePreset: 'small' | 'medium' | 'big' | 'custom';
  lookPreset: 'glass' | 'clear' | 'solid' | 'custom';
  nameWeight: number;
  haloWidth: number;
  mode: 'fade' | 'keep';
  hold: number;
  fade: number;
  lines: number;
  fontSize: number;
  showPlatform: boolean;
  surfaceOpacity: number;
  feather: number;
  fadeByAge: boolean;
}
export const COMPACT_CHAT_OVERLAY_FONT_SIZE = 35;
export const CHAT_OVERLAY_PRESETS = [
  { id: 'small', label: 'Small', group: 'size', values: { fontSize: 30, lines: 10, nameWeight: 700 } },
  { id: 'medium', label: 'Medium', group: 'size', values: { fontSize: 38, lines: 8, nameWeight: 700 } },
  { id: 'big', label: 'Big', group: 'size', values: { fontSize: 52, lines: 6, nameWeight: 800 } },
  { id: 'glass', label: 'Glass', group: 'look', values: { surfaceOpacity: 0.2, feather: 24, haloWidth: 1 } },
  { id: 'clear', label: 'Clear', group: 'look', values: { surfaceOpacity: 0, feather: 0, haloWidth: 2 } },
  { id: 'solid', label: 'Solid', group: 'look', values: { surfaceOpacity: 1, feather: 0, haloWidth: 1 } },
] as const;
export type ChatOverlayPresetId = typeof CHAT_OVERLAY_PRESETS[number]['id'];
export function applyChatOverlayPreset(settings: Readonly<ChatOverlaySettings>, id: ChatOverlayPresetId): ChatOverlaySettings {
  const preset = CHAT_OVERLAY_PRESETS.find(item => item.id === id)!;
  return { ...settings, ...preset.values, [preset.group === 'size' ? 'sizePreset' : 'lookPreset']: id };
}
export function editChatOverlay<K extends keyof ChatOverlaySettings>(settings: Readonly<ChatOverlaySettings>, key: K, value: ChatOverlaySettings[K]): ChatOverlaySettings {
  const sizeKey = Object.hasOwn(CHAT_OVERLAY_PRESETS[0].values, key);
  return { ...settings, [key]: value, [sizeKey ? 'sizePreset' : 'lookPreset']: 'custom' };
}
export const DEFAULT_CHAT_OVERLAY: Readonly<ChatOverlaySettings> = {
  sizePreset: 'medium', lookPreset: 'glass',
  ...CHAT_OVERLAY_PRESETS[1].values, ...CHAT_OVERLAY_PRESETS[3].values,
  mode: 'keep', hold: 12, fade: 4, showPlatform: true, fadeByAge: true,
};
export const CHAT_OVERLAY_LIMITS = {
  nameWeight: { min: 400, max: 900, step: 100 },
  haloWidth: { min: 1, max: 4, step: 1 },
  hold: { min: 0, max: 86400, step: 1 },
  fade: { min: 0, max: 60, step: 0.1 },
  lines: { min: 1, max: 500, step: 1 },
  fontSize: { min: 10, max: 96, step: 1 },
  surfaceOpacity: { min: 0, max: 1, step: 0.01 },
  feather: { min: 0, max: 200, step: 1 },
} as const;
export function normalizeChatOverlay(value: unknown, fallback: Readonly<ChatOverlaySettings> = DEFAULT_CHAT_OVERLAY): ChatOverlaySettings {
  const input = value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
  const bounded = (key: keyof typeof CHAT_OVERLAY_LIMITS) => {
    const n = input[key];
    const { min, max } = CHAT_OVERLAY_LIMITS[key];
    return typeof n === 'number' && Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback[key];
  };
  const next: ChatOverlaySettings = {
    sizePreset: fallback.sizePreset, lookPreset: fallback.lookPreset,
    nameWeight: bounded('nameWeight'), haloWidth: bounded('haloWidth'),
    mode: input.mode === 'fade' || input.mode === 'keep' ? input.mode : fallback.mode,
    hold: bounded('hold'), fade: bounded('fade'),
    lines: Math.floor(bounded('lines')), fontSize: bounded('fontSize'),
    showPlatform: typeof input.showPlatform === 'boolean' ? input.showPlatform : fallback.showPlatform,
    surfaceOpacity: bounded('surfaceOpacity'), feather: bounded('feather'),
    fadeByAge: typeof input.fadeByAge === 'boolean' ? input.fadeByAge : fallback.fadeByAge,
  };
  for (const group of ['size', 'look'] as const) {
    const key = group === 'size' ? 'sizePreset' : 'lookPreset';
    const choice = input[key] ?? fallback[key];
    const preset = CHAT_OVERLAY_PRESETS.find(item => item.group === group && item.id === choice);
    const matches = preset && Object.entries(preset.values).every(([field, value]) => next[field as keyof ChatOverlaySettings] === value);
    // Legacy values survive; stale labels never reapply a preset.
    if (!matches || choice === 'custom') next[key] = 'custom';
    else if (group === 'size') next.sizePreset = preset.id as ChatOverlaySettings['sizePreset'];
    else next.lookPreset = preset.id as ChatOverlaySettings['lookPreset'];
  }
  return next;
}
export interface ChatOverlaySettingsEvent {
  type: 'chat.overlay.settings';
  settings: ChatOverlaySettings;
}

/**
 * The desk window's own saved block ("Nakama Chat"). It is separate from `chatOverlay`, the one the
 * OBS source reads live: sizing the desk window never changes the picture. Font size is pixels;
 * `stripShare` is the percent of the window's height the companion's strip takes.
 */
export interface ChatWindowSettings {
  fontSize: number;
  lines: number;
  stripShare: number;
  /** The strip's one collapsed state: the control on its own edge saves here, and so does the settings page. */
  stripCollapsed: boolean;
  /** The bundled widget opens on the main window's next start, only when explicitly enabled. */
  openAtStart: boolean;
}
export const DEFAULT_CHAT_WINDOW: Readonly<ChatWindowSettings> = {
  fontSize: 20, lines: 40, stripShare: 20, stripCollapsed: false, openAtStart: false,
};
export const CHAT_WINDOW_LIMITS = {
  fontSize: { min: 10, max: 64, step: 1 },
  lines: { min: 1, max: 500, step: 1 },
  stripShare: { min: 10, max: 60, step: 1 },
} as const;
export function normalizeChatWindow(value: unknown, fallback: Readonly<ChatWindowSettings> = DEFAULT_CHAT_WINDOW): ChatWindowSettings {
  const input = value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
  const bounded = (key: keyof typeof CHAT_WINDOW_LIMITS) => {
    const n = input[key];
    const { min, max } = CHAT_WINDOW_LIMITS[key];
    return typeof n === 'number' && Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback[key];
  };
  return {
    fontSize: bounded('fontSize'),
    lines: Math.floor(bounded('lines')),
    stripShare: bounded('stripShare'),
    stripCollapsed: typeof input.stripCollapsed === 'boolean' ? input.stripCollapsed : fallback.stripCollapsed,
    openAtStart: typeof input.openAtStart === 'boolean' ? input.openAtStart : fallback.openAtStart,
  };
}
/** The desk's own event: a desk save publishes this and never `chat.overlay.settings`. */
export interface ChatWindowSettingsEvent {
  type: 'chat.window.settings';
  settings: ChatWindowSettings;
}

/** The five stream events a companion reacts to. */
/** The stream events the companion reacts to. `first_chatter` is a viewer's
 *  very first line on the channel: the daemon fires it, and it plays an assigned dance (`EventReaction.dance`). */
export const COMPANION_EVENTS = ['mention', 'follow', 'sub_or_gift', 'raid', 'cheer', 'first_chatter'] as const;
export type CompanionEvent = (typeof COMPANION_EVENTS)[number];
export interface EventReaction {
  /** React to this event at all (false: the alert still runs, the companion does not perform). */
  enabled: boolean;
  /** Seconds before this event's reaction may play again; null = the engine's data default. */
  cooldownSeconds: number | null;
  /** The dance it plays, one of the renderer's own reactions (`EVENT_DANCES`). The First-time chatter alert's only:
   *  it has no dance of its own yet (ruling 1: the sub dance for now), so its assignment is this setting. */
  dance?: EventDance;
}
export type CompanionEvents = Record<CompanionEvent, EventReaction>;
export type CompanionEventsPatch = Partial<Record<CompanionEvent, Partial<EventReaction>>>;
/** The reactions the renderer plays, by their wire kinds: what an event without a dance of its own may be assigned. */
export const EVENT_DANCES = ['mention', 'follow', 'sub', 'raid', 'cheer'] as const;
type EventDance = (typeof EVENT_DANCES)[number];
/** The First-time chatter alert's dance until it has its own (ruling 1). */
export const FIRST_CHATTER_DANCE: EventDance = 'sub';
/** The events that are assigned a dance, and the one each plays until the streamer picks another. */
export const ASSIGNED_DANCES: Readonly<Partial<Record<CompanionEvent, EventDance>>> = Object.freeze({ first_chatter: FIRST_CHATTER_DANCE });
export const isEventDance = (v: unknown): v is EventDance => typeof v === 'string' && (EVENT_DANCES as readonly string[]).includes(v);
export interface CompanionIdle {
  /** Idle's one quick lap of the stage, seconds; null = the engine's data (about 60). */
  lapSeconds: number | null;
  /** Idle's rest between laps, seconds; null = the engine's data (about 300). */
  restSeconds: number | null;
}
export type CompanionIdlePatch = Partial<CompanionIdle>;
/** A cooldown from none at all to an hour. */
export const EVENT_COOLDOWN_SECONDS = { min: 0, max: 3600 } as const;
/** A lap or a rest from one second to an hour. */
export const IDLE_SECONDS = { min: 1, max: 3600 } as const;
/** One event's reaction at its defaults: on, the engine's cooldown, and its assigned dance when it has one. */
const defaultReaction = (e: CompanionEvent): EventReaction => {
  const dance = ASSIGNED_DANCES[e];
  return { enabled: true, cooldownSeconds: null, ...(dance ? { dance } : {}) };
};
export const DEFAULT_COMPANION_EVENTS: CompanionEvents = Object.freeze(
  Object.fromEntries(COMPANION_EVENTS.map((e) => [e, Object.freeze(defaultReaction(e))])),
) as CompanionEvents;
export const DEFAULT_COMPANION_IDLE: CompanionIdle = Object.freeze({ lapSeconds: null, restSeconds: null }) as CompanionIdle;
export const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
export const within = (v: unknown, b: { min: number; max: number }): v is number =>
  typeof v === 'number' && Number.isFinite(v) && v >= b.min && v <= b.max;
export function freshEvents(): CompanionEvents {
  return Object.fromEntries(COMPANION_EVENTS.map((e) => [e, defaultReaction(e)])) as CompanionEvents;
}
/** On-disk value → reactions: every event present, a broken field at its default, an unknown event dropped; a dance only
 *  on an event that is assigned one. */
export function normalizeCompanionEvents(raw: unknown): CompanionEvents {
  const next = freshEvents();
  if (!isObj(raw)) return next;
  for (const e of COMPANION_EVENTS) {
    const r = raw[e];
    if (!isObj(r)) continue;
    if (typeof r.enabled === 'boolean') next[e].enabled = r.enabled;
    if (within(r.cooldownSeconds, EVENT_COOLDOWN_SECONDS)) next[e].cooldownSeconds = r.cooldownSeconds;
    if (ASSIGNED_DANCES[e] && isEventDance(r.dance)) next[e].dance = r.dance;
  }
  return next;
}
export function normalizeCompanionIdle(raw: unknown): CompanionIdle {
  const r = isObj(raw) ? raw : {};
  return {
    lapSeconds: within(r.lapSeconds, IDLE_SECONDS) ? r.lapSeconds : null,
    restSeconds: within(r.restSeconds, IDLE_SECONDS) ? r.restSeconds : null,
  };
}

/** The companion's on-screen scale: 1 = its natural size. */
export const COMPANION_SIZE = { min: 0.5, max: 2, default: 1 } as const;
const DEFAULT_QUIET_START = '22:00';
const DEFAULT_QUIET_END = '08:00';
export interface QuietHours {
  enabled: boolean;
  /** Local wall-clock "HH:MM"; an end before the start wraps past midnight. */
  start: string;
  end: string;
}
/** An unset energy: the profile decides (a stream is lively, a desk and an undecided install are calm). */
const ENERGY_BY_PROFILE: Readonly<Record<NakamaProfile, CompanionEnergy>> = { streamer: 'lively', desktop: 'calm' };
const ENERGY_UNDECIDED: CompanionEnergy = 'calm';
const RANGE_DEFAULT: CompanionRange = 'everywhere';
/** "No cap" as it travels (JSON has no Infinity): a page turns it into the renderer's own no cap. */
export const FRAME_CAP_UNCAPPED = 0;
/** The frames per second a renderer may draw: the app owns this vocabulary, the renderer takes a number. */
export const COMPANION_FRAME_CAPS = [30, 60, 120, FRAME_CAP_UNCAPPED] as const;
export type CompanionFrameCap = (typeof COMPANION_FRAME_CAPS)[number];
/** An unset cap: 60, the rate a stream is sent at, so no frame is drawn that a viewer cannot see. */
export const DEFAULT_FRAME_CAP: CompanionFrameCap = 60;
export const isFrameCap = (v: unknown): v is CompanionFrameCap => (COMPANION_FRAME_CAPS as readonly unknown[]).includes(v);
/** "No idle rate" as it is saved and as it travels: the companion is drawn only as often as its motion needs. */
export const IDLE_RATE_OFF = 0;
/**
 * The idle rate: the most frames per second a companion that stays where it is,
 * holding a posture, is drawn. It shows (a tail drawn at 15 moves on fours), so it is a choice: worth it at a desk,
 * where the companion is on screen all day; off on a stream, which is sent at 60.
 */
export const COMPANION_IDLE_RATES = [10, 12, 15, 20, 30, IDLE_RATE_OFF] as const;
export type CompanionIdleRate = (typeof COMPANION_IDLE_RATES)[number];
export const isIdleRate = (v: unknown): v is CompanionIdleRate => (COMPANION_IDLE_RATES as readonly unknown[]).includes(v);
/** An unset idle rate: the profile decides (15 at a desk; off on a stream and on an undecided install). */
const IDLE_RATE_BY_PROFILE: Readonly<Record<NakamaProfile, CompanionIdleRate>> = { streamer: IDLE_RATE_OFF, desktop: 15 };
export interface CompanionPreferences {
  size: number;
  /** A display's stable id (its OS device name); null = the main display. */
  monitor: string | null;
  quietHours: QuietHours;
  sleepWhenFullscreen: boolean;
  /** The chosen species package (its creature id); null = the first installed one. Chosen only
   *  through /api/species (validated against what is installed), never the generic PUT. */
  species: string | null;
  /** Settings → Companion → Remind me to stretch; null = the profile decides (on at a desk, off on a stream). */
  stretchReminder: boolean | null;
  /** Settings → Companion → Say good morning; null = the profile decides (on at a desk, off on a stream). */
  goodMorning: boolean | null;
  /** Settings → Companion → Go to sleep in quiet hours; null = on. */
  bedtime: boolean | null;
  /** Settings → Companion → Quiet while I game: nothing unprompted while a game is in front; null = on. */
  quietWhileGaming: boolean | null;
  /** Settings → General → Companion → Bubbles. True: follow the head. False: stay in one place. */
  bubbleFollow: boolean;
  /** Settings › Desktop and Settings › Streamer › Show FPS counter: a small counter of the companion's frame rate and its
   *  recent low beside it, in the desktop window and the OBS view. Off by default on every profile (it would show on a stream). */
  showFps: boolean;
  /** Companion Studio / Settings → Companion → Energy; null = the profile decides. */
  energy: CompanionEnergy | null;
  /** Companion Studio / Settings → Companion → Range; null = everywhere. */
  range: CompanionRange | null;
  /** Settings › Streamer › Frame rate and the Studio's scene (and the overlay link's `fps=`, which wins on that source); null = 60. */
  frameCap: CompanionFrameCap | null;
  /** The idle rate (COMPANION_IDLE_RATES; IDLE_RATE_OFF = none); null = the profile decides (15 at a desk, off on a stream). */
  idleRate: CompanionIdleRate | null;
  /** Companion Studio → Movement: per event, the reaction on or off and its cooldown (companionBehaviour.ts). */
  events: CompanionEvents;
  /** Companion Studio → Movement: Idle's lap and rest timings; null = the engine's data. */
  idle: CompanionIdle;
}
/**
 * The energy "any" (B3): not a level. On it the body picks its own level and changes it by itself (the
 * renderer's `anyEnergy.ts`). A session energy only, never saved: the Studio's All sends it, the daemon asks the body
 * for it, and it is in force once the renderer takes it. A told level ends it.
 */
export const ANY_ENERGY = 'any';
/** What the session's energy may be: a level, or `any`. */
export type SessionEnergyName = CompanionEnergy | typeof ANY_ENERGY;
export type CompanionPreferencesPatch = Partial<Omit<CompanionPreferences, 'quietHours' | 'species' | 'events' | 'idle' | 'energy'>> & {
  /** A level saves it; null gives it back to the profile; `any` is the session's and is never saved (`ANY_ENERGY`). */
  energy?: SessionEnergyName | null;
  quietHours?: Partial<QuietHours>;
  events?: CompanionEventsPatch;
  idle?: CompanionIdlePatch;
};
export const DEFAULT_COMPANION_PREFS: CompanionPreferences = Object.freeze({
  size: COMPANION_SIZE.default,
  monitor: null,
  quietHours: Object.freeze({ enabled: false, start: DEFAULT_QUIET_START, end: DEFAULT_QUIET_END }),
  sleepWhenFullscreen: true,
  species: null,
  stretchReminder: null,
  goodMorning: null,
  bedtime: null,
  quietWhileGaming: null,
  bubbleFollow: true,
  showFps: false,
  energy: null,
  range: null,
  frameCap: null,
  idleRate: null,
  events: DEFAULT_COMPANION_EVENTS,
  idle: DEFAULT_COMPANION_IDLE,
}) as CompanionPreferences;
/**
 * What the companion is in right now, beside what is saved (energy display syncs, 2026-11-20): the daemon's session
 * value, set when a renderer accepts a brain request, cleared when a Settings save takes the word back. Read in the
 * settings snapshot and pushed as `companion.live`, with the distance the body is at beside it.
 */
export interface CompanionLive {
  /** The energy in force for this session (a level, or `any` while the body picks its own); null = the saved setting
   *  (then the profile) decides. */
  energy: SessionEnergyName | null;
  /** The distance the body is at (the distance axis, 2026-11-20). Live only, never saved. */
  distance: CompanionDistance;
  /** The range in force: the brain's session range, else the saved one, clamped to
   *  what this companion can reach. Absent (an old daemon): the saved setting decides. */
  range?: CompanionRange;
  /** What this companion can reach (`companionReach.ts`): a control offers only these. Absent (an old daemon): all. */
  reach?: CompanionReach;
}
/** The stage's distance level as the body last reported it: `level` null = between stops (or no body); `connected` false = no body. */
export interface CompanionDistance {
  level: DistanceLevel | null;
  connected: boolean;
}
/** The energy a renderer plays: the chosen one, else the profile's. */
export function resolveEnergy(energy: CompanionEnergy | null, profile: NakamaProfile | null): CompanionEnergy {
  return energy ?? (profile ? ENERGY_BY_PROFILE[profile] : ENERGY_UNDECIDED);
}
export function resolveRange(range: CompanionRange | null): CompanionRange {
  return range ?? RANGE_DEFAULT;
}
/** The frames per second a renderer draws at most: the chosen cap, else 60 (FRAME_CAP_UNCAPPED stays as it travels). */
export function resolveFrameCap(frameCap: CompanionFrameCap | null): CompanionFrameCap {
  return frameCap ?? DEFAULT_FRAME_CAP;
}
/** The idle rate a renderer is sent: the chosen one, else the profile's (IDLE_RATE_OFF stays as it travels). */
export function resolveIdleRate(idleRate: CompanionIdleRate | null, profile: NakamaProfile | null): CompanionIdleRate {
  return idleRate ?? (profile ? IDLE_RATE_BY_PROFILE[profile] : IDLE_RATE_OFF);
}

export type ModuleState = 'running' | 'stopped' | 'failed';
export interface ModuleStatus {
  id: string;
  label: string;
  profiles: NakamaProfile[];
  state: ModuleState;
  pending: boolean;
}

/** Onboarding's remembered state. Written only by SettingsStore (the seed, markOnboardingStarted,
 *  completeOnboarding). */
export interface OnboardingRecord {
  /** ISO time a fresh install's first run began: it stays owed until completed, even after the
   *  profile choice (an interrupted first run is not lost). */
  startedAt?: string;
  /** ISO time the first run finished (the latest one, when re-run from Settings). */
  completedAt?: string;
  /** ISO time a desktop user dismissed the Arrive card (onboarding.ts `arrivalOwed`); absent = never. */
  arrivedAt?: string;
}
export interface OnboardingState {
  needed: boolean;
  completedAt: string | null;
  /** The Arrive card to show now (desktop profile, first run just finished); null or absent = none. */
  arrival?: ArrivalState;
  /** The Brain right now, served on every read whatever the profile (the Arrive card and the tray read the same
   *  word, `../onboarding.ts` ARRIVAL_BRAIN). Absent on an older daemon, which a reader treats as unknown. */
  brain?: import("./onboarding.js").ArrivalBrain;
}

/**
 * The profile: how this install uses Nakama, which decides the module set it runs.
 * `streamer` = chat, Streamer.bot, alerts and the OBS overlay; `desktop` = a companion on the
 * desktop with no streaming machinery. Copy for people lives in the UI; this is data only.
 */
export const NAKAMA_PROFILES = ['streamer', 'desktop'] as const;
export type NakamaProfile = (typeof NAKAMA_PROFILES)[number];

/**
 * THE THREE FACTS: how this install is used, as three plain facts instead of one
 * profile. Everything that decides "is this a streamer, are they live, where is the companion drawn" reads these.
 * `profile` stays on disk, derived from them (`streamingNow ? 'streamer' : 'desktop'`, null while the first run is owed),
 * so every reader of `profile` keeps meaning "is the companion at a stream or a desk right now".
 *
 * THE FIRST RUN'S RULE (amendment 2; the first run builds on it): finishing the first run
 * writes `streamingNow: false` whatever was answered. A yes to "are you a streamer" PLUS a completed Streamer.bot and
 * OBS setup writes `streamerSetUp: true`; a yes with that setup skipped or failed leaves it false, and the Streamer tab
 * offers "Set up streamer mode". The first run never turns streaming on: going live is the user's own switch.
 */
export const STREAM_DRAW_IN = ['obs-scene', 'desktop'] as const;
/** Where the companion is drawn while streaming: in the OBS scene (the overlay source) or on the desktop. */
type StreamDrawIn = (typeof STREAM_DRAW_IN)[number];

export interface StreamFacts {
  /** The streamer setup has been done: streamer things belong to this install (shown, even when not running). */
  streamerSetUp: boolean;
  /** Streaming now: the Streamer.bot and OBS connections and the chat helper run. Only true when `streamerSetUp`. */
  streamingNow: boolean;
  /** Where the companion is drawn while streaming. Never both: see `companionDrawnAt` in `./modules.ts`. */
  streamDrawIn: StreamDrawIn;
}

/** A fresh install's facts: not a streamer, not streaming, and the OBS scene for the day it becomes one. */
export const DEFAULT_STREAM_FACTS: Readonly<StreamFacts> = Object.freeze({ streamerSetUp: false, streamingNow: false, streamDrawIn: 'obs-scene' });
/** What an install that had the streamer profile (or no `profile` key at all, a file older than profiles) reads as:
 *  set up and streaming as before, drawn in the OBS scene. */
export const LEGACY_STREAMER_FACTS: Readonly<StreamFacts> = Object.freeze({ streamerSetUp: true, streamingNow: true, streamDrawIn: 'obs-scene' });

/** The longest name the companion calls the user, in characters. */
export const USER_NAME_MAX_CHARS = 40;

export function isStreamDrawIn(value: unknown): value is StreamDrawIn {
  return typeof value === 'string' && (STREAM_DRAW_IN as readonly string[]).includes(value);
}

/** The profile the facts mean, for every reader of `profile`: null stays null (the first run is owed). */
export function profileOfFacts(facts: Pick<StreamFacts, 'streamingNow'>, firstRunOwed: boolean): NakamaProfile | null {
  if (firstRunOwed) return null;
  return facts.streamingNow ? 'streamer' : 'desktop';
}

export interface ProfileSnapshot {
  /** null = a fresh install that onboarding has not asked yet. */
  profile: NakamaProfile | null;
  profiles: readonly NakamaProfile[];
  modules: ModuleStatus[];
  /** The three facts. Optional on the wire: an older daemon omits them, and a reader falls back to `profile`. */
  facts?: StreamFacts;
}

/** none: nothing saved. set: saved and readable. unreadable: saved but will not decode (type it again). env: from NAKAMA_STREAMERBOT_PASSWORD. */
export type StreamerBotPasswordState = 'none' | 'set' | 'unreadable' | 'env';
/** An unfinished move out of settings.json: not-moved (still only there) or two-copies (there and in the key store, until next start). */
export type StreamerBotPasswordNotice = 'not-moved' | 'two-copies';

export type PublicSettings = Omit<NakamaSettings, 'streamerBot'> & {
  streamerBot: NakamaSettings['streamerBot'] & {
    /** A readable saved password, or one from the environment. Never the value. */
    passwordSet: boolean;
    /** Optional on the wire: an older daemon omits it. */
    authState?: StreamerBotPasswordState;
    /** Present only while a move out of settings.json is unfinished. */
    authNotice?: StreamerBotPasswordNotice;
  };
};
export type StreamerBotSettingsPatch = Partial<NakamaSettings['streamerBot']> & {
  /** A new password, saved to the daemon's key store. Omitted or empty keeps the saved one. */
  password?: string;
  /** Explicit removal; omission or an empty password input preserves the secret. */
  clearPassword?: boolean;
};

/**
 * Runtime-patchable subset of settings. `dataDir` / `host` / `port` are
 * intentionally excluded — changing those needs a full daemon restart, so the
 * UI shows them read-only rather than letting a live PATCH put the running
 * server out of sync with where it's actually bound.
 */
export interface SettingsPatch {
  chatOverlay?: Partial<ChatOverlaySettings>;
  chatWindow?: Partial<ChatWindowSettings>;
  streamerBot?: StreamerBotSettingsPatch;
  defaultCooldowns?: Partial<NakamaSettings['defaultCooldowns']>;
  /** The one-time reset marker `fillerAcksResetAt` is internal: not patchable, and stripped here at runtime too. */
  conversation?: Partial<Omit<NakamaSettings['conversation'], 'fillerAcksResetAt'>>;
  // No `security`: its one patchable key, `chatCliSafeMode`, is locked on (ruling 3), and the layer's
  // channels are `setSecurity`'s alone. A patch that still carries `security` is ignored, never an error.
  theme?: NakamaSettings['theme'];
  anonymizeViewers?: boolean;
  /** The five first-screen settings; validated (400) and clamped. */
  companion?: CompanionPreferencesPatch;
  /** The mic and speaker choices; an absent side is kept, a null side goes back to the system default. */
  audio?: AudioSettings;
  /** The data CLI's two timers (minutes, 0 = off); an absent side is kept, and every value is clamped on read. */
  dataCli?: Partial<DataCliTimers>;
}

/**
 * THE WAKE SETTINGS (design "Nakama wake word — design" §E). The wake gate
 * (`ui/src/voice/wakeGate.ts`) stays pure and never reads settings: the page's `wakeConfig.ts` resolves the active
 * persona's name and its heard-as names into the gate's plain `{ names }`. Since wake by name (D6) the gate has no
 * wake words and no general names: `words` and `general` below are RETIRED. Old settings carrying them still load
 * (and still validate, so a stored file never turns into a 400); nothing reads them (pinned by
 * `daemon/src/brain/wakeContract.test.ts`).
 */
/** RETIRED (wake by name, D6). the four, kept only to describe old settings. */
export const WAKE_WORDS_DEFAULT = ['hey', 'yo', 'wake up', 'listen'] as const;
/** RETIRED (wake by name, D6): "agent" and "bot" no longer wake; kept only so old settings validate. */
export const GENERAL_WAKE_NAMES = ['agent', 'bot'] as const;
export type GeneralWakeName = (typeof GENERAL_WAKE_NAMES)[number];
/** One word, as the wake gate counts it: letters or digits, with inner apostrophes ("don't"). Global, so read it
 *  only with `matchAll` or `match` (never `test`/`exec`, which keep `lastIndex`). The daemon's settings check uses it
 *  too (security W8), so a stored wake word and the gate agree on what a word is. */
export const WAKE_WORD_PATTERN = /[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*/gu;
/** The most wake words, the most words in one, and the most "heard as" spellings per persona. */
export const WAKE_LIMITS = { words: 12, wordsPerPhrase: 3, heardAsPerPersona: 12 } as const;
/**
 * An unset wake switch: the profile decides, and a toggle overrides it. Off on every profile and on an undecided
 * install: a new companion answers without being named until the user turns the switch on. A saved choice is kept.
 */
const WAKE_ON_BY_PROFILE: Readonly<Record<NakamaProfile, boolean>> = { streamer: false, desktop: false };
/** Wake mode as the page and the switches read it: the stored choice, else the profile's. Only a boolean is a choice. */
export function resolveWakeOn(wake: Pick<WakeSettings, 'on'> | undefined, profile: NakamaProfile | null | undefined): boolean {
  return typeof wake?.on === 'boolean' ? wake.on : profile ? WAKE_ON_BY_PROFILE[profile] : false;
}
/**
 * An unset "Save everything heard": the profile decides. At a desk only what is said to
 * the companion is saved; a stream (and an undecided install) keeps everything heard, as before.
 */
const SAVE_HEARD_BY_PROFILE: Readonly<Record<NakamaProfile, boolean>> = { streamer: true, desktop: false };
/** Whether lines heard but not said to the companion are saved: the stored choice, else the profile's. */
export function resolveSaveHeard(saveHeard: unknown, profile: NakamaProfile | null | undefined): boolean {
  return typeof saveHeard === 'boolean' ? saveHeard : profile ? SAVE_HEARD_BY_PROFILE[profile] : true;
}
export interface WakeSettings {
  /** Absent = the profile decides (`resolveWakeOn`: off on every profile until the user turns it on). The chat window's mic row, the
   *  Streamer section and Settings → Mic and speakers write it. */
  on?: boolean;
  /** RETIRED (wake by name, D6): loaded and validated, never read. Lowercase, trimmed, 1 to `wordsPerPhrase` words each. */
  words?: string[];
  /** RETIRED (wake by name, D6): loaded and validated, never read. */
  general?: Partial<Record<GeneralWakeName, boolean>>;
  /** Extra names of each persona, by persona id (the name itself is the persona's `displayName`). An EXACT entry wakes
   *  at any length ("Toddy" wakes Tovar); the first-letter guard binds near matches only. Typed by the streamer only; never filled automatically (ruling 7). At most `heardAsPerPersona` per persona. */
  heardAs?: Record<string, string[]>;
}
/** A chosen device, stored by id AND label: Chromium's ids are per origin, so a saved device is found by id, then by label. */
export interface AudioDeviceChoice { id: string; label: string }
export interface AudioSettings {
  /** Absent or null = the system default. */
  input?: AudioDeviceChoice | null;
  output?: AudioDeviceChoice | null;
}

/**
 * The streamer setup after the hatch (streamer profile only): where the companion stands, adding the
 * overlay to OBS, connecting chat. It is due once, when a streamer finishes the first run; every step
 * is skippable, and a skipped one stays left for the Streamer tab's "Finish setting up". The record
 * also keeps the overlay link's stage and the stream size, and the studio's environment per world (the stage
 * shadow switched off). Written only by SettingsStore
 * (completeOnboarding, saveStreamerSetup).
 */
export const STREAMER_SETUP_STEPS = ['stage', 'obs', 'chat'] as const;
export type StreamerSetupStep = (typeof STREAMER_SETUP_STEPS)[number];
/** The Browser Source sizes offered, as OBS writes them (width × height), and Full screen: the main screen's own
 *  size, read by the panel (the source spans the whole canvas, so the companion gets the whole screen). */
export const OVERLAY_SIZES = ['1280x720', '1920x1080', '2560x1440', 'full'] as const;
export type OverlaySize = (typeof OVERLAY_SIZES)[number];
/** The face-cam frame's smallest side, canvas pixels. */
export const MIN_FACECAM_PX = 40;
/** A rectangle on the streamer's OBS canvas, whole canvas pixels, origin top-left, +y down. */
export interface FacecamRectPx { x: number; y: number; w: number; h: number }
/** The canvas a rectangle was drawn on (the stage size), pixels. */
export interface CanvasSizePx { w: number; h: number }
/**
 * The OBS environment (the Companion Studio's OBS choice, 2026-11-16): the world it
 * is, and the worlds the studio still offers. Every other floor world was trimmed from its choices, and a saved one loads
 * as the OBS environment (settings/streamerSetup.ts).
 */
export const OBS_ENVIRONMENT_WORLD = 'obs_stage_facecam';
export const STUDIO_WORLDS = [OBS_ENVIRONMENT_WORLD, 'obs_stage_stone'] as const;
export const TRIMMED_FLOOR_WORLDS = ['obs_stage', 'obs_stage_cloud', 'obs_stage_grass', 'obs_stage_snow', 'obs_stage_wood', 'obs_stage_autumn'] as const;
/** A streamer's mark on one OBS source: an obstacle the companion goes around, or a perch it may sit on. */
export const SOURCE_MARKS = ['obstacle', 'perch'] as const;
export type SourceMark = (typeof SOURCE_MARKS)[number];
/** The marks per OBS scene, then per source name. Both names are outside text: data keys only, never a path, a command
 *  or a prompt line. */
export type SourceMarks = Record<string, Record<string, SourceMark>>;
/** The most marks one scene keeps (OBS lists at most MAX_SCENE_SOURCES sources). */
export const MAX_MARKS_PER_SCENE = 500;
/** The most scenes that keep marks. */
export const MAX_MARKED_SCENES = 1000;
/**
 * The stage hand-off (frozen; slice B delivers it, the engine reads it): the LIVE scene's visible sources
 * that carry a mark, rect in OBS canvas pixels. `marked` is empty when OBS is unreachable or nothing is marked; then
 * `scene` is the live scene or '', and `canvas` may be { w: 0, h: 0 }.
 */
export interface StageMarkedSources {
  scene: string;
  canvas: { w: number; h: number };
  marked: Array<{ name: string; mark: SourceMark; rect: ObsSceneSource['rect'] }>;
}
export interface StreamerSetupRecord {
  /** Show the setup (after the first run) until the user leaves it. */
  due: boolean;
  /** The steps finished (a skipped step is not here). */
  done: StreamerSetupStep[];
  /** The overlay link's `world=` (an OBS stage); null = the plain stage. */
  overlayWorld: string | null;
  /** The Browser Source size chosen; null = suggested from the monitor. */
  overlaySize: OverlaySize | null;
  /** The worlds (folder names) whose stage shadow the streamer switched off (the studio's environment strip); every
   *  other world keeps it. Each once, sorted. */
  shadowOff: string[];
  /** The streamer's face-cam frame on their OBS canvas (the stage size), whole pixels; null = the world's default box,
   *  scaled to the canvas. Read by the face-cam world's adjustable box and its perch (the engine's setFacecamRect). */
  facecamRect: FacecamRectPx | null;
  /** The streamer's marks on OBS sources, per scene then per source name. A stale one (a source renamed or gone) is kept
   *  and harmless. Absent on an older record: no marks. */
  sourceMarks?: SourceMarks;
}
export interface StreamerSetupPatch {
  /** Only ever ends the setup: it is made due by the first run alone. */
  due?: false;
  finished?: StreamerSetupStep;
  overlayWorld?: string | null;
  overlaySize?: OverlaySize | null;
  /** The whole list, replaced (the studio sends it with one world switched). */
  shadowOff?: string[];
  /** The face-cam frame, any precision (rounded to whole pixels here), or null for the world's default. */
  facecamRect?: FacecamRectPx | null;
  /** The canvas a non-null `facecamRect` was drawn on: it must lie inside it. Not stored. */
  canvasPx?: CanvasSizePx;
  /** One source's mark (`mark` null clears it); every other mark stays. */
  sourceMark?: { scene: string; source: string; mark: SourceMark | null };
}

export interface NakamaSettings {
  /** Absent on older installs means Here. Only the voice output route writes this choice. */
  voiceOutput?: VoiceOutput;
  /** Module admission, separate from each persona's read-aloud eligibility. Off stays off after restart. */
  voiceMode?: VoiceMode;
  obsScenes?: ObsSceneMapping;
  /** The energy a scene sets when OBS switches to it; a scene that is absent sets none. */
  obsSceneEnergies?: ObsSceneEnergies;
  /** Per CLI command: written only when that CLI answered a check (cli/functionCheck), with the
   *  version it had then. Having an entry is the proof; the version is never compared. Never seeded. */
  cliProofs?: Record<string, string>;
  /** The AI CLI, model and effort persona sessions run on (Settings → Companion brain).
   *  Absent = each persona's own CLI command. Written only by SettingsStore.chooseCompanionCli. */
  companionCli?: CompanionCliChoice;
  /** The install of a CLI the user chose over the first one on their PATH, by CLI id. Absent =
   *  PATH order. Written only by SettingsStore.chooseCliInstall. */
  cliInstalls?: Partial<Record<CompanionCliChoice['cli'], string>>;
  /** How this install uses Nakama, which decides the modules it runs (settings/profileModules.ts).
   *  null = a fresh install onboarding has not asked yet; a file without the key reads as streamer.
   *  Written only by SettingsStore.chooseProfile (through ProfileService). */
  profile?: NakamaProfile | null;
  /** The three facts (`StreamFacts`). Absent on disk = migrated from `profile` on read (settings/facts.ts) and written at
   *  the next save. Written only by SettingsStore.setStreamFacts and chooseProfile, which keep `profile` in step. */
  streamerSetUp?: boolean;
  streamingNow?: boolean;
  streamDrawIn?: StreamDrawIn;
  /** What the companion calls the user: trimmed, at most USER_NAME_MAX_CHARS. Written only by SettingsStore.setUserName.
   *  null or absent is LEGAL and means no name (amendment 3): a persona's brief then uses ONE neutral wording,
   *  chosen in one place (the daemon writes it), and never "the streamer" for an install with `streamerSetUp: false`. */
  userName?: string | null;
  /** The default persona's id; null or absent = the first persona created (settings/facts.ts `resolveDefaultPersona`).
   *  Written only by SettingsStore.setDefaultPersona. */
  defaultPersona?: string | null;
  /** The first run's completion (settings/onboarding.ts); absent = never completed. */
  onboarding?: OnboardingRecord;
  /** OBS's WebSocket port for the read-only overlay check (obs/obsSetup.ts); the password is in the secure key store. */
  obs?: { port: number };
  /** The streamer setup after the hatch (settings/streamerSetup.ts); absent = never offered. */
  streamerSetup?: StreamerSetupRecord;
  /** The five first-screen settings (settings/companionPrefs.ts); normalised on load and construction. */
  companion?: CompanionPreferences;
  /** Where the companion's second brain lives (the Nakama Knowledge Root contract). Absent = never set. */
  knowledge?: KnowledgeSetting;
  /** The memory store: whether what is said is saved, and where its file is kept (record/location.ts). Absent = saved, in the chosen folder. */
  memory?: MemorySetting;
  /** Optional on older settings files; normalised on load and store construction. */
  chatOverlay?: ChatOverlaySettings;
  /** The desk window's own block, separate from the OBS source's; normalised on load and store construction. */
  chatWindow?: ChatWindowSettings;
  /** The mic and the speakers this window uses (the "Mic and speakers" panel). Absent = the system defaults. */
  audio?: AudioSettings;
  /** The data CLI's two timers (Settings → General → Brain). Absent = the defaults; read only through `readDataCliTimers`. */
  dataCli?: Partial<DataCliTimers>;
  /** Root directory for personas, viewers, sessions, etc. Default: `~/.nakama`. */
  dataDir: string;
  /** HTTP/WS server bind host. v1 = 127.0.0.1 only. */
  host: string;
  /** HTTP/WS server bind port. Default 3737. */
  port: number;
  /** Panel origin port for local control access; omitted uses the default panel port. Restart required. */
  panelPort?: number;
  /** Streamer.bot WebSocket URL. */
  streamerBot: {
    /** Send chat only through a separate bot; false keeps replies voice-only. */
    sendAsBot?: boolean;
    /** Full WS URL incl. trailing slash. Default `ws://127.0.0.1:8080/`. */
    url: string;
    /* The WS auth password is NOT a setting: it lives in the daemon's key store (daemon settings/sbPassword.ts), never
       in settings.json. A patch carries a new one (`StreamerBotSettingsPatch.password`); a read only says whether one is set. */
    reconnectIntervalMs: number;
    /**
     * Bot-account usernames Nakama posts replies as. Chat from these users
     * is ignored so the bot never replies to its own messages. Nakama also
     * AUTO-LEARNS these from reply echoes, so this is usually optional —
     * set it only to suppress echoes from the very first reply.
     */
    botUsernames: string[];
  };
  /** Default cooldowns applied to newly-created personas. */
  defaultCooldowns: {
    perPersonaSeconds: number;
    perChatterSeconds: number;
    globalCapPerHour: number;
  };
  /** Spoken conversation with the co-host (Studio mic → conversation CLI → TTS). */
  conversation: {
    /** Mic silence (ms) before the captured speech is sent as a conversation turn.
     *  UI range 500–5000 — short = snappy interruptions, long = room to think aloud. */
    silenceMs: number;
    /** Speak a tiny "Hmm, let me think…" ack when a reply is SLOW (>~1.2s). OFF by default since 2026-11-16
     *  ("Thinking out loud" in Settings); only a stored `true` turns it on. Fast replies skip it either way. */
    fillerAcks: boolean;
    /** When the one-time reset of the old default-on ran (ISO time). Once set, a stored `true` is a choice and kept. */
    fillerAcksResetAt?: string;
    /** When the one-time move of the old 3000 ms silence default to 1500 ran (ISO time, 2026-11-22). Once set, a stored
     *  3000 is a choice and kept. */
    silenceMigratedAt?: string;
    /** Wake mode: the companion hears the streamer only when called by name (design "Nakama wake word — design"). `on` absent = the profile decides (`resolveWakeOn`). A patch's `wake` replaces the whole object. */
    wake?: WakeSettings;
    /** "Save everything heard": true saves every line the mic heard while Nakama and the
     *  mic are on, said to the companion or not; false saves only what was said to it. Absent = the profile decides
     *  (`resolveSaveHeard`: off at a desk, on on a stream). Separate from `memory.save`, which still stops all saving. */
    saveHeard?: boolean;
    /**
     * How a connected agent speaks through the companion. Absent = three beats (`readAgentUpdates`).
     * Written by Settings → Voice → Agent updates.
     */
    agentUpdates?: AgentUpdates;
  };
  /** Chat-safety guardrails (s-chat-guardrails). */
  security: {
    /** Always true (ruling 3 on the brain topology): the helper CLIs (Chat, Data Scientist) are spawned
     *  with ALL tools denied, so untrusted chat input can never make a CLI touch the machine. It is no longer a
     *  choice: a stored or patched `false` is read as true (settings/helperLock.ts). Kept as a boolean field so
     *  the readers that pass it on (the canary, the launchers' `safeMode`) stay as they are. */
    chatCliSafeMode: boolean;
    /** The security layer's four channels, stored beside `chatCliSafeMode`. Typed `unknown` on purpose: they
     *  are read ONLY through `readSecurityLayerConfig` (`SettingsStore.securityLayer()`), which fails closed per key,
     *  and written only by `SettingsStore.setSecurity`. */
    chat?: unknown;
    command?: unknown;
    alert?: unknown;
    mic?: unknown;
  };
  /** v2 — anonymise viewer IDs on disk. Not wired in v1. */
  anonymizeViewers: boolean;
  /** UI theme preference. Resolved at runtime by the frontend. */
  theme: 'dark' | 'light' | 'auto';
}
/** The memory store's two choices. Written only by SettingsStore.setMemory (the record routes). */
export interface MemorySetting {
  /** False stops the saving of what is said (chat, mic, replies, events). Hide marks are kept either way. */
  save: boolean;
  /** True once the streamer moved the file to Nakama's private folder (the data folder's own knowledge folder). */
  private?: boolean;
}
/** The knowledge root setting (knowledge/root.ts validates it, knowledge/open.ts resolves it each session). */
export interface KnowledgeSetting {
  /** The folder the streamer chose (`~` allowed); null = the default, `<Documents>/Nakama`, resolved at runtime and never stored. */
  root: string | null;
  /** When the one-time copy of the app-private knowledge into the root ran (ISO); absent = not yet. */
  migratedAt?: string;
}

/**
 * THE DATA CLI'S TWO TIMERS (phase B): how often it writes the session digest, and how
 * often it runs the pass that sorts what was said into the notes. Minutes; 0 is off. Both share the data CLI's hourly
 * budget with the user's own questions (`DATA_BUDGET`, daemon agents/roles.ts), so each has a floor: at both floors the
 * timers spend (60 ÷ floor) + (60 ÷ floor) calls an hour and leave `DATA_CLI_RESERVE_PER_HOUR` for the user, within the
 * budget (pinned by daemon secondBrain/timerBudget.test.ts).
 */
export interface DataCliTimers {
  digestEveryMin: number;
  passEveryMin: number;
}
export const DATA_CLI_TIMER_LIMITS = {
  digestEveryMin: { floor: 10, default: 10, max: 60 },
  passEveryMin: { floor: 10, default: 10, max: 60 },
} as const satisfies Record<keyof DataCliTimers, { floor: number; default: number; max: number }>;
/** The data CLI's calls an hour kept for the user's own questions and jobs at both floors. */
export const DATA_CLI_RESERVE_PER_HOUR = 3;
/** The choices Settings offers, in minutes; 0 is off. None is under a floor. */
export const DATA_CLI_TIMER_CHOICES = [0, 10, 15, 20, 30, 60] as const;

function timerMinutes(raw: unknown, limits: { floor: number; default: number; max: number }): number {
  if (raw === 0) return 0; // off
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw < 0) return limits.default;
  return Math.min(limits.max, Math.max(limits.floor, Math.round(raw)));
}

/** The two timers as they run: absent or unreadable is the default, 0 is off, anything else is clamped to its floor and
 *  its most. Every reader goes through here, so a hand-edited file can never set a timer under its floor. */
export function readDataCliTimers(raw: unknown): DataCliTimers {
  const v = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  return {
    digestEveryMin: timerMinutes(v.digestEveryMin, DATA_CLI_TIMER_LIMITS.digestEveryMin),
    passEveryMin: timerMinutes(v.passEveryMin, DATA_CLI_TIMER_LIMITS.passEveryMin),
  };
}
