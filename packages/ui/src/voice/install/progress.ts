/**
 * The voice install as a screen reads it (pure, so every place that shows it agrees): its phase, the percent done,
 * the one line under the bar, and the size sentence. B's daemon owns the facts and the failure sentences; nothing here
 * invents a reason.
 */
import { VOICE_INSTALL_DISK_BYTES, VOICE_INSTALL_DOWNLOAD_BYTES, VOICE_INSTALL_STEPS, VOICE_INSTALL_STEP_NAMES, type VoiceInstallSnapshot } from '@nakama/contracts/voice';

/** `ready` = a voice is on this PC; `offer` = none yet and nothing running; `running`; `failed` (with B's sentence). */
type VoiceInstallPhase = 'ready' | 'offer' | 'running' | 'failed';

export interface VoiceInstallView {
  phase: VoiceInstallPhase;
  /** 0 to 100 while running; null when no total is known yet. */
  percent: number | null;
  /** The step's name and the bytes ("Getting the speaking model · 0.4 of 1.2 GB"), or B's failure sentence. */
  line: string;
}

/** Bytes as GB with one decimal ("1.2 GB"). */
export function gb(bytes: number): string {
  return `${(Math.max(0, bytes) / 1e9).toFixed(1)} GB`;
}

/** "It downloads about 1.2 GB and uses about 1.7 GB on this PC." From the snapshot when it says, else B's constants. */
export function sizeSentence(snapshot?: Pick<VoiceInstallSnapshot, 'downloadBytes' | 'diskBytes'> | null): string {
  const download = snapshot?.downloadBytes || VOICE_INSTALL_DOWNLOAD_BYTES;
  const disk = snapshot?.diskBytes || VOICE_INSTALL_DISK_BYTES;
  return `It downloads about ${gb(download)} and uses about ${gb(disk)} on this PC.`;
}

const FAILED_FALLBACK = 'The voice install stopped. Try again: it picks up where it left off.';

export function voiceInstallView(snapshot: VoiceInstallSnapshot): VoiceInstallView {
  if (snapshot.state === 'failed') return { phase: 'failed', percent: null, line: snapshot.error || FAILED_FALLBACK };
  if (snapshot.state === 'installing') {
    const total = snapshot.bytesTotal;
    const percent = total > 0 ? Math.min(100, Math.max(0, Math.round((snapshot.bytesDone / total) * 100))) : null;
    const step = snapshot.stepName ?? 'Getting ready';
    return { phase: 'running', percent, line: total > 0 ? `${step} · ${(Math.max(0, snapshot.bytesDone) / 1e9).toFixed(1)} of ${gb(total)}` : step };
  }
  if (snapshot.installed || snapshot.state === 'done') return { phase: 'ready', percent: 100, line: 'The voice is installed.' };
  return { phase: 'offer', percent: null, line: sizeSentence(snapshot) };
}

/** B's install steps as the kit's StepProgress reads them: done before the current one, the current one active (or
 *  failed), pending after; all done once installed. */
export function installSteps(snapshot: VoiceInstallSnapshot): { id: string; label: string; state: 'done' | 'active' | 'pending' | 'failed' }[] {
  const at = snapshot.step ? VOICE_INSTALL_STEPS.indexOf(snapshot.step) : snapshot.installed ? VOICE_INSTALL_STEPS.length : 0;
  return VOICE_INSTALL_STEPS.map((id, i) => ({
    id,
    label: VOICE_INSTALL_STEP_NAMES[id].replace(/^Getting the /, ''),
    state: snapshot.installed || i < at ? 'done' : i === at ? (snapshot.state === 'failed' ? 'failed' : snapshot.state === 'installing' ? 'active' : 'pending') : 'pending',
  }));
}
