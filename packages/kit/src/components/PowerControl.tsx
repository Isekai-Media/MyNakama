import { Btn } from './Btn.tsx';
import { Icon } from './icons.tsx';

/** The persona's process state, the same four words as Nakama's `PersonaRuntimeState`. */
export type RuntimeState = 'stopped' | 'spawning' | 'running' | 'error';

const POWER: Record<RuntimeState, { label: string; variant: 'primary' | 'secondary' | 'danger'; icon: 'play' | 'stop' | 'refresh' }> = {
  stopped: { label: 'Start', variant: 'primary', icon: 'play' },
  spawning: { label: 'Starting', variant: 'primary', icon: 'play' },
  running: { label: 'Stop', variant: 'secondary', icon: 'stop' },
  error: { label: 'Retry', variant: 'danger', icon: 'refresh' },
};

/** The ONE control that turns a companion On or Off (the read of the concepts: no second toggle beside it).
 *  It says what a press does next; `spawning` shows it working and takes no press. */
export function PowerControl({ state, onPress, subject, full = false, disabled = false }: {
  state: RuntimeState;
  onPress?: (state: RuntimeState) => void;
  /** Whose power it is, for the accessible name ("Start Tovar"). */
  subject?: string;
  full?: boolean;
  /** Held: another turn-on or turn-off is on its way, so this one takes no press until it settles. */
  disabled?: boolean;
}) {
  const p = POWER[state];
  return (
    <Btn
      variant={p.variant}
      size="md"
      data-kit="power-control"
      data-state={state}
      loading={state === 'spawning'}
      disabled={disabled}
      icon={<Icon name={p.icon} />}
      aria-label={subject ? `${p.label} ${subject}` : p.label}
      onClick={() => onPress?.(state)}
      className={full ? 'w-full' : ''}
    >
      {p.label}
    </Btn>
  );
}
