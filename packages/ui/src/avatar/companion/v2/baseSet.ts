/**
 * THE BASE SET'S RULE (card: Nakama plays the base set; [[Four-legged Base Set]] § The engine half). A companion whose
 * clips carry the base set's `set` and `role` labels needs no hand-written pools: its energy's day is drawn here, by
 * label, with the mix weights, the paces and the timed rule. The one copy of the rule: the Studio's Movement tab
 * (`lib/energyMoves.ts`) imports `labelSets` from this file.
 *
 * - LABELS: an energy takes its own set and every calmer one (Idle < Calm < Lively < Hyper); `flying` rows only for a
 *   companion that can fly (`companionCanFly`) and never under the Ground range; `special` rows never (they are asked
 *   for by name). Roads (`transition`), alert reactions (`kind: event` one-shots), the face's mood moves (`mood_*`), a
 *   clip that needs a prop and a flying row that is not lifted (a perch or an edge: it needs a place the stage gives)
 *   are never a pick. A Tasks row (`working`, `presenting`, `waiting`, `done`, `failed`) is a layer over the energy,
 *   asked for by the task command, never a day's pick. Nor is a clip the body cannot reach from its base by the package's roads (`routes.ts`): a loop no
 *   transition leads to, or a one-shot whose `from` none does (2026-12-06: the 200 clip
 *   package's `walk_v2` and `trot_v2`, and the older `walk_sniff`, have no road; drawn, `Body.ask` found no route and the
 *   tour stood on that step for good).
 * - MIX (point 13): a pick first draws its set by `ENERGY_MIX`, then a clip in that set by weight. For a flier, the
 *   flying rows that name this energy (their own `energy` list) take `FLYING_SHARE` of the picks; under Air they are the
 *   picks. A weight, a stay and a turn come from the package's own pool when it names the clip, else from the role.
 * - PACE (points 4 and 5), derived here and nowhere else because the packages carry no `pace` (ruling: no package
 *   change): a travelling loop RUNS when its travel is at least `RUN_RATIO` times the companion's walk speed
 *   (`locomotion.walk.speed`), else it WALKS; in the air, the same ratio against the flight speed. Measured on the three:
 *   trot 2.2x / 1.7x / 2.25x the walk (runs), prance 1.27x / 0.98x / 1.3x (walks), stalk 0.6x (walks). A one-shot runs
 *   when it starts or ends on a running loop (`run_leap`, `sprint_drift`) or covers ground at least as fast as
 *   `RUN_SHOT_SHARE` of the companion's run (`zoomies`): a pounce does not.
 * - CALM walks only; once a minute of its day, a `CALM_SURPRISE.chance` chance of ONE Hyper one-shot or dance bar that
 *   starts and ends on the base (point 3). LIVELY keeps its time in travelling loops half walking, half running. HYPER
 *   keeps at least `HYPER_RUN.atLeast` of its time running (it aims a little higher), the rest picked at random.
 * - PATTERNS (point 14): the last `MEMORY` picks are out of the draw; after a travelling loop, a `PHRASE_CHANCE` chance
 *   of a one-shot that starts on it (a short phrase), never the same phrase twice in `PHRASE_MEMORY`. The body draws a
 *   fresh day each lap (`Body.refill`), so no day repeats.
 * - SHOWCASE 2 (point 7): about a minute of the Hyper set's one-shots and dances on the base, each once, in a random order.
 *
 * Pure: a manifest, an energy, a range and a random source in; tour steps out.
 */
import { TASK_SETS } from '@nakama/contracts/avatar';
import { companionCanFly, type ClipSet, type CompanionManifest, type ManifestClip } from '@nakama/contracts/companion';
import type { CompanionEnergy, CompanionRange } from '@nakama/contracts/avatar';
import type { Moods, MoodPool, TourStep } from './moods.ts';
import { buildRoads, route } from './routes.ts';

/** The four level sets, calmest first: an energy draws on its own and every calmer one. */
export const LEVEL_SETS = ['idle', 'calm', 'lively', 'hyper'] as const satisfies readonly ClipSet[];
export const FLYING_SET: ClipSet = 'flying';

/** The share of picks each set gets, by energy ([[Four-legged Base Set]] § The sets, the Mix column). */
export const ENERGY_MIX: Readonly<Record<CompanionEnergy, Partial<Record<ClipSet, number>>>> = {
  idle: { idle: 1 },
  calm: { calm: 0.7, idle: 0.3 },
  lively: { lively: 0.7, calm: 0.2, idle: 0.1 },
  hyper: { hyper: 0.85, lively: 0.1, calm: 0.025, idle: 0.025 },
};
/** A flier's flying rows take this share of the picks when the range is Everywhere (the rest keep the mix above). */
const FLYING_SHARE = 0.3;
/** A travelling loop at this many times the walk speed or more runs. */
const RUN_RATIO = 1.5;
/** A one-shot that covers ground at this share of the companion's run speed or more runs. */
const RUN_SHOT_SHARE = 0.9;
/** Calm's surprise: every `everyS` seconds of its day, this chance of one Hyper move. */
export const CALM_SURPRISE = { everyS: 60, chance: 0.1 } as const;
/** Lively's travelling time: this share walking, the rest running. */
export const LIVELY_WALK_SHARE = 0.5;
/** Hyper's running time: at least this share; the picker aims a little higher so a short day still holds it. */
export const HYPER_RUN = { atLeast: 0.7, aim: 0.76 } as const;
/** How many recent picks are out of the draw (never more than half the open clips). */
export const MEMORY = 6;
/** After a travelling loop, the chance the next pick is a one-shot that starts on it, and how many phrases back one may not repeat. */
const PHRASE_CHANCE = 0.35;
export const PHRASE_MEMORY = 4;
/** Picks in one day (the authoring pipeline's count): the body draws a fresh day when it ends. */
const BASE_SET_STEPS = 300;
/** The face's mood moves: played by an emotion, never by the life. */
const EMOTION_PREFIX = 'mood_';
/** Showcase 2: about this many seconds of highlights, a short hold on the base between them. */
export const SHOWCASE_S = 60;
const SHOWCASE_PAUSE_S = 0.3;
/** The most the show holds its dance loop when the one-shots run out before the minute. */
const SHOWCASE_DANCE_MAX_S = 10;
/** What a pick holds when the package's pool does not say: loops by role, and the pause after a one-shot by energy (the authoring pipeline's). */
const STAY_BY_ROLE: Readonly<Record<string, [number, number]>> = { idle: [4, 8], locomotion: [3, 5], dance: [3, 5] };
const PAUSE_BY_ENERGY: Readonly<Record<CompanionEnergy, [number, number]>> = { idle: [3, 7], calm: [2, 5], lively: [0.6, 1.8], hyper: [0.1, 0.5] };
/** A travelling loop's turn, degrees a second, when the pool does not say. */
const TURN_DEFAULT = 25;

type Pace = 'walk' | 'run';
type Clip = ManifestClip;

/** The sets an energy draws on, by the label rule: its own and every calmer one, and `flying` for a flier off the ground. */
export function labelSets(energy: CompanionEnergy, canFly: boolean, range: CompanionRange): Set<string> {
  const sets = new Set<string>(LEVEL_SETS.slice(0, LEVEL_SETS.indexOf(energy) + 1));
  if (canFly && range !== 'ground') sets.add(FLYING_SET);
  return sets;
}

/** A manifest is read by the base set when its clips carry `set` labels. */
export function isLabelled(man: { clips: ReadonlyArray<{ set?: unknown }> }): boolean {
  return man.clips.some((c) => typeof c.set === 'string');
}

const cap = (e: CompanionEnergy) => e[0]!.toUpperCase() + e.slice(1);
const span = (c: Clip) => (c.fps > 0 ? c.frames / c.fps : 0);
const speedOf = (c: Clip) => (typeof c.travel === 'number' ? c.travel : 0);

/** A clip the life may pick at all (a level or flying row of a role the life plays, needing nothing the stage gives). */
const TASK_SET = new Set<string>(TASK_SETS);

function pickable(c: Clip): boolean {
  if (!c.role || c.role === 'transition' || !c.set || c.set === 'special' || TASK_SET.has(c.set)) return false;
  if (c.kind === 'event' && c.role !== 'dance') return false;
  if (c.name.startsWith(EMOTION_PREFIX) || c.prop || (c.set === FLYING_SET && !c.lift)) return false;
  return c.loop || (!!c.from && !!c.to);
}

/** The base set's facts about one companion: its clips by name, paces, and what each energy may pick. */
export class BaseSet {
  readonly card: Map<string, Clip>;
  readonly canFly: boolean;
  private readonly walkSpeed: number;
  private readonly runSpeed: number;
  private readonly flySpeed: number;

  constructor(readonly man: CompanionManifest) {
    this.card = new Map(man.clips.map((c) => [c.name, c as Clip]));
    this.canFly = companionCanFly(man);
    const L = man.locomotion as { walk?: { speed?: number }; run?: { speed?: number }; flight?: { speed?: number } | false };
    this.walkSpeed = L.walk?.speed ?? 0;
    this.runSpeed = L.run?.speed ?? this.walkSpeed * RUN_RATIO;
    this.flySpeed = (L.flight && L.flight.speed) || 0;
    const roads = buildRoads(man);
    this.reach = (c) => route(roads, man.base, c.loop ? c.name : c.from!) !== null;
  }

  /** The body can get to this clip from its base by the package's roads (a loop itself, a one-shot its `from`). */
  readonly reach: (c: Clip) => boolean;

  inAir(name: string): boolean { return !!this.card.get(name)?.lift; }

  /** A travelling loop's pace (null: not a travelling loop). The ONE derivation (see the header). */
  paceOf(name: string): Pace | null {
    const c = this.card.get(name);
    if (!c || !c.loop || c.role !== 'locomotion') return null;
    const v = speedOf(c), ref = c.lift ? this.flySpeed : this.walkSpeed;
    if (!(v > 0) || !(ref > 0)) return null;
    return v >= RUN_RATIO * ref ? 'run' : 'walk';
  }

  /** A one-shot runs: it starts or ends on a running loop, or it covers ground at its run's speed (within RUN_SHOT_SHARE). */
  shotRuns(name: string): boolean {
    const c = this.card.get(name);
    if (!c || c.loop) return false;
    if ((c.from && this.paceOf(c.from) === 'run') || (c.to && this.paceOf(c.to) === 'run')) return true;
    const t = span(c), d = typeof c.distance === 'number' ? c.distance : 0;
    return !c.lift && t > 0 && d / t >= RUN_SHOT_SHARE * this.runSpeed;
  }

  /** Running time: a running loop, or a running one-shot. */
  runs(name: string): boolean { return this.paceOf(name) === 'run' || this.shotRuns(name); }

  /** The picks an energy may draw from under a range, by set (flying rows only where they name this energy). */
  picks(energy: CompanionEnergy, range: CompanionRange): Map<string, Clip[]> {
    const sets = labelSets(energy, this.canFly, range), out = new Map<string, Clip[]>();
    const air = range === 'air' && this.canFly;
    for (const c of this.card.values()) {
      if (!pickable(c) || !sets.has(c.set!) || !this.reach(c)) continue;
      if (c.set === FLYING_SET) {
        const named = Array.isArray(c.energy) && c.energy.includes(cap(energy));
        if (!named) continue;
      } else if (air) continue;
      if (range === 'ground' && c.lift) continue;
      if (energy === 'calm' && this.runs(c.name)) continue; // Calm walks only
      (out.get(c.set!) ?? out.set(c.set!, []).get(c.set!)!).push(c);
    }
    // Air with nothing to fly at this energy (Idle: no flying row names it): it rests in the air, on its lifted idle
    // loops (the hover), whatever energy they name. Air only never comes down (2026-11-28).
    if (air && !out.size) {
      const rests = [...this.card.values()].filter((c) => pickable(c) && this.reach(c) && c.set === FLYING_SET && c.loop && c.role === 'idle' && !!c.lift);
      if (rests.length) return new Map([[FLYING_SET as string, rests]]);
      return this.picks(energy, 'ground'); // a flier with no hover at all lives on the ground (as a stage with no room to fly)
    }
    return out;
  }

  /** Every clip an energy's day may play: its picks and the loop each one-shot lands on. */
  plays(energy: CompanionEnergy, range: CompanionRange): Set<string> {
    const out = new Set<string>();
    for (const list of this.picks(energy, range).values()) for (const c of list) { out.add(c.name); if (!c.loop && c.to) out.add(c.to); }
    if (energy === 'calm') for (const c of this.surprises()) { out.add(c.name); out.add(c.to!); }
    return out;
  }

  /** Hyper's one-shots and dance bars that start and end on the base: Calm's surprise and the Showcase. */
  surprises(): Clip[] {
    return [...this.card.values()].filter((c) => pickable(c) && this.reach(c) && c.set === 'hyper' && !c.loop && c.from === this.man.base && c.to === this.man.base && (c.role === 'one-shot' || c.role === 'dance'));
  }
}

/** A seconds value from a fixed number or a range, drawn. */
const between = (r: number | readonly [number, number], rnd: () => number) => (Array.isArray(r) ? r[0]! + (r[1]! - r[0]!) * rnd() : (r as number));

/** One weighted draw (null from an empty list). */
function draw<T>(items: readonly T[], weight: (t: T) => number, rnd: () => number): T | null {
  const w = items.map((t) => Math.max(0, weight(t))), sum = w.reduce((a, b) => a + b, 0);
  if (!items.length || !(sum > 0)) return items.length ? items[Math.floor(rnd() * items.length)]! : null;
  let x = rnd() * sum, k = 0;
  while (k < items.length - 1 && x >= w[k]!) x -= w[k++]!;
  return items[k]!;
}

/** What the day knows as it is drawn: time by pace, the recent picks, the phrases, Calm's next minute. */
interface DayState { t: number; walk: number; run: number; air: boolean; recent: string[]; phrases: string[]; nextMinute: number; last: string | null }

/**
 * An energy's day for a labelled companion: `count` picks drawn by the rule in the header. Each pick is a loop held for
 * its stay, or a one-shot followed by the loop it lands on for the energy's pause.
 */
export function baseSetTour(man: CompanionManifest, energy: CompanionEnergy, range: CompanionRange, rnd: () => number, count = BASE_SET_STEPS): TourStep[] {
  const B = new BaseSet(man), bySet = B.picks(energy, range), moods = (man as { moods?: Moods }).moods;
  const poolName = moods?.energy?.[cap(energy)], pool: MoodPool | undefined = poolName ? moods?.pools?.[poolName] : undefined;
  const hint = new Map<string, MoodPool['picks'][number]>();
  for (const p of Object.values(moods?.pools ?? {})) for (const k of p.picks ?? []) if (!hint.has(k[0])) hint.set(k[0], k);
  for (const k of pool?.picks ?? []) hint.set(k[0], k); // the energy's own pool wins
  const sticky = moods?.sticky || 1, all = [...bySet.values()].flat();
  const memory = Math.max(0, Math.min(MEMORY, Math.floor(all.length / 2)));
  const pause: number | [number, number] = pool?.pause ?? PAUSE_BY_ENERGY[energy];
  const surprises = energy === 'calm' && range !== 'air' ? B.surprises() : [];
  const runners = all.filter((c) => B.runs(c.name));
  const flyShare = range === 'air' ? 1 : bySet.has(FLYING_SET) ? FLYING_SHARE : 0;
  const mix: Array<[string, number]> = [...bySet.keys()].map((s) => [s, s === FLYING_SET ? flyShare : (ENERGY_MIX[energy][s as ClipSet] ?? 0) * (1 - flyShare)]);
  const steps: TourStep[] = [];
  const S: DayState = { t: 0, walk: 0, run: 0, air: false, recent: [], phrases: [], nextMinute: CALM_SURPRISE.everyS, last: null };
  /** A phrase: a one-shot that starts on the travelling loop just played (however it was drawn). */
  const phrase = (c: Clip) => (S.last && B.paceOf(S.last) && !c.loop && c.from === S.last ? `${S.last}>${c.name}` : null);
  const open = (list: readonly Clip[]) => list.filter((c) => !S.recent.includes(c.name) && !S.phrases.includes(phrase(c) ?? ''));
  const weight = (c: Clip) => (hint.get(c.name)?.[1] ?? 1) * (B.inAir(c.loop ? c.name : c.to!) === S.air ? sticky : 1);

  const push = (c: Clip) => {
    const ph = phrase(c);
    if (ph) { S.phrases.push(ph); while (S.phrases.length > PHRASE_MEMORY) S.phrases.shift(); }
    S.recent.push(c.name);
    while (S.recent.length > memory) S.recent.shift();
    if (c.loop) {
      const h = hint.get(c.name), stay = between(h?.[2] ?? STAY_BY_ROLE[c.role!] ?? [2, 4], rnd);
      const turnDeg = h ? h[3] : B.paceOf(c.name) ? TURN_DEFAULT : undefined;
      steps.push([c.name, stay, turnDeg ? turnDeg * (rnd() < 0.5 ? -1 : 1) : 0]);
      tally(c.name, stay);
    } else {
      const hold = between(pause, rnd), to = B.card.get(c.to!)!;
      steps.push([c.name, 0]);
      steps.push([to.name, hold]);
      tally(c.name, span(c));
      tally(to.name, hold);
    }
    S.air = B.inAir(c.loop ? c.name : c.to!);
    S.last = c.name;
  };
  const tally = (name: string, s: number) => {
    S.t += s;
    if (B.runs(name)) S.run += s;
    else if (B.paceOf(name) === 'walk') S.walk += s;
  };

  for (let i = 0; i < count && all.length; i++) {
    // Calm's surprise: once a minute of its day, a chance of one Hyper move on the base.
    if (surprises.length && S.t >= S.nextMinute) {
      S.nextMinute += CALM_SURPRISE.everyS;
      if (rnd() < CALM_SURPRISE.chance) { const c = draw(open(surprises), () => 1, rnd) ?? draw(surprises, () => 1, rnd); if (c) { push(c); continue; } }
    }
    // Hyper keeps its running time.
    if (energy === 'hyper' && runners.length && (S.t === 0 ? 0 : S.run / S.t) < HYPER_RUN.aim) {
      const c = draw(open(runners).length ? open(runners) : runners.filter((x) => !S.phrases.includes(phrase(x) ?? '')), weight, rnd);
      if (c) { push(c); continue; }
    }
    // A short phrase: a one-shot that starts on the travelling loop just played.
    if (S.last && B.paceOf(S.last) && rnd() < PHRASE_CHANCE) {
      const from = S.last, c = draw(open(all.filter((x) => !x.loop && x.from === from)), weight, rnd);
      if (c) { push(c); continue; }
    }
    const set = draw(mix.filter(([s]) => open(bySet.get(s)!).length), ([, w]) => w, rnd)?.[0];
    let c = set ? draw(open(bySet.get(set)!), weight, rnd) : draw(all, weight, rnd);
    if (!c) continue;
    // Lively: a travelling loop takes the pace that is behind (in the air or on the ground, the same medium first).
    const pace = B.paceOf(c.name);
    if (energy === 'lively' && pace) {
      const moved = S.walk + S.run;
      const behind: Pace = moved === 0 ? (rnd() < LIVELY_WALK_SHARE ? 'walk' : 'run') : S.walk / moved < LIVELY_WALK_SHARE ? 'walk' : 'run';
      const lifted = !!c.lift, at = all.filter((x) => B.paceOf(x.name) === behind);
      if (pace !== behind) c = draw(at.filter((x) => !!x.lift === lifted), weight, rnd) ?? draw(at, weight, rnd) ?? c;
    }
    push(c);
  }
  return steps;
}

/** Showcase 2's tour: the Hyper set's one-shots and dances on the base, each once, about SHOWCASE_S seconds in all. */
export function showcaseTour(man: CompanionManifest, rnd: () => number, seconds = SHOWCASE_S): TourStep[] {
  const B = new BaseSet(man), left = B.surprises(), steps: TourStep[] = [];
  let t = 0;
  while (left.length && t < seconds) {
    const c = left.splice(Math.floor(rnd() * left.length), 1)[0]!;
    steps.push([c.name, 0], [man.base, SHOWCASE_PAUSE_S]);
    t += span(c) + SHOWCASE_PAUSE_S;
  }
  // Every highlight shown and time to spare: its dance loop (a Hyper dance too), once, at a random place in the show.
  const loop = [...B.card.values()].find((c) => c.set === 'hyper' && c.role === 'dance' && c.loop);
  if (loop && t < seconds) {
    const at = 2 * Math.floor(rnd() * (steps.length / 2 + 1));
    steps.splice(at, 0, [loop.name, Math.min(seconds - t, SHOWCASE_DANCE_MAX_S)]);
  }
  return steps;
}

/** A tour's seconds as planned (loops' stays, one-shots' own length): what the shares are measured on. */
export function tourSeconds(man: CompanionManifest, steps: readonly TourStep[]): number[] {
  const card = new Map(man.clips.map((c) => [c.name, c]));
  return steps.map(([name, stay]) => { const c = card.get(name); return c && !c.loop ? span(c as Clip) : stay; });
}
