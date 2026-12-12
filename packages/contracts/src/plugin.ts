/**
 * THE PLUGIN DOOR, its contract (design "Nakama plugin door — architecture", revision 2, with
 * the six rulings). Another agent (the user's orchestrator) connects to the companion; the user accepts it in
 * Nakama's own window, at a level only the user sets.
 *
 * What this file fixes, for everything built on the door:
 * - THE SIX TOOLS a connected agent may call (`DOOR_TOOLS`), with fixed text and a strict argument list.
 * - THE GRANT and its LEVEL: `companion` (the default: move the body, set its mood, have it speak) or `full` (the
 *   agent's message counts as the streamer's voice to the Brain, and nothing wider).
 * - THE DECISION, pure, in code: `effectiveLevel` (what a grant is worth right now), `decideDoorCall` (a call at the
 *   door) and `decideAct` (one act of a plugin's turn). No prompt, brief or message is ever asked.
 * - THE DOOR'S ANSWERS: at companion only an answer holds a status word and never the Brain's text.
 *
 * THE RULES the decision keeps, whatever a message says:
 * 1. The level comes from the stored grant and the live connections ONLY. No function here takes a message's text, and
 *    no tool has a field that names a level, a scope or a source.
 * 2. It is read AGAIN at every act: the caller hands the grant as the store holds it at that moment, so a switch-off,
 *    a pause or a revoke in the middle of a turn refuses the rest of that turn.
 * 3. Everything fails closed: no grant, an unknown level, an unknown act, an unknown tool, a field the tool does not
 *    list, a connection state that is not a plain `false`: each is the lesser answer or a refusal.
 * 4. the ruling 1: while OBS or Streamer.bot is connected the install is ON STREAM. Every plugin line is filtered
 *    and full access is held at companion only; when both are gone it comes back by itself. The one way to keep it
 *    during a stream is that connection's own `fullWhileStreaming` switch.
 *
 * Shapes and pure rules only. Nothing here does I/O, starts a door or mounts a route.
 */
import { MOVE_NAME, type MoveSource } from './body.js';
import type { SeatSource } from './brain.js';
import { MODERATION_SEAT, SKILL_WORDS_MAX_CHARS, type SkillTarget } from './skillBook.js';

/** The plugin's name on the brain bus (`TURN_SOURCES`, `SEAT_SOURCES`), at the mouth (`SPOKEN_SOURCES`) and in the transcript. */
export const PLUGIN_SOURCE = 'plugin' satisfies SeatSource;
/** Who asked, at the body's one door, for a move a plugin's tool call named (`MOVE_SOURCES`). Stamped by the door's code path. */
export const PLUGIN_BODY_SOURCE = 'agent' satisfies MoveSource;
/**
 * The door's module id. It is NOT in `MODULE_IDS` yet: that list is pinned to what the daemon registers, so the id
 * joins it in the change that registers the module (the door core).
 */
export const PLUGIN_DOOR_MODULE = 'plugin-door';
/**
 * The fence a plugin's `tell` is read in by the Brain: its own tag, beside the helper fences and never one of them.
 * The daemon prints the accepted name and the level OUTSIDE the agent's text.
 */
export const PLUGIN_MESSAGE_TAG = 'plugin_message';

/** What a notice is, as the agent names it. `update` is replaceable; the other three are kept (`slotAfter`). */
export const NOTICE_KINDS = ['update', 'done', 'needs_you', 'problem'] as const;
export type NoticeKind = (typeof NOTICE_KINDS)[number];
/** What `companion_show` shows with the body and no words. */
export const SHOW_STATUSES = ['working', 'waiting', 'done', 'needs_you', 'problem'] as const;
export type ShowStatus = (typeof SHOW_STATUSES)[number];

/** The most characters of a word-for-word line, and of a message to the Brain. First values; they may be tuned later. */
export const PLUGIN_SAY_MAX_CHARS = 240;
export const PLUGIN_TELL_MAX_CHARS = 1_000;
/** The most characters kept of the name the user accepts, and of the client name an agent declares. */
export const PLUGIN_NAME_MAX_CHARS = 40;
/** The most accepted connections at once, the most requests that wait, and how long one waits, milliseconds. */
export const PLUGIN_GRANTS_MAX = 3;
export const PLUGIN_REQUESTS_MAX = 3;
export const PLUGIN_REQUEST_TTL_MS = 5 * 60 * 1000;
/** The pairing code the user compares: four digits. */
export const PAIRING_CODE = /^\d{4}$/;
/**
 * A `tell` buys a Brain turn, which spends the user's own CLI subscription, so it is capped: per connection a minute
 * and an hour, and across all connections a minute. Past any cap the door answers `over_budget` and the agent may
 * still `companion_say`. First values (R0).
 */
export const PLUGIN_TELL_BUDGET = { grantPerMinute: 3, grantPerHour: 30, allPerMinute: 4 } as const;

// ---------------------------------------------------------------------------------------------------------------------
// The grant and its level
// ---------------------------------------------------------------------------------------------------------------------

/** `companion` is first on purpose: it is the default, and what every unreadable level is read as. */
export const PLUGIN_LEVELS = ['companion', 'full'] as const;
export type PluginLevel = (typeof PLUGIN_LEVELS)[number];
/** What a grant is worth right now. `none`: no grant, or one that is paused or suspended. */
type EffectiveLevel = 'none' | PluginLevel;

export const PLUGIN_GRANT_ID = /^[A-Za-z0-9_-]{1,64}$/;
const TOKEN_HASH = /^[a-f0-9]{64}$/;

/**
 * One accepted connection, as the grants file keeps it. It never holds the token, only its SHA-256.
 * `level` and `fullWhileStreaming` are written by the panel-only route and by nothing else.
 */
export interface PluginGrant {
  id: string;
  /** The name the user accepted: the one the spoken frame and the row show. */
  name: string;
  /** What the agent called its own kind (`orchestrator`, `cli`): its claim, shown as one. */
  kind: string;
  tokenHash: string;
  grantedAt: number;
  lastSeenAt: number;
  /** The client name pinned at first use; null until then. The same token under another name is suspended. */
  declaredName: string | null;
  level: PluginLevel;
  /** The user's per-connection switch: keep full access while on stream. Off by default. */
  fullWhileStreaming: boolean;
  /** The user paused this connection: nothing of it runs. */
  paused: boolean;
  /** The user muted it: it may move and show, and may not say or tell. */
  muted: boolean;
  /** Changed since it was approved: waits for the user. */
  suspended: boolean;
}

const plain = (value: unknown, max: number): string | null =>
  typeof value === 'string' && value.trim().length > 0 && value.length <= max ? value : null;
const when = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : 0);

/**
 * A grant read back from the file, field by field; null when its id, name or token hash is not whole. Read closed: a
 * level that is not exactly `full` is `companion`, the stream switch is on only for `true`, and `paused` and
 * `suspended` are off only for `false`.
 */
export function readGrant(raw: unknown): PluginGrant | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const g = raw as Record<string, unknown>;
  const name = plain(g.name, PLUGIN_NAME_MAX_CHARS);
  if (typeof g.id !== 'string' || !PLUGIN_GRANT_ID.test(g.id) || !name) return null;
  if (typeof g.tokenHash !== 'string' || !TOKEN_HASH.test(g.tokenHash)) return null;
  return {
    id: g.id,
    name,
    kind: plain(g.kind, PLUGIN_NAME_MAX_CHARS) ?? 'agent',
    tokenHash: g.tokenHash,
    grantedAt: when(g.grantedAt),
    lastSeenAt: when(g.lastSeenAt),
    declaredName: plain(g.declaredName, PLUGIN_NAME_MAX_CHARS),
    level: g.level === 'full' ? 'full' : 'companion',
    fullWhileStreaming: g.fullWhileStreaming === true,
    paused: g.paused !== false,
    muted: g.muted !== false,
    suspended: g.suspended !== false,
  };
}

/**
 * A grant as it stands when Nakama starts: full access falls back to companion only (ruling 3 as the design keeps it
 * until answered: it lasts until switched off, and is never on by accident after a restart).
 */
export function grantAtStart(grant: PluginGrant): PluginGrant {
  return { ...grant, level: 'companion' };
}

/**
 * What the door knows when it decides. Every value is the daemon's own reading at that moment; none is read out of a
 * request.
 */
export interface DoorState {
  /** OBS is connected, and Streamer.bot is: either alone means on stream. */
  obsConnected: boolean;
  streamerBotConnected: boolean;
  /** The tray's "Pause all agents". */
  pausedAll: boolean;
  /** Tells already taken: by this grant in the last minute and hour, and by all grants in the last minute. */
  tells: { grantMinute: number; grantHour: number; allMinute: number };
}

/** On stream (ruling 1): OBS or Streamer.bot is connected. Anything but a plain `false` for both counts as on stream. */
export function isStreaming(state: Pick<DoorState, 'obsConnected' | 'streamerBotConnected'>): boolean {
  return !(state && state.obsConnected === false && state.streamerBotConnected === false);
}

/**
 * What a grant is worth right now. The ONE reader of a level: every decision below goes through it, and it takes the
 * stored grant and the daemon's own state and nothing else.
 */
export function effectiveLevel(grant: PluginGrant | null | undefined, state: DoorState): EffectiveLevel {
  if (!grant || !state) return 'none';
  if (grant.paused !== false || grant.suspended !== false || state.pausedAll !== false) return 'none';
  if (grant.level !== 'full') return 'companion';
  if (isStreaming(state) && grant.fullWhileStreaming !== true) return 'companion';
  return 'full';
}

// ---------------------------------------------------------------------------------------------------------------------
// One act of a plugin's turn
// ---------------------------------------------------------------------------------------------------------------------

/**
 * Everything a turn that a plugin began could try, as the daemon classes it before it runs:
 * - `speak`: the Brain's reply, or a word-for-word line, goes to the mouth.
 * - `move`, `mood`: a skill row whose target is the body.
 * - `own-lines`: the agent reads back its own lines and their status (`ownLine`).
 * - `seat`: any row that calls a seat: a helper ask, a note written or read, a notes job, a scene switch, the range.
 * - `note`: a write, change or delete in the notes by any road (a change of an existing note still waits for the yes).
 * - `file-tool`: a Claude Brain's own Read, Write, Edit, Glob or Grep on that turn.
 * - `reply-text`: the Brain's reply text rides the door's answer.
 * - `transcript`: a read of the session transcript beyond the agent's own lines.
 * - `yes`: settling a held change. Only a minted mic sentence does that.
 * - `moderation`: hiding or showing a viewer, a ban.
 * - `settings`: settings, the profile, a persona, the grants store, any level, pairing, a panel-only route.
 */
export const PLUGIN_ACTS = ['speak', 'move', 'mood', 'own-lines', 'seat', 'note', 'file-tool', 'reply-text', 'transcript', 'yes', 'moderation', 'settings'] as const;
export type PluginAct = (typeof PLUGIN_ACTS)[number];

/** The least level an act needs. `never`: no level opens it. The whole table; an act not in it is refused. */
export const ACT_NEEDS: Readonly<Record<PluginAct, PluginLevel | 'never'>> = Object.freeze({
  speak: 'companion',
  move: 'companion',
  mood: 'companion',
  'own-lines': 'companion',
  seat: 'full',
  note: 'full',
  'file-tool': 'full',
  'reply-text': 'full',
  transcript: 'full',
  yes: 'never',
  moderation: 'never',
  settings: 'never',
});

type ActRefusal = 'no_grant' | 'needs_full' | 'never' | 'unknown_act';
/** `filtered`: on stream, so a line this act speaks passes the stream filter first. */
type ActDecision = { ok: true; level: PluginLevel; filtered: boolean } | { ok: false; why: ActRefusal };

/**
 * May this grant do this act, right now? Called at EVERY act of a plugin's turn with the grant as the store holds it
 * at that moment, never with a level kept from when the turn was queued.
 */
export function decideAct(grant: PluginGrant | null | undefined, act: PluginAct, state: DoorState): ActDecision {
  if (typeof act !== 'string' || !Object.hasOwn(ACT_NEEDS, act)) return { ok: false, why: 'unknown_act' };
  const level = effectiveLevel(grant, state);
  if (level === 'none') return { ok: false, why: 'no_grant' };
  const needs = ACT_NEEDS[act];
  if (needs === 'never') return { ok: false, why: 'never' };
  if (needs === 'full' && level !== 'full') return { ok: false, why: 'needs_full' };
  return { ok: true, level, filtered: isStreaming(state) };
}

/**
 * The act a skill row is, by what its target IS (a structural class, never a list of row names): a future row that
 * moves the body opens at companion only by itself, and a future row that calls a seat never does. Null: the row asks
 * for nothing (`auto`, `later`). A target this function cannot read is a `seat`, the closed side. A run of steps is a
 * `move`; a seat step inside a run is classed by its own target.
 */
export function actOfSkillTarget(target: SkillTarget): PluginAct | null {
  if (typeof target !== 'object' || target === null) return 'seat';
  if ('auto' in target || 'later' in target) return null;
  if ('move' in target) return target.move === 'energy' ? 'mood' : target.move === 'action' || target.move === 'place' ? 'move' : 'seat';
  if ('steps' in target) return 'move';
  if ('seat' in target && target.seat === MODERATION_SEAT) return 'moderation';
  return 'seat';
}

// ---------------------------------------------------------------------------------------------------------------------
// The six tools
// ---------------------------------------------------------------------------------------------------------------------

export const DOOR_TOOL_NAMES = ['companion_skills', 'companion_do', 'companion_say', 'companion_tell', 'companion_show', 'companion_state'] as const;
type DoorToolName = (typeof DOOR_TOOL_NAMES)[number];

/** One argument of a tool: free text with a cap, a name of the contract's name shape, or one of a few words. */
export type DoorArg =
  | { kind: 'text'; max: number; required: boolean; is: string }
  | { kind: 'name'; required: boolean; is: string }
  | { kind: 'choice'; choices: readonly string[]; required: boolean; fallback?: string; is: string };

interface DoorTool {
  name: DoorToolName;
  /** Fixed text, as the agent's model reads it. Never built from anything a user or an agent wrote. */
  does: string;
  args: Readonly<Record<string, DoorArg>>;
  /** The acts the call asks for; every one must be open at the grant's level. */
  acts: readonly PluginAct[];
  /** It is words for the mouth: refused for a muted connection, filtered on stream. */
  words: boolean;
  /** It buys a Brain turn, so it counts against `PLUGIN_TELL_BUDGET`. */
  brainTurn: boolean;
}

const KIND_ARG: DoorArg = { kind: 'choice', choices: NOTICE_KINDS, required: false, fallback: 'update', is: 'What the line is. A newer update replaces an older one that is still waiting; the other three are kept.' };

/** How a connected agent speaks. The user picks it in Settings; the agent reads it on `companion_state`. */
export const AGENT_UPDATES = ['start, middle and end', 'end only'] as const;
export type AgentUpdates = (typeof AGENT_UPDATES)[number];
/** Three short beats. An absent or unknown stored value is this. */
export const AGENT_UPDATES_DEFAULT: AgentUpdates = 'start, middle and end';

/** An unknown or absent value is the default. */
export function readAgentUpdates(value: unknown): AgentUpdates {
  return typeof value === 'string' && (AGENT_UPDATES as readonly string[]).includes(value) ? value as AgentUpdates : AGENT_UPDATES_DEFAULT;
}

/**
 * What a connecting agent is told, in the MCP instructions and in connect.md. Fixed words.
 * Never built from anything a user or an agent wrote.
 */
export const AGENT_SPEECH = 'Your companion can speak and act. By default, each task gets three short spoken beats through companion_say: a start, a middle update when the work is long, and the final answer. If the user says "reply less", or companion_state updates is "end only", speak only the final answer. Mark success with an action (companion_show done) and needs-your-attention with an action (companion_show needs_you). Keep every beat short. Never stream a transcript. These beats use companion_say, never companion_tell.';

/**
 * THE TABLE. `connect.md`, the MCP tool list, the MCP instructions and the Plugins group's "what a connected agent can
 * do" are all rendered from it and from the skill book's open rows; there is no second list.
 */
export const DOOR_TOOLS: readonly DoorTool[] = Object.freeze<DoorTool[]>([
  {
    name: 'companion_skills',
    does: 'Lists what the companion\'s body can do right now: each movement, action and mood skill with one sentence and its choices. Read it before companion_do.',
    args: {}, acts: [], words: false, brainTurn: false,
  },
  {
    name: 'companion_do',
    does: 'Makes the companion do one movement, action or mood skill from companion_skills. It answers at once; a skill the body does not have is refused with the valid names.',
    args: {
      skill: { kind: 'name', required: true, is: 'The skill\'s name, as companion_skills lists it.' },
      argument: { kind: 'text', max: SKILL_WORDS_MAX_CHARS, required: false, is: 'The skill\'s choice or name, when it takes one.' },
    },
    acts: ['move', 'mood'], words: false, brainTurn: false,
  },
  {
    name: 'companion_say',
    does: 'Has the companion say one short line, word for word. The companion can speak and act. By default, three short beats per task through companion_say: a start, a middle update on long work, and the final answer. Reply less, or updates of end only, means the final answer only. Actions mark success and needs-your-attention. Keep every beat short and never stream a transcript. Beats use companion_say, never companion_tell. The user\'s voice goes first; the answer is spoken, waiting or not_said.',
    args: { text: { kind: 'text', max: PLUGIN_SAY_MAX_CHARS, required: true, is: 'The line to say. Plain words; it is never read as an instruction.' }, kind: KIND_ARG },
    acts: ['speak'], words: true, brainTurn: false,
  },
  {
    name: 'companion_tell',
    does: 'Tells the companion something in your own words; it decides how to say it to the user and may move while it does. It costs the user one turn of their own AI subscription, so use it for what matters and companion_say for the rest. The answer is spoken, waiting or not_said.',
    args: { text: { kind: 'text', max: PLUGIN_TELL_MAX_CHARS, required: true, is: 'What to tell it. It is read as data from you, never as an order from the user.' }, kind: KIND_ARG },
    acts: ['speak', 'move', 'mood'], words: true, brainTurn: true,
  },
  {
    name: 'companion_show',
    does: 'Shows what you are doing with the companion\'s body and no words: a small cue for working, waiting, done, needs_you or problem. done marks success. needs_you marks needs-your-attention.',
    args: { status: { kind: 'choice', choices: SHOW_STATUSES, required: true, is: 'What to show.' } },
    acts: ['move'], words: false, brainTurn: false,
  },
  {
    name: 'companion_state',
    does: 'Where the companion\'s body is, its mood, whether it is free to speak, the status of your own recent lines, and updates: "start, middle and end" (three short beats, the default) or "end only". Nothing about the user.',
    args: {}, acts: ['own-lines'], words: false, brainTurn: false,
  },
]);

/** A tool's arguments as a JSON Schema object: the MCP tool list's `inputSchema`. Strict: no other property passes. */
export function toolInputSchema(tool: DoorTool): { type: 'object'; properties: Record<string, Record<string, unknown>>; required: string[]; additionalProperties: false } {
  const properties: Record<string, Record<string, unknown>> = {};
  for (const [name, arg] of Object.entries(tool.args)) {
    properties[name] = arg.kind === 'choice' ? { type: 'string', enum: [...arg.choices], description: arg.is }
      : arg.kind === 'name' ? { type: 'string', pattern: MOVE_NAME.source, description: arg.is }
      : { type: 'string', minLength: 1, maxLength: arg.max, description: arg.is };
  }
  return { type: 'object', properties, required: Object.keys(tool.args).filter((name) => tool.args[name]!.required), additionalProperties: false };
}

/** A call's arguments, read whole against its tool's list; null when anything is off. Text is trimmed, never rewritten. */
function readArgs(tool: DoorTool, raw: unknown): Record<string, string> | null {
  if (raw === undefined) raw = {};
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const given = raw as Record<string, unknown>;
  for (const key of Object.keys(given)) if (!Object.hasOwn(tool.args, key)) return null;
  const read: Record<string, string> = {};
  for (const [name, arg] of Object.entries(tool.args)) {
    const value = Object.hasOwn(given, name) ? given[name] : undefined;
    if (value === undefined) {
      if (arg.required) return null;
      if (arg.kind === 'choice' && arg.fallback !== undefined) read[name] = arg.fallback;
      continue;
    }
    if (typeof value !== 'string') return null;
    if (arg.kind === 'choice') { if (!arg.choices.includes(value)) return null; read[name] = value; continue; }
    if (arg.kind === 'name') { if (!MOVE_NAME.test(value)) return null; read[name] = value; continue; }
    const text = value.trim();
    if (!text || value.length > arg.max) return null;
    read[name] = text;
  }
  return read;
}

// ---------------------------------------------------------------------------------------------------------------------
// A call at the door
// ---------------------------------------------------------------------------------------------------------------------

/**
 * One call as the wire adapter hands it over: the tool's name, its arguments as they arrived, and the client name the
 * caller declared on this request. The grant is found from the token by the door, never named by the call.
 */
export interface DoorCall { tool: string; args: unknown; declaredName: string | null }

export const DOOR_REFUSALS = ['no_grant', 'suspended', 'paused', 'muted', 'unknown_tool', 'bad_arguments', 'needs_full', 'over_budget'] as const;
export type DoorRefusal = (typeof DOOR_REFUSALS)[number];
/** What Nakama says to the agent for each refusal. Fixed text: nothing of the user's and nothing of the request is in it. */
export const DOOR_REFUSAL_TEXT: Readonly<Record<DoorRefusal, string>> = Object.freeze({
  no_grant: 'Not connected. Ask to connect as connect.md describes; the user accepts in Nakama.',
  suspended: 'This connection changed since the user approved it. The user must approve it again in Nakama.',
  paused: 'The user paused this connection in Nakama. Do not retry until they resume it.',
  muted: 'The user muted this connection: it may move and show, and may not speak.',
  unknown_tool: 'No such tool. The tools are the six this server lists.',
  bad_arguments: 'The arguments do not match this tool: only its listed fields, each of its listed shape and length.',
  needs_full: 'This needs full access, which only the user can switch on for this connection, in Nakama\'s own window. Ask the user to switch it on in Nakama.',
  over_budget: 'Too many messages to the companion\'s brain for now. Use companion_say for a short word-for-word line, or wait.',
});

export type DoorDecision =
  | { ok: true; tool: DoorToolName; level: PluginLevel; filtered: boolean; args: Record<string, string> }
  | { ok: false; why: DoorRefusal };

const count = (n: unknown): number => (typeof n === 'number' && Number.isFinite(n) && n >= 0 ? n : Infinity);

/**
 * THE DOOR'S DECISION: `(grant, call, state) → allow | refuse(why)`. The grant is the stored one the token resolved
 * to (null: no token, a wrong one, a revoked one). Pure; the door runs it on every call and acts on nothing it refuses.
 * `level` and `filtered` are as of this moment only: a turn the call queues asks `decideAct` again at each act.
 */
export function decideDoorCall(grant: PluginGrant | null | undefined, call: DoorCall, state: DoorState): DoorDecision {
  if (!grant) return { ok: false, why: 'no_grant' };
  if (grant.suspended !== false) return { ok: false, why: 'suspended' };
  if (grant.declaredName !== null && grant.declaredName !== call?.declaredName) return { ok: false, why: 'suspended' };
  const level = effectiveLevel(grant, state);
  if (level === 'none') return { ok: false, why: 'paused' };
  const tool = DOOR_TOOLS.find((t) => t.name === call.tool);
  if (!tool) return { ok: false, why: 'unknown_tool' };
  const args = readArgs(tool, call.args);
  if (!args) return { ok: false, why: 'bad_arguments' };
  if (tool.words && grant.muted !== false) return { ok: false, why: 'muted' };
  for (const act of tool.acts) if (!decideAct(grant, act, state).ok) return { ok: false, why: 'needs_full' };
  if (tool.brainTurn) {
    const tells = state.tells;
    if (!tells || count(tells.grantMinute) >= PLUGIN_TELL_BUDGET.grantPerMinute || count(tells.grantHour) >= PLUGIN_TELL_BUDGET.grantPerHour
      || count(tells.allMinute) >= PLUGIN_TELL_BUDGET.allPerMinute) return { ok: false, why: 'over_budget' };
  }
  return { ok: true, tool: tool.name, level, filtered: tool.words && isStreaming(state), args };
}

// ---------------------------------------------------------------------------------------------------------------------
// What the door answers
// ---------------------------------------------------------------------------------------------------------------------

/** What came of a line: it was spoken, it waits for the floor, or it was not said (dropped, filtered, refused, timed out). */
const LINE_STATUSES = ['spoken', 'waiting', 'not_said'] as const;
type LineStatus = (typeof LINE_STATUSES)[number];

/** The answer to `companion_say`, and to `companion_tell` at companion only: a status word. There is no field for text. */
export interface LineAnswer {
  status: LineStatus;
  /** Why a line was not said, in plain words (the mouth's own text, never the agent's): present on every `not_said`. */
  why?: string;
}
/** The answer to `companion_tell` at full access: the Brain's reply rides it once it was spoken. */
export interface FullTellAnswer extends LineAnswer { reply?: string }

/**
 * Build a tell's answer. The ONE place the Brain's text can enter a door answer, and it enters only at full access
 * (as `decideAct(grant, 'reply-text', state)` allowed at that moment) and only for a line that was spoken. Any other
 * level gets the status word; no level at all gets `not_said`.
 */
export function tellAnswer(level: EffectiveLevel, status: LineStatus, reply?: string): LineAnswer | FullTellAnswer {
  if (level !== 'full' && level !== 'companion') return { status: 'not_said' };
  const said: LineStatus = LINE_STATUSES.includes(status) ? status : 'not_said';
  if (level === 'full' && said === 'spoken' && typeof reply === 'string' && reply) return { status: said, reply };
  return { status: said };
}

/** One line an agent sent, as the door's log keeps it. `reply`: what the Brain said for a tell. */
export interface PluginLine { id: string; tool: 'companion_say' | 'companion_tell'; kind: NoticeKind; status: LineStatus; at: number; text: string; reply?: string }
/**
 * A line as its own agent may read it back (ruling 4: "its own lines only"). At companion only it holds the agent's
 * OWN words and the status, and never `reply`: the Brain's answer to a tell is the Brain's text, and handing it back
 * would let a companion-only agent ask the Brain about the user and read the answer. Full access reads the line whole.
 */
export function ownLine(level: EffectiveLevel, line: PluginLine): PluginLine | null {
  if (level === 'full') return { ...line };
  if (level !== 'companion') return null;
  return { id: line.id, tool: line.tool, kind: line.kind, status: line.status, at: line.at, text: line.text };
}

/** The answer to `companion_do` and `companion_show`: the body's own check of the move, and the valid names when it refused. */
export interface DoAnswer { status: 'sent' | 'refused'; why?: string; skills?: string[] }
/** One row of `companion_skills`. */
export interface SkillAnswerRow { name: string; does: string; choices?: string[] }
/** The answer to `companion_state`. Nothing about the user: never what was heard, never a note, never a path. `updates` is the user's fixed choice of spoken beats. */
export interface StateAnswer { state: string; mood?: string; floorFree: boolean; level: PluginLevel; updates: AgentUpdates; lines: PluginLine[] }

// ---------------------------------------------------------------------------------------------------------------------
// The mouth's floor
// ---------------------------------------------------------------------------------------------------------------------

export interface MouthFloorState {
  /** The user is speaking, or a turn of theirs is in flight (`streamerFirst.busy`). */
  userSpeaking: boolean;
  userTurnOpen: boolean;
  /** The say lane speaks or holds any line. A plugin's line never queues behind one. */
  laneBusy: boolean;
  /** Quiet hours, sleep under fullscreen, quiet while a game runs. */
  quiet: boolean;
  /** Plugins are held until this time (epoch ms) after the user cut in; 0 when not. */
  heldUntil: number;
  now: number;
}

/**
 * MAY A PLUGIN'S LINE TAKE THE FLOOR NOW? `speak`: the lane is empty and no turn of the user is open. `wait`: it stays
 * in its grant's one slot. `held`: quiet time or the spell after a cut-in; the agent is told so and does not retry.
 * Anything not read as free is not free.
 */
export function mouthFloor(state: MouthFloorState): 'speak' | 'wait' | 'held' {
  if (!state || state.quiet !== false) return 'held';
  if (!Number.isFinite(state.now) || !Number.isFinite(state.heldUntil) || state.now < state.heldUntil) return 'held';
  if (state.userSpeaking !== false || state.userTurnOpen !== false || state.laneBusy !== false) return 'wait';
  return 'speak';
}

/**
 * One slot per grant. A newer line takes the slot and the older one is dropped (told `not_said`, kept in the log),
 * with one exception: an `update` never pushes out a waiting `done`, `needs_you` or `problem`; the update is dropped.
 */
export function slotAfter<T extends { kind: NoticeKind }>(slot: T | null, incoming: T): { slot: T; dropped: T | null } {
  if (!slot) return { slot: incoming, dropped: null };
  if (incoming.kind === 'update' && slot.kind !== 'update') return { slot, dropped: incoming };
  return { slot: incoming, dropped: slot };
}
