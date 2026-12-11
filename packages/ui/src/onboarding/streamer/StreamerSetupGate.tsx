import { useEffect, type ReactNode } from 'react';
import { useProfile } from '../../store/profile.ts';
import { useStreamerSetup } from '../../store/streamerSetup.ts';
import { setupShown } from '../../lib/streamerSetup.ts';
import { streamerFacts } from '../../lib/profile.ts';
import { StreamerSetup } from './StreamerSetup.tsx';
import '../onboarding.css';

/** After the first run, the setup of a streamer who set up (live or not) fills the window while it is due (once) or opened again
 *  from the Streamer tab; otherwise the app. It never waits on the daemon: unknown shows the app. */
export function StreamerSetupGate({ children }: { children: ReactNode }) {
  const setUp = useProfile((s) => streamerFacts(s.snapshot).setUp);
  const view = useStreamerSetup((s) => s.view);
  const opened = useStreamerSetup((s) => s.opened);
  useEffect(() => {
    const controller = new AbortController();
    void useStreamerSetup.getState().load(controller.signal);
    return () => controller.abort();
  }, []);
  if (!setupShown({ setUp, due: view?.due ?? false, opened })) return children;
  return (
    <div className="nakama-onboarding">
      <StreamerSetup />
    </div>
  );
}
