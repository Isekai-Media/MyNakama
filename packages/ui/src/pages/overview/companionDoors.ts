import type { PersonaRuntimeState } from '../../api/events.ts';
import { heldPersona } from '../../adapters/power.ts';

/**
 * The Overview's small rules around the companion, pure so each has its test.
 */

/** The chat CLI helper reads chat from Streamer.bot, so it shows only while Stream mode is on. Every other
 *  helper shows for everyone. */
export function helperShown(role: string, streamingNow: boolean): boolean {
  return role !== 'chat' || streamingNow;
}

/** "Open chat" under "Your companion": the CLI page of the persona that is running, else the one the card
 *  holds (the active one). Null when there is no persona. */
export function openChatTarget(
  order: readonly string[],
  runtime: Readonly<Record<string, { state: PersonaRuntimeState } | undefined>>,
  held: string | null,
): string | null {
  const id = order.find((p) => runtime[p]?.state === 'running') ?? held;
  return id ? `/personas/${encodeURIComponent(id)}/cli` : null;
}

type Runtime = Readonly<Record<string, { state: PersonaRuntimeState } | undefined>>;

/**
 * The persona the big Start holds: the one picked on the card while it exists, else the one that runs or is
 * starting (so the control is its Stop), else the DEFAULT persona as the daemon resolves it (the stored one, else the
 * active one, else the first made: A2, as G ruled), else the old rule while the default is not read yet or is gone.
 */
export function startTarget(
  order: readonly string[],
  byId: Readonly<Record<string, { id: string; displayName: string; enabled: boolean }>>,
  runtime: Runtime,
  picked: string | null,
  defaultId: string | null | undefined,
): string | null {
  const ids = order.filter((id) => byId[id]);
  if (picked && ids.includes(picked)) return picked;
  const live = ids.find((id) => runtime[id]?.state === 'running' || runtime[id]?.state === 'spawning');
  if (live) return live;
  if (defaultId && ids.includes(defaultId)) return defaultId;
  return heldPersona(order, byId, runtime, null);
}
