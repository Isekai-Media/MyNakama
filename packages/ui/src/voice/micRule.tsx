import { useEffect } from 'react';
import { VOICE_NOT_INSTALLED_ACTION, VOICE_NOT_INSTALLED_REASON } from '@nakama/contracts/voice';
import { AppLink } from '../shell/AppLink.tsx';
import { VOICE_SETTINGS_PATH } from './install/paths.ts';
import { useVoiceInstallStore } from './install/store.ts';

/**
 * THE ONE MIC RULE: while the voice engine is not installed, no mic can be turned on. Every mic control
 * (the Open chat header's TalkMic, the Humanoid Studio's ConversationTalk, the chat window's TalkControl, each persona's tile)
 * reads this block and nothing else; a mic that is already on can always be turned off. The installed fact is the install's
 * one store (`install/store.ts`); this file writes no second check. Unknown (not read yet) blocks nothing: the control
 * behaves as before and the daemon still refuses a mic without a voice.
 */
export interface MicInstallBlock { action: string; reason: string; to: string }

export const MIC_INSTALL_BLOCK: MicInstallBlock = Object.freeze({
  action: VOICE_NOT_INSTALLED_ACTION, reason: VOICE_NOT_INSTALLED_REASON, to: VOICE_SETTINGS_PATH,
});

/** The block for an installed fact: only a known "not installed" blocks. */
export function micInstallBlock(installed: boolean | null | undefined): MicInstallBlock | null {
  return installed === false ? MIC_INSTALL_BLOCK : null;
}

/** The block now, from the one install store; reads it once if nothing has yet. */
export function useMicInstallBlock(): MicInstallBlock | null {
  const installed = useVoiceInstallStore((s) => s.snapshot?.installed);
  const known = useVoiceInstallStore((s) => s.snapshot !== null);
  const load = useVoiceInstallStore((s) => s.load);
  useEffect(() => { if (!known) void load(); }, [known, load]);
  return micInstallBlock(installed);
}

/** "Install voice engine": goes to Settings › Voice, where the engine installs. */
export function InstallVoiceLink() {
  return <span data-install-voice=""><AppLink to={VOICE_SETTINGS_PATH}>{VOICE_NOT_INSTALLED_ACTION}</AppLink></span>;
}

/** A page's one line about it (the Personas page, above its cards): why, and the install. Nothing while the mic is free. */
export function MicInstallNotice() {
  const block = useMicInstallBlock();
  if (!block) return null;
  return (
    <p data-mic-install-notice="" className="text-caption text-ink-muted flex flex-wrap items-center gap-2">
      <span>{block.reason}</span>
      <InstallVoiceLink />
    </p>
  );
}
