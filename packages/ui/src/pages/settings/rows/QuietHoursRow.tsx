import { TextField } from '@nakama/kit';
import { quietSummary } from '../../../lib/companionPrefs.ts';
import { Row, Switch, type RowProps } from './Row.tsx';

/** Quiet hours: a start and an end, a plain summary, and what quiet silences. */
export function QuietHoursRow({ prefs, save }: RowProps) {
  const quiet = prefs.quietHours;
  const setTime = (key: 'start' | 'end', value: string) => {
    if (value) save({ quietHours: { [key]: value } });
  };
  return (
    <Row
      title="Quiet hours"
      sentence="Your companion rests: no idle thoughts and no reactions to stream alerts, though it still answers when you talk to it."
      below={(
        <div className="flex flex-wrap items-center gap-2">
          <span className="w-32"><TextField type="time" label="Quiet hours start" hideLabel value={quiet.start} disabled={!quiet.enabled} onChange={(v) => setTime('start', v)} /></span>
          <span className="text-body text-ink-muted">to</span>
          <span className="w-32"><TextField type="time" label="Quiet hours end" hideLabel value={quiet.end} disabled={!quiet.enabled} onChange={(v) => setTime('end', v)} /></span>
          <p className="text-caption text-ink-muted ml-auto">{quietSummary(quiet)}</p>
        </div>
      )}
    >
      <Switch on={quiet.enabled} label="Quiet hours" onChange={(on) => save({ quietHours: { enabled: on } })} />
    </Row>
  );
}
