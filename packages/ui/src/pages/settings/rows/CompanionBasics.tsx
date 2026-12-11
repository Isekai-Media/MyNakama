import { useSettings } from '../../../store/settings.ts';
import { DEFAULT_COMPANION_PREFS, type CompanionPreferencesPatch } from '../../../lib/companionPrefs.ts';
import { SizeRow } from './SizeRow.tsx';
import { QuietHoursRow } from './QuietHoursRow.tsx';
import { BubbleFollowRow } from './BubbleFollowRow.tsx';

/** Size and Quiet hours (once loose on General), at the top of the Companion topic; each saves a companion patch. */
export function CompanionBasics() {
  const snapshot = useSettings((s) => s.snapshot);
  const save = useSettings((s) => s.save);
  if (!snapshot) return null;
  const prefs = snapshot.settings.companion ?? DEFAULT_COMPANION_PREFS;
  const saveCompanion = (patch: CompanionPreferencesPatch) => void save({ companion: patch });
  return (
    <>
      <SizeRow prefs={prefs} save={saveCompanion} />
      <QuietHoursRow prefs={prefs} save={saveCompanion} />
      <BubbleFollowRow prefs={prefs} save={saveCompanion} />
    </>
  );
}
