/**
 * The Companion Studio's movement pick: a clip clicked in the studio plays on the preview's
 * stage through the state machine, never around it. `planPick` (pure) says what a clip means for the companion where
 * it is; `StudioPick` carries it out and holds the companion while the studio directs it.
 *
 * - The base loop is rest: back home, the life (and the stage's director) given back.
 * - A rest loop holds: the companion goes to its posture and stays there until the next pick.
 * - An edge plays from its posture: straight from there, or there first, then the edge.
 * - The walk and the flight clips are their travel moves (refused when the stage has no room for them).
 * - Any other clip it holds (fidget, reaction, turn) is a one-shot: it cuts in, then back to rest.
 * - Refused with a reason: a clip it does not hold, a posture that needs a place (an edge, a perch: the stage puts it
 *   there), a startle path (an alert plays it), an edge that is off.
 */
import type { CompanionData } from '../../companion/behaviour.ts';
import type { Directive, InterruptResult } from '../../companion/machine.ts';
import { resolvePostures, routeBetween } from '../../companion/postures.ts';

type PickPlan =
  | { kind: 'rest' }
  | { kind: 'once'; clip: string }
  /** Directed moves in order, each started when the one before has settled; the companion holds at the end. */
  | { kind: 'steps'; steps: Directive[]; what: string }
  | { kind: 'refused'; reason: string };

/** Where the companion is, as far as a pick cares. */
interface PickContext { posture: string; walkUnavailable: string | null; flightUnavailable: string | null }

const NEEDS: Record<string, string> = {
  'edge-sit': 'needs an edge to sit on (a window, a ledge): the stage puts it there, a pick cannot',
  perch: 'needs a top to perch on: the stage puts it there, a pick cannot',
};

function planPick(data: CompanionData, held: ReadonlyMap<string, number>, clip: string, at: PickContext): PickPlan {
  if (clip === data.baseLoop) return { kind: 'rest' };
  if (!held.has(clip)) return { kind: 'refused', reason: `the model does not hold '${clip}'` };
  const p = resolvePostures(data, held).postures;
  const needs = (posture: string): string | null => {
    const n = p?.states.get(posture)?.needs;
    return n ? `'${posture}' ${NEEDS[n] ?? `needs a place (${n})`}` : null;
  };
  if (p) {
    for (const s of p.states.values()) {
      if (s.loop !== clip) continue;
      const why = needs(s.name);
      if (why) return { kind: 'refused', reason: why };
      return { kind: 'steps', steps: s.name === at.posture ? [] : [{ kind: 'posture', to: s.name }], what: `'${clip}' holds (${s.name})` };
    }
    const e = p.edges.find((x) => x.clip === clip);
    if (e) {
      const why = needs(e.from) ?? needs(e.to);
      if (why) return { kind: 'refused', reason: why };
      if (routeBetween(p, e.from, e.to)?.[0]?.clip !== clip) return { kind: 'refused', reason: `another edge is the way from ${e.from} to ${e.to}` };
      const steps: Directive[] = at.posture === e.from ? [] : [{ kind: 'posture', to: e.from }];
      steps.push({ kind: 'posture', to: e.to });
      return { kind: 'steps', steps, what: `'${clip}' plays from ${e.from}${at.posture === e.from ? '' : ' (it goes there first)'}, then holds ${e.to}` };
    }
  }
  const spec = data.behaviour.postures;
  if (spec?.edges.some((x) => x.clip === clip)) return { kind: 'refused', reason: `the edge '${clip}' is off for this companion` };
  const fast = Object.entries(spec?.fastWake ?? {}).filter(([, c]) => c === clip).map(([from]) => from);
  if (fast.length) return { kind: 'refused', reason: `'${clip}' is the startle from ${fast.join(' or ')}: an alert plays it, a pick cannot` };
  const b = data.behaviour;
  if (b.walk?.clip === clip) {
    return at.walkUnavailable ? { kind: 'refused', reason: `no walk here: ${at.walkUnavailable}` } : { kind: 'steps', steps: [{ kind: 'walk' }], what: `'${clip}' walks` };
  }
  if (b.flight && Object.values(b.flight.clips).includes(clip)) {
    if (at.flightUnavailable) return { kind: 'refused', reason: `no flight here: ${at.flightUnavailable}` };
    // Round 7 (step a): the cruise and its edges are shown by a cruise across the stage, one leg with the edges whole.
    const c = b.flight.clips, cruise = clip === c.fly || clip === c.hoverToFly || clip === c.flyToHover;
    return cruise ? { kind: 'steps', steps: [{ kind: 'cruise' }], what: `'${clip}' plays in a cruise across the stage` } : { kind: 'steps', steps: [{ kind: 'fly' }], what: `'${clip}' plays in a flight` };
  }
  return { kind: 'once', clip };
}

/** What a pick drives: the actor (or anything shaped like it). */
interface PickTarget {
  readonly state: { posture: string; flying?: boolean };
  readonly walkUnavailable: string | null;
  readonly flightUnavailable: string | null;
  readonly data: CompanionData;
  readonly clipDurations: ReadonlyMap<string, number>;
  readonly idle: boolean;
  readonly lifeOn: boolean;
  setLife(on: boolean): void;
  direct(d: Directive | null): void;
  pick(clip: string): InterruptResult;
  /** In the air: come down (`now`: at the next hover seam, no leg first). */
  headHome?(now?: boolean): void;
}

export interface PickAnswer { ok: boolean; reason: string }

/** The studio directing one stage: while it holds, the life is off (the stage pauses its director); rest gives both back. */
export class StudioPick {
  private holding = false;
  private lifeWas = true;
  private queue: Directive[] = [];

  /** The studio holds the companion (a pick other than rest is in force). */
  get held(): boolean { return this.holding; }

  pick(t: PickTarget, clip: string): PickAnswer {
    const plan = planPick(t.data, t.clipDurations, clip, { posture: t.state.posture, walkUnavailable: t.walkUnavailable, flightUnavailable: t.flightUnavailable });
    if (plan.kind === 'refused') return { ok: false, reason: plan.reason };
    this.queue = [];
    if (plan.kind === 'rest') {
      const home = resolvePostures(t.data, t.clipDurations).postures?.home;
      t.direct(home && t.state.posture !== home ? { kind: 'posture', to: home } : null);
      this.release(t);
      return { ok: true, reason: `'${clip}' is rest: the life is back` };
    }
    const wasHolding = this.holding;
    this.hold(t);
    // A held pick in the air (anything but a flight pick) brings the flight down at its next hover seam, as a script's
    // hold does, never at the end of its air time: the chain's picks on savanna fell a step behind a 22 s flight.
    const flies = plan.kind === 'steps' && (plan.steps[0]?.kind === 'fly' || plan.steps[0]?.kind === 'cruise');
    if (t.state.flying && !flies) t.headHome?.(true);
    if (plan.kind === 'once') {
      const r = t.pick(clip);
      if (r.outcome === 'playing' || r.outcome === 'startled') return { ok: true, reason: `'${clip}' plays, then rest` };
      if (r.outcome === 'queued') return { ok: true, reason: r.reason };
      if (!wasHolding) this.release(t);
      return { ok: false, reason: r.reason };
    }
    this.queue = plan.steps.slice();
    t.direct(this.queue.shift() ?? null);
    return { ok: true, reason: plan.what };
  }

  /** Each update: the next step once the one before has settled. */
  update(t: PickTarget): void {
    if (this.queue.length && t.idle) t.direct(this.queue.shift()!);
  }

  private hold(t: PickTarget): void {
    if (this.holding) return;
    this.holding = true;
    this.lifeWas = t.lifeOn;
    t.setLife(false);
  }

  /** Give the life back as it was (the showcase takes over, or rest). */
  release(t: PickTarget): void {
    this.queue = [];
    if (!this.holding) return;
    this.holding = false;
    t.setLife(this.lifeWas);
  }
}
