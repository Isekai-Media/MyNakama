import { Btn, StepProgress } from '@nakama/kit';
import { VOICE_NOT_INSTALLED_ACTION } from '@nakama/contracts/voice';
import { useVoiceInstall } from './useVoiceInstall.ts';
import { installSteps, sizeSentence } from './progress.ts';

/**
 * THE VOICE INSTALL, as one reusable panel (the first run, the mic rule and the Settings place show this one):
 * the size, the install's steps and bytes, the daemon's plain failure sentence with Retry (it resumes), and the Install button
 * while none is on this PC. `compact` is the one line a later screen shows while the install runs behind it (nothing
 * when there is nothing to say). Nothing here blocks the user: text mode stays whatever the install does.
 */
export function VoiceInstallPanel({ compact = false, offerInstall = true }: {
  compact?: boolean;
  /** Show the Install button while no voice is installed (a screen that asks its own question turns it off). */
  offerInstall?: boolean;
}) {
  const { snapshot, view, error, start } = useVoiceInstall();
  if (!view || !snapshot) {
    if (compact) return null;
    return <p role="status" className="text-caption text-ink-muted">{error ?? 'Checking the voice…'}</p>;
  }
  if (compact) {
    if (view.phase === 'running') return <p role="status" data-voice-install="running" className="text-caption text-ink-muted">{`Voice: ${view.line}${view.percent === null ? '' : ` (${view.percent}%)`}`}</p>;
    if (view.phase === 'failed') {
      return (
        <div data-voice-install="failed" className="flex items-center gap-3">
          <p role="alert" className="text-caption text-attention">{`Voice: ${view.line}`}</p>
          <Btn variant="quiet" size="sm" onClick={() => void start()}>Retry</Btn>
        </div>
      );
    }
    return null;
  }
  return (
    <div data-voice-install={view.phase} className="w-full flex flex-col gap-3">
      {view.phase === 'offer' && <p className="text-body text-ink-muted">{sizeSentence(snapshot)}</p>}
      {(view.phase === 'running' || view.phase === 'failed') && <StepProgress steps={installSteps(snapshot)} label="Voice install" />}
      {view.phase === 'running' && <p role="status" className="text-caption text-ink-muted">{view.percent === null ? view.line : `${view.line} (${view.percent}%)`}</p>}
      {view.phase === 'ready' && <p className="text-body text-ink-muted">{view.line}</p>}
      {view.phase === 'failed' && (
        <div className="flex items-center gap-3">
          <p role="alert" className="text-body text-attention">{`${view.line} Your companion still talks in text meanwhile.`}</p>
          <Btn variant="secondary" size="sm" onClick={() => void start()}>Retry</Btn>
        </div>
      )}
      {view.phase === 'offer' && offerInstall && (
        <div><Btn variant="primary" size="sm" onClick={() => void start()}>{VOICE_NOT_INSTALLED_ACTION}</Btn></div>
      )}
      {error && <p role="alert" className="text-caption text-action">{error}</p>}
    </div>
  );
}
