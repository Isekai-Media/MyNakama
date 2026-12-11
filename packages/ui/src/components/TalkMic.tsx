/**
 * The Open CLI header's microphone (2026-11-23: "move above, to the left of the running start/stop buttons on
 * the header of this section, with the icon to turn off and on the mic"). One icon button: lit while the mic is on,
 * with why it cannot be pressed as its tooltip. What the strip under the header used to say all the time is now said
 * only when there is something to say (`TalkNotices`). The microphone itself is the Layout's (`voice/talkState.ts`);
 * the page's lifetime never owns capture. The Humanoid Studio keeps the long form (`ConversationTalk`).
 */
import { IconBtn, type IconName } from '@nakama/kit';
import { nobodyCanHear, useRendererState } from './voiceCli.ts';
import { useTalk, startTalk, stopTalk } from '../voice/talkState.ts';
import { talkUnavailable, talkVoiceUnavailable } from '../voice/talkController.ts';
import type { TalkState } from './conversationLoop.ts';
import { TalkStartChoices } from '../voice/TalkStartChoices.tsx';
import { InstallVoiceLink, useMicInstallBlock, type MicInstallBlock } from '../voice/micRule.tsx';

const STATE_LABEL: Record<TalkState, string> = { off: 'Mic on', listening: 'Listening', thinking: 'Thinking', speaking: 'Speaking' };

type Talk = Pick<ReturnType<typeof useTalk.getState>, 'micOn' | 'starting' | 'view' | 'gate' | 'activityReady' | 'voice'>;

/** The mic button, in words: its icon, whether it is lit, whether it can be pressed, and what its tooltip says.
 *  `block` is the one mic rule's (G2): without the voice engine it is the reason before every other one. */
export function micControl(talk: Talk, personaId?: string, block: MicInstallBlock | null = null): { icon: IconName; on: boolean; disabled: boolean; label: string; status: string | null } {
  const other = !!personaId && !!talk.gate.personaId && personaId !== talk.gate.personaId;
  const reason = other
    ? `Talk speaks to ${talk.gate.personaId}; open its CLI page to talk`
    : talkVoiceUnavailable(talk.voice) ?? talkUnavailable(talk.gate) ?? (talk.activityReady ? null : 'Waiting for the speech connection');
  if (talk.micOn) return { icon: 'mic', on: true, disabled: false, label: 'Mic on. Press to turn it off and discard unfinished words', status: STATE_LABEL[talk.view.state] };
  if (block) return { icon: 'micOff', on: false, disabled: true, label: `Mic off: ${block.reason}`, status: null };
  if (talk.starting) return { icon: 'micOff', on: false, disabled: true, label: 'Checking the mic', status: 'Checking mic' };
  return { icon: 'micOff', on: false, disabled: reason !== null, label: reason ? `Mic off: ${reason}` : 'Mic off. Press to talk to the running companion', status: null };
}

export function TalkMic({ personaId, onTalking }: { personaId?: string; onTalking?: (on: true) => void }) {
  const talk = useTalk();
  const block = useMicInstallBlock();
  const mic = micControl(talk, personaId, block);
  return (
    <span className="inline-flex items-center gap-2" aria-label="Talk">
      {mic.status && <span role="status" className="text-caption text-attention whitespace-nowrap">{mic.status}</span>}
      <IconBtn
        icon={mic.icon}
        label={mic.label}
        variant={mic.on ? 'primary' : 'secondary'}
        aria-pressed={mic.on}
        disabled={mic.disabled}
        onClick={() => {
          if (talk.micOn || talk.starting) stopTalk();
          else void startTalk()?.then(() => { if (useTalk.getState().micOn) onTalking?.(true); });
        }}
      />
      {block && !mic.on && <InstallVoiceLink />}
    </span>
  );
}

/** The words module's box: two one-line rows at a fixed height, so the
 *  panes under it never change size while words arrive. A size change made the CLI repaint its whole screen. */
export const TALK_WORDS_BOX = 'h-10 shrink-0 px-6 flex flex-col justify-center text-caption text-ink-muted min-w-0';

/** The last words heard and the last reply while the mic is on: its own reader of the talk store, so a word that
 *  arrives renders this module and nothing else on the page. Both rows are always there (blank until there are words). */
export function TalkWords() {
  const micOn = useTalk((s) => s.micOn);
  const heard = useTalk((s) => s.view.heard);
  const reply = useTalk((s) => s.view.reply);
  if (!micOn) return null;
  return (
    <div className={TALK_WORDS_BOX} aria-label="Talk words" data-talk-words="">
      <p className="truncate h-5 leading-5">{heard ? `You: ${heard}` : ''}</p>
      <p className="truncate h-5 leading-5">{reply ? `Reply: ${reply}` : ''}</p>
    </div>
  );
}

/** The voice pool's refusal when no persona is On (daemon `avatar/cliPool` `POOL_NO_PERSONA_ERROR`, the dev code
 *  POOL_NO_PERSONA), as the talk error carries it. */
export const POOL_NO_PERSONA_TEXT = 'no avatar-enabled persona';
const BRAIN_DID_NOT_START = ': the Brain did not start.';
/** What the user reads in its place. Draft wording: no starter persona ships. */
export const NO_PERSONA_LINE = 'No persona is on to answer you. Turn one on, or make your first one under Personas.';

/** A talk error as the user reads it: the pool's no-persona refusal in plain words (with the Brain's own reason when
 *  it failed to start), anything else as it came. */
export function talkErrorLine(error: string): string {
  const at = error.indexOf(POOL_NO_PERSONA_TEXT);
  if (at < 0) return error;
  const rest = error.slice(at + POOL_NO_PERSONA_TEXT.length);
  return rest.startsWith(BRAIN_DID_NOT_START)
    ? `Your persona's brain did not start.${rest.slice(BRAIN_DID_NOT_START.length)}`.trimEnd()
    : NO_PERSONA_LINE;
}

/** What a talk has to say right now, or nothing: who to talk to when no persona is chosen, the speech that is
 *  waiting, that nobody can hear the voice, and an error. The words heard and answered are `TalkWords`'. */
export function TalkNotices({ personaId }: { personaId?: string }) {
  const { micOn, view, gate, waiting } = useTalk();
  const renderers = useRendererState();
  const choose = gate.known && !gate.personaId;
  const deaf = nobodyCanHear(renderers);
  if (!choose && !(micOn && waiting) && !deaf && !view.error) return null;
  return (
    <div className="px-6 py-1.5 flex flex-col gap-1 text-caption text-ink-muted min-w-0" aria-label="Talk notices">
      {choose && <TalkStartChoices personaId={personaId} />}
      {micOn && waiting && <p role="status" data-notice="speech-waiting" className="text-attention">{waiting}.</p>}
      {deaf && <p role="status" data-notice="nobody-hears" className="text-attention">Nobody can hear the dragon: no voice player is connected. Check Listen or open the OBS scene.</p>}
      {view.error && <p role="alert" className="text-action">{talkErrorLine(view.error)}</p>}
    </div>
  );
}
