import { useEffect } from 'react';
import { Select } from '@nakama/kit';
import { useSpecies } from '../../../store/species.ts';

/** Settings → More → Companion: which installed companion is in use (by id). The same store as the Companion Studio's
 *  picker: only the companions the daemon lists, each by its own name, and the one in use is the one selected. */
export function SpeciesPicker() {
  const snapshot = useSpecies((s) => s.snapshot);
  const error = useSpecies((s) => s.error);
  const choose = useSpecies((s) => s.choose);

  useEffect(() => {
    const controller = new AbortController();
    void useSpecies.getState().load(controller.signal);
    return () => controller.abort();
  }, []);

  if (!snapshot) return error ? <p role="alert" className="text-caption text-action">{error}</p> : null;
  if (snapshot.species.length === 0) return <p className="text-body text-ink-muted">No companion is installed yet.</p>;
  return (
    <>
      <div className="flex items-center justify-between gap-4">
        <span className="text-body text-ink">Who your companion is</span>
        <Select label="Companion" hideLabel value={snapshot.chosen ?? ''} choices={snapshot.species.map((s) => ({ id: s.id, label: s.name }))} onChange={(id) => void choose(id)} />
      </div>
      {error && <p role="alert" className="text-caption text-action">{error}</p>}
    </>
  );
}
