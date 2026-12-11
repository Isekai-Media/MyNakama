/**
 * Behaviour scripts and presence: what the daemon's agents send the companion's director.
 */
export const SCRIPT_VERSION = 1;
export const BEHAVIOUR_MOODS = ['bright', 'calm', 'playful', 'sleepy'] as const;
export const BEHAVIOUR_INTENTS = ['idle', 'look_around', 'stretch', 'settle', 'play', 'sit', 'lie', 'sleep', 'wake'] as const;
export type BehaviourMood = (typeof BEHAVIOUR_MOODS)[number];
export type BehaviourIntent = (typeof BEHAVIOUR_INTENTS)[number];
export interface BehaviourStep {
  /** Seconds from the script's start. */
  atSeconds: number;
  mood?: BehaviourMood;
  intent: BehaviourIntent;
  /** How long to hold it before the next step may start. */
  holdSeconds?: number;
}
export interface BehaviourScript {
  version: typeof SCRIPT_VERSION;
  id: string;
  createdAt: string;
  source: 'rules' | 'model';
  steps: BehaviourStep[];
}

export const FOREGROUND_KINDS = ['game', 'browser', 'editor', 'video', 'other'] as const;
export type ForegroundKind = (typeof FOREGROUND_KINDS)[number];

/**
 * THE AGENT CATALOG (Settings → Brain; frozen by S0): every agent Nakama
 * runs, in the order the page lists them. Two of them are rules with no CLI behind them: the `watcher` (the free gate
 * in front of chat) and the `choreographer` (the routines written ahead of time). The other three are the CLI roles
 * below. The memory analyst is gone: the data scientist keeps what it kept.
 */
export const AGENT_ROLE_IDS = ['watcher', 'brain', 'chat', 'data', 'choreographer'] as const;
export type AgentRoleId = (typeof AGENT_ROLE_IDS)[number];
/** The name each agent is shown by, the same on every page. */
export const AGENT_ROLE_LABEL: Readonly<Record<AgentRoleId, string>> = {
  watcher: 'Watcher', brain: 'Brain', chat: 'Chat', data: 'Data Scientist', choreographer: 'Choreographer',
};

/**
 * THE CLI ROLES: exactly three agents have a model behind them, and only they send or take a helper message
 * (`brain.ts`, `HelperMessage`).
 * - `brain`: the conversation CLI. The ONE trusted seat: it hears the streamer's voice, and only its reply may hold a
 *   skill line. It hears its helpers as fenced data and nothing else.
 * - `chat`: the persona's own CLI. It reads viewer text, so it is untrusted: no tools, its reply is never parsed.
 * - `data`: the data scientist. It records chat, so it is untrusted too: no tools.
 */
export const CLI_ROLE_IDS = ['brain', 'chat', 'data'] as const satisfies readonly AgentRoleId[];
export type CliRoleId = (typeof CLI_ROLE_IDS)[number];
/** The one seat whose words can start anything. Trust is decided by this constant in code, never by a prompt. */
export const TRUSTED_ROLE = 'brain' satisfies CliRoleId;
/** The helpers: every CLI role but the brain. A helper never has tools, on any CLI, and no setting gives it one. */
export const HELPER_ROLE_IDS = ['chat', 'data'] as const satisfies readonly CliRoleId[];
export type HelperRoleId = (typeof HELPER_ROLE_IDS)[number];

export function isAgentRoleId(value: unknown): value is AgentRoleId {
  return typeof value === 'string' && (AGENT_ROLE_IDS as readonly string[]).includes(value);
}
export function isCliRoleId(value: unknown): value is CliRoleId {
  return typeof value === 'string' && (CLI_ROLE_IDS as readonly string[]).includes(value);
}
export function isHelperRoleId(value: unknown): value is HelperRoleId {
  return typeof value === 'string' && (HELPER_ROLE_IDS as readonly string[]).includes(value);
}

export interface AgentBudget {
  callsPerHour: number;
  maxTokensPerCall: number;
}
