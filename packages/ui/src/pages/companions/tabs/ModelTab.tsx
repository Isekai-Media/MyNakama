import type { SpeciesDetail } from '../../../api/species.ts';
import { STUDIO_COPY, formatBytes } from '../../../lib/companionStudio.ts';
import { Collapsible, FactList } from '@nakama/kit';

const CM_PER_M = 100;

/** The package's model: what it is and how big, plus its size on the stage (set once, in stage pixels), and the voices
 *  its package ships (moved here from the old Voice tab: they are the package's, like its model file). Each
 *  category collapses (the shared Collapsible, as in Movements). */
export function ModelTab({ detail }: { detail: SpeciesDetail }) {
  const m = detail.model;
  const rows: Array<[string, string]> = [
    ['Name', detail.name],
    ['Body', detail.family ? detail.family.replace(/-/g, ' ') : 'unknown'],
    ['Model file', m.file],
    ['Size on disk', formatBytes(m.bytes)],
    ['Rig', m.rig ?? 'unknown'],
    ['Body length', m.bodyLengthM === null ? 'unknown' : `${Math.round(m.bodyLengthM * CM_PER_M)} cm`],
    ['Height on stage', m.heightPx === null ? 'unknown' : `${m.heightPx} px`],
    ['Movements', String(detail.movements.length)],
    [STUDIO_COPY.packageVoicesRow, detail.voices.length > 0 ? detail.voices.map((v) => v.label).join(', ') : STUDIO_COPY.noPackageVoices],
  ];
  return (
    <div className="flex flex-col gap-3">
      <Collapsible id="model.body" title={STUDIO_COPY.modelSection}>
        <FactList items={rows.map(([label, value]) => ({ id: label, label, value }))} />
        <p className="text-caption text-ink-muted">
          Its height on stage is set once: a bigger stage gives it more room, never a bigger body. Settings › Size scales it.
        </p>
      </Collapsible>
    </div>
  );
}
