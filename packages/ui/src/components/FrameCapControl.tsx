import { useEffect } from 'react';
import { Select } from '@nakama/kit';
import { useSettings } from '../store/settings.ts';
import { FRAME_CAP_CHOICES, shownFrameCap, type CompanionPreferences } from '../lib/companionPrefs.ts';

const LINK_HINT = 'An overlay link ending in fps=30, 60, 120 or uncapped sets its own.';

/**
 * Frame rate (30 / 60 / 120 / Uncapped, 60 while unset): the most frames a second the companion draws. ONE control,
 * rendered on Settings › Streamer and, `compact` (the sentence as a title), in the Companion Studio's scene strip.
 * Saved in companion prefs; the daemon sends it to every renderer (the OBS overlay and the Studio preview) on connect
 * and on change. An overlay link's `fps=` wins on that source.
 */
export function FrameCapControl({ compact = false }: { compact?: boolean }) {
  const prefs = useSettings((s) => s.snapshot?.settings.companion as Partial<CompanionPreferences> | undefined);
  const save = useSettings((s) => s.save);
  useEffect(() => {
    if (!useSettings.getState().snapshot) void useSettings.getState().load();
  }, []);
  const cap = shownFrameCap(prefs?.frameCap ?? null);
  const sentence = `${FRAME_CAP_CHOICES.find((c) => c.id === cap.id)?.sentence ?? ''} ${LINK_HINT}`;
  const pick = (value: string) => {
    const choice = FRAME_CAP_CHOICES.find((c) => String(c.id) === value);
    if (choice) void save({ companion: { frameCap: choice.id } });
  };
  const dropdown = (
    <Select label="Frame rate" value={String(cap.id)} choices={FRAME_CAP_CHOICES.map((c) => ({ id: String(c.id), label: c.label }))}
      onChange={pick} hint={compact ? sentence : undefined} />
  );
  if (compact) return dropdown;
  return (
    <div className="flex flex-col gap-1.5">
      {dropdown}
      <p className="text-caption text-ink-muted">{sentence}</p>
    </div>
  );
}
