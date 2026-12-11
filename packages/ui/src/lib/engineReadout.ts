/**
 * The studio's engine readout (contract R1): one line under the canvas saying what the engine is doing: the energy, the
 * clip, the Idle phase, the reaction queue (playing, pending, cooldown left, dropped, expired) and the last maneuver (M1).
 * Pure: the bridge's state in, the words out. An engine build without the emitter reads "not reported", like the loading
 * overlay's stages.
 */
import type { PreviewEngineState } from './previewBridge.ts';
import { variantLabel } from './companionBehaviour.ts';

export const READOUT_COPY = {
  label: 'Engine',
  notReported: 'not reported by this engine build',
  waiting: 'waiting for the first report…',
  awake: 'awake',
  queueEmpty: 'queue empty',
  noCooldown: 'no cooldown',
  noManeuver: 'no maneuver yet',
  inFrame: 'in frame',
  comingBack: 'coming back',
} as const;

/** The maneuvers by their button words (M1); any other clip is shown by its id. */
const MANEUVER_WORDS: Readonly<Record<string, string>> = { fly_roll: 'Roll', fly_flip: 'Flip' };

const SEPARATOR = ' · ';

/** A plain word from an engine id: `no-room` → `no room`, `sub_or_gift` → `sub or gift`. */
const words = (id: string): string => id.replace(/[-_]+/g, ' ').trim();

function queuePart(r: PreviewEngineState['reactions']): string {
  const parts: string[] = [];
  if (r.playing) parts.push(`playing ${words(r.playing.kind)} (${variantLabel(r.playing.kind, r.playing.variant)})`);
  parts.push(r.pending.length > 0 ? `${r.pending.length} pending (${r.pending.map(words).join(', ')})` : READOUT_COPY.queueEmpty);
  const cooling = Object.entries(r.cooldownLeft).filter(([, s]) => s > 0);
  parts.push(cooling.length > 0 ? `cooldown ${cooling.map(([k, s]) => `${words(k)} ${Math.ceil(s)} s`).join(', ')}` : READOUT_COPY.noCooldown);
  parts.push(`${r.dropped} dropped`, `${r.expired} expired`);
  return parts.join(', ');
}

function maneuverPart(m: PreviewEngineState['lastManeuver']): string {
  if (!m) return READOUT_COPY.noManeuver;
  const name = MANEUVER_WORDS[m.clip] ?? m.clip;
  if (m.ok) return `${name} played`;
  return m.reason ? `${name} refused: ${words(m.reason)}` : `${name} refused`;
}

/** Where it is on the frame (a v2 companion): in frame, at an edge, out by an edge, or away on purpose. */
function stagePart(s: NonNullable<PreviewEngineState['stage']>): string {
  if (s.away === 'returning') return READOUT_COPY.comingBack;
  if (s.away === 'leaving') return `leaving by the ${s.edge ?? 'side'} on purpose`;
  if (s.away === 'out') return `off screen on purpose (${s.edge ?? 'side'})`;
  if (s.where === 'inside') return READOUT_COPY.inFrame;
  return s.where === 'crossing' ? `at the ${s.edge} edge` : `out of frame (${s.edge})`;
}

/** The readout line: what the engine says, or why there is nothing to say yet. */
export function engineReadoutLine(state: PreviewEngineState | null, canReport: boolean): string {
  const head = `${READOUT_COPY.label}: `;
  if (!canReport) return head + READOUT_COPY.notReported;
  if (!state) return head + READOUT_COPY.waiting;
  return head + [state.energy, state.clip, state.idlePhase ? `idle ${state.idlePhase}` : READOUT_COPY.awake, queuePart(state.reactions), maneuverPart(state.lastManeuver), ...(state.stage ? [stagePart(state.stage)] : [])].join(SEPARATOR);
}
