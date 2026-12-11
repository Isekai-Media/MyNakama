/**
 * THE DOOR'S MOUTH: what `companion_say` does once the door allowed it. The line is spoken now when the floor is free
 * (`mouthFloor`), on the companion's own say lane in its own voice; otherwise it is not said, and the answer says why.
 * Nothing waits in a slot: an agent told `not_said` may send the line again later. `companion_tell` (a Brain turn) is
 * not offered by this mouth: it answers `not_said` with the reason.
 *
 * Each grant's lines are kept, newest last and capped, for `companion_state` to hand back to their own agent.
 */
import {
  mouthFloor, tellAnswer, type DoorDecision, type FullTellAnswer, type LineAnswer, type MouthFloorState, type NoticeKind,
  type PluginGrant, type PluginLine,
} from '@nakama/contracts/plugin';
import type { DoorMouth } from './doorTools.js';

type AllowedCall = Extract<DoorDecision, { ok: true }>;

/** The lines kept per grant for `companion_state`. */
const LINES_KEPT = 20;
const HELD = 'quiet time is on (quiet hours, sleep, a game, or just after the user cut in): the line was not said';
const BUSY = 'the companion is speaking or the user is talking: send it again in a moment';
const STREAM_FILTERED = 'the companion is live on stream, where an agent\'s line is not spoken yet';
export const TELL_UNAVAILABLE = 'companion_tell is not available in this version: use companion_say for a line said word for word';

export interface DoorMouthDeps {
  /** Speak one line now in the companion's voice; why it was not, when it was not. */
  speak(text: string): { said: true } | { said: false; why: string };
  /** The floor as the daemon reads it now. */
  floor(): Omit<MouthFloorState, 'heldUntil' | 'now'>;
  now?: () => number;
}

export class PluginMouth implements DoorMouth {
  private readonly kept = new Map<string, PluginLine[]>();
  private seq = 0;

  constructor(private readonly deps: DoorMouthDeps) {}

  async say(grant: PluginGrant, call: AllowedCall): Promise<LineAnswer> {
    const text = call.args.text ?? '';
    const answer = this.speakNow(text, call.filtered);
    this.keep(grant.id, { tool: 'companion_say', kind: (call.args.kind ?? 'update') as NoticeKind, status: answer.status, text });
    return answer;
  }

  async tell(_grant: PluginGrant, call: AllowedCall): Promise<LineAnswer | FullTellAnswer> {
    return { ...tellAnswer(call.level, 'not_said'), why: TELL_UNAVAILABLE };
  }

  lines(grantId: string): readonly PluginLine[] { return this.kept.get(grantId) ?? []; }

  private speakNow(text: string, filtered: boolean): LineAnswer {
    if (filtered) return { status: 'not_said', why: STREAM_FILTERED };
    const now = (this.deps.now ?? Date.now)();
    const floor = mouthFloor({ ...this.deps.floor(), heldUntil: 0, now });
    if (floor === 'held') return { status: 'not_said', why: HELD };
    if (floor === 'wait') return { status: 'not_said', why: BUSY };
    const out = this.deps.speak(text);
    return out.said ? { status: 'spoken' } : { status: 'not_said', why: out.why };
  }

  private keep(grantId: string, line: Omit<PluginLine, 'id' | 'at'>): void {
    const list = [...(this.kept.get(grantId) ?? []), { ...line, id: `l${++this.seq}`, at: (this.deps.now ?? Date.now)() }];
    this.kept.set(grantId, list.slice(-LINES_KEPT));
  }

  /** A disconnected grant's lines go with it. */
  forget(grantId: string): void { this.kept.delete(grantId); }
}
