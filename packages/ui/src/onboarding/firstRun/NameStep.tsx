import { useState } from 'react';
import { Btn, TextField } from '@nakama/kit';
import { StepShell } from './StepShell.tsx';

/** "What should I call you?" Continue keeps the name; an empty field or Skip keeps none (the neutral wording). */
export function NameStep({ initial, onAnswer }: { initial: string; onAnswer: (raw: string) => Promise<void> }) {
  const [value, setValue] = useState(initial);
  const [busy, setBusy] = useState(false);
  const answer = (raw: string) => {
    setBusy(true);
    void onAnswer(raw).finally(() => setBusy(false));
  };
  return (
    <StepShell
      step="name"
      title="What should I call you?"
      line="Your companion greets you by this name. You can change it later in Settings."
      actions={(
        <>
          <Btn variant="quiet" size="md" disabled={busy} onClick={() => answer('')}>Skip</Btn>
          <Btn variant="primary" size="md" loading={busy} onClick={() => answer(value)}>Continue</Btn>
        </>
      )}
    >
      <form className="w-full max-w-sm text-left" onSubmit={(e) => { e.preventDefault(); answer(value); }}>
        <TextField label="Your name" value={value} onChange={setValue} placeholder="Your name" />
      </form>
    </StepShell>
  );
}
