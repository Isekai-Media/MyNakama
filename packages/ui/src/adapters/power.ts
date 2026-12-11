/**
 * Adapter: a persona's process state as the kit's PowerControl and status pill take it, and which persona a screen
 * with one power control is holding. The kit's RuntimeState is the daemon's PersonaRuntimeState, word for word.
 */
import type { RuntimeState, Tone } from '@nakama/kit';
import type { PersonaRuntimeState } from '../api/events.ts';

/** The words beside a power control: off is idle, never an error. */
export const POWER_PILL: Record<RuntimeState, { tone: Tone; label: string }> = {
  stopped: { tone: 'idle', label: 'Off' },
  spawning: { tone: 'loading', label: 'Starting' },
  running: { tone: 'ok', label: 'On' },
  error: { tone: 'error', label: 'Error' },
};

/** What the power control shows: the daemon's state, or starting while this screen's own turn-on is on its way. */
export function powerState(runtime: PersonaRuntimeState | undefined, turningOn: boolean): RuntimeState {
  return turningOn ? 'spawning' : runtime ?? 'stopped';
}

/** What a press asks for: a running persona is turned off; a stopped or failed one is turned on (the daemon's
 *  turn-on starts it again, so Retry is the same request as Start). */
export function pressTurnsOn(state: RuntimeState): boolean {
  return state !== 'running';
}

interface PersonaLike {
  id: string;
  displayName: string;
  enabled: boolean;
}

/**
 * The persona a single power control holds: the one the person picked while it still exists, else the one that is
 * running or starting, else the one that is on, else the first. Null when there is none.
 */
export function heldPersona(
  order: readonly string[],
  byId: Readonly<Record<string, PersonaLike>>,
  runtime: Readonly<Record<string, { state: PersonaRuntimeState } | undefined>>,
  picked: string | null,
): string | null {
  const ids = order.filter((id) => byId[id]);
  if (picked && ids.includes(picked)) return picked;
  return ids.find((id) => runtime[id]?.state === 'running' || runtime[id]?.state === 'spawning')
    ?? ids.find((id) => byId[id]!.enabled)
    ?? ids[0]
    ?? null;
}

/** The most personas a row of choices names; the rest are a press away on the Personas screen. */
export const PERSONA_CHOICES = 4;

/** The choices beside the power control: the first few personas, always with the held one among them. */
export function personaChoices(
  order: readonly string[],
  byId: Readonly<Record<string, PersonaLike>>,
  held: string | null,
): Array<{ id: string; label: string }> {
  const ids = order.filter((id) => byId[id]);
  const shown = ids.slice(0, PERSONA_CHOICES);
  if (held && ids.includes(held) && !shown.includes(held)) shown[shown.length - 1] = held;
  return shown.map((id) => ({ id, label: byId[id]!.displayName || id }));
}
