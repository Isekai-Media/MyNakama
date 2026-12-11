import { useEffect, useState } from 'react';
import { readVoiceControl, type VoiceControlSnapshot } from '../api/voiceControl.ts';
import { ExternalLink } from './ExternalLink.tsx';
import { VOICE_LIBRARY_LINES, type VoiceLibraryCause } from '@nakama/contracts/voice';

/**
 * The one line Settings › Voice shows when the daemon can't use the Voice Library (V1 speaks without a voice; a
 * broken library is told from a missing one). Its words are the contract's line for the daemon's cause, the same the daemon
 * hands a screen for a voice error.
 */

/**
 * Where the Voice Library is set up, linked from both lines alike. None is published for a streamer yet (the README will
 * hold it), so the line names the library alone; set this and the line links it.
 */
const VOICE_LIBRARY_SETUP_URL: string | null = null;

/** The cause to show, read off the daemon's snapshot: null when the library is found or the snapshot is unknown. */
export function noticeCause(snapshot: VoiceControlSnapshot | null): VoiceLibraryCause | null {
  return snapshot && !snapshot.library ? snapshot.cause ?? null : null;
}

/** The line itself: the contract's line for `cause`; null (found, or not known yet) shows nothing. */
export function VoiceLibraryLine({ cause, setupUrl = VOICE_LIBRARY_SETUP_URL }: { cause: VoiceLibraryCause | null; setupUrl?: string | null }) {
  if (cause === null) return null;
  return (
    <p className="text-caption text-ink-muted">
      {VOICE_LIBRARY_LINES[cause]}
      {setupUrl && <> <ExternalLink href={setupUrl}>Set up the Voice Library</ExternalLink></>}
    </p>
  );
}

/** The daemon's word on the library, read when the panel opens (the read also re-checks it), then the line. */
export function VoiceLibraryNotice() {
  const [cause, setCause] = useState<VoiceLibraryCause | null>(null);
  useEffect(() => {
    const abort = new AbortController();
    void readVoiceControl(abort.signal).then((s) => { if (!abort.signal.aborted) setCause(noticeCause(s)); });
    return () => abort.abort();
  }, []);
  return <VoiceLibraryLine cause={cause} />;
}
