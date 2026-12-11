/**
 * How the warm-up tracker is joined to the two places a persona's brain is replaced while it stays On.
 * Kept out of the composition root so the joins themselves are tested on the real
 * tracker, the real conversation service and the real CLI pool (`warmupWiring.test.ts`).
 */
import { logger } from '../core/logger.js';
import type { BrainReplacement, RelaunchResult } from './manager.js';
import type { PersonaConfig } from './types.js';
import type { PersonaWarmup } from './warmup.js';

export interface WarmupWiringDeps {
  warmup: Pick<PersonaWarmup, 'hold' | 'brainChanged'>;
  isOn: (id: string) => boolean;
  /** The personas whose main session is on now. */
  onIds: () => string[];
  /** The pool's replacement: freeze this persona's role turns, cancel them, await the exits. */
  beginReplacement: (id: string) => Promise<BrainReplacement>;
  /** The launch config of a persona that is on now, for restarting its role CLIs. */
  launchOf: (id: string) => PersonaConfig | undefined;
  /** The Settings brain swap's relaunch of the persona that should be running. */
  relaunch: (wake?: string) => Promise<RelaunchResult[]>;
}

/**
 * The persona manager's brain participant (an editor brain save, and every Off). A persona that is On takes a
 * hold for the length of the replacement, so the stop in its middle is not an Off; on release it is re-warmed
 * if it is still On, or forgotten if it is not. A persona that is Off takes none.
 */
export function brainParticipant(deps: Pick<WarmupWiringDeps, 'warmup' | 'isOn' | 'beginReplacement'>): (id: string) => Promise<BrainReplacement> {
  return async (id) => {
    const settle = deps.isOn(id) ? deps.warmup.hold(id) : undefined;
    let restarted = false;
    try {
      const roles = await deps.beginReplacement(id);
      return {
        restart: async (persona) => { await roles.restart(persona); restarted = true; },
        release: () => { roles.release(); settle?.(restarted); },
      };
    } catch (error) { settle?.(false); throw error; }
  };
}

/**
 * The Settings brain swap. The manager relaunches the main session without its brain participant, so this
 * does for the role CLIs what an editor save does: for each persona that is on, take the hold, then the pool's
 * replacement (the role turn in flight is CANCELLED and its CLI stopped, so a superseded greeting never
 * finishes as wasted work). After the relaunch, a persona still on has its roles restarted on its new launch
 * and is warmed again, quietly; one that went off is forgotten. A swap is never a greeting, except the one
 * still owed from the On it interrupted.
 */
export function settingsRelaunch(deps: WarmupWiringDeps): (wake?: string) => Promise<RelaunchResult[]> {
  return async (wake) => {
    const on = deps.onIds();
    const held: Array<{ id: string; settle: (rewarm: boolean) => void; roles?: BrainReplacement }> = [];
    for (const id of on) {
      const settle = deps.warmup.hold(id);
      const roles = await deps.beginReplacement(id).catch((error: unknown) => {
        logger.warn({ personaId: id, error: String(error) }, 'brain swap: the role CLIs could not be stopped first');
        return undefined;
      });
      held.push({ id, settle, roles });
    }
    try {
      const results = await deps.relaunch(wake);
      // One the swap itself started (it was off): warmed quietly too.
      for (const r of results) if (r.ok && !on.includes(r.id)) deps.warmup.brainChanged(r.id);
      return results;
    } finally {
      for (const { id, settle, roles } of held) {
        const launch = deps.isOn(id) ? deps.launchOf(id) : undefined;
        if (roles && launch) {
          await roles.restart(launch).catch((error: unknown) =>
            logger.warn({ personaId: id, error: String(error) }, 'brain swap: a role CLI did not restart; it starts on its next turn'));
        }
        roles?.release();
        settle(true);
      }
    }
  };
}
