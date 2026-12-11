import { Btn } from '@nakama/kit';
import { Icon } from '@nakama/kit';
import { STUDIO_COPY } from '../../lib/companionStudio.ts';
import { alertEvent, pressedReaction, type ReportedReaction } from '../../lib/companionBehaviour.ts';
import { Switch } from '../settings/rows/Row.tsx';
import { TEST_ALERTS, TEST_MANEUVERS } from './alerts.ts';

export type TestAlert = (typeof TEST_ALERTS)[number];
export type TestManeuver = (typeof TEST_MANEUVERS)[number];

const GROUP_LABEL = 'text-[10px] font-semibold text-ink-muted uppercase tracking-wider';

/**
 * The stream event buttons in the Movements tab, as the test controls for the companion's reactions: each fires a real alert (it reaches
 * the stream too), and a pressed one shows under its label the variant the preview's engine reports it played, a dash
 * until then. The preview draws its own variant: the OBS source may draw another. `pressedAt` is the reaction count at
 * each press, by alert kind. Under them: Roll and Flip (contract M1, the engine's answer is the readout line), and the
 * "Speak test lines" switch (contract S1: off, a test alert plays the body and speaks no line).
 */
export function TestControls({ pressedAt, reaction, onPress, speak, onSpeak, onManeuver }: {
  pressedAt: Readonly<Record<string, number>>;
  reaction: ReportedReaction | null;
  onPress: (alert: TestAlert) => void;
  speak: boolean;
  onSpeak: (on: boolean) => void;
  onManeuver: (maneuver: TestManeuver) => void;
}) {
  return (
    <div className="flex flex-col items-start gap-2">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="text-caption text-ink-muted">{STUDIO_COPY.alertsReachStream}</span>
        <span className="flex items-center gap-1.5" title={STUDIO_COPY.speakTestLinesSentence}>
          <span className="text-caption text-ink-muted">{STUDIO_COPY.speakTestLines}</span>
          <Switch on={speak} label={STUDIO_COPY.speakTestLines} onChange={onSpeak} />
        </span>
      </div>
      <div className="flex flex-wrap items-start gap-2" title={STUDIO_COPY.testControlsSentence}>
        {TEST_ALERTS.map((a) => {
          const shown = pressedReaction(alertEvent(a.kind), pressedAt[a.kind], reaction);
          return (
            <div key={a.kind} className="flex flex-col items-center gap-0.5">
              <Btn variant="positive" icon={<Icon name={a.icon} />} data-alert={a.kind} onClick={() => onPress(a)}>
                {a.label}
              </Btn>
              {shown !== null && (
                <span data-played={a.kind} className="text-caption text-ink-muted max-w-24 truncate" title="The variant it played in this preview">
                  {shown}
                </span>
              )}
            </div>
          );
        })}
      </div>
      <div className="flex flex-wrap items-center gap-2" title={STUDIO_COPY.maneuversSentence}>
        <span className={GROUP_LABEL}>{STUDIO_COPY.maneuvers}</span>
        {TEST_MANEUVERS.map((m) => (
          <Btn key={m.clip} variant="neutral" icon={<Icon name={m.icon} />} data-maneuver={m.clip} onClick={() => onManeuver(m)}>
            {m.label}
          </Btn>
        ))}
      </div>
    </div>
  );
}
