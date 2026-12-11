/**
 * AvatarChannel — the SINGLE WRITER of avatar commands, serializing the co-host's ONE body +
 * ONE mouth so floods/overlaps never produce interrupt races (docs/engine/EVENT_THROUGHPUT_ARCHITECTURE.md
 * §5). Two independent lanes (a say and an animation can run at once — different organs):
 *
 *   - SAY lane  = strict FIFO, one in-flight line. The next line speaks only on the prior's
 *                 `onend`/timeout → "one mouth", no overlap. A bounded queue sheds the OLDEST
 *                 filler or stale line on overflow, never a reply someone waits for (voice/sayShed.ts).
 *   - ANIMATION lane = priority-preemptive, one in-flight beat. A HIGHER-priority beat preempts
 *                 the current one; an equal/lower one YIELDS (dropped) — a follow-wave never
 *                 stomps a raid-celebrate, but a raid-celebrate preempts a follow-wave.
 *
 * Every `submit` is a SYNCHRONOUS critical section (no await between "is the lane free?" and
 * "claim it") → race-free by construction. A per-item safety timeout releases a lane if the
 * renderer's completion signal is ever missed, so nothing can wedge. Non-arbitrated commands
 * (camera/scene/fx/…) go through `passthrough` so this stays the single writer.
 */
import type { AvatarCommand } from './types.js';
import { sayToShed } from '../voice/sayShed.js';

type Lane = 'say' | 'animation';

export interface ChannelItem {
  lane: Lane;
  /** Higher = more important. Used by the ANIMATION lane to preempt; the say lane is FIFO. */
  priority: number;
  /** The command to write to the renderer when this item is dispatched. */
  cmd: AvatarCommand;
  /** Estimated active duration (ms); when it elapses the lane auto-releases (safety net). */
  durationMs?: number;
  id?: string;
}

type SubmitResult = 'dispatched' | 'preempted' | 'queued' | 'dropped';

type TimerHandle = ReturnType<typeof setTimeout>;

interface AvatarChannelDeps {
  /** Write a command to the renderer (the hub). The channel is the only caller. */
  send: (cmd: AvatarCommand) => void;
  setTimer?: (fn: () => void, ms: number) => TimerHandle;
  clearTimer?: (h: TimerHandle) => void;
  /** Safety cap so a missed completion never wedges a lane (default 6 s). */
  defaultDurationMs?: number;
  /** Bound the say queue; on overflow the OLDEST sheddable line is shed (default 4; voice/sayShed.ts). */
  sayQueueMax?: number;
}

interface LaneState {
  active: ChannelItem | null;
  timer: TimerHandle | null;
}

export class AvatarChannel {
  private readonly send: (cmd: AvatarCommand) => void;
  private readonly setTimer: (fn: () => void, ms: number) => TimerHandle;
  private readonly clearTimer: (h: TimerHandle) => void;
  private readonly defaultDurationMs: number;
  private readonly sayQueueMax: number;

  private readonly anim: LaneState = { active: null, timer: null };
  private readonly sayLane: LaneState = { active: null, timer: null };
  private readonly sayQueue: ChannelItem[] = [];

  /** Observability counters (feed the avatar diagnostics ring). */
  readonly metrics = { dispatched: 0, preempted: 0, queued: 0, dropped: 0 };

  constructor(deps: AvatarChannelDeps) {
    this.send = deps.send;
    this.setTimer = deps.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
    this.clearTimer = deps.clearTimer ?? ((h) => clearTimeout(h));
    this.defaultDurationMs = deps.defaultDurationMs ?? 6000;
    this.sayQueueMax = Math.max(0, deps.sayQueueMax ?? 4);
  }

  /** Non-arbitrated command (camera/scene/fx/express/…) → straight to the renderer. */
  passthrough(cmd: AvatarCommand): void {
    this.send(cmd);
  }

  /** Submit a lane item. Synchronous + race-free. */
  submit(item: ChannelItem): SubmitResult {
    return item.lane === 'animation' ? this.submitAnim(item) : this.submitSay(item);
  }

  /** Renderer completion (onend) OR the safety timeout → release the lane + advance.
   *  When `id` is given it must match the ACTIVE item — a stale completion (from a
   *  superseded line, or a 2nd renderer echoing an already-advanced line) is ignored
   *  so it can never cut the next line short. An id-less notify always advances
   *  (safety timeout + older renderers). */
  notifyDone(lane: Lane, id?: string): void {
    if (lane === 'animation') {
      this.clear(this.anim);
      return;
    }
    if (id != null && this.sayLane.active?.id != null && this.sayLane.active.id !== id) {
      return; // stale completion for a line that is no longer active
    }
    this.clear(this.sayLane);
    const next = this.sayQueue.shift();
    if (next) {
      this.dispatch(this.sayLane, next);
      this.metrics.dispatched++;
    }
  }

  /** True if a lane is currently busy (for callers that want to know). */
  isBusy(lane: Lane): boolean {
    return (lane === 'animation' ? this.anim : this.sayLane).active !== null;
  }

  /** Lines waiting behind the in-flight say (the mouth's backlog). */
  get sayQueueDepth(): number {
    return this.sayQueue.length;
  }

  /** The ids of the lines waiting, in order. The shed rule can drop from the middle, so the backlog is no longer
   *  "the newest N lines submitted"; a caller that needs exactly what still waits reads it here. */
  get sayQueueIds(): string[] {
    return this.sayQueue.flatMap(item => (item.id == null ? [] : [item.id]));
  }

  /** Stop everything + clear timers (stream end / dispose). */
  cancelSpeech(): void {
    this.clear(this.sayLane);
    this.sayQueue.length = 0;
  }

  dispose(): void {
    this.clear(this.anim);
    this.clear(this.sayLane);
    this.sayQueue.length = 0;
  }

  private submitAnim(item: ChannelItem): SubmitResult {
    const cur = this.anim.active;
    if (cur && item.priority <= cur.priority) {
      this.metrics.dropped++;
      return 'dropped'; // equal/lower yields — never stomps the more important beat
    }
    const preempting = !!cur;
    if (cur) this.clear(this.anim); // higher priority preempts
    this.dispatch(this.anim, item);
    if (preempting) {
      this.metrics.preempted++;
      return 'preempted';
    }
    this.metrics.dispatched++;
    return 'dispatched';
  }

  private submitSay(item: ChannelItem): SubmitResult {
    if (!this.sayLane.active) {
      this.dispatch(this.sayLane, item);
      this.metrics.dispatched++;
      return 'dispatched';
    }
    this.sayQueue.push(item);
    // The shed rule (voice/sayShed.ts): the oldest filler or stale line goes; a reply someone waits for stays.
    let shedSelf = false;
    for (let i = sayToShed(this.sayQueue, this.sayQueueMax); i !== -1; i = sayToShed(this.sayQueue, this.sayQueueMax)) {
      if (this.sayQueue[i] === item) shedSelf = true;
      this.sayQueue.splice(i, 1);
      this.metrics.dropped++;
    }
    if (shedSelf) return 'dropped';
    this.metrics.queued++;
    return 'queued';
  }

  private dispatch(lane: LaneState, item: ChannelItem): void {
    lane.active = item;
    this.send(item.cmd);
    const ms = item.durationMs ?? this.defaultDurationMs;
    lane.timer = this.setTimer(() => this.notifyDone(item.lane), ms);
  }

  private clear(lane: LaneState): void {
    if (lane.timer) {
      this.clearTimer(lane.timer);
      lane.timer = null;
    }
    lane.active = null;
  }
}
