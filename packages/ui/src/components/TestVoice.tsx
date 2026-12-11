import { useCallback, useEffect, useRef, useState } from 'react';
import type { AvatarConfig } from '../api/types.ts';
import { PocketVoiceProvider, type SpeakCallbacks, type VoiceParams } from '../avatar/speech/voice.ts';
import { beginLocalAudition, type AuditionLease } from '../voice/talkState.ts';
import { storedVoiceId } from './VoicePicker.tsx';

type VoiceCfg = NonNullable<AvatarConfig['voice']>;

/** The one sentence Test voice speaks. Fixed, so two voices are compared on the same words. */
export const TEST_VOICE_LINE = 'Hi, this is my voice. This is how I will sound on your stream.';

type TestVoicePhase = 'idle' | 'loading' | 'speaking';
export interface TestVoiceState { phase: TestVoicePhase; error: string | null }
export const TEST_VOICE_IDLE: TestVoiceState = { phase: 'idle', error: null };

const BUTTON_LABEL: Record<TestVoicePhase, string> = { idle: 'Test voice', loading: 'Loading the voice…', speaking: 'Speaking…' };
const TEST_FAILED = 'The voice test failed';

interface TestVoiceSpeaker { speak(text: string, params: VoiceParams, cb?: SpeakCallbacks): Promise<void> }
interface TestVoiceDeps {
  /** Admission to this window's local audition (voice/talkState.ts): the mic stays off while the test plays. */
  begin: () => AuditionLease;
  speaker: TestVoiceSpeaker;
}

/** What the test speaks: the stored voice (the default when none is stored) with the saved rate, volume and effect. */
export function testVoiceParams(voice?: VoiceCfg): VoiceParams {
  return { voice: storedVoiceId(voice), rate: voice?.rate ?? 1, volume: voice?.volume ?? 1, fx: voice?.fx };
}

/**
 * Speak the test sentence once, in this window only: the speaker plays on this document's own audio, so nothing goes
 * to the daemon's control channel, the live source or a conversation. The local audition is held from the click until
 * playback ends. A failure is reported as a line; the speaker has stopped its own audio by then, so the lease settles.
 */
export async function speakTestVoice(voice: VoiceParams, report: (state: TestVoiceState) => void, deps: TestVoiceDeps): Promise<void> {
  let lease: AuditionLease;
  try { lease = deps.begin(); }
  catch (error) { report({ phase: 'idle', error: error instanceof Error ? error.message : TEST_FAILED }); return; }
  report({ phase: 'loading', error: null });
  try {
    await deps.speaker.speak(TEST_VOICE_LINE, voice, { onStart: () => report({ phase: 'speaking', error: null }) });
    report(TEST_VOICE_IDLE);
  } catch (error) {
    report({ phase: 'idle', error: error instanceof Error ? error.message : TEST_FAILED });
  } finally {
    lease.settle();
  }
}

export interface TestVoice { state: TestVoiceState; test: (voice: VoiceParams) => void }

/**
 * One Pocket speaker per mounted field, made on the first test and closed with the field. Leaving the field disposes
 * the speaker (its audio stops) and settles the test's audition lease there and then, so the mic gate never waits on
 * a cancelled test to settle; nothing is reported after that.
 */
export function useTestVoice(): TestVoice {
  const [state, setState] = useState<TestVoiceState>(TEST_VOICE_IDLE);
  const speaker = useRef<PocketVoiceProvider | null>(null);
  const lease = useRef<AuditionLease | null>(null);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      speaker.current?.dispose(); speaker.current = null;
      lease.current?.settle(); lease.current = null;
    };
  }, []);
  const test = useCallback((voice: VoiceParams) => {
    const report = (next: TestVoiceState) => { if (mounted.current) setState(next); };
    void speakTestVoice(voice, report, { begin: () => (lease.current = beginLocalAudition()), speaker: speaker.current ??= new PocketVoiceProvider() });
  }, []);
  return { state, test };
}

/** The button and its line. No hooks: the caller owns the state (useTestVoice). */
export function TestVoiceButton({ state, onTest }: { state: TestVoiceState; onTest: () => void }) {
  return (
    <>
      <button
        type="button"
        onClick={onTest}
        disabled={state.phase !== 'idle'}
        title="Hear one short sentence in the selected voice. It plays in this window only, never on your stream."
        className="self-start text-xs px-2.5 py-1.5 rounded-md bg-surface-raised border border-line text-ink cursor-pointer hover:bg-line disabled:opacity-60 disabled:cursor-not-allowed"
      >
        {BUTTON_LABEL[state.phase]}
      </button>
      {state.error && <span role="alert" className="text-xs text-attention">{state.error}</span>}
    </>
  );
}
