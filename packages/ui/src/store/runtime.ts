import { create } from 'zustand';
import type { PersonaRuntimeState } from '../api/events.ts';

interface PersonaRuntime {
  state: PersonaRuntimeState;
  detail?: string;
  pid?: number;
}

interface RuntimeStore {
  byId: Record<string, PersonaRuntime>;
  setOne: (id: string, runtime: PersonaRuntime) => void;
  setMany: (entries: Array<{ personaId: string; state: PersonaRuntimeState; detail?: string; pid?: number }>) => void;
  forget: (id: string) => void;
}

export const useRuntime = create<RuntimeStore>((set) => ({
  byId: {},

  setOne: (id, runtime) =>
    set((state) => ({ byId: { ...state.byId, [id]: runtime } })),

  setMany: (entries) =>
    set(() => ({
      byId: Object.fromEntries(
        entries.map((e) => [e.personaId, { state: e.state, detail: e.detail, pid: e.pid }]),
      ),
    })),

  forget: (id) =>
    set((state) => {
      const { [id]: _, ...rest } = state.byId;
      return { byId: rest };
    }),
}));
