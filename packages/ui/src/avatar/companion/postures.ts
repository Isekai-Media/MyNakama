/**
 * Slice 4's postures, resolved against the model, and the routes between them (pure, no three.js).
 *
 * A posture rests on a loop; an edge clip starts on its `from` loop's seam and ends on its `to` loop's seam. The home
 * posture is the one resting on the base loop (walk, flight and the fidgets live there). An edge whose clip the model
 * does not hold is simply absent; a posture is usable only when its loop is held, an edge chain reaches it from home,
 * and one leads back (never a posture it could not get up from). A move follows the shortest chain of usable edges,
 * found here, never hard-coded: a new direct edge, once promoted, shortens the route with no code change.
 */
import type { CompanionData, FidgetSpec, PostureEdge } from './behaviour.ts';

export interface Posture {
  name: string;
  loop: string;
  /** The rest loop's length, seconds (its seams). */
  cycle: number;
  dwell: [number, number];
  /** Usable postures it may move to next, with their draw weights. */
  next: Array<{ to: string; weight: number }>;
  /** Fidgets on this posture's loop the model holds (always empty for home: its fidgets are `behaviour.fidgets`). */
  fidgets: FidgetSpec[];
  /** The place it needs (an edge to sit on, a top to perch on); the life never draws it. */
  needs?: 'edge-sit' | 'perch';
}

export interface Edge extends PostureEdge { seconds: number }

export interface Postures {
  home: string;
  states: ReadonlyMap<string, Posture>;
  /** The usable edges, in data order (the route's tie-break). */
  edges: Edge[];
  fades: { edge: number; rest: number };
  /** The startle fast path: posture → its edge straight home (held clips only; never in a route). */
  fastWake: ReadonlyMap<string, Edge>;
  /** The alert kinds that take it. */
  fastWakeKinds: ReadonlySet<string>;
}

/** The postures the model can do, why there are none, and a note for every edge or posture that is off. Never throws. */
export function resolvePostures(data: CompanionData, durations: ReadonlyMap<string, number>): { postures: Postures | null; off: string | null; notes: string[] } {
  const spec = data.behaviour.postures;
  if (!spec) return { postures: null, off: 'no postures block', notes: [] };
  const names = Object.keys(spec.states);
  const home = names.find((n) => spec.states[n]!.loop === data.baseLoop);
  if (!home) return { postures: null, off: `no posture rests on the base loop '${data.baseLoop}'`, notes: [] };
  const notes: string[] = [];
  const held = new Set(names.filter((n) => {
    const loop = spec.states[n]!.loop;
    if (durations.has(loop)) return true;
    notes.push(`posture '${n}' is off: the model does not hold its loop '${loop}' yet`);
    return false;
  }));
  const edges: Edge[] = [];
  for (const e of spec.edges) {
    if (!held.has(e.from) || !held.has(e.to)) continue; // the posture's own note says why
    const seconds = durations.get(e.clip);
    if (seconds && seconds > 0) edges.push({ ...e, seconds });
    else notes.push(`edge ${e.from} → ${e.to} is off: the model does not hold '${e.clip}' yet`);
  }
  const there = reach(home, edges, 'from', 'to'), back = reach(home, edges, 'to', 'from');
  const usable = new Set([...held].filter((n) => {
    if (n === home) return true;
    if (!there.has(n)) notes.push(`posture '${n}' is off: no route to it from '${home}'`);
    else if (!back.has(n)) notes.push(`posture '${n}' is off: no route from it back to '${home}'`);
    return there.has(n) && back.has(n);
  }));
  if (usable.size < 2) return { postures: null, off: `no posture beyond '${home}' is reachable`, notes };
  const states = new Map<string, Posture>();
  for (const name of usable) {
    const s = spec.states[name]!;
    states.set(name, {
      name, loop: s.loop, cycle: durations.get(s.loop)!, dwell: s.dwellSeconds,
      next: Object.entries(s.next).filter(([to, w]) => usable.has(to) && to !== name && w > 0).map(([to, weight]) => ({ to, weight })),
      fidgets: name === home ? [] : (s.fidgets ?? []).filter((f) => durations.has(f.clip)),
      ...(s.needs ? { needs: s.needs } : {}),
    });
  }
  const fastWake = new Map<string, Edge>();
  for (const [from, clip] of Object.entries(spec.fastWake ?? {})) {
    if (!usable.has(from) || from === home) continue; // the posture's own note says why
    const seconds = durations.get(clip);
    if (seconds && seconds > 0) fastWake.set(from, { from, to: home, clip, seconds });
    else notes.push(`fast wake from '${from}' is off: the model does not hold '${clip}' yet, so an alert gets up by the chain`);
  }
  return { postures: { home, states, edges: edges.filter((e) => usable.has(e.from) && usable.has(e.to)), fades: spec.fades, fastWake, fastWakeKinds: new Set(spec.fastWakeKinds ?? []) }, off: null, notes };
}

/** Every posture reachable from `start` along the edges (forward: from → to; backward: to → from). */
function reach(start: string, edges: Edge[], a: 'from' | 'to', b: 'from' | 'to'): Set<string> {
  const seen = new Set([start]);
  for (let grew = true; grew;) {
    grew = false;
    for (const e of edges) if (seen.has(e[a]) && !seen.has(e[b])) { seen.add(e[b]); grew = true; }
  }
  return seen;
}

/** The shortest chain of edges from one posture to another (fewest edges; ties by data order); [] when already there, null when none. */
export function routeBetween(p: Postures, from: string, to: string): Edge[] | null {
  if (from === to) return [];
  const via = new Map<string, Edge | null>([[from, null]]);
  let frontier = [from];
  while (frontier.length && !via.has(to)) {
    const next: string[] = [];
    for (const at of frontier) {
      for (const e of p.edges) {
        if (e.from !== at || via.has(e.to)) continue;
        via.set(e.to, e);
        next.push(e.to);
      }
    }
    frontier = next;
  }
  if (!via.has(to)) return null;
  const route: Edge[] = [];
  for (let at = to; at !== from;) { const e = via.get(at)!; route.unshift(e); at = e.from; }
  return route;
}

/** The posture to move to next from `from`, drawn by its weights; null when it has nowhere to go on its own. */
export function drawNext(p: Postures, from: string, random: () => number, avoid: string | null = null): string | null {
  const pool = (p.states.get(from)?.next ?? []).filter((n) => n.to !== avoid && !p.states.get(n.to)?.needs);
  const total = pool.reduce((s, n) => s + n.weight, 0);
  if (!pool.length || total <= 0) return null;
  let roll = random() * total;
  for (const n of pool) { roll -= n.weight; if (roll < 0) return n.to; }
  return pool[pool.length - 1]!.to;
}
