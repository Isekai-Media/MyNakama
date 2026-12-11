import { useEffect, useMemo, useState } from 'react';
import { DotMap, type DotHue } from '@nakama/kit';
import { getMemoryGraph, type GraphEdge, type GraphNode, type MemoryCategory } from '../../api/memory.ts';
import { CATEGORY_LABELS, MEMORY_CATEGORIES } from './grouping.ts';
import { MAP_SIZE, layoutMap, patchCentre } from './mapLayout.ts';

/** A domain's hue: a theme role, so the map follows every theme. */
const CATEGORY_HUE: Record<MemoryCategory, DotHue> = {
  people: 'accent',
  games: 'accent-2',
  topics: 'ok',
  health: 'attention',
  work: 'action',
  log: 'muted',
};
const LABEL_OFFSET = MAP_SIZE.height / 4 - 10;

/**
 * What the companion remembers, as the kit's DotMap: a dot per note in its domain's patch, a line per wikilink
 * (solid) or shared tag (dashed). Pointing at a dot shows the note's title and first line; pressing it opens it.
 * Drawn only when the customer asks for the map.
 */
export function MemoryMap({ onOpen }: { onOpen: (path: string) => void }) {
  const [graph, setGraph] = useState<{ nodes: GraphNode[]; edges: GraphEdge[] } | null>(null);
  const [hovered, setHovered] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    getMemoryGraph(controller.signal).then(setGraph, () => undefined);
    return () => controller.abort();
  }, []);

  const at = useMemo(() => layoutMap(graph?.nodes ?? []), [graph]);
  const shown = graph?.nodes.find((n) => n.path === hovered) ?? null;
  const nodes = graph?.nodes ?? [];

  return (
    <div className="flex flex-col gap-2">
      <DotMap
        label="A map of what your companion remembers"
        width={MAP_SIZE.width}
        height={MAP_SIZE.height}
        regions={MEMORY_CATEGORIES.map((c) => {
          const p = patchCentre(c);
          return { id: c, label: CATEGORY_LABELS[c], x: p.x, y: p.y - LABEL_OFFSET };
        })}
        dots={nodes.flatMap((n) => {
          const p = at[n.path];
          return p ? [{ id: n.path, label: n.title, x: p.x, y: p.y, hue: CATEGORY_HUE[n.category] }] : [];
        })}
        links={(graph?.edges ?? []).map((e) => ({ from: e.from, to: e.to, dashed: e.kind === 'tag' }))}
        lit={hovered}
        onPoint={setHovered}
        onOpen={onOpen}
      />
      <div role="tooltip" className="min-h-11 flex flex-col gap-1">
        {shown ? (
          <>
            <p className="text-body font-medium text-ink">{shown.title}</p>
            <p className="text-caption text-ink-muted">{shown.firstLine}</p>
          </>
        ) : (
          <p className="text-caption text-ink-muted">Point at a dot to see the note; press it to open it.</p>
        )}
      </div>
    </div>
  );
}
