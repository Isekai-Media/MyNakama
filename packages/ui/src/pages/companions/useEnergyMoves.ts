import { useEffect, useState } from 'react';
import { readCompanionManifest } from '../../api/companionManifest.ts';
import type { CompanionEnergy, CompanionRange } from '../../lib/companionMotion.ts';
import { baseRows, type BaseRows } from '../../lib/baseRows.ts';
import { energyMoves, type EnergyMoves } from '../../lib/energyMoves.ts';

interface CompanionMoves {
  /** What this energy and range draw on: `undefined` while the file is read, null when it cannot be (every move shows). */
  moves: EnergyMoves | null | undefined;
  /** The base rows its kept clips stand for (none while read, or when unread). */
  rows: BaseRows;
}

const NO_ROWS: BaseRows = new Map();

/** The Movement tab's reading of the companion whose companion.json is `rel`, read once per companion. */
export function useEnergyMoves(rel: string | null, energy: CompanionEnergy, range: CompanionRange): CompanionMoves {
  const [file, setFile] = useState<{ rel: string | null; raw: unknown; rows: BaseRows } | null>(null);
  useEffect(() => {
    const abort = new AbortController();
    void readCompanionManifest(rel, abort.signal).then((raw) => {
      if (!abort.signal.aborted) setFile({ rel, raw: raw ?? null, rows: baseRows(raw ?? null) });
    });
    return () => abort.abort();
  }, [rel]);
  if (!file || file.rel !== rel) return { moves: undefined, rows: NO_ROWS };
  return { moves: energyMoves(file.raw, energy, range), rows: file.rows };
}
