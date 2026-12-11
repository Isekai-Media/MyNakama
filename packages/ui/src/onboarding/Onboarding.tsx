import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { FirstRunStep } from '@nakama/contracts/onboarding';
import { useOnboarding } from '../store/onboarding.ts';
import { useSettings } from '../store/settings.ts';
import { useStreamerSetup } from '../store/streamerSetup.ts';
import { useVoiceInstallStore } from '../voice/install/store.ts';
import { FIRST_STEP, nextStep, type OnboardingStep } from './flow.ts';
import { WhisperIntro } from './WhisperIntro.tsx';
import { BrainStep } from './BrainStep.tsx';
import { StreamerSetup } from './streamer/StreamerSetup.tsx';
import { NameStep } from './firstRun/NameStep.tsx';
import { StreamerStep } from './firstRun/StreamerStep.tsx';
import { VoiceStep } from './firstRun/VoiceStep.tsx';
import { CompanionStep } from './firstRun/CompanionStep.tsx';
import { PersonaStep } from './firstRun/PersonaStep.tsx';
import { MeetStep } from './firstRun/MeetStep.tsx';
import { liveDeps } from './firstRun/liveDeps.ts';
import {
  answerBrain, answerCompanion, answerMeet, answerName, answerStreamer, answerVoice, personaLater, personaMade, voiceAlready,
  type FirstRunDeps,
} from './firstRun/actions.ts';
import './onboarding.css';

/**
 * The first run, filling the window, in its set order: the logo → what should I call you → do you stream
 * (yes: the Streamer.bot and OBS setup) → the brain → the voice → the companion → its persona (the Personas page's own
 * walk-through) → "Meet <name> now?". No egg and no hatch. Every step logs that it was entered; each answer is done by
 * `firstRun/actions.ts`. The ending lands on the Overview, with the companion on the desktop when the answer was Yes.
 */
export function Onboarding({ deps: given }: { deps?: FirstRunDeps } = {}) {
  const deps = useMemo(() => given ?? liveDeps(), [given]);
  const seenBefore = useOnboarding((s) => s.completedAt !== null);
  const finish = useOnboarding((s) => s.finish);
  const savedName = useSettings((s) => s.snapshot?.settings.userName ?? null);
  const navigate = useNavigate();
  const [step, setStep] = useState<OnboardingStep>(FIRST_STEP);
  const [streamer, setStreamer] = useState(false);
  const [userName, setUserName] = useState<string | null>(null);
  const [persona, setPersona] = useState<{ id: string; name: string } | null>(null);

  useEffect(() => {
    if (step !== 'done') deps.log({ step: step as FirstRunStep, event: 'entered' });
    // The voice install's state is read once the flow starts, so the voice question and the persona's voice pick agree.
    if (step === 'intro') void useVoiceInstallStore.getState().load();
    if (step === 'streamerSetup') void useStreamerSetup.getState().load();
  }, [step, deps]);

  const advance = (answers = { streamer }) => setStep((s) => nextStep(s, answers));

  let body;
  switch (step) {
    case 'intro':
      body = <WhisperIntro seenBefore={seenBefore} onDone={() => advance()} />;
      break;
    case 'name':
      body = <NameStep initial={savedName ?? ''} onAnswer={async (raw) => { setUserName(await answerName(deps, raw)); advance(); }} />;
      break;
    case 'streamer':
      body = (
        <StreamerStep onAnswer={async (yes) => {
          await answerStreamer(deps, yes);
          setStreamer(yes);
          advance({ streamer: yes });
        }} />
      );
      break;
    case 'streamerSetup':
      body = <StreamerSetup onDone={() => advance()} />;
      break;
    case 'brain':
      body = <BrainStep onAnswer={async (cli) => { await answerBrain(deps, cli); advance(); }} />;
      break;
    case 'voice':
      body = (
        <VoiceStep
          onAnswer={async (yes) => { await answerVoice(deps, yes); advance(); }}
          onContinue={(phase) => { voiceAlready(deps, phase); advance(); }}
        />
      );
      break;
    case 'companion':
      body = (
        <CompanionStep
          onAnswer={async (id) => { await answerCompanion(deps, id); advance(); }}
          onSkip={() => { deps.log({ step: 'companion', event: 'skipped', kind: 'none-installed' }); advance(); }}
        />
      );
      break;
    case 'persona':
      body = (
        <PersonaStep
          onDone={(created) => { setPersona({ id: created.id, name: created.name }); void personaMade(deps, created.id); advance(); }}
          onLater={() => { personaLater(deps); advance(); }}
        />
      );
      break;
    case 'meet':
      body = (
        <MeetStep
          personaName={persona?.name ?? null}
          userName={userName}
          onAnswer={async (yes) => {
            const state = await answerMeet(deps, yes, persona?.id ?? null);
            finish({ completedAt: state.completedAt, arrival: null });
            navigate('/');
          }}
        />
      );
      break;
    default:
      body = null;
  }
  return <div className="nakama-onboarding">{body}</div>;
}
