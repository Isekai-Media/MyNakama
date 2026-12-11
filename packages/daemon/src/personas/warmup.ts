/**
 * A persona's warm-up across one On session: the opening prompt is sent the moment the user hits On. It pays the
 * first model call before anyone speaks, and its short spoken greeting tells the user the companion is ready.
 *
 * The rules, in one place:
 *  - One greeting per On. `cameOn` owes the persona a greeting; it is paid the first time a warm-up speaks one.
 *  - A brain switch while On re-warms quietly (`brainChanged`): no second greeting. If the switch lands before the
 *    greeting was spoken, the re-warm still owes it, so an On is never left without its hello.
 *  - Only the latest run reports. A run superseded by a newer one, or by Off, changes nothing when it answers.
 *  - Off (`wentOff`) clears the line; a second On greets again.
 *  - A brain replacement stops and restarts the main session. That stop is not an Off: the replacement takes a
 *    `hold` first, and when it lets go the persona is re-warmed if it is still On, or forgotten if it is not.
 *    Taking the hold disowns the run in flight: the replacement cancels that turn on purpose, so its answer is
 *    neither spoken nor reported as a failure. The owed greeting is kept for the release.
 *  - A failure is a plain line for the page, never silence.
 *  - A safety stop of the conversation CLI is that CLI's own plain sentence, with no warm-up preamble,
 *    and whatever warm-up was in flight reports nothing over it. Refused at start, the line outlives the Off the
 *    refusal causes and is replaced by the next On; stopped in the middle of a conversation, Off forgets it.
 * It knows nothing of the CLI pool or the say path: the turn itself is `deps.warmUp` (ConversationService).
 */

import type { PersonaWarmupEvent, PersonaWarmupState } from '@nakama/contracts/personas';
import { isNoAnswerYetLine, isServerBusyLine } from '../cli/providers/conversation/refusal.js';
export type { PersonaWarmupEvent, PersonaWarmupState } from '@nakama/contracts/personas';

/** How a warm-up turn ended. `spoken` = the greeting went to the say path (false on a quiet re-warm, or with no window to speak it). */
export type WarmUpResult = { ok: true; spoken: boolean } | { ok: false; error: string };

interface PersonaWarmupDeps {
  /** The persona whose role CLIs the pool runs now; the warm-up is that persona's or nobody's. */
  activePersonaId: () => string | undefined;
  /** Is this persona's main session running or spawning? */
  isOn: (id: string) => boolean;
  /** Run the warm-up turn; with `greet` its answer is spoken once, and only while `current()` still holds:
   *  the turn asks at the moment of speaking, because a spoken line cannot be taken back afterwards. */
  warmUp: (opts: { greet: boolean; current: () => boolean }) => Promise<WarmUpResult>;
  publish: (event: PersonaWarmupEvent) => void;
}

export const WARMUP_FAILED_PREFIX = 'The warm-up did not finish, so the first thing you say may take longer:';
export const WARMUP_UNHEARD_DETAIL = 'Ready. No Nakama window was open to speak the greeting.';

/** No run has this number: a persona whose run was disowned by a hold reads as having none current. */
const DISOWNED = 0;

export class PersonaWarmup {
  private readonly states = new Map<string, PersonaWarmupState>();
  /** The latest run per persona; a run that is no longer the latest reports nothing. */
  private readonly runs = new Map<string, number>();
  /** Personas whose On has not had its greeting spoken yet. */
  private readonly owed = new Set<string>();
  /** Personas whose brain is being replaced while they stay On (see `hold`). */
  private readonly held = new Set<string>();
  /** Personas whose line is a safety refusal at start: it stays through the Off that follows. */
  private readonly refused = new Set<string>();
  private nextRun = 0;

  constructor(private readonly deps: PersonaWarmupDeps) {}

  /** The persona went from Off to On: warm it up and greet. */
  cameOn(id: string): void {
    this.refused.delete(id);
    this.owed.add(id);
    this.run(id);
  }

  /** The persona's brain was replaced while it stayed On: warm the new one, quietly. */
  brainChanged(id: string): void {
    if (!this.deps.isOn(id)) return;
    this.run(id);
  }

  /**
   * A brain replacement begins for a persona that is On. Until the returned function is called, a stop of its
   * session is not an Off. Calling it settles the matter: still On and `rewarm` → a quiet re-warm (or the owed
   * greeting); no longer On → forgotten, as an Off.
   */
  hold(id: string): (rewarm: boolean) => void {
    this.held.add(id);
    // The run in flight is disowned now: whatever its turn answers, it speaks nothing and reports nothing.
    const interrupted = this.states.get(id)?.status === 'warming';
    if (this.runs.has(id)) this.runs.set(id, DISOWNED);
    return (rewarm) => {
      this.held.delete(id);
      if (!this.deps.isOn(id)) this.forget(id);
      // Still On: warm the restarted brain, or warm again a run this hold interrupted (its turn was cancelled).
      else if (rewarm || interrupted) this.run(id);
    };
  }

  /** The persona's session stopped: nothing in flight may report, and its line is forgotten. */
  wentOff(id: string): void {
    if (this.held.has(id)) return;
    // A persona refused at start keeps its line: the Off is the refusal's own doing, and the page must say why.
    if (this.refused.has(id)) { this.owed.delete(id); this.runs.delete(id); return; }
    this.forget(id);
  }

  /** The conversation CLI was stopped for safety: `detail` is the line, word for word. */
  safetyStop(id: string, detail: string, kind: 'start' | 'turn'): void {
    if (this.runs.has(id)) this.runs.set(id, DISOWNED);
    if (kind === 'start') this.refused.add(id);
    this.set({ personaId: id, status: 'failed', detail });
  }

  private forget(id: string): void {
    this.owed.delete(id);
    if (!this.runs.delete(id) && !this.states.has(id)) return;
    this.states.delete(id);
    this.deps.publish({ type: 'persona.warmup', personaId: id, status: 'idle' });
  }

  snapshot(): PersonaWarmupState[] {
    return [...this.states.values()];
  }

  private run(id: string): void {
    if (this.deps.activePersonaId() !== id) return;
    const run = ++this.nextRun;
    this.runs.set(id, run);
    const greet = this.owed.has(id);
    this.set({ personaId: id, status: 'warming' });
    void this.deps.warmUp({ greet, current: () => this.runs.get(id) === run })
      .catch((error: unknown): WarmUpResult => ({ ok: false, error: error instanceof Error ? error.message : String(error) }))
      .then((result) => {
        if (this.runs.get(id) !== run) return;
        // Its CLI busy on its servers (STAGE 2), or no answer in the wait: each is
        // its own plain line, shown as it is, never "the warm-up did not finish".
        if (!result.ok) {
          const plain = isServerBusyLine(result.error) || isNoAnswerYetLine(result.error);
          this.set({ personaId: id, status: 'failed', detail: plain ? result.error : `${WARMUP_FAILED_PREFIX} ${result.error.replace(/\.+$/, '')}.` });
          return;
        }
        if (result.spoken) this.owed.delete(id);
        this.set({ personaId: id, status: 'ready', ...(greet && !result.spoken ? { detail: WARMUP_UNHEARD_DETAIL } : {}) });
      });
  }

  private set(state: PersonaWarmupState): void {
    this.states.set(state.personaId, state);
    this.deps.publish({ type: 'persona.warmup', ...state });
  }
}
