/**
 * Adapter: one persona as the kit's PersonaCard takes it (Personas, concept 02). The facts come from the persona's
 * config and the Settings brain; the state, pid and line from the runtime and warm-up stores; the spool-up (seats and
 * the voice's first line) from `GET /api/brain/load`, which speaks for the one persona that is on; the mic from the
 * talk store (`voice/talkState`), which drives the conversation persona only.
 */
import type { DetailTone, PersonaFacts, RuntimeState, SpoolSeat, VoiceSpool } from '@nakama/kit';
import { findCliAdapter, personaBrain } from '@nakama/contracts/cli';
import type { PersonaRuntimeState } from '../api/events.ts';
import type { LoadRead } from '../pages/brainLoad/loadView.ts';
import type { BrainPersonaConfig } from '../lib/personaAgent.ts';
import type { SettingsBrainRead } from '../store/settingsBrain.ts';
import type { PersonaWarmupView } from '../store/warmup.ts';
import { canStartTalk, talkUnavailable, talkVoiceUnavailable, type TalkSnapshot } from '../voice/talkController.ts';
import { powerState } from './power.ts';
import { companionSpool } from './spool.ts';
import { cliRoleOf, seatLabel } from '../lib/cliRoles.ts';

const READING_LABEL = '…';
const UNAVAILABLE_LABEL = 'Unavailable';
const NO_CLI = '—';
const WARMING_UP_LINE = 'Warming up…';

/**
 * The card's CLI label: the brain this persona runs, On or Off. Its own saved brain needs nothing else. "Use Settings
 * brain" needs the Settings choice, so no CLI is named while that is being read or when it could not be read: never a
 * guess from the legacy command. A command Nakama has no adapter for is shown as written.
 */
export function personaCliLabel(persona: BrainPersonaConfig, settingsBrain: SettingsBrainRead): string {
  if (!persona.brain && settingsBrain.status !== 'read') return settingsBrain.status === 'reading' ? READING_LABEL : UNAVAILABLE_LABEL;
  const brain = personaBrain(persona, settingsBrain.status === 'read' ? settingsBrain.choice : null);
  return brain ? findCliAdapter(brain.cli)?.label ?? brain.cli : persona.cli.command || NO_CLI;
}

/**
 * The warm-up line: warming, a failure in the daemon's plain words (an alert, never silence), or a ready persona's one
 * remark. A ready persona with nothing to say shows none.
 */
export function warmupLine(warmup: PersonaWarmupView | undefined): { text: string; failed: boolean } | null {
  if (!warmup) return null;
  if (warmup.status === 'warming') return { text: WARMING_UP_LINE, failed: false };
  return warmup.detail ? { text: warmup.detail, failed: warmup.status === 'failed' } : null;
}

export interface PersonaCardInput {
  persona: BrainPersonaConfig;
  settingsBrain: SettingsBrainRead;
  runtime: { state: PersonaRuntimeState; detail?: string; pid?: number } | undefined;
  warmup: PersonaWarmupView | undefined;
  /** The last read of the load route; it speaks for the persona that is on. Null or absent: unknown. */
  load: LoadRead | null | undefined;
  /** This screen's own turn-on of this persona is on its way. */
  turningOn: boolean;
  /** Stream mode. False: Chat is not in this boot, so a chat seat the daemon never briefed is not named on the card. */
  streamingNow?: boolean;
}

interface PersonaCardView {
  persona: PersonaFacts;
  state: RuntimeState;
  /** Brain, Chat and Data Scientist, each on its own spool-up row (adapters/spool.ts). */
  seats: SpoolSeat[];
  voice: VoiceSpool;
  pid?: number;
  detail?: string;
  detailTone: DetailTone;
}

/** The card's warning when the voice never spoke (fix round): the page's line says the same. */
export const VOICE_UNHEARD_LINE = 'The voice has not spoken yet.';

/** Whether this persona is the one the load route speaks for: it runs or is starting. */
const isOn = (state: RuntimeState) => state === 'running' || state === 'spawning';

export function personaCardView({ persona, settingsBrain, runtime, warmup, load, turningOn, streamingNow }: PersonaCardInput): PersonaCardView {
  const state = powerState(runtime?.state, turningOn);
  const on = isOn(state);
  // THE one spool-up state (adapters/spool.ts): the Overview's brain box reads the same derivation.
  const { seats, voice, gaveUp } = companionSpool(on, load);
  // Stream mode off hides Chat on the Overview box. The same seat must not read as a failed check-in here.
  const counts = (id: string) => streamingNow !== false || cliRoleOf(id) !== 'chat';
  const facts: PersonaFacts = {
    id: persona.id,
    displayName: persona.displayName || persona.name,
    cli: { command: personaCliLabel(persona, settingsBrain) },
    cooldowns: { perPersonaSeconds: persona.cooldowns.perPersonaSeconds },
    filters: { respondToMentions: persona.filters.respondToMentions },
  };
  const base = { persona: facts, state, seats, voice, ...(runtime?.pid && on ? { pid: runtime.pid } : {}) };
  // One line, most pressing first: the process failed, the warm-up failed, a seat is holding things up, a warm-up note.
  if (state === 'error' && runtime?.detail) return { ...base, detail: runtime.detail, detailTone: 'error' };
  const warm = warmupLine(warmup);
  if (warm?.failed) return { ...base, detail: warm.text, detailTone: 'error' };
  // A seat the spool-up gave up on: the persona is Ready without it, and the line says which (never a held-up spinner).
  const missed = gaveUp.filter(counts);
  if (missed.length > 0) return { ...base, detail: `${missed.map((id) => seatLabel(id)).join(', ')} did not check in; Nakama goes on without ${missed.length > 1 ? 'them' : 'it'}.`, detailTone: 'warning' };
  const held = on && load ? load.seats.filter((s) => (s.late || s.step === 'silent') && counts(s.id)) : [];
  if (held.length > 0) return { ...base, detail: `Held up by ${held.map((s) => seatLabel(s.id)).join(', ')}: ${held[0]!.text}.`, detailTone: 'warning' };
  if (voice === 'unheard') return { ...base, detail: warm ? `${VOICE_UNHEARD_LINE} ${warm.text}` : VOICE_UNHEARD_LINE, detailTone: 'warning' };
  if (warm) return { ...base, detail: warm.text, detailTone: 'muted' };
  return { ...base, detailTone: 'muted' };
}

interface PersonaMic {
  micOn: boolean;
  micDisabled: boolean;
  micHint?: string;
}

/**
 * The mic on one card (slice B): the one mic of the talk store, shown on the conversation persona's card. Any other
 * card's mic is off and says why; with no mic owner in this window the mic cannot be used here at all.
 */
export function personaMic(personaId: string, talk: TalkSnapshot, owner: boolean): PersonaMic {
  if (!owner) return { micOn: false, micDisabled: true, micHint: 'The mic is not available in this window' };
  const mine = talk.gate.personaId === personaId;
  if (!mine) return { micOn: false, micDisabled: true, micHint: talk.gate.known && talk.gate.personaId ? 'The mic talks to the persona that is on' : 'Start the persona before talking' };
  if (talk.micOn || talk.starting) return { micOn: true, micDisabled: false, micHint: 'Turn the mic off' };
  if (canStartTalk(talk)) return { micOn: false, micDisabled: false, micHint: 'Talk to your companion' };
  const why = talkUnavailable(talk.gate) ?? talkVoiceUnavailable(talk.voice) ?? talk.localAudition?.error ?? (talk.activityReady ? 'Wait for the voice previews to finish' : 'Checking the mic');
  return { micOn: false, micDisabled: true, micHint: why };
}
