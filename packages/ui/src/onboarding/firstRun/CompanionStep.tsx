import { useEffect, useState } from 'react';
import { Btn, CompanionArt } from '@nakama/kit';
import { useSpecies } from '../../store/species.ts';
import { ChoiceTile, StepShell } from './StepShell.tsx';

/** Pick a companion: the installed ones with their pictures, one click to choose. */
export function CompanionStep({ onAnswer, onSkip }: { onAnswer: (id: string) => Promise<void>; onSkip: () => void }) {
  const snapshot = useSpecies((s) => s.snapshot);
  const loadError = useSpecies((s) => s.error);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    void useSpecies.getState().load(controller.signal);
    return () => controller.abort();
  }, []);
  const choose = (id: string) => {
    setBusy(id);
    setError(null);
    onAnswer(id).catch((err: unknown) => {
      setError(err instanceof Error ? err.message : 'Could not choose that companion.');
      setBusy(null);
    });
  };
  const species = snapshot?.species ?? [];
  return (
    <StepShell
      step="companion"
      title="Pick your companion"
      line="One click. You can switch later in Settings."
      voiceStrip
      error={error ?? (snapshot ? null : loadError)}
      actions={species.length === 0 && (snapshot || loadError) ? <Btn variant="quiet" size="md" onClick={onSkip}>Continue</Btn> : null}
    >
      <div role="radiogroup" aria-label="Pick your companion" className="grid grid-cols-1 sm:grid-cols-2 gap-4 w-full">
        {species.map((s) => (
          <ChoiceTile key={s.id} picked={busy === s.id} disabled={busy !== null} onPick={() => choose(s.id)} data-companion={s.id}>
            <CompanionArt companion={s.id} pose="hero" size="lg" loading={busy === s.id} name={s.name} />
            <span className="text-card-title">{s.name}</span>
            {s.description && <span className="text-caption">{s.description}</span>}
          </ChoiceTile>
        ))}
      </div>
    </StepShell>
  );
}
