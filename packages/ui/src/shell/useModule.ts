import { surfaceShown, type KnownSnapshot, type ModuleNeed } from '@nakama/contracts/modules';
import { useProfile } from '../store/profile.ts';

/** What a surface declares: one module, or any of a list (`ModuleNeed['needs']`). */
export type Need = NonNullable<ModuleNeed['needs']>;

/** `waiting`: the daemon has not answered yet. `shown`: the module belongs to this install's profile. `hidden`: it
 *  does not, or no profile is chosen yet. Nothing gated shows while waiting (desktop mode, C0 decision 2). */
type NeedState = 'waiting' | 'shown' | 'hidden';

export function needState(snapshot: KnownSnapshot, need: Need): NeedState {
  if (snapshot === undefined) return 'waiting';
  return surfaceShown(snapshot, { needs: need }) ? 'shown' : 'hidden';
}

/** The one question a streamer surface asks: does my module belong to this install's profile? (Never "which mode",
 *  never "is it running".) False until the daemon has answered. */
export function useModule(need: Need): boolean {
  return useProfile((s) => surfaceShown(s.snapshot, { needs: need }));
}

/** The same answer with the wait kept apart, for a guard that must tell "not yet" from "no". */
export function useNeedState(need: Need): NeedState {
  return useProfile((s) => needState(s.snapshot, need));
}
