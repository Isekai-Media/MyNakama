import { randomUUID } from 'node:crypto';
import { isDevTrace } from '@nakama/contracts/devEvents';
import { mintTrace, type DevEventSink } from './hub.js';
import type { SayTraces } from './voiceOut.js';
import type { ReplyTrigger } from './server.js';

/** The fixture reply line: plain words, nothing personal, short enough to speak in one phrase. */
export const REPLY_FIXTURE_LINE = 'I waved at the chat.';

/**
 * The voice-out test hook: the brain's stand-in (the brain is not instrumented yet). It does what a spoken turn does
 * with one line of its answer (`conversation.ts` `answer`): mints a `c-` say id, ties it to the trace, and hands the
 * line to the same speak call the conversation is given. From there the path is the real one: the say lane, the
 * page, the speech engine and the page's end. A trace the voice-in trigger returned continues that turn's trace.
 */
export function replyTrigger(deps: { sink: DevEventSink; says: SayTraces; speak: (line: string, sayId: string) => void }): ReplyTrigger {
  return (trace) => {
    const id = isDevTrace(trace) ? trace : mintTrace();
    const sayId = `c-${randomUUID()}`;
    deps.says.link(sayId, id);
    deps.sink.emit('REPLY_HANDED', id);
    deps.speak(REPLY_FIXTURE_LINE, sayId);
    return { trace: id, sayId };
  };
}
