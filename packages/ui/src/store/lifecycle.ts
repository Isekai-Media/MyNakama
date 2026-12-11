import { create } from 'zustand';
import type { LifecycleEntry } from '../api/events.ts';
import { fetchLifecycle } from '../api/lifecycle.ts';

const RING = 200;

interface LifecycleStore {
  /** Most-recent-first, capped at RING entries. */
  byId: Record<string, LifecycleEntry[]>;
  transcriptByPersona: Record<string, string | null>;
  push: (personaId: string, entry: LifecycleEntry) => void;
  set: (personaId: string, entries: LifecycleEntry[], transcriptPath: string | null) => void;
  forget: (personaId: string) => void;
}

export const useLifecycle = create<LifecycleStore>((set) => ({
  byId: {},
  transcriptByPersona: {},

  push: (personaId, entry) =>
    set((state) => {
      const prev = state.byId[personaId] ?? [];
      // Dedup against WS double-delivery (StrictMode double-socket, etc.) —
      // same ts + kind + message means the same entry arrived twice.
      const dup = prev.some(
        (e) => e.ts === entry.ts && e.kind === entry.kind && e.message === entry.message,
      );
      if (dup) return {};
      const next = [entry, ...prev].slice(0, RING);
      const transcriptByPersona = { ...state.transcriptByPersona };
      if (entry.kind === 'transcript_opened') {
        // The open /ws stream never carries the path (it names the user's home, and the OBS overlay listens there);
        // the window reads it from the private lifecycle read. An older daemon's event still carries it.
        const path = entry.detail?.path;
        if (typeof path === 'string') transcriptByPersona[personaId] = path;
        else void readTranscriptPath(personaId);
      }
      // A transcript_closed keeps the last path, so the user can still find the file after the CLI exits.
      return {
        byId: { ...state.byId, [personaId]: next },
        transcriptByPersona,
      };
    }),

  set: (personaId, entries, transcriptPath) =>
    set((state) => ({
      byId: { ...state.byId, [personaId]: entries.slice(0, RING) },
      transcriptByPersona: { ...state.transcriptByPersona, [personaId]: transcriptPath },
    })),

  forget: (personaId) =>
    set((state) => {
      const { [personaId]: _byId, ...byIdRest } = state.byId;
      const { [personaId]: _t, ...tRest } = state.transcriptByPersona;
      return { byId: byIdRest, transcriptByPersona: tRest };
    }),
}));

/**
 * A new transcript opened: its path comes from the private lifecycle read (the window sends the panel proof through
 * `lib/daemon.ts`). Refused or failed (a browser page, a daemon that went away), the last path stays.
 */
async function readTranscriptPath(personaId: string): Promise<void> {
  try {
    const res = await fetchLifecycle(personaId);
    if (!res || typeof res.transcriptPath !== 'string') return;
    const path = res.transcriptPath;
    useLifecycle.setState((state) => (state.byId[personaId] // forgotten meanwhile (deleted): nothing to bring back
      ? { transcriptByPersona: { ...state.transcriptByPersona, [personaId]: path } }
      : {}));
  } catch {
    // keep what the panel already shows
  }
}
