import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ListRow, Segmented } from '@nakama/kit';
import { usePersonas } from '../../store/personas.ts';
import { useRuntime } from '../../store/runtime.ts';
import { useConnection } from '../../store/connection.ts';
import { useListen } from '../../voice/VoicePlayer.tsx';
import { outputLabel } from '../../voice/listenState.ts';
import { useVoiceOutput, chooseVoiceOutput, VOICE_OUTPUT_HELP, type VoiceOutput } from '../../api/voiceOutput.ts';
import { useVoiceControl } from '../../api/voiceControl.ts';
import { listenDestination } from '../../adapters/streamer.ts';
import { VoiceControlRow } from '../chatWindow/VoiceControlRow.tsx';
import '../chatWindow/chatWindow.css';
import { personaShownName } from '../../hooks/usePersonaNameMap.ts';

const OUTPUTS: ReadonlyArray<{ id: VoiceOutput; label: string }> = [
  { id: 'here', label: 'Here' }, { id: 'obs', label: 'Through OBS' }, { id: 'both', label: 'Both' },
];

export function ListenControl() {
  const { byId, order, refresh, error: readError } = usePersonas();
  const { rendererId, error: playerError } = useListen();
  const output = useVoiceOutput();
  const control = useVoiceControl();
  const runtime = useRuntime(s => s.byId);
  const daemon = useConnection(s => s.daemon);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { void refresh(); }, [refresh]);
  async function choose(next: VoiceOutput) {
    setBusy('output'); setError(null);
    try { await chooseVoiceOutput(next); }
    catch (e) { setError(e instanceof Error ? e.message : 'Could not save voice output'); }
    finally { setBusy(null); }
  }
  // The controls and the personas' rows sit side by side on a wide window, so the card is half as tall
  // and has no large empty space.
  return <section className="grid grid-cols-1 xl:grid-cols-2 gap-x-6 gap-y-2 min-w-0" aria-label="Listen">
    <div className="flex flex-col gap-2 min-w-0">
    <h3 className="type-subheader">Listen</h3>
    <VoiceControlRow />
    <Segmented label="Voice output" choices={OUTPUTS} value={output?.choice ?? null} isDefault={output?.choice === 'here'}
      disabled={!output || busy !== null} onPick={(next) => void choose(next)} />
    {!output && <p className="type-hint">Connection unknown</p>}
    <p className="type-hint">{VOICE_OUTPUT_HELP}</p>
    </div>
    <div className="flex flex-col gap-2 min-w-0">
    {order.length === 0 && <p className="type-hint">Add a persona to choose what it reads aloud.</p>}
    {order.map(id => {
      const persona = byId[id];
      if (!persona) return null;
      const where = listenDestination({
        daemon, control, running: runtime[id]?.state === 'running',
        readAloud: !!persona.avatar?.tts?.enabled && persona.avatar?.voice?.enabled !== false,
        playing: outputLabel(output, rendererId),
      });
      return <ListRow key={id} icon="volume" title={personaShownName(persona)}
        detail={where.editor ? undefined : where.text}
        below={where.editor ? <span role="status" className="type-hint">nowhere — <Link className="underline" to={`/personas/${encodeURIComponent(id)}`}>{where.text}</Link></span> : undefined} />;
    })}
    <p className="type-hint">Reads the enabled categories while the persona is on. Listen never starts it. Changing output stops the current line.</p>
    {(error || readError || playerError) && <p role="alert" className="text-body text-attention">{error || readError || playerError}</p>}
    </div>
  </section>;
}
