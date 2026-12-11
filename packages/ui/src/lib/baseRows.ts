/**
 * The base-set rows a companion's kept clips stand for, for the Movement tab (energyMoves and the Movement tab
 * read the one rule): the dragon's `spin` is the row `tail_chase`. Read off the engine's own clip list
 * (`CompanionEngine.clips`), which the engine fills from the manifest reader; the studio's preview engine sits behind
 * the stage bridge, so the tab runs the same reader on the companion's file. Never a second reading of the key.
 */
import type { CompanionEngine } from '../avatar/companion/v2/engine.ts';
import { readManifest } from '../avatar/companion/package/manifestV2.ts';

/** A clip's name to the base row it stands for: only the clips that carry one. */
export type BaseRows = ReadonlyMap<string, string>;

const NONE: BaseRows = new Map();

/** The rows on the engine's clips. */
export function baseRowsOf(clips: ReadonlyArray<Pick<CompanionEngine['clips'][number], 'name' | 'baseRow'>>): BaseRows {
  const rows = new Map<string, string>();
  for (const c of clips) if (c.baseRow) rows.set(c.name, c.baseRow);
  return rows;
}

/** The rows of a raw `companion.json`; none when the engine cannot read the file. */
export function baseRows(raw: unknown): BaseRows {
  const man = readManifest(raw).value;
  return man ? baseRowsOf(man.clips) : NONE;
}
