import { create } from 'zustand';
import type { PersonaWarmupEvent, PersonaWarmupState } from '@nakama/contracts/personas';

/** What the page shows of a persona's warm-up: its status, and the daemon's plain line when it has one. */
export interface PersonaWarmupView { status: PersonaWarmupState['status']; detail?: string }

interface WarmupStore {
  byId: Record<string, PersonaWarmupView>;
  /** A `persona.warmup` event: set that persona, or forget it on `idle` (it went Off). */
  apply: (event: Pick<PersonaWarmupEvent, 'personaId' | 'status' | 'detail'>) => void;
  /** A hello: what the daemon holds now replaces everything (a daemon that sends none holds none). */
  setAll: (states: readonly PersonaWarmupState[] | undefined) => void;
}

const view = (status: PersonaWarmupView['status'], detail?: string): PersonaWarmupView => (detail ? { status, detail } : { status });

/** Each persona's warm-up at On, kept in step with the daemon over the panel socket. */
export const useWarmup = create<WarmupStore>((set) => ({
  byId: {},
  apply: ({ personaId, status, detail }) =>
    set((state) => {
      const { [personaId]: _gone, ...rest } = state.byId;
      return { byId: status === 'idle' ? rest : { ...rest, [personaId]: view(status, detail) } };
    }),
  setAll: (states) => set({ byId: Object.fromEntries((states ?? []).map((s) => [s.personaId, view(s.status, s.detail)])) }),
}));
