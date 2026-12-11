import { useEffect } from 'react';
import { Btn, Card, Icon } from '@nakama/kit';
import { isTauri } from '../lib/daemon.ts';
import { scheduleUpdateCheck, useAppUpdate, type UpdatePhase } from '../store/appUpdate.ts';

export const INSTALL_LABEL = 'Update and restart';
export const LATER_LABEL = 'Later';
export const DISMISS_LABEL = 'Dismiss';
export const KEEPS_RUNNING = 'Nakama keeps running on this version.';

/**
 * The "update available" notice in the main window: the new version and its release notes, one button that
 * downloads, verifies, installs and restarts, and a plain sentence when a check or an install fails. It holds the
 * window's one update check, scheduled after the start (store/appUpdate.ts). Release notes are shown as text.
 */
export function UpdateNotice() {
  useEffect(() => (isTauri() ? scheduleUpdateCheck() : undefined), []);
  const phase = useAppUpdate((s) => s.phase);
  const install = useAppUpdate((s) => s.install);
  const dismiss = useAppUpdate((s) => s.dismiss);
  return <UpdateNoticeView phase={phase} onInstall={() => void install()} onDismiss={dismiss} />;
}

export function UpdateNoticeView({ phase, onInstall, onDismiss }: { phase: UpdatePhase; onInstall: () => void; onDismiss: () => void }) {
  if (phase.kind === 'idle' || phase.kind === 'dismissed') return null;
  return (
    <div className="fixed top-4 right-4 z-50 max-w-md" data-update={phase.kind} role={phase.kind === 'failed' ? 'alert' : 'status'}>
      {phase.kind === 'failed' ? (
        <Card collapsible={false} icon="alert"
          title={phase.stage === 'check' ? 'Could not check for updates' : `The update to ${phase.info?.version ?? 'the new version'} did not go through`}
          actions={<Btn variant="quiet" onClick={onDismiss}>{DISMISS_LABEL}</Btn>}>
          <p className="text-caption text-ink">{phase.message}</p>
          <p className="text-caption text-ink-muted">{KEEPS_RUNNING}</p>
        </Card>
      ) : (
        <Card tone="attention" collapsible={false} icon="sparkle"
          title={`Nakama ${phase.info.version} is available`} subtitle={`You have ${phase.info.currentVersion}`}
          actions={<>
            <Btn variant="primary" icon={<Icon name="refresh" />} loading={phase.kind === 'installing'} onClick={onInstall}>{INSTALL_LABEL}</Btn>
            {/* Later only hides the notice; a download in flight carries on, and a failure still shows. */}
            <Btn variant="quiet" onClick={onDismiss}>{LATER_LABEL}</Btn>
          </>}>
          {phase.info.notes && (
            <p className="text-caption text-ink-muted whitespace-pre-wrap break-words max-h-40 overflow-y-auto">{phase.info.notes}</p>
          )}
          {phase.kind === 'installing' && (
            <p className="text-caption text-ink-muted">Downloading and checking the update. Nakama restarts on the new version when it is done.</p>
          )}
        </Card>
      )}
    </div>
  );
}
