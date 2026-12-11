/**
 * The clip tour's steps (the studio's showcase reads them): every clip the model holds, in order, as directed moves: the fidgets and reactions, a walk, every posture edge (so both ways between sit and lie play, not only the
 * shortest routes), a flight, and last any clip the life does not use yet, played once in place. A move the stage
 * cannot make (no room to fly) is skipped by its driver. Pure.
 */
import type { CompanionData } from '../../companion/behaviour.ts';
import type { Directive } from '../../companion/machine.ts';
import { resolvePostures, routeBetween } from '../../companion/postures.ts';

export interface TourStep { label: string; directive: Directive | null; covers: string[] }

/** What a tour driver (the showcase) drives: the state machine, or the actor around it. */
export interface TourTarget {
  readonly idle: boolean;
  readonly state: { clip: string };
  readonly walkUnavailable: string | null;
  readonly flightUnavailable: string | null;
  setLife(on: boolean): void;
  direct(d: Directive): void;
}

export function tourSteps(data: CompanionData, held: ReadonlyMap<string, number>): TourStep[] {
  const b = data.behaviour, has = (c: string) => held.has(c);
  const steps: TourStep[] = [{ label: `base loop: ${data.baseLoop}`, directive: null, covers: [data.baseLoop] }];
  const seen = new Set<string>([data.baseLoop]);
  const once = (clip: string, label: string) => {
    if (!has(clip) || seen.has(clip)) return;
    seen.add(clip);
    steps.push({ label: `${label}: ${clip}`, directive: { kind: 'clip', clip }, covers: [clip] });
  };
  for (const f of b.fidgets) once(f.clip, data.turns?.[f.clip] ? 'turn' : 'fidget');
  for (const list of Object.values(b.interrupts)) for (const c of Array.isArray(list) ? list : [list]) once(c, 'reaction');
  if (b.walk && has(b.walk.clip)) { seen.add(b.walk.clip); steps.push({ label: `walk: ${b.walk.clip}`, directive: { kind: 'walk' }, covers: [b.walk.clip] }); }

  const p = resolvePostures(data, held).postures;
  if (p) {
    let at = p.home;
    const go = (to: string) => {
      if (to === at) return;
      const route = routeBetween(p, at, to) ?? [];
      const covers = [...route.map((e) => e.clip), p.states.get(to)!.loop];
      covers.forEach((c) => seen.add(c));
      steps.push({ label: `posture: ${at} → ${to} (${route.map((e) => e.clip).join(' + ')})`, directive: { kind: 'posture', to }, covers });
      at = to;
    };
    for (const e of p.edges) { go(e.from); go(e.to); }
    go(p.home);
  }

  const f = b.flight;
  if (f && has(f.clips.takeOff)) {
    const covers = [f.clips.takeOff, f.clips.hover, f.clips.land, f.clips.fly, f.clips.hoverToFly, f.clips.flyToHover].filter((c): c is string => !!c && has(c));
    covers.forEach((c) => seen.add(c));
    steps.push({ label: `flight: ${covers.join(', ')}`, directive: { kind: 'fly' }, covers });
  }
  for (const clip of held.keys()) once(clip, 'in place (not in the life yet)');
  return steps;
}
