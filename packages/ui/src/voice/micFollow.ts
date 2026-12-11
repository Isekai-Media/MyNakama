/**
 * The open mic follows a device change (a pulled mic once left the page on
 * "Mic on", deaf, because nothing listened for the track's `ended`). While a capture is open it listens to its track's
 * `ended` and the browser's `devicechange`; on either it checks whether the track is still on the mic
 * `openMicrophone` would choose now, and if not asks the capture to reopen (on the saved mic, else the default).
 *
 * - Event-driven only: no timer, no polling, nothing that runs in a hidden window between events (the P3 rule).
 * - One check at a time. Events that arrive during one fold into ONE more pass, so a burst of `devicechange` (Windows
 *   fires several per plug) costs at most two.
 * - A reopen that fails is final for this capture: `lost` is called once with the plain reason, and the page's own
 *   close path tells the daemon (`mic.closed`, and C7b's page PUT of its settled state).
 */
import type { AudioDeviceChoice } from '@nakama/contracts/settings';
import { micStillChosen, type MicTrack } from './audioDevices.ts';

export const MIC_LOST = 'The mic was disconnected and could not be reopened; mic off. Press Talk to try again.';

type Media = Pick<MediaDevices, 'enumerateDevices'> & Partial<Pick<MediaDevices, 'addEventListener' | 'removeEventListener'>>;
type WatchedTrack = MicTrack & Partial<Pick<EventTarget, 'addEventListener' | 'removeEventListener'>>;

interface MicFollowDeps {
  /** The saved mic, read again on each check (Settings may have changed it). */
  saved(): Promise<AudioDeviceChoice | null | undefined>;
  /** Open the mic again and plug it in; then `watch` the new track. Throws when no mic opens. */
  reopen(saved: AudioDeviceChoice | null | undefined): Promise<void>;
  /** No mic could be reopened: the capture ends with this reason. Called at most once. */
  lost(error: Error): void;
  media?: Media;
}

interface MicFollower { watch(track: WatchedTrack | undefined): void; stop(): void }

export function followMic(deps: MicFollowDeps): MicFollower {
  const media = deps.media ?? (typeof navigator !== 'undefined' ? navigator.mediaDevices : undefined);
  let track: WatchedTrack | undefined, running = false, again = false, done = false;
  const check = async () => {
    if (done) return;
    if (running) { again = true; return; }
    running = true;
    try {
      do {
        again = false;
        const saved = await deps.saved();
        if (done || !track || !media) return;
        if (await micStillChosen(track, saved, media)) continue;
        if (done) return;
        await deps.reopen(saved);
      } while (again && !done);
    } catch {
      if (!done) { stop(); deps.lost(new Error(MIC_LOST)); }
    } finally { running = false; }
  };
  const onEvent = () => { void check(); };
  const stop = () => {
    done = true;
    track?.removeEventListener?.('ended', onEvent); track = undefined;
    media?.removeEventListener?.('devicechange', onEvent);
  };
  media?.addEventListener?.('devicechange', onEvent);
  return {
    watch(next) {
      if (done) return;
      track?.removeEventListener?.('ended', onEvent);
      track = next;
      track?.addEventListener?.('ended', onEvent);
    },
    stop,
  };
}
