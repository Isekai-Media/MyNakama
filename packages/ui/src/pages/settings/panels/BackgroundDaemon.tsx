import { useEffect, useState } from 'react';
import { readDaemonOwner, type DaemonOwner } from '../../../lib/daemonOwner.ts';
import { stopDaemon } from '../../../api/daemon.ts';
import { Btn } from '@nakama/kit';

export const ATTACHED_SENTENCE =
  'This window is using a Nakama daemon it did not start, so quitting the window leaves it running, and it keeps serving your OBS overlay.';
export const CONFIRM_SENTENCE = 'Stop it? This window and your OBS overlay go quiet until Nakama starts again.';
export const STOPPED_SENTENCE = 'Stopped. Your OBS overlay goes dark; start Nakama again to bring it back.';
export const STOP_LABEL = 'Stop the background daemon';


type StopPhase = 'idle' | 'confirm' | 'stopping' | 'stopped' | 'failed';

export interface BackgroundDaemonViewProps {
  owner: DaemonOwner;
  phase: StopPhase;
  onAsk: () => void;
  onStop: () => void;
  onKeep: () => void;
}

/** Shown only for an attached daemon: a daemon the app owns is stopped by quitting, and with no
 *  shell (a browser) there is no window to quit. */
export function BackgroundDaemonView({ owner, phase, onAsk, onStop, onKeep }: BackgroundDaemonViewProps) {
  if (owner !== 'attached') return null;
  return (
    <div className="flex flex-col gap-2 pt-1">
      <dt className="text-caption text-ink-muted">Background daemon</dt>
      <dd className="text-body text-ink">{ATTACHED_SENTENCE}</dd>
      {(phase === 'idle' || phase === 'failed') && <span><Btn variant="secondary" onClick={onAsk}>{STOP_LABEL}</Btn></span>}
      {(phase === 'confirm' || phase === 'stopping') && (
        <>
          <p className="text-caption text-ink-muted">{CONFIRM_SENTENCE}</p>
          <div className="flex gap-2">
            <Btn variant="danger" disabled={phase === 'stopping'} onClick={onStop}>{STOP_LABEL}</Btn>
            <Btn variant="secondary" disabled={phase === 'stopping'} onClick={onKeep}>Keep it running</Btn>
          </div>
        </>
      )}
      {phase === 'stopped' && <p role="status" className="text-caption text-ok">{STOPPED_SENTENCE}</p>}
      {phase === 'failed' && (
        <p role="alert" className="text-caption text-action">The daemon did not stop. Try again, or close the tool that started it.</p>
      )}
    </div>
  );
}

/** Settings → About: "Stop the background daemon", for a daemon this window attached to. */
export function BackgroundDaemon() {
  const [owner, setOwner] = useState<DaemonOwner>('unknown');
  const [phase, setPhase] = useState<StopPhase>('idle');
  useEffect(() => {
    let live = true;
    void readDaemonOwner().then((o) => { if (live) setOwner(o); });
    return () => { live = false; };
  }, []);
  const stop = () => {
    setPhase('stopping');
    stopDaemon().then(() => setPhase('stopped'), () => setPhase('failed'));
  };
  return (
    <BackgroundDaemonView
      owner={owner}
      phase={phase}
      onAsk={() => setPhase('confirm')}
      onStop={stop}
      onKeep={() => setPhase('idle')}
    />
  );
}
