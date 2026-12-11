import { useSettings } from '../../../store/settings.ts';
import { useProfile } from '../../../store/profile.ts';
import type { KnownProfile } from '../../../lib/profile.ts';
import type { CompanionPreferences } from '../../../lib/companionPrefs.ts';
import { Switch } from '../rows/Row.tsx';

type SwitchField = 'stretchReminder' | 'goodMorning' | 'bedtime' | 'quietWhileGaming';

interface CompanionSwitchDef {
  field: SwitchField;
  label: string;
  /** One plain sentence under the label. */
  sentence: string;
  /** What an unset switch means on this profile (the daemon applies the same rule). */
  unset: (profile: KnownProfile) => boolean;
}

const onAtADesk = (profile: KnownProfile) => profile !== 'streamer';

/** Settings → More → Companion: the companion's everyday habits, one switch each. */
export const COMPANION_SWITCHES: readonly CompanionSwitchDef[] = [
  {
    field: 'stretchReminder',
    label: 'Remind me to stretch',
    sentence: 'After about two hours at the desk your companion stretches until you take a break, and it stays quiet on a stream.',
    unset: onAtADesk,
  },
  {
    field: 'goodMorning',
    label: 'Say good morning',
    sentence: 'The first time you sit down after a night away your companion wakes up, stretches and greets you by the name you gave it, and after an hour or two away it looks up to see you back.',
    unset: onAtADesk,
  },
  {
    field: 'bedtime',
    label: 'Go to sleep in quiet hours',
    sentence: 'When your quiet hours begin your companion says good night if you are still here and settles down to sleep, and it wakes gently when they end.',
    unset: () => true,
  },
  {
    field: 'quietWhileGaming',
    label: 'Quiet while I game',
    sentence: 'While a game is in front your companion keeps its thoughts to itself, but it stays lively and still answers your chat, alerts and you.',
    unset: () => true,
  },
];

function CompanionSwitch({ def }: { def: CompanionSwitchDef }) {
  const setting = useSettings((s) => (s.snapshot?.settings.companion as Partial<CompanionPreferences> | undefined)?.[def.field] ?? null);
  const save = useSettings((s) => s.save);
  const profile = useProfile((s) => s.profile);
  const on = setting ?? def.unset(profile);
  return (
    <div className="flex items-start justify-between gap-4">
      <span className="flex flex-col min-w-0">
        <span className="text-body text-ink">{def.label}</span>
        <span className="text-caption text-ink-muted">{def.sentence}</span>
      </span>
      <Switch on={on} label={def.label} onChange={(next) => void save({ companion: { [def.field]: next } })} />
    </div>
  );
}

export function CompanionSwitches() {
  return (
    <>
      {COMPANION_SWITCHES.map((def) => (
        <CompanionSwitch key={def.field} def={def} />
      ))}
    </>
  );
}
