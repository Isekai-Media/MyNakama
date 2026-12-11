import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useStreamerSetup } from '../../store/streamerSetup.ts';
import { SETUP_STEP_COPY, STREAMER_SETUP_STEPS } from '../../lib/streamerSetup.ts';
import { StageStep } from './StageStep.tsx';
import { ObsStep } from './ObsStep.tsx';
import { ChatStep } from './ChatStep.tsx';
import type { StepProps } from './StepFooter.tsx';

const STEP_SCREENS = { stage: StageStep, obs: ObsStep, chat: ChatStep } as const;

/** The one line about where the companion's notes live (the Nakama Knowledge Root contract), and where to choose it. */
export const KNOWLEDGE_MENTION = "Your companion's second brain is a folder you own.";
export const KNOWLEDGE_SETTINGS_PATH = '/settings/more/knowledge';

/**
 * The streamer setup after the hatch: where it stands, into OBS, chat. Every step is skippable (a
 * skipped step stays on the Streamer tab's "Finish setting up"); the last step, or "Finish later",
 * leaves it. Inside the first run (`onDone`) it shows right after "Yes, I stream" and hands back to the flow
 * when it is left; the Settings link is not shown there (the first run covers the app until it is done).
 */
export function StreamerSetup({ onDone }: { onDone?: () => void } = {}) {
  const [index, setIndex] = useState(0);
  const patch = useStreamerSetup((s) => s.patch);
  const leaveSetup = useStreamerSetup((s) => s.leave);
  const leave = async () => {
    try {
      await leaveSetup();
    } finally {
      onDone?.(); // a setup that could not be marked left still never holds the first run
    }
  };
  const step = STREAMER_SETUP_STEPS[index]!;
  const last = index === STREAMER_SETUP_STEPS.length - 1;

  const onNext = async (finished: boolean) => {
    if (finished) await patch({ finished: step }).catch(() => undefined);
    if (last) await leave();
    else setIndex(index + 1);
  };

  const Screen: (props: StepProps) => ReturnType<typeof StageStep> = STEP_SCREENS[step];
  const copy = SETUP_STEP_COPY[step];
  return (
    <div className="nakama-onboarding__centre">
      <div className="w-full max-w-3xl flex items-center justify-between">
        <span className="text-xs text-ink-muted">{`Step ${index + 1} of ${STREAMER_SETUP_STEPS.length}`}</span>
        <button type="button" onClick={() => void leave()} className="text-sm text-ink-muted hover:text-ink">
          Finish later
        </button>
      </div>
      <h1 className="mt-6 text-3xl font-bold tracking-tight text-center">{copy.title}</h1>
      <p className="mt-2 text-sm text-ink-muted text-center">{copy.sentence}</p>
      <div className="mt-8 w-full max-w-3xl flex flex-col items-center gap-5">
        <Screen onNext={onNext} last={last} />
      </div>
      {!onDone && <p className="mt-8 text-xs text-ink-muted text-center">
        {KNOWLEDGE_MENTION}{' '}
        {/* The setup shows over the app: leaving it first lets the Settings page show (the step can be finished later). */}
        <Link to={KNOWLEDGE_SETTINGS_PATH} onClick={() => void leave()} className="underline hover:text-ink">
          Choose the folder
        </Link>
      </p>}
    </div>
  );
}
