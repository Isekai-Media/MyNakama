import { create } from 'zustand';
import type { AvatarDiagEntry } from '../api/avatar.ts';

const RING = 300;

/** Identity of a diag entry — used to drop duplicates (the snapshot fetch and
 *  the live WS stream can deliver the same entry, like chat/replies). */
function keyOf(e: AvatarDiagEntry): string {
  return `${e.ts}|${e.dir}|${e.kind}|${e.intentId ?? ''}|${e.source ?? ''}`;
}

function dedupe(entries: AvatarDiagEntry[]): AvatarDiagEntry[] {
  const seen = new Set<string>();
  const out: AvatarDiagEntry[] = [];
  for (const e of entries) {
    const k = keyOf(e);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(e);
  }
  return out;
}

interface AvatarStore {
  /** Newest-first diagnostics trace (commands out + telemetry in). */
  diag: AvatarDiagEntry[];
  push: (entry: AvatarDiagEntry) => void;
  setAll: (entries: AvatarDiagEntry[]) => void;
}

export const useAvatar = create<AvatarStore>((set) => ({
  diag: [],
  push: (entry) =>
    set((s) => {
      const k = keyOf(entry);
      if (s.diag.some((e) => keyOf(e) === k)) return s; // already have this exact event
      return { diag: [entry, ...s.diag].slice(0, RING) };
    }),
  setAll: (entries) => set({ diag: dedupe(entries).slice(0, RING) }),
}));
