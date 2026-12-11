import { useVoiceControl } from '../../api/voiceControl.ts';
import { VOICE_CONTROLS } from './voiceControls.ts';
export function VoiceControlRow({ readOnly = false }: { readOnly?: boolean }) {
  const state = useVoiceControl();
  return <div className="chat-window-voice-controls" aria-label="Voice controls" data-readonly={readOnly}>
    <span role="status">voice: {state ? state.error ? 'unavailable' : state.mode : 'unknown'}{state?.changing ? ' — changing' : ''}</span>
    {VOICE_CONTROLS.map(({ id, Component }) => <Component key={id} state={state} readOnly={readOnly} />)}
    {state?.error && <span role="alert">{state.error}</span>}
  </div>;
}
