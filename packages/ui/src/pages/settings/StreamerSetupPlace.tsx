import { useEffect, useState } from 'react';
import { Btn, Card } from '@nakama/kit';
import { leaveSetupTrial, openSetupTrial } from '../../api/streamerSetup.ts';
import { StreamerSetup } from '../../onboarding/streamer/StreamerSetup.tsx';
import { useProfile } from '../../store/profile.ts';
import { endTrial, startTrial, TRIAL_KEEPALIVE_MS } from './streamerSetupPlace.ts';

export const SET_UP_LABEL = 'Set up streamer mode';
/** Draft words: what the setup does, said before it starts. */
const SET_UP_SENTENCE = 'Put your companion on your stream: connect Streamer.bot for your chat and OBS for the overlay. Your desktop companion stays as it is.';

/**
 * The Streamer tab for a user who is not set up: only "Set up streamer mode". Pressed, the daemon
 * opens the setup's test session and the first run's own streamer setup shows here (onboarding/streamer, reused, not
 * copied). Left at its end or by "Finish later", the trial is finished: a pass sets the streamer up and the full tab
 * shows; a fail shows the daemon's sentence and the offer again. Leaving the place mid-setup closes the test connection.
 */
export function StreamerSetupPlace() {
  const [settingUp, setSettingUp] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    if (!settingUp) return undefined;
    const keep = setInterval(() => void openSetupTrial().catch(() => undefined), TRIAL_KEEPALIVE_MS);
    return () => {
      clearInterval(keep);
      void leaveSetupTrial().catch(() => undefined); // after a finish this closes nothing; mid-setup it closes the test
    };
  }, [settingUp]);

  const begin = async () => {
    setProblem(null);
    const failed = await startTrial();
    if (failed) setProblem(failed);
    else setSettingUp(true);
  };
  const done = async () => {
    const failed = await endTrial(undefined, () => useProfile.getState().load());
    if (failed) {
      setProblem(failed);
      setSettingUp(false);
    }
  };

  if (settingUp) return <StreamerSetup onDone={() => void done()} />;
  return (
    <Card icon="flag" title="Streamer mode is not set up" subtitle={SET_UP_SENTENCE} collapsible={false}>
      <div className="flex flex-col gap-3 items-start">
        {problem && <p role="alert" className="text-caption text-action">{problem}</p>}
        <Btn variant="primary" onClick={() => void begin()}>{SET_UP_LABEL}</Btn>
      </div>
    </Card>
  );
}
