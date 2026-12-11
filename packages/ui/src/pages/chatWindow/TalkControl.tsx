import { useEffect } from 'react';
import { Btn, Toggle } from '@nakama/kit';
import { resolveWakeOn, type SettingsPatch, type WakeSettings } from '@nakama/contracts/settings';
import type { VoiceControlProps } from './VoiceModuleControl.tsx';
import { isChatWidget } from '../../lib/chatWidget.ts';
import { useTalk, useTalkOwner, startTalk, stopTalk, refreshTalkWake, wakeMarkOf, AUDITION_UNCERTAIN } from '../../voice/talkState.ts';
import { canStartTalk, talkUnavailable, talkVoiceUnavailable } from '../../voice/talkController.ts';
import { useMicControl } from '../../voice/useMicControl.ts';
import type { WakeMark } from '../../components/conversationLoop.ts';
import { useSettings } from '../../store/settings.ts';
import { InstallVoiceLink, useMicInstallBlock } from '../../voice/micRule.tsx';

/** THE WAKE SWITCH (wake word design §F): one setting, `conversation.wake.on`; unset, the profile decides
 *  (off on every profile until it is turned on). This mic row, the Streamer section's Read events out loud card and
 *  Settings → Mic and speakers all draw it from the one settings store, so a flip in one shows in the others. */
export const WAKE_LABEL = 'Answer only when named';
export const WAKE_HINT = 'On by default on the desktop, off for a stream. On: the mic can stay on, and your companion answers only when you say its name, anywhere in what you say.';
/** The mark beside the switch, in plain words. Nothing is shown with wake off or the mic off. */
export const WAKE_MARK_WORDS: Readonly<Record<WakeMark, string>> = { waiting: 'Waiting for its name', heard: 'Heard you', listening: 'Listening' };

/** The save: the stored wake object with `on` changed and nothing else (a patch's `wake` replaces the whole object). */
export function wakeSwitchPatch(wake: WakeSettings | undefined, on: boolean): SettingsPatch {
  return { conversation: { wake: { ...(wake ?? {}), on } } };
}

/** Saves the flip, then tells an open mic; a refused save tells nothing (the switch reads back the daemon's value). */
export async function saveWakeSwitch(wake: WakeSettings | undefined, on: boolean, save: (patch: SettingsPatch) => Promise<void>,
  saved: () => boolean = () => !useSettings.getState().error, refresh: () => unknown = refreshTalkWake): Promise<void> {
  await save(wakeSwitchPatch(wake, on));
  if (saved()) await refresh();
}

interface WakeSwitchViewProps { on: boolean; mark: WakeMark | null; error: string | null; disabled?: boolean; onChange: (on: boolean) => void }
export function WakeSwitchView({ on, mark, error, disabled = false, onChange }: WakeSwitchViewProps) {
  return <span className="inline-flex flex-wrap items-center gap-2" data-wake-switch="">
    <Toggle checked={on} label={WAKE_LABEL} hint={WAKE_HINT} disabled={disabled} onChange={disabled ? undefined : onChange} />
    <span className="text-caption text-ink">{WAKE_LABEL}</span>
    {on && mark && <span role="status" data-wake-mark={mark} className={mark === 'waiting' ? 'text-caption text-ink-muted' : 'text-caption text-attention'}>{WAKE_MARK_WORDS[mark]}</span>}
    {error && <span role="alert" className="text-caption text-action">{error}</span>}
  </span>;
}

/** The switch as the daemon holds it, saved the moment it is flipped; an open mic follows at once (`refreshTalkWake`).
 *  `mark` is the caller's when it knows better (the chat widget's remote status); else this window's own talk. */
export function WakeSwitch({ mark, readOnly = false }: { mark?: WakeMark | null; readOnly?: boolean }) {
  const wake = useSettings(s => s.snapshot?.settings.conversation?.wake);
  const profile = useSettings(s => s.snapshot?.settings.profile);
  const save = useSettings(s => s.save);
  const error = useSettings(s => s.error);
  const talk = useTalk();
  useEffect(() => {
    if (!useSettings.getState().snapshot) void useSettings.getState().load();
  }, []);
  const on = resolveWakeOn(wake, profile);
  const shown = mark === undefined ? wakeMarkOf(talk) : mark;
  return <WakeSwitchView on={on} mark={on ? shown : null} error={error} disabled={readOnly}
    onChange={next => void saveWakeSwitch(wake, next, save)} />;
}

/** The shared row controls the main owner locally or through an explicit widget request. */
export function TalkControl({ state, readOnly }: VoiceControlProps) {
  const local = useTalkOwner(s => s.present), talk = useTalk(), remote = useMicControl(!local);
  const nativeWidget = isChatWidget();
  /** The one mic rule (G2): without the voice engine, Talk cannot start here or in the widget; a mic on still stops. */
  const install = useMicInstallBlock();
  const known = local || remote.status.known;
  const micOn = local ? talk.micOn : remote.status.micOn;
  const starting = local ? talk.starting : remote.status.starting;
  const stopping = micOn || starting;
  const unavailable = talkVoiceUnavailable(state);
  const canStart = !install && !unavailable && (local ? canStartTalk(talk) : remote.status.canStart);
  const actionable = !readOnly && (local || nativeWidget);
  const disabled = !known || (!stopping && (remote.status.pending || !canStart)) ||
    (!local && (!state || state.mode === 'off' || !!state.error));
  const waiting = local && micOn ? talk.waiting : undefined;
  const status = !known ? 'Mic status unavailable' : waiting ? 'Mic waiting for the voice' : micOn ? 'Mic on' : starting ? 'Checking mic' : 'Mic off';
  const mark = local ? wakeMarkOf(talk) : micOn ? remote.status.wake ?? null : null;
  const restartRequired = local ? !!talk.localAudition?.error : remote.status.recovery === 'restart-required';
  return <>
    <span role="status" data-mic-on={known ? micOn : 'unknown'} className={micOn || !known ? 'text-attention' : 'text-ink-muted'}>{status}</span>
    {waiting && <span className="text-ink-muted">{waiting}.</span>}
    {restartRequired && <span role="alert" className="text-attention">{AUDITION_UNCERTAIN}</span>}
    {actionable && <Btn variant="secondary" disabled={disabled} aria-pressed={micOn}
      title={(!stopping && install ? install.reason : null) ?? unavailable ?? (local ? talkUnavailable(talk.gate) : null) ?? 'Talk to the running companion'}
      onClick={() => {
        if (disabled || readOnly) return;
        if (local) { if (stopping) stopTalk(); else void startTalk(); }
        else remote.request(stopping ? 'stop' : 'start', { nativeWidget, readOnly, voice: state });
      }}>{stopping ? 'Stop talking' : 'Talk'}</Btn>}
    {/* The shell's chat widget gives the reason in words: a link there would turn the widget into Settings (H2 rider c). */}
    {actionable && install && !stopping && (nativeWidget && !local
      ? <span data-install-voice-reason="" className="text-ink-muted">{install.reason}</span>
      : <InstallVoiceLink />)}
    <WakeSwitch mark={mark} readOnly={readOnly} />
  </>;
}
