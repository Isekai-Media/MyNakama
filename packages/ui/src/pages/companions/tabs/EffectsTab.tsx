import { ListRow } from '@nakama/kit';
import type { SpeciesDetail } from '../../../api/species.ts';
import { STUDIO_COPY } from '../../../lib/companionStudio.ts';

/** What the package offers as effects; an empty package says so. */
export function EffectsTab({ detail }: { detail: SpeciesDetail }) {
  if (detail.effects.length === 0) return <p className="text-caption text-ink-muted">{STUDIO_COPY.noEffects}</p>;
  return (
    <div className="flex flex-col gap-1">
      {detail.effects.map((e) => <ListRow key={e.id} icon="sparkle" title={e.label} />)}
    </div>
  );
}
