import { useState } from 'react';
import { Btn } from '@nakama/kit';
import { chooseVoiceMode, type VoiceControlSnapshot, type VoiceMode } from '../../api/voiceControl.ts';
export interface VoiceControlProps { state: VoiceControlSnapshot | null; readOnly: boolean }
export function VoiceModuleControl({ state, readOnly }: VoiceControlProps) {
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  if (readOnly) return null;
  const change = async (mode: VoiceMode) => {
    setSending(true); setError(null);
    try { await chooseVoiceMode(mode); }
    catch (e) { setError(e instanceof Error ? e.message : 'Could not change voice'); }
    finally { setSending(false); }
  };
  const disabled = !state || state.changing || sending;
  return <>
    <Btn variant="secondary" disabled={disabled || state?.mode === 'off'} onClick={() => void change(state?.mode === 'muted' ? 'on' : 'muted')}>
      {state?.mode === 'muted' ? 'Unmute' : 'Mute'}
    </Btn>
    <Btn variant="secondary" disabled={disabled} onClick={() => void change(state?.mode === 'off' || state?.error ? 'on' : 'off')}>
      {state?.error ? 'Retry voice' : state?.mode === 'off' ? 'Start voice' : 'Stop voice'}
    </Btn>
    {error && <span role="alert">{error}</span>}
  </>;
}
