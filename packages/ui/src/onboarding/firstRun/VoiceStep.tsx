import { useState } from 'react';
import { Btn } from '@nakama/kit';
import { VOICE_INSTALL_QUESTION } from '@nakama/contracts/voice';
import { useVoiceInstall } from '../../voice/install/useVoiceInstall.ts';
import { VoiceInstallPanel } from '../../voice/install/VoiceInstallPanel.tsx';
import { StepShell } from './StepShell.tsx';

/**
 * The voice: the voice install's own question with its size. Yes starts the install behind the flow and moves on at once (its
 * progress shows under the later steps); No keeps text mode, with the install offered again later. A voice already on
 * this PC (or an install already running or stopped) is shown as it is, and Continue goes on.
 */
export function VoiceStep({ onAnswer, onContinue }: { onAnswer: (yes: boolean) => Promise<void>; onContinue: (phase: string) => void }) {
  const { view } = useVoiceInstall();
  const [busy, setBusy] = useState(false);
  const answer = (yes: boolean) => {
    setBusy(true);
    void onAnswer(yes).finally(() => setBusy(false));
  };
  if (view && view.phase !== 'offer') {
    return (
      <StepShell step="voice" title={view.phase === 'ready' ? 'Your companion has its voice.' : 'Your companion’s voice'}
        actions={<Btn variant="primary" size="md" onClick={() => onContinue(view.phase)}>Continue</Btn>}>
        <div className="w-full max-w-md text-left"><VoiceInstallPanel /></div>
      </StepShell>
    );
  }
  return (
    <StepShell
      step="voice"
      title="Should your companion talk out loud?"
      line={VOICE_INSTALL_QUESTION}
      actions={(
        <>
          <Btn variant="quiet" size="md" disabled={busy || !view} onClick={() => answer(false)}>No, text only</Btn>
          <Btn variant="primary" size="md" disabled={!view} loading={busy} onClick={() => answer(true)} autoFocus>Yes, install it</Btn>
        </>
      )}
    >
      <p className="text-caption text-ink-muted">It installs in the background while you carry on. Without it, your companion talks in text, and you can install the voice later in Settings.</p>
    </StepShell>
  );
}
