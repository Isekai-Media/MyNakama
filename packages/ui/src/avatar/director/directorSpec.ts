/**
 * The director's numbers and the species' intent map, as data (`behaviour.director` in the creature card). Defaults fill
 * every number; the intents (which of its clips and postures each choreographer intent means) are the species' own, and a
 * missing one does nothing. Pure.
 */
import { BEHAVIOUR_INTENTS, BEHAVIOUR_MOODS, type BehaviourIntent, type BehaviourMood } from '@nakama/contracts/agents';
import type { CompanionEnergy, CompanionRange } from '@nakama/contracts/avatar';
import type { LifeTempo } from '../companion/machine.ts';
import { validateIdle, type IdleSpec } from './idleCycle.ts';

export type { CompanionEnergy, CompanionRange };

/** The streamer's energy (the wire's `companionPrefs.energy`): how often the companion does something new. */
export const ENERGIES = ['idle', 'calm', 'lively', 'hyper'] as const satisfies readonly CompanionEnergy[];
/** Engine proof capabilities, never wire preferences or spontaneous V1 selections. */
export const TEST_ENERGIES = ['jet'] as const;
export type MotionEnergy = CompanionEnergy | (typeof TEST_ENERGIES)[number];
const DATA_ENERGIES: readonly string[] = [...ENERGIES, ...TEST_ENERGIES];

/**
 * One energy's cadence: the life's tempo (companion/machine.ts `LifeTempo`), the director's own visit cadence, its scale
 * on a script's holds (0.5: a 45 s hold lasts 22.5 s; absent: as written), and its own meaning of an intent (Calm's
 * "play" need not be Lively's). An empty entry is the card's own numbers.
 *
 * `turnDegPerSecond` (deg/s, > 0), `walkDistance` and `legDistance` ([min, max] u,
 * min > 0): validated here, read by the machine through `LifeTempo` (absent: the card's `walk.distance` and
 * `flight.legDistance`).
 */
interface EnergyEntry extends LifeTempo {
  idle?: IdleSpec;
  smallLifeEnergy?: Exclude<CompanionEnergy, 'idle'>;
  visitEverySeconds?: [number, number];
  scriptHoldScale?: number;
  walkDistance?: [number, number];
  legDistance?: [number, number];
  intents?: Partial<Record<BehaviourIntent, IntentAction>>;
}
/** The worlds' named spot kinds (the world's `spots`). */
export const SPOT_KINDS = ['peek', 'lookout', 'nap', 'play'] as const;
export type SpotKind = (typeof SPOT_KINDS)[number];

/**
 * What an intent means for this species: one of a clip (or several, one drawn each time it is acted), a posture, a
 * walk, or the life itself.
 */
export interface IntentAction { clip?: string | string[]; posture?: string; walk?: boolean; life?: boolean }

export interface DirectorSpec {
  /** How often the director thinks, seconds (never per frame: the idle frame cap must hold). */
  tickSeconds: number;
  /** The daily rhythm: from each hour on, this mood (hours ascending, the first at 0). */
  rhythm: Array<{ fromHour: number; mood: BehaviourMood }>;
  /** No input this long: it settles; this long: it sleeps (at a sleepy hour, both shrink by `sleepyFactor`). */
  restAfterSeconds: number;
  sleepAfterSeconds: number;
  sleepyFactor: number;
  /** While awake, a spot visit this often, drawn. */
  visitEverySeconds: [number, number];
  /** Which spot each mood visits. */
  moodSpots: Record<BehaviourMood, SpotKind>;
  /** The dawn window (hours) and the heading that faces the morning light (light from -X: it faces -X). */
  dawnHours: [number, number];
  dawnFacing: number;
  intents: Record<BehaviourIntent, IntentAction>;
  /**
   * Settling where it stands near a ledge: draw weights of each posture that needs a place (when the
   * surface offers it) against `settle`, the usual settle intent. Absent: it always settles as usual.
   */
  ledges?: Record<string, number>;
  /** A lookout visit ends perched where the spot's top takes it (facing the dawn's light at dawn). */
  lookoutPerch?: boolean;
  /** Foreground kinds (the app's presence: game, video…) that keep it calm: no visits or walks while one is in front. */
  calmForeground?: string[];
  /**
   * The ball: when playful and a ball is near (`nearM`), a visit is a push `weight` times as often as
   * the usual visit; the push's impulse (N s) and the clip after it.
   */
  ballPlay: { weight: number; nearM: number; impulseNs: number; lookAfter?: string };
  /** The energies: each one's cadence; a missing one is the card's own numbers (calm). */
  energy?: Partial<Record<MotionEnergy, EnergyEntry>>;
}

const DIRECTOR_DEFAULTS: Readonly<DirectorSpec> = Object.freeze({
  tickSeconds: 2,
  rhythm: [{ fromHour: 0, mood: 'sleepy' }, { fromHour: 6, mood: 'bright' }, { fromHour: 11, mood: 'calm' }, { fromHour: 14, mood: 'playful' }, { fromHour: 18, mood: 'calm' }, { fromHour: 22, mood: 'sleepy' }],
  restAfterSeconds: 180,
  sleepAfterSeconds: 900,
  sleepyFactor: 0.33,
  visitEverySeconds: [600, 1500],
  moodSpots: { bright: 'lookout', calm: 'lookout', playful: 'play', sleepy: 'nap' },
  dawnHours: [6, 8],
  dawnFacing: -Math.PI / 2,
  ballPlay: { weight: 2, nearM: 2, impulseNs: 0.036, lookAfter: 'look_around' },
  intents: Object.fromEntries(BEHAVIOUR_INTENTS.map((i) => [i, i === 'idle' ? { life: true } : {}])) as Record<BehaviourIntent, IntentAction>,
}) as DirectorSpec;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const positive = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0;
const range = (v: unknown): v is [number, number] => Array.isArray(v) && v.length === 2 && v.every((n) => typeof n === 'number' && Number.isFinite(n)) && (v as number[])[0]! <= (v as number[])[1]!;

/** Every problem with a `behaviour.director` block (every field optional). */
export function validateDirector(raw: unknown): string[] {
  if (!isObj(raw)) return ['behaviour.director must be an object'];
  const errors: string[] = [], at = 'behaviour.director';
  for (const k of ['tickSeconds', 'restAfterSeconds', 'sleepAfterSeconds', 'sleepyFactor'] as const) if (raw[k] !== undefined && !positive(raw[k])) errors.push(`${at}.${k} must be > 0`);
  for (const k of ['visitEverySeconds', 'dawnHours'] as const) if (raw[k] !== undefined && !range(raw[k])) errors.push(`${at}.${k} must be [min, max]`);
  if (raw.rhythm !== undefined) {
    const r = raw.rhythm;
    let last = -1;
    if (!Array.isArray(r) || !r.length || !r.every((e) => {
      const ok = isObj(e) && typeof e.fromHour === 'number' && e.fromHour >= 0 && e.fromHour < 24 && e.fromHour > last && (BEHAVIOUR_MOODS as readonly unknown[]).includes(e.mood);
      if (ok) last = e.fromHour as number;
      return ok;
    })) errors.push(`${at}.rhythm must list { fromHour 0..24, mood } with hours rising`);
  }
  if (raw.moodSpots !== undefined) {
    if (!isObj(raw.moodSpots)) errors.push(`${at}.moodSpots must map moods to spot kinds`);
    else for (const [m, s] of Object.entries(raw.moodSpots)) if (!(BEHAVIOUR_MOODS as readonly string[]).includes(m) || !(SPOT_KINDS as readonly unknown[]).includes(s)) errors.push(`${at}.moodSpots.${m} must map a mood to ${SPOT_KINDS.join(', ')}`);
  }
  if (raw.ledges !== undefined && (!isObj(raw.ledges) || !Object.values(raw.ledges).every((w) => typeof w === 'number' && Number.isFinite(w) && w >= 0))) errors.push(`${at}.ledges must map postures (and settle) to draw weights >= 0`);
  if (raw.ballPlay !== undefined) {
    const b = raw.ballPlay;
    if (!isObj(b) || (b.weight !== undefined && !(typeof b.weight === 'number' && b.weight >= 0)) || (b.nearM !== undefined && !positive(b.nearM)) || (b.impulseNs !== undefined && !positive(b.impulseNs)) || (b.lookAfter !== undefined && typeof b.lookAfter !== 'string')) errors.push(`${at}.ballPlay must be { weight >= 0, nearM > 0, impulseNs > 0, lookAfter? }`);
  }
  if (raw.calmForeground !== undefined && !(Array.isArray(raw.calmForeground) && raw.calmForeground.every((k) => typeof k === 'string'))) errors.push(`${at}.calmForeground must list foreground kinds`);
  if (raw.lookoutPerch !== undefined && typeof raw.lookoutPerch !== 'boolean') errors.push(`${at}.lookoutPerch must be true or false`);
  if (raw.energy !== undefined) errors.push(...validateEnergy(raw.energy, `${at}.energy`));
  if (raw.intents !== undefined) errors.push(...validateIntents(raw.intents, `${at}.intents`));
  return errors;
}

/** Every problem with an intent map: known intents only, each exactly one action of the right type. */
function validateIntents(raw: unknown, at: string): string[] {
  if (!isObj(raw)) return [`${at} must map intents to actions`];
  const errors: string[] = [];
  for (const [i, a] of Object.entries(raw)) {
    if (!(BEHAVIOUR_INTENTS as readonly string[]).includes(i)) { errors.push(`${at}.${i} is not an intent (${BEHAVIOUR_INTENTS.join(', ')})`); continue; }
    const keys = isObj(a) ? ['clip', 'posture', 'walk', 'life'].filter((k) => a[k] !== undefined) : [];
    if (!isObj(a) || keys.length !== 1) errors.push(`${at}.${i} must be exactly one of clip, posture, walk or life`);
    else if ((a.clip !== undefined && !clipName(a.clip)) || (a.posture !== undefined && typeof a.posture !== 'string') || (a.walk !== undefined && a.walk !== true) || (a.life !== undefined && typeof a.life !== 'boolean')) errors.push(`${at}.${i} has a bad value`);
  }
  return errors;
}

/** A clip, or a non-empty list of clips to draw from. */
const clipName = (v: unknown): boolean => typeof v === 'string' || (Array.isArray(v) && v.length > 0 && v.every((c) => typeof c === 'string'));

/** A distance range in model units: [min, max] with min > 0 (a walk or a leg of no length is no move). */
const distance = (v: unknown): boolean => range(v) && (v as number[])[0]! > 0;

/** Every problem with an energy table: known energies only, each field typed (gaps and air times as ranges). */
function validateEnergy(raw: unknown, at: string): string[] {
  if (!isObj(raw)) return [`${at} must map ${ENERGIES.join(', ')} to their cadence`];
  const errors: string[] = [];
  for (const [name, e] of Object.entries(raw)) {
    const here = `${at}.${name}`;
    if (!DATA_ENERGIES.includes(name)) { errors.push(`${here} is not an energy (${DATA_ENERGIES.join(', ')})`); continue; }
    if (!isObj(e)) { errors.push(`${here} must be an object`); continue; }
    for (const [k, v] of Object.entries(e)) {
      if (['gapSeconds', 'airSeconds', 'hoverSeconds', 'visitEverySeconds'].includes(k)) { if (!range(v) || (v as number[])[0]! < 0) errors.push(`${here}.${k} must be [min, max] seconds`); }
      else if (k === 'backToBack') { if (!(typeof v === 'number' && v >= 0 && v <= 1)) errors.push(`${here}.backToBack must be a chance 0..1`); }
      else if (['homeDwellScale', 'restDwellScale', 'walkWeight', 'flightWeight', 'scriptHoldScale', 'turnDegPerSecond'].includes(k)) { if (!positive(v)) errors.push(`${here}.${k} must be > 0`); }
      else if (k === 'walkDistance' || k === 'legDistance') { if (!distance(v)) errors.push(`${here}.${k} must be [min, max] u with min > 0`); }
      else if (k === 'flightDepth') { if (!range(v)) errors.push(`${here}.flightDepth must be [far, near] world z units, far <= near`); }
      else if (k === 'intents') errors.push(...validateIntents(v, `${here}.intents`));
      else if (k === 'idle') errors.push(...validateIdle(v, `${here}.idle`));
      else if (k === 'smallLifeEnergy') { if (!['calm', 'lively', 'hyper'].includes(v as string)) errors.push(`${here}.smallLifeEnergy must name calm, lively or hyper`); }
      else if (k === 'avoidRecent') { if (!(Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 8)) errors.push(`${here}.avoidRecent must be a whole number 0..8`); }
      else if (k === 'quietLoops') { if (!(Number.isInteger(v) && (v as number) >= 1 && (v as number) <= 8)) errors.push(`${here}.quietLoops must be a whole number of loops 1..8`); }
      else if (k === 'quietLooks') { if (!(Array.isArray(v) && v.length > 0 && v.every((c) => typeof c === 'string' && c.length > 0))) errors.push(`${here}.quietLooks must name one or more clips`); }
      else if (k === 'rests') { if (typeof v !== 'boolean') errors.push(`${here}.rests must be true or false`); }
      else if (!k.endsWith('Basis')) errors.push(`${here}.${k} is not an energy field`);
    }
  }
  return errors;
}

/** One energy's entry for a director spec (calm, or one the table leaves out: the card's own numbers, none). */
export function energyEntry(spec: DirectorSpec, energy: MotionEnergy, testCapability = false): EnergyEntry | null {
  if (energy === 'jet' && !testCapability) return null;
  const declared = spec.energy?.[energy];
  const hyper = spec.energy?.hyper;
  const e = energy === 'jet' && declared ? { ...hyper, ...declared, ...(hyper?.intents || declared.intents ? { intents: { ...hyper?.intents, ...declared.intents } } : {}) } : declared;
  if (!e) return null;
  const entry = Object.fromEntries(Object.entries(e).filter(([k]) => !k.endsWith('Basis'))) as EnergyEntry;
  return Object.keys(entry).length ? entry : null;
}

/** A species' block over the defaults (a refused block is the defaults). */
export function resolveDirector(raw: unknown): DirectorSpec {
  const d = DIRECTOR_DEFAULTS;
  if (raw === undefined || validateDirector(raw).length) return { ...d, intents: { ...d.intents }, ballPlay: { ...d.ballPlay } };
  const r = raw as Partial<DirectorSpec>;
  return { ...d, ...r, moodSpots: { ...d.moodSpots, ...(r.moodSpots ?? {}) }, intents: { ...d.intents, ...(r.intents ?? {}) }, ballPlay: { ...d.ballPlay, ...(r.ballPlay ?? {}) } };
}
