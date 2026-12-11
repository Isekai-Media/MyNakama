import { RowGroup } from '@nakama/kit';
import { useSettings } from '../../store/settings.ts';
import { useProfile } from '../../store/profile.ts';
import { DEFAULT_COMPANION_PREFS, type CompanionPreferencesPatch } from '../../lib/companionPrefs.ts';
import { DESKTOP_UNLOCK_LINE, desktopSettingsLocked } from '../../lib/profile.ts';
import { MonitorRow } from './rows/MonitorRow.tsx';
import { SleepRow } from './rows/SleepRow.tsx';
import { ShowFpsControl } from '../../components/ShowFpsControl.tsx';

/** The desktop settings, in order: Monitor and Sleep are read only by the desktop window (src-tauri/src/presenter_plan.rs);
 *  Show FPS counter is the same one control Settings › Streamer shows (the desktop window and the OBS view both read it).
 *  A new one is one entry. */
export const DESKTOP_ROWS = [MonitorRow, SleepRow, ShowFpsControl] as const;

const WAITING = 'These settings belong to desktop mode. They are kept as you left them and wait here until it arrives.';
const LIVE = 'Where your companion shows on your desktop, when it rests, and its frame rate.';

/**
 * Settings → Desktop: every setting only the desktop window reads. While the daemon does not offer
 * desktop mode (lib/profile.ts) each one is shown with its saved value, locked, and saves nothing; the saved values
 * are never changed by being here.
 */
export function DesktopTab() {
  const snapshot = useSettings((s) => s.snapshot);
  const save = useSettings((s) => s.save);
  const error = useSettings((s) => s.error);
  const offer = useProfile((s) => s.snapshot);
  if (!snapshot) return <p role="status" className="text-caption text-ink-muted">{error ?? 'Loading settings…'}</p>;
  const prefs = snapshot.settings.companion ?? DEFAULT_COMPANION_PREFS;
  const locked = desktopSettingsLocked(offer) ? DESKTOP_UNLOCK_LINE : undefined;
  const saveCompanion = (patch: CompanionPreferencesPatch) => {
    if (!locked) void save({ companion: patch });
  };
  return (
    <div className="flex flex-col gap-3 min-w-0">
      <RowGroup title="Desktop" description={locked ? WAITING : LIVE}>
        {DESKTOP_ROWS.map((RowComponent, i) => (
          <RowComponent key={i} prefs={prefs} save={saveCompanion} locked={locked} />
        ))}
      </RowGroup>
      {error && <p role="alert" className="text-caption text-action">{error}</p>}
    </div>
  );
}
