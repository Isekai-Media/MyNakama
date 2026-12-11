import { useState } from 'react';
import { Btn } from '@nakama/kit';
import { StepShell } from './StepShell.tsx';

/** The connect-an-agent FYI: one optional line once the flow is done. PLACEHOLDER words (rule 7):
 *  the final ones come later. It points at the Overview's "Connect an agent" place. */
export const CONNECT_AGENT_FYI = 'For developers: you can connect an agent to your companion later, from “Connect an agent” on the Overview.';

/** "Meet Ember now?", or "Meet your companion now?" with no persona. */
export function meetTitle(personaName: string | null): string {
  return `Meet ${personaName?.trim() || 'your companion'} now?`;
}

/** The line under it: by the user's name when one was given, else the neutral wording. */
export function meetLine(userName: string | null): string {
  return userName ? `It's ready to say hello, ${userName}.` : "It's ready to say hello.";
}

/**
 * The end of the first run: "Meet <name> now?" with Yes as the default. Yes turns the persona on and the
 * companion comes to the desktop and greets the user; the app stays open on the Overview. Later lands on the Overview
 * with its big Start. While Yes runs, a plain "waking up" shows.
 */
export function MeetStep({ personaName, userName, onAnswer }: {
  personaName: string | null;
  userName: string | null;
  onAnswer: (yes: boolean) => Promise<void>;
}) {
  const [waking, setWaking] = useState<'yes' | 'later' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const answer = (yes: boolean) => {
    setWaking(yes ? 'yes' : 'later');
    setError(null);
    onAnswer(yes).catch((err: unknown) => {
      setError(`Nakama could not finish setting up (${err instanceof Error ? err.message : 'no answer'}). Try again.`);
      setWaking(null);
    });
  };
  return (
    <StepShell
      step="meet"
      title={meetTitle(personaName)}
      line={waking === 'yes' ? `${personaName?.trim() || 'Your companion'} is waking up…` : meetLine(userName)}
      error={error}
      voiceStrip
      actions={(
        <>
          <Btn variant="quiet" size="md" disabled={waking !== null} onClick={() => answer(false)}>Later</Btn>
          <Btn variant="primary" size="md" loading={waking === 'yes'} disabled={waking === 'later'} onClick={() => answer(true)} autoFocus>
            {waking === 'yes' ? 'Waking up…' : 'Yes, meet now'}
          </Btn>
        </>
      )}
    >
      <p className="text-caption text-ink-muted" data-connect-agent-fyi="">{CONNECT_AGENT_FYI}</p>
    </StepShell>
  );
}
