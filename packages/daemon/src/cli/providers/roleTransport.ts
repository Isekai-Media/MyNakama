/**
 * The transport per role: the ONE place that decides how a persona's CLI is driven, from its brain AND the role it
 * serves. A brain used to decide this for every role at once; conversation mode needs the conversation role on one
 * running session while chat and data (the helpers) stay on the brain's own locked-down route.
 *
 *  - a brain that offers a session (Codex, Claude, Grok): the session roles below run on it; every other role is unchanged;
 *  - a terminal brain (Claude), or a command Nakama does not manage: a terminal, for every other role;
 *  - a turn brain (Codex, Grok): per turn, for every other role. A turn brain with no session to offer is
 *    per turn for every role. That is also the fallback route, and it stays in the code.
 */
import type { BrainProvider, PtyProvider, SessionCapableProvider, TurnProvider } from './types.js';

/** The roles a persona's brain serves: `chat` is the persona's own CLI, the rest are the pool's (avatar/cliPool). */
export const BRAIN_ROLES = ['chat', 'conversation', 'data'] as const;
export type BrainRole = (typeof BRAIN_ROLES)[number];

/** The roles that may run on a brain's one running session. Every other role keeps the brain's own transport. */
const SESSION_ROLES: readonly BrainRole[] = ['conversation'];

/** A role name as the pool or a caller holds it. Absent or unknown is the chat role, so nothing lands on a session by accident. */
export function brainRole(name: string | undefined): BrainRole {
  return BRAIN_ROLES.find((role) => role === name) ?? 'chat';
}

export type RoleTransport =
  /** An interactive CLI in a terminal; `provider` is absent for a command Nakama does not manage. */
  | { kind: 'pty'; provider: PtyProvider | undefined }
  /** One locked-down process per turn. */
  | { kind: 'turn'; provider: TurnProvider }
  /** One running, locked-down CLI for the whole time the persona is On. */
  | { kind: 'session'; provider: SessionCapableProvider };

function offersSession(provider: BrainProvider): provider is SessionCapableProvider {
  return provider.conversation !== undefined;
}

export function roleTransport(provider: BrainProvider | undefined, role: BrainRole): RoleTransport {
  if (provider && SESSION_ROLES.includes(role) && offersSession(provider)) return { kind: 'session', provider };
  if (!provider || provider.transport === 'pty') return { kind: 'pty', provider };
  return { kind: 'turn', provider };
}
