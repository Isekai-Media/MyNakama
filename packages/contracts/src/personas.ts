/**
 * A persona: its saved configuration, its lifecycle and its warm-up.
 */
import { type AvatarConfig, defaultAvatarConfig } from './avatar.js';
import type { ConversationAgentConfig } from './cli.js';

/** Runtime selection: the on persona wins even when an old avatar module is retained. */
export function activePersona(modules: readonly { state: string; persona: PersonaConfig }[]): PersonaConfig | undefined {
  return (modules.find((m) => m.state === 'running' || m.state === 'spawning')
    ?? modules.find((m) => m.persona.avatar?.enabled)
    ?? modules[0])?.persona;
}

/** The reply markers every persona starts with, and the ones a role's notes file falls back to when its caller names none
 *  (daemon `cli/providers/roleNotes`). The persona page hides them; a persona's config may still carry its own. */
export const DEFAULT_RESPONSE_FORMAT: Readonly<ResponseFormat> = Object.freeze({
  openMarker: '🎤 Reply:',
  closeMarker: '🎤 End',
  skipMarker: '🎤 Skip',
});

/**
 * THE seeding rule for a persona's chat mentions, one place for the daemon and the UI, so a renamed
 * companion answers to its new name in chat. Two forms are seeded today: the contract's `['@x', 'x']` from the
 * id (`defaultPersonaConfig`), and the wizard's `['@x']` from the name typed (ui `defaultMentions`). No name, none.
 */
type MentionSeedForm = 'at-and-plain' | 'at';
export function seededMentions(name: string | undefined | null, form: MentionSeedForm): string[] {
  const n = (name ?? '').trim();
  if (!n) return [];
  return form === 'at' ? [`@${n}`] : [`@${n}`, n];
}

/** The name a persona is shown and addressed by: its display name, else its name, else its id. */
function shownPersonaName(persona: { id: string; name?: string; displayName?: string }): string {
  return persona.displayName || persona.name || persona.id;
}

type Mentioned = { id: string; name?: string; displayName?: string; filters: { respondToMentions: readonly string[] } };
const sameList = (a: readonly string[], b: readonly string[]) => {
  const norm = (l: readonly string[]) => l.map((m) => m.toLowerCase()).sort().join('\n');
  return a.length === b.length && norm(a) === norm(b);
};

/**
 * The mentions a rename moves, or null when they stay. `before` is the STORED persona, `after` the saved one.
 * Moved only when the shown name changed, `after` still carries the stored list (a list changed in the same save is
 * the user's and wins), and that list is exactly what one of the old names (id, name, display name) seeded, in either
 * form, read as the chat filter reads it (any case, any order). Moved into the same form, built from the new shown name.
 * Anything else (a typed list, a half seeded and half typed list, an empty one) is left whole.
 */
export function mentionsAfterRename(before: Mentioned, after: Mentioned): string[] | null {
  const oldShown = shownPersonaName(before);
  const newShown = (after.displayName || after.name || '').trim();
  if (!newShown || newShown.toLowerCase() === oldShown.toLowerCase()) return null;
  const stored = before.filters.respondToMentions;
  if (!sameList(stored, after.filters.respondToMentions)) return null;
  for (const form of ['at-and-plain', 'at'] as const) {
    for (const old of [before.id, before.name, before.displayName]) {
      const seed = seededMentions(old, form);
      if (seed.length && sameList(stored, seed)) return seededMentions(newShown, form);
    }
  }
  return null;
}

export interface PersonaDefaultDeps {
  /** Pulled from settings.defaultCooldowns at creation time. */
  cooldowns: PersonaCooldowns;
}
export function defaultPersonaConfig(
  id: string,
  name: string,
  deps: PersonaDefaultDeps,
): PersonaConfig {
  return {
    id,
    name,
    displayName: name,
    color: '#8b5cf6',
    enabled: false,
    cli: {
      command: 'claude',
      args: [],
      cwd: null,
      env: {},
    },
    claudeMdPath: './CLAUDE.md',
    responseFormat: { ...DEFAULT_RESPONSE_FORMAT },
    filters: {
      respondToMentions: seededMentions(id, 'at-and-plain'),
      respondToKeywords: [],
      respondToQuestions: false,
      ignorePrefixes: ['!'],
      ignoreSenders: ['StreamElements', 'Nightbot', 'Moobot'],
    },
    cooldowns: { ...deps.cooldowns },
    limits: { replyMaxChars: 400 },
    streamerBot: {
      replyActionName: `${name} Reply`,
      messageArgName: 'message',
      prependName: true,
    },
    memory: {
      personaMemoryEnabled: true,
      viewerMemoryEnabled: false,
    },
    commands: [],
    avatar: defaultAvatarConfig(),
    tts: { enabled: false },
    sprite: { enabled: false },
  };
}

export type LifecycleKind =
  | 'spawn_requested'
  | 'spawn_resolved'
  | 'spawn_started'
  | 'spawn_failed'
  | 'first_output'
  | 'stop_requested'
  | 'exited'
  | 'transcript_opened'
  | 'transcript_closed'
  | 'config_updated'
  | 'filter_skip'
  | 'filter_match'
  | 'chat_injected'
  | 'reply_drafted'
  | 'reply_skipped';
export interface LifecycleEntry {
  /** Millisecond epoch. */
  ts: number;
  kind: LifecycleKind;
  /** Human-readable summary; safe to render directly. */
  message: string;
  /** Optional structured detail (paths, pids, codes, args). */
  detail?: Record<string, unknown>;
}

export interface PersonaCli {
  /** Executable name or absolute path. e.g. "claude", "codex", "ollama". */
  command: string;
  /** CLI arguments. e.g. ["--model", "claude-sonnet-4.5"]. */
  args: string[];
  /** Working directory. null = `<dataDir>/personas/<id>/`. */
  cwd: string | null;
  /** Extra env vars merged with the daemon's env. */
  env: Record<string, string>;
}
export interface ResponseFormat {
  /** Marker that begins a reply block. Default "🎤 Reply:". */
  openMarker: string;
  /** Marker that ends a reply or skip block. Default "🎤 End". */
  closeMarker: string;
  /** Marker that signals "do not reply, here's why". Default "🎤 Skip". */
  skipMarker: string;
}
export interface PersonaFilters {
  /** Lowercased substrings; any match makes the persona consider replying. */
  respondToMentions: string[];
  /** Additional non-mention keywords that should trigger consideration. */
  respondToKeywords: string[];
  /** Treat any message ending with "?" as a candidate. */
  respondToQuestions: boolean;
  /** Skip messages starting with any of these (commands, etc.). */
  ignorePrefixes: string[];
  /** Skip messages from these usernames (other bots). */
  ignoreSenders: string[];
}
export interface PersonaCooldowns {
  perPersonaSeconds: number;
  perChatterSeconds: number;
  globalCapPerHour: number;
}
export interface PersonaLimits {
  replyMaxChars: number;
}
export interface PersonaStreamerBot {
  /** Name of the Streamer.bot action that sends the reply to chat. */
  replyActionName: string;
  /** Argument name carrying the message text into the SB action. */
  messageArgName: string;
  /**
   * Prepend `[displayName] ` to the reply text before sending. Default true
   * — designed for the common "one shared bot account, multiple personas"
   * setup so viewers can tell which persona is talking. Set false if your
   * SB action does its own formatting via the personaName arg.
   */
  prependName: boolean;
}
export interface PersonaMemory {
  personaMemoryEnabled: boolean;
  /** v2 flag — wiring lands later. */
  viewerMemoryEnabled: boolean;
}
export interface PersonaCommand {
  /** The trigger word incl. prefix, e.g. "!about". Matched case-insensitively
   *  against the start of a chat message. */
  trigger: string;
  enabled: boolean;
  /**
   * true  → the AI co-host reads `aiContext` and crafts a fresh reply in its
   *         own voice each time the command is used.
   * false → post `staticText` verbatim (e.g. a Discord link), no AI.
   */
  aiMode: boolean;
  /** Posted as-is when aiMode = false. */
  staticText: string;
  /** Context/instructions the AI bases its reply on when aiMode = true.
   *  e.g. "I love anime, gaming, and we're on a ranked grind…" */
  aiContext: string;
  /** Minimum seconds between uses of this command (any chatter). 0 = none. */
  cooldownSeconds: number;
}
export interface PersonaConfig {
  /** Explicit persona choice wins over the Settings default. */
  brain?: ConversationAgentConfig;
  /** Slug — stable across renames. Used as directory name. */
  id: string;
  /** Internal name. */
  name: string;
  /** Name shown in chat / UI. Defaults to `name`. */
  displayName: string;
  /** Hex colour used for UI accents + sprite. */
  color: string;
  /** When false, the persona's CLI is not spawned. */
  enabled: boolean;
  cli: PersonaCli;
  /** Path to the persona's CLAUDE.md. Relative paths resolve against `cwd`. */
  claudeMdPath: string;
  responseFormat: ResponseFormat;
  filters: PersonaFilters;
  cooldowns: PersonaCooldowns;
  limits: PersonaLimits;
  streamerBot: PersonaStreamerBot;
  memory: PersonaMemory;
  /** Chat commands this persona answers (e.g. !about). */
  commands: PersonaCommand[];
  /** The on-screen companion's stage (the "living stage"). See docs/engine/AVATAR_ARCHITECTURE.md. */
  avatar: AvatarConfig;
  /** Future. v1 ignores. */
  tts: { enabled: boolean };
  /** @deprecated superseded by `avatar`; kept until the avatar tier ships. */
  sprite: { enabled: boolean };
}
export type PersonaCreatePayload = Partial<Omit<PersonaConfig, 'id'>> & {
  /** Required for create. */
  name: string;
  /** Optional explicit id. Slug-derived from `name` if omitted. */
  id?: string;
};
export type PersonaUpdatePayload = Partial<Omit<PersonaConfig, 'id'>>;

/** `POST /api/personas/:id/thoughts`: idle thought cues written by the persona's data seat, a batch at a time. */
export const THOUGHT_BATCH_PATH = (id: string): string => `/api/personas/${encodeURIComponent(id)}/thoughts`;
/** The batch the editor asks for. */
export const THOUGHT_BATCH_DEFAULT = 50;
/** The most one ask may request. */
export const THOUGHT_BATCH_MAX = 100;
/** One cue's length, after it is cut. */
export const THOUGHT_MAX_CHARS = 240;
export interface ThoughtBatchRequest {
  count?: number;
}
/** The cues, queued for the user to keep, edit or clear; nothing is saved by the ask. */
export interface ThoughtBatchResponse {
  thoughts: string[];
}
/** Why no batch came back: the persona is not the one that is on, the seat's hourly budget is spent, or the seat
 *  gave no usable answer. */
export type ThoughtBatchRefusal = 'not_on' | 'budget' | 'no_answer';

type WarmupStatus = 'warming' | 'ready' | 'failed';
/** Published on the bus and sent to every panel. `idle` = the persona went Off: forget its line. */
export interface PersonaWarmupEvent {
  type: 'persona.warmup';
  personaId: string;
  status: WarmupStatus | 'idle';
  /** A plain line for the page: why it failed, or that the greeting was not heard. */
  detail?: string;
}
/** What a hello carries for a panel that connects mid-session. */
export interface PersonaWarmupState { personaId: string; status: WarmupStatus; detail?: string }

// ---------------------------------------------------------------------------------------------------------------------
// WHAT A PERSONA NEEDS TO WORK (Nakama ships no starter persona, so a new one is checked). The one definition: the daemon serves it at
// `PERSONA_READINESS_PATH` from the facts only it can read, and the persona page and the first run render its rows.
// No second copy anywhere. The reply markers are not a row: the daemon gives them to every seat itself.
// ---------------------------------------------------------------------------------------------------------------------

export const PERSONA_READINESS_PATH = (id: string): string => `/api/personas/${encodeURIComponent(id)}/readiness`;

/** One thing a persona needs. `missing` blocks it from working; `recommended` works without, on a default. */
export type PersonaReadinessState = 'ok' | 'missing' | 'recommended';
type PersonaReadinessRowId = 'name' | 'brain' | 'personality' | 'voice' | 'replyAction';
interface PersonaReadinessRow {
  id: PersonaReadinessRowId;
  state: PersonaReadinessState;
  label: string;
  /** One plain sentence: what is there, or what to do. */
  detail: string;
}
export interface PersonaReadiness {
  personaId: string;
  /** True when no row is missing. */
  ready: boolean;
  rows: PersonaReadinessRow[];
}

/** What the daemon reads to judge a persona, each from its own source. */
export interface PersonaReadinessFacts {
  /** The persona's notes say something of their own (Nakama's user block does not count). */
  personality: boolean;
  /** Why its brain cannot start (the start gate's own plain words), or null when it can. */
  brainRefusal: string | null;
  /** The voice stack is installed on this computer: only then is a voice a row. */
  voiceInstalled: boolean;
  /** This install is set up for streaming: only then is the chat reply action a row. */
  streamer: boolean;
}

/** The rows, in the order a user fixes them: name, brain, personality, then voice and the reply action when they apply. */
export function personaReadiness(
  persona: Pick<PersonaConfig, 'id' | 'name' | 'avatar' | 'streamerBot'>,
  facts: PersonaReadinessFacts,
): PersonaReadiness {
  const name = persona.name.trim();
  const rows: PersonaReadinessRow[] = [
    name ? { id: 'name', state: 'ok', label: 'Name', detail: `Called ${name}.` }
      : { id: 'name', state: 'missing', label: 'Name', detail: 'Give it a name.' },
    facts.brainRefusal ? { id: 'brain', state: 'missing', label: 'Brain', detail: facts.brainRefusal }
      : { id: 'brain', state: 'ok', label: 'Brain', detail: 'An AI app on this computer answers for it.' },
    facts.personality ? { id: 'personality', state: 'ok', label: 'Personality', detail: 'Its notes say who it is and how it talks.' }
      : { id: 'personality', state: 'missing', label: 'Personality', detail: 'Write a few lines about who it is and how it talks.' },
  ];
  if (facts.voiceInstalled) {
    rows.push(persona.avatar?.voice?.voiceId
      ? { id: 'voice', state: 'ok', label: 'Voice', detail: 'It speaks in the voice you picked.' }
      : { id: 'voice', state: 'recommended', label: 'Voice', detail: 'Pick a voice, or it speaks in the default one.' });
  }
  if (facts.streamer) {
    const action = persona.streamerBot.replyActionName.trim();
    rows.push(action
      ? { id: 'replyAction', state: 'ok', label: 'Chat replies', detail: `Streamer.bot posts its replies through the action "${action}".` }
      : { id: 'replyAction', state: 'missing', label: 'Chat replies', detail: 'Name the Streamer.bot action that posts its replies.' });
  }
  return { personaId: persona.id, ready: rows.every((row) => row.state !== 'missing'), rows };
}
