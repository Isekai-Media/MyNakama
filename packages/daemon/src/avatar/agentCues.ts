/**
 * The body's agent cues (plugin door R7): what `companion_show` makes the companion do with its body and no words.
 *
 * One data map from each `ShowStatus` to one move request, and one function that sends the mapped move through the
 * body's one door (`CompanionBody.move`) stamped `agent` (`PLUGIN_BODY_SOURCE`). It never calls the Brain, never
 * speaks, and the brain's own `asked` / `last` are left as they were (the door's non-brain path).
 *
 * Only the map names a clip. Replacing it is a data change: no code here reads a name.
 */
import { PLUGIN_BODY_SOURCE, SHOW_STATUSES, type ShowStatus } from '@nakama/contracts/plugin';
import type { MoveRequest } from '@nakama/contracts/body';
import type { CompanionBody, MoveOutcome } from './body.js';

/**
 * THE DEFAULT, to be replaced by the companion's own content.
 *
 * Every name is one the dragon package (`library/companions/winged-quadruped/dragon`, set `d3-dragon`) offers
 * the brain by name (`brain.clips`), or one of its four energies. None carries `stay`: a status light never pins the
 * body; the body's own life takes over after the cue.
 */
export const AGENT_CUES: Readonly<Record<ShowStatus, Readonly<MoveRequest>>> = Object.freeze({
  working: Object.freeze({ field: 'energy', name: 'calm' }),
  waiting: Object.freeze({ field: 'action', name: 'sit' }),
  done: Object.freeze({ field: 'action', name: 'backflip' }),
  needs_you: Object.freeze({ field: 'action', name: 'wing_flap' }),
  problem: Object.freeze({ field: 'action', name: 'roar' }),
} satisfies Record<ShowStatus, MoveRequest>);

/** What `showStatus` answers: the door's own outcome, or `unknown status` when it was never called. */
type ShowOutcome = MoveOutcome | 'unknown status';

/** Is this one of the contract's statuses? Read off the contract's list, never off the map's keys. */
export function isShowStatus(v: unknown): v is ShowStatus {
  return typeof v === 'string' && (SHOW_STATUSES as readonly string[]).includes(v);
}

/**
 * Show a status with the body: the mapped move, through the body's one door, as `agent`. A status outside the
 * contract is refused here and the body is never called.
 */
export function showStatus(body: Pick<CompanionBody, 'move'>, status: unknown, cues: Readonly<Record<ShowStatus, Readonly<MoveRequest>>> = AGENT_CUES): ShowOutcome {
  if (!isShowStatus(status)) return 'unknown status';
  const cue = cues[status];
  return body.move({ ...cue }, PLUGIN_BODY_SOURCE);
}
