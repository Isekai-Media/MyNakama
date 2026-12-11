import { resolveWakeOn, type NakamaProfile, type WakeSettings } from '@nakama/contracts/settings';
import { companionPersona } from '../../lib/overlayLink.ts';

/**
 * The talk box's quick switches, in the row's order: Persona first (its own row: everything else waits on it), then Mic,
 * Wake by name, Its voice, Quiet hours. The page
 * reads each state from the daemon's open answers and asks the shell for a flip by NAME only: the merge (the whole
 * wake object, the whole avatar block) is the shell's (`talk_box.rs` wake_patch, voice_patch), never the page's.
 */
export const TALK_TOGGLES = ['persona', 'mic', 'wake', 'voice', 'quiet-hours'] as const;
export type TalkToggle = (typeof TALK_TOGGLES)[number];

export const TOGGLE_LABELS: Readonly<Record<TalkToggle, string>> = {
  persona: 'Persona',
  mic: 'Mic',
  wake: 'Wake by name',
  voice: 'Its voice',
  'quiet-hours': 'Quiet hours',
};
export const TOGGLE_HINTS: Readonly<Record<TalkToggle, string>> = {
  persona: 'Switch it on to talk with it. Off, it stays quiet and uses no Brain.',
  mic: 'Talk out loud instead of typing.',
  wake: 'It answers only when you say its name.',
  voice: 'It speaks its replies out loud.',
  'quiet-hours': 'It stays quiet during your quiet hours.',
};

/** One CLI from the open list (`GET /api/clis`): only what the persona switch reads. */
export interface CliRow {
  personaId: string;
  role: string;
  state: string;
}

/** What the page reads: the open settings, the persona list, the CLIs and the mic's wanted bit. Any may be missing. */
export interface ToggleSources {
  settings?: {
    profile?: NakamaProfile | null;
    conversation?: { wake?: WakeSettings };
    companion?: { quietHours?: { enabled?: boolean } };
  } | null;
  personas?: ReadonlyArray<{ id: string; enabled?: boolean; avatar?: { enabled?: boolean; voice?: { enabled?: boolean } } }> | null;
  clis?: ReadonlyArray<CliRow> | null;
  mic?: { on: boolean } | null;
}

/** A main CLI in these states is the persona running (the app's Personas page reads On the same way). */
const PERSONA_RUNNING = new Set(['running', 'spawning']);

/**
 * The companion persona's real On: switched on, or its main CLI running or starting. Null when that cannot be told
 * (no persona list, or a persona switched off whose CLIs cannot be read), so the switch shows disabled, never a guess.
 */
function personaOn(companion: { id: string; enabled?: boolean } | undefined, clis: ToggleSources['clis']): boolean | null {
  if (!companion) return null;
  if (companion.enabled === true) return true;
  if (!clis) return null;
  return clis.some((c) => c.personaId === companion.id && c.role === 'main' && PERSONA_RUNNING.has(c.state));
}

/** Each switch's state, or null when it cannot be read (the switch then shows disabled). */
export type ToggleStates = Readonly<Record<TalkToggle, boolean | null>>;

export function readToggles(from: ToggleSources): ToggleStates {
  const settings = from.settings ?? null;
  const personas = from.personas ?? null;
  const id = personas ? companionPersona(personas as never) : null;
  const companion = id ? personas!.find((p) => p.id === id) : undefined;
  return {
    persona: personaOn(companion, from.clis),
    mic: from.mic ? from.mic.on : null,
    wake: settings ? resolveWakeOn(settings.conversation?.wake, settings.profile) : null,
    voice: companion ? companion.avatar?.voice?.enabled === true : null,
    'quiet-hours': settings ? settings.companion?.quietHours?.enabled === true : null,
  };
}

/** The one thing a flip asks the shell for: the switch's name and its new state. Nothing else rides it. */
export function toggleAsk(name: TalkToggle, on: boolean): { name: TalkToggle; on: boolean } {
  return { name, on };
}
