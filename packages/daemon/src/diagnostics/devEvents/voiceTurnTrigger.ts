import type { VoiceService } from '../../voice/service.js';
import type { VoiceTurnTrigger } from './server.js';

/** The test turn's stream id: the trigger's own, so it never shares a thought with a page's mic. */
const TRIGGER_STREAM = 'devsuite-trigger';

/**
 * Step 3's test hook. The earliest point the daemon owns on the voice-in path is the hearing request the voice
 * session socket hands the service (`server/routes/voice.ts`): the trigger makes that same call with the fixture's
 * audio, on a session of its own, then posts the heard text to the same spoken-turn route the page posts to, in
 * process, echoing the heard sentence's trace exactly as the page does. No mic and no keyboard: the chain from the
 * hearing worker to the brain is the real one.
 */
export function voiceTurnTrigger(deps: {
  voice: Pick<VoiceService, 'open' | 'transcribe' | 'close'>;
  converse: (text: string, trace?: string) => Promise<{ status: number }>;
}): VoiceTurnTrigger {
  return async (pcm) => {
    const owner = deps.voice.open();
    let heard: { text: string; trace?: string };
    try { heard = await deps.voice.transcribe(owner, TRIGGER_STREAM, pcm, true); }
    finally { await deps.voice.close(owner).catch(() => {}); }
    if (!heard.text.trim()) return { trace: null, status: 204 }; // nothing heard: the hearing events stand alone
    const { status } = await deps.converse(heard.text, heard.trace);
    return { trace: heard.trace ?? null, status };
  };
}
