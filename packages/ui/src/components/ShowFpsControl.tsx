import { useEffect } from 'react';
import { SettingRow, Toggle } from '@nakama/kit';
import { useSettings } from '../store/settings.ts';
import { SHOW_FPS_COPY, type CompanionPreferences, type CompanionPreferencesPatch } from '../lib/companionPrefs.ts';

/** A desktop row hands its prefs, its save and its lock; Settings › Streamer hands nothing and the store is read. */
export interface ShowFpsControlProps {
  prefs?: CompanionPreferences;
  save?: (patch: CompanionPreferencesPatch) => void;
  /** Set when the row is shown but cannot be changed yet: the one line saying what unlocks it. */
  locked?: string;
}

/**
 * Show FPS counter (off by default): ONE switch and one stored value (companion prefs `showFps`), shown in Settings ›
 * Desktop as a desktop row and beside Frame rate in Settings › Streamer, the way FrameCapControl sits in two places.
 * The daemon sends it to every renderer page on the avatar channel; the page's FpsCounter shows or hides itself.
 */
export function ShowFpsControl({ prefs, save, locked }: ShowFpsControlProps = {}) {
  const stored = useSettings((s) => s.snapshot?.settings.companion as Partial<CompanionPreferences> | undefined);
  const storeSave = useSettings((s) => s.save);
  useEffect(() => {
    if (!prefs && !useSettings.getState().snapshot) void useSettings.getState().load();
  }, [prefs]);
  const on = (prefs ?? stored)?.showFps === true;
  const put = save ?? ((patch: CompanionPreferencesPatch) => void storeSave({ companion: patch }));
  return (
    <SettingRow
      label={SHOW_FPS_COPY.label}
      help={SHOW_FPS_COPY.sentence}
      note={locked}
      control={<Toggle checked={on} label={SHOW_FPS_COPY.label} disabled={Boolean(locked)} onChange={locked ? undefined : (next) => put({ showFps: next })} />}
    />
  );
}
