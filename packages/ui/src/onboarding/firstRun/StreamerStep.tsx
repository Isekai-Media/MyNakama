import { useState } from 'react';
import { Btn } from '@nakama/kit';
import { ChoiceTile, StepShell } from './StepShell.tsx';

const CHOICES = [
  { streamer: false, title: 'No', line: 'A little company on your desktop while you work, study or unwind.' },
  { streamer: true, title: 'Yes, I stream', line: 'It keeps you and your community company on stream. OBS and chat are set up next.' },
] as const;

/** "Do you stream?" No is preselected; Yes walks the Streamer.bot and OBS setup next. */
export function StreamerStep({ onAnswer }: { onAnswer: (streamer: boolean) => Promise<void> }) {
  const [streamer, setStreamer] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const proceed = () => {
    setBusy(true);
    setError(null);
    onAnswer(streamer).catch((err: unknown) => setError(err instanceof Error ? err.message : 'Could not save the answer.')).finally(() => setBusy(false));
  };
  return (
    <StepShell
      step="streamer"
      title="Do you stream?"
      line="You can change this later in Settings."
      error={error}
      actions={<Btn variant="primary" size="md" loading={busy} onClick={proceed}>Continue</Btn>}
    >
      <div role="radiogroup" aria-label="Do you stream?" className="grid grid-cols-1 sm:grid-cols-2 gap-4 w-full">
        {CHOICES.map((c) => (
          <ChoiceTile key={c.title} picked={streamer === c.streamer} onPick={() => setStreamer(c.streamer)} data-streamer={c.streamer ? 'yes' : 'no'}>
            <span className="text-card-title">{c.title}</span>
            <span className="text-caption">{c.line}</span>
          </ChoiceTile>
        ))}
      </div>
    </StepShell>
  );
}
