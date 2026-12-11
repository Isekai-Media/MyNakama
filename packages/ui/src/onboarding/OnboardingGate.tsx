import { useEffect, type ReactNode } from 'react';
import { useLocation } from 'react-router-dom';
import { useOnboarding } from '../store/onboarding.ts';
import { Onboarding } from './Onboarding.tsx';
import { ArriveStep } from './ArriveStep.tsx';

/** A Brain's CLI page (`brainCliPath`): where its start-up question is answered. */
const BRAIN_CLI_PATH = /^\/personas\/[^/]+\/cli\/?$/;

/**
 * The first run (or a re-run from Settings) fills the window; then, for a desktop first run, the Arrive card;
 * otherwise the app. While it asks the daemon it shows nothing, so a fresh install never flashes the app first.
 * A Brain that asks a question during the first run is answered in its CLI page: the gate lets that one page through
 * and keeps the first run mounted behind it, so leaving the page returns to the same step.
 */
export function OnboardingGate({ children }: { children: ReactNode }) {
  const phase = useOnboarding((s) => s.phase);
  const { pathname } = useLocation();
  useEffect(() => {
    const controller = new AbortController();
    void useOnboarding.getState().load(controller.signal);
    return () => controller.abort();
  }, []);
  if (phase === 'loading') return null;
  if (phase === 'arrive') return <ArriveStep />;
  if (phase !== 'active') return children;
  // One structure either way, so the first run is never remounted (its step and answers live in it).
  const answering = BRAIN_CLI_PATH.test(pathname);
  return (
    <>
      {answering && children}
      <div hidden={answering} className="contents" data-first-run>
        <Onboarding />
      </div>
    </>
  );
}
