/**
 * The OBS source's side of the studio watch (one dragon source, frozen contract 4). While a studio watches (the
 * daemon's `{ cmd: 'studioWatch', on }`), this page's engine state, reactions and load reports go to the daemon as
 * `studioState`, `studioReaction` and `studioLoad` telemetry, in the shapes the preview bridge carries (the bridge's
 * `state`, `reaction` and `load` messages without their channel and op). Off, all three stop. Unwatched, the engine hub
 * has no listener, so the renderer builds no state at all (its `wanted` is the hub's `listening`).
 */
import type { EngineState, EngineStateHub, LoadHub } from './previewHooks.ts';
import type { ReactionHub } from '../companion/reactionQueue.ts';
import type { PreviewLoadReport } from '../../lib/previewBridge.ts';

export type StudioTelemetry =
  | ({ v: 1; evt: 'studioState' } & EngineState)
  | { v: 1; evt: 'studioReaction'; event: string; variant: string }
  | ({ v: 1; evt: 'studioLoad' } & PreviewLoadReport);

interface StudioWatchSources { engine: EngineStateHub; reactions: ReactionHub; loads: LoadHub }

export class StudioWatch {
  private stops: Array<() => void> | null = null;

  constructor(private readonly src: StudioWatchSources, private readonly send: (msg: StudioTelemetry) => void) {}

  get watching(): boolean { return this.stops !== null; }

  /** A studio started or stopped watching; a repeat changes nothing. */
  set(on: boolean): void {
    if (on === this.watching) return;
    if (!on) { for (const stop of this.stops!) stop(); this.stops = null; return; }
    const post = (msg: StudioTelemetry) => { try { this.send(msg); } catch { /* a closing socket never breaks the hubs */ } };
    this.stops = [
      this.src.engine.on((s) => post({ v: 1, evt: 'studioState', ...s })),
      this.src.reactions.on((r) => post({ v: 1, evt: 'studioReaction', event: r.event, variant: r.variant })),
      this.src.loads.on((r) => post({ v: 1, evt: 'studioLoad', ...r })),
    ];
  }
}
