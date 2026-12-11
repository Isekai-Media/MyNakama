import { daemonHttpUrl } from '../lib/daemon.ts';
import type { ProfileSnapshotV2 } from '@nakama/contracts/modules';
import type { StreamFacts } from '@nakama/contracts/settings';

/** The plain sentence for the daemon's 409 `streamer_not_set_up` (streaming asked for before the setup is done). */
export const STREAMER_NOT_SET_UP = 'Set up streamer mode first, then you can turn streaming on.';
/** Any other refusal with no message of its own. */
export const FACTS_FAILED = 'Streaming did not change. Try again.';

/** A refusal from `PUT /api/settings/facts`: the daemon's code (`streamer_not_set_up`, `invalid`) and a plain sentence. */
export class FactsError extends Error {
  constructor(readonly code: string, message: string) {
    super(message);
    this.name = 'FactsError';
  }
}

/**
 * Change the three facts (`PUT /api/settings/facts`): the daemon validates (400 a bad patch, 409
 * `streamer_not_set_up`), writes, reconciles the module set at once, and answers with the profile snapshot carrying
 * the facts it now holds. The screen shows that answer, never its own guess.
 */
export async function putFacts(patch: Partial<StreamFacts>): Promise<ProfileSnapshotV2> {
  const res = await fetch(daemonHttpUrl('/api/settings/facts'), {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(patch),
  });
  if (res.ok) return (await res.json()) as ProfileSnapshotV2;
  let code = 'invalid';
  let message: string | undefined;
  try {
    const body = (await res.json()) as { error?: string; message?: string };
    code = body.error ?? code;
    message = body.message;
  } catch {
    /* no body: the plain sentence below */
  }
  throw new FactsError(code, code === 'streamer_not_set_up' ? STREAMER_NOT_SET_UP : message ?? FACTS_FAILED);
}
