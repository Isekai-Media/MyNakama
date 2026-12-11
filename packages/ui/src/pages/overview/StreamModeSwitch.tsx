import { useState } from 'react';
import { Toggle } from '@nakama/kit';
import { FACTS_FAILED, putFacts } from '../../api/facts.ts';
import type { ProfileSnapshotV2 } from '@nakama/contracts/modules';
import { useStreamerFacts } from '../../shell/useStreamerFacts.ts';
import { useProfile } from '../../store/profile.ts';

export const STREAM_MODE_LABEL = 'Stream mode';
const STREAM_MODE_HINT = 'On connects Streamer.bot, OBS and the chat helper. Off closes them. It takes effect at once.';

/** One press: ask the daemon, then show its answer (`apply`); a refusal comes back as its plain sentence. */
export async function pressStreamMode(
  on: boolean,
  apply: (snapshot: ProfileSnapshotV2) => void,
  put: typeof putFacts = putFacts,
): Promise<string | null> {
  try {
    apply(await put({ streamingNow: on }));
    return null;
  } catch (err) {
    return err instanceof Error ? err.message : FACTS_FAILED;
  }
}

/**
 * Stream mode (formerly "Streaming now"): one switch for the daemon's `facts.streamingNow`, placed
 * under "Your companion" on the Overview and at the top of Settings › Streamer, the same component in both places, so
 * one setting that never doubles up. Only for a user with streamer set up. A press asks
 * the daemon (`PUT /api/settings/facts`) and the switch then shows the daemon's answer, never its own guess; a
 * refusal is one plain sentence (409: set up streamer mode first).
 */
export function StreamModeSwitch() {
  const { setUp, streamingNow } = useStreamerFacts();
  const setSnapshot = useProfile((s) => s.setSnapshot);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!setUp) return null;

  const change = async (on: boolean) => {
    setBusy(true);
    setError(null);
    setError(await pressStreamMode(on, setSnapshot));
    setBusy(false);
  };

  return (
    <span data-stream-mode className="flex flex-col gap-1">
      <span className="inline-flex items-center gap-3">
        <span className="text-body text-ink">{STREAM_MODE_LABEL}</span>
        <Toggle checked={streamingNow} label={STREAM_MODE_LABEL} hint={STREAM_MODE_HINT} disabled={busy} onChange={(on) => void change(on)} />
      </span>
      {error && <span role="alert" className="text-caption text-action">{error}</span>}
    </span>
  );
}
