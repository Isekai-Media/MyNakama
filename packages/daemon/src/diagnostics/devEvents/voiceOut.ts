import type { DevEventCode } from '@nakama/contracts/devEvents';
import { mintTrace, type DevEventSink } from './hub.js';

/** How many reply lines keep their trace (the say lane holds a handful; a long reply is a few dozen phrases). */
export const SAY_TRACES_KEPT = 64;

/**
 * The voice-out half of the trace: a spoken turn's reply lines are told to the route by their say ids
 * (`link.onSay`), and each id is tied here to the turn's trace. The hub then names a line only by its id; the trace
 * follows it onto the say lane, through the speech engine (the page echoes the say id on each synth request), and
 * to the page's end. Ids only; no text. Bounded, oldest first.
 */
export class SayTraces {
  private readonly bySay = new Map<string, string>();
  link(sayId: string, trace: string): void {
    this.bySay.set(sayId, trace);
    while (this.bySay.size > SAY_TRACES_KEPT) this.bySay.delete(this.bySay.keys().next().value!);
  }
  /** The trace a say id is tied to; undefined for any other line (an alert, a filler, a sample, a preview). */
  trace(sayId: string | undefined): string | undefined { return sayId === undefined ? undefined : this.bySay.get(sayId); }
  forget(sayId: string): void { this.bySay.delete(sayId); }
  get size(): number { return this.bySay.size; }
}

/** What the hub tells its say observer. Each names a registry step or failure point of the voice-out pipeline. */
export type SayEvent =
  | 'not-voiced' | 'nothing-speakable' | 'on-lane' | 'nobody-listening' | 'send-failed' | 'ended'
  | 'renderer-error' | 'renderer-closed';
/** The hub's one dev seam (`AvatarHub.observeSay`): an event and, for a line, its say id. */
export type SayObserver = (event: SayEvent, sayId?: string) => void;

const SAY_CODES: Record<SayEvent, DevEventCode> = {
  'not-voiced': 'SAY_NOT_VOICED', 'nothing-speakable': 'SAY_NOTHING_SPEAKABLE', 'on-lane': 'SAY_ON_LANE',
  'nobody-listening': 'SAY_NOBODY_LISTENING', 'send-failed': 'SAY_SEND_FAILED', ended: 'SPOKEN_ENDED',
  'renderer-error': 'RENDERER_ERROR', 'renderer-closed': 'RENDERER_CLOSED',
};
/** A page's own failure is not a line's: it is lit under a trace of its own. */
const PAGE_EVENTS: ReadonlySet<SayEvent> = new Set(['renderer-error', 'renderer-closed']);

/**
 * The flag-on say observer: a line's event is emitted under its turn's trace, and only for a traced reply line (an
 * alert or a filler says nothing here). A page's own error or close is emitted under a fresh trace.
 */
export function sayObserver(sink: DevEventSink, says: SayTraces): SayObserver {
  return (event, sayId) => {
    if (PAGE_EVENTS.has(event)) { sink.emit(SAY_CODES[event], mintTrace()); return; }
    const trace = says.trace(sayId);
    if (!trace) return;
    sink.emit(SAY_CODES[event], trace);
    if (event === 'ended' || event === 'nothing-speakable' || event === 'not-voiced') says.forget(sayId!);
  };
}
