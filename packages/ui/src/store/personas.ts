import { create } from 'zustand';
import type { PersonaConfig } from '../api/types.ts';
import {
  createPersona as apiCreate,
  deletePersona as apiDelete,
  listPersonas as apiList,
  updatePersona as apiUpdate,
} from '../api/personas.ts';

interface PersonasStore {
  byId: Record<string, PersonaConfig>;
  order: string[];
  loading: boolean;
  error: string | null;
  refresh: () => Promise<void>;
  create: (name: string) => Promise<PersonaConfig>;
  update: (id: string, patch: Partial<PersonaConfig>) => Promise<PersonaConfig>;
  remove: (id: string) => Promise<void>;
}

export const usePersonas = create<PersonasStore>((set) => ({
  byId: {},
  order: [],
  loading: false,
  error: null,

  refresh: async () => {
    set({ loading: true, error: null });
    try {
      const list = await apiList();
      const byId: Record<string, PersonaConfig> = {};
      const order: string[] = [];
      for (const p of list) {
        byId[p.id] = p;
        order.push(p.id);
      }
      set({ byId, order, loading: false });
    } catch (err) {
      set({ loading: false, error: err instanceof Error ? err.message : 'list failed' });
    }
  },

  create: async (name) => {
    const created = await apiCreate({ name });
    set((state) => ({
      byId: { ...state.byId, [created.id]: created },
      order: state.order.includes(created.id) ? state.order : [...state.order, created.id],
    }));
    return created;
  },

  update: async (id, patch) => {
    const result = await apiUpdate(id, patch);
    set((state) => ({ byId: { ...state.byId, [id]: result.persona } }));
    return result.persona;
  },

  remove: async (id) => {
    await apiDelete(id);
    set((state) => {
      const { [id]: _, ...rest } = state.byId;
      return { byId: rest, order: state.order.filter((x) => x !== id) };
    });
  },
}));
