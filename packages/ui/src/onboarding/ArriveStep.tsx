import { useEffect, useRef } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Btn, Card } from '@nakama/kit';
import type { ArrivalCard } from '@nakama/contracts/onboarding';
import { BrainQuestionNotice } from '../components/BrainQuestionNotice.tsx';
import { BRAIN_SETTINGS_PATH } from '../pages/personas/wizard/stepFields.tsx';
import { useOnboarding } from '../store/onboarding.ts';
import { hideMainWindow, onMainWindowClose } from './arriveWindow.ts';

/** The card's lines, from the daemon's `ArrivalCard` only (design § 11): this page holds no rule of its own. */
export function arrivalLines(card: ArrivalCard): { lead: string; talk: string; brain: string | null; window: string } {
  const name = card.companionName ?? 'Your companion';
  const it = card.companionName ?? 'It';
  const its = card.companionName ? `${card.companionName}'s` : 'Its';
  const brain = { none: `${it} has no brain yet, so it can't talk.`, asking: `${its} brain is waiting on a question.`, ready: null };
  return {
    lead: `${name} is on your desktop now.`,
    talk: card.talk === 'wake' && card.wakePhrase ? `Say "${card.wakePhrase}" and it listens.` : 'Type to it here, in the Nakama window.',
    brain: brain[card.brain],
    window: card.tray ? 'You can close this window. Nakama stays in the tray, by the clock.' : 'Closing this window quits Nakama.',
  };
}

/**
 * Step 6, desktop only: the companion has walked out onto the desktop, and the main window shows one card of words.
 * "Got it", closing the window, or going where the card points ("Add one", the Brain question's button) dismisses it;
 * the daemon records `arrivedAt` and the card is not owed again until a re-run.
 */
export function ArriveStep() {
  const card = useOnboarding((s) => s.arrival);
  const arrived = useOnboarding((s) => s.arrived);
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const start = useRef(pathname);

  // The window closed on the card: the shell hides it (or quits); the card is done either way.
  useEffect(() => {
    let unlisten: (() => void) | null = null;
    let gone = false;
    void onMainWindowClose(() => void arrived()).then((off) => (gone ? off() : (unlisten = off)));
    return () => {
      gone = true;
      unlisten?.();
    };
  }, [arrived]);

  // The user went where the card pointed (the Brain question's own button navigates): the card steps aside, done.
  useEffect(() => {
    if (pathname !== start.current) void arrived();
  }, [pathname, arrived]);

  if (!card) return null;
  const lines = arrivalLines(card);

  async function gotIt() {
    await arrived();
    navigate('/');
    await hideMainWindow();
  }

  return (
    <div className="nakama-onboarding">
      <div className="nakama-onboarding__centre nakama-arrive" data-arrive-card>
        <div className="w-full max-w-md">
          <Card icon="sparkle" title={lines.lead} subtitle={lines.talk} collapsible={false}
            actions={<Btn variant="primary" size="md" onClick={() => void gotIt()}>Got it</Btn>}>
            <div className="flex flex-col gap-3">
              {lines.brain && (
                <div className="flex flex-wrap items-center gap-2" data-arrive-brain={card.brain}>
                  <p className="text-body text-attention">{lines.brain}</p>
                  {card.brain === 'none' && <Btn variant="secondary" onClick={() => navigate(BRAIN_SETTINGS_PATH)}>Add one</Btn>}
                </div>
              )}
              {card.brain === 'asking' && <BrainQuestionNotice />}
              <p className="text-body text-ink-muted">{lines.window}</p>
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
}
