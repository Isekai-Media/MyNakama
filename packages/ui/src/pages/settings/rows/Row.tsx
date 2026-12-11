import type { ReactNode } from 'react';
import { SettingRow, Toggle } from '@nakama/kit';
import type { CompanionPreferences, CompanionPreferencesPatch } from '../../../lib/companionPrefs.ts';

/** What every settings row gets: the companion preferences, and a save for its own part. */
export interface RowProps {
  prefs: CompanionPreferences;
  save: (patch: CompanionPreferencesPatch) => void;
  /** Set when the row is shown but cannot be changed yet: the one line saying what unlocks it. */
  locked?: string;
}

/** One setting (the kit's SettingRow, its Settings page in the gallery): a title, one plain sentence, the control on
 *  the right (under the words on a narrow window), anything wider below, and for a locked row the one line saying
 *  what unlocks it. */
export function Row({ title, sentence, children, below, locked }: { title: string; sentence: string; children: ReactNode; below?: ReactNode; locked?: string }) {
  return <SettingRow label={title} help={sentence} control={children ?? undefined} below={below} note={locked} />;
}

/** An on/off switch (the kit's Toggle) with its state announced. Disabled, it still shows its state and changes nothing. */
export function Switch({ on, label, onChange, disabled = false }: { on: boolean; label: string; onChange: (on: boolean) => void; disabled?: boolean }) {
  return <Toggle checked={on} label={label} disabled={disabled} onChange={disabled ? undefined : onChange} />;
}
