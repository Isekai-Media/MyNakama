import { Segmented } from '@nakama/kit';
import { DATA_CLI_TIMER_CHOICES, DATA_CLI_TIMER_LIMITS, readDataCliTimers, type DataCliTimers } from '@nakama/contracts/settings';
import { useSettings } from '../../../store/settings.ts';
import { Row } from './Row.tsx';

type Timer = keyof DataCliTimers;

/** The plain line under each timer (draft wording). */
export const DATA_CLI_TIMER_WORDS: Record<Timer, string> = {
  digestEveryMin:
    'How often your companion writes a short summary of the stream so far. A shorter time is not offered because the helper shares an hourly budget with your own questions.',
  passEveryMin:
    'How often your companion sorts what was said into its notes. A shorter time is not offered because the helper shares an hourly budget with your own questions.',
};

const TITLES: Record<Timer, string> = { digestEveryMin: 'Session summary', passEveryMin: 'Sorting into notes' };

/** Off, then every offered time at or above this timer's floor (the budget pin is `secondBrain/timerBudget.test.ts`). */
export function timerChoices(timer: Timer): Array<{ id: number; label: string }> {
  const floor = DATA_CLI_TIMER_LIMITS[timer].floor;
  return DATA_CLI_TIMER_CHOICES.filter((m) => m === 0 || m >= floor).map((m) => ({ id: m, label: m === 0 ? 'Off' : `${m} min` }));
}

/** The data CLI's two timers (General → Brain): the saved value, clamped on read; a pick saves that one timer. */
export function DataCliTimersRow() {
  // The raw stored value is selected (a stable reference); the clamp runs outside the selector.
  const timers = readDataCliTimers(useSettings((s) => s.snapshot?.settings.dataCli));
  const save = useSettings((s) => s.save);
  return (
    <>
      {(Object.keys(TITLES) as Timer[]).map((timer) => (
        <Row key={timer} title={TITLES[timer]} sentence={DATA_CLI_TIMER_WORDS[timer]}>
          <Segmented
            label={TITLES[timer]}
            hideLabel
            choices={timerChoices(timer)}
            value={timers[timer]}
            isDefault={timers[timer] === DATA_CLI_TIMER_LIMITS[timer].default}
            onPick={(min) => void save({ dataCli: { [timer]: min } })}
          />
        </Row>
      ))}
    </>
  );
}
