/** The two folders a shown path is said from, both served by the daemon. Until one loads it is null, and a path under
 *  it shows as its last segment only (lib/displayPath.ts). */
import { useEffect, useState } from 'react';
import { getKnowledge, type KnowledgeView } from '../../api/knowledge.ts';
import type { PathBases } from '../../lib/displayPath.ts';
import { useSettings } from '../../store/settings.ts';

/** The bases, and the Nakama folder's own answer (where it is, default or chosen) for the header's save-location chip.
 *  `key` re-reads the Nakama folder when it changes (the memory file moved, say). */
export function useNakamaFolder(key: string | null): { bases: PathBases; knowledge: KnowledgeView | null } {
  const dataDir = useSettings((s) => s.snapshot?.settings.dataDir ?? null);
  const [knowledge, setKnowledge] = useState<KnowledgeView | null>(null);

  useEffect(() => {
    if (!useSettings.getState().snapshot) void useSettings.getState().load();
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    getKnowledge(controller.signal).then((k) => { if (!controller.signal.aborted) setKnowledge(k); }, () => undefined);
    return () => controller.abort();
  }, [key]);

  return { bases: { nakamaFolder: knowledge?.root ?? null, dataDir }, knowledge };
}

export function usePathBases(key: string | null): PathBases {
  return useNakamaFolder(key).bases;
}
