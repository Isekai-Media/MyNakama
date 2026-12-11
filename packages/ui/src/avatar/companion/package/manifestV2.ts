/**
 * Manifest v2 read as data: the authoring pipeline's `companion.json` and its `family.json` into the typed shapes of
 * `@nakama/contracts/companion`. Data only, never a three.js object. The reader keeps the typed keys and drops every
 * other key (an unknown key is ignored, never guessed at); a typed key of the wrong shape, or a clip name that names no
 * clip, refuses the manifest with its reasons. An absent optional block reads as absent.
 */
import {
  CLIP_KINDS, CLIP_ROLES, CLIP_SETS, COMPANION_MANIFEST_VERSION, companionCanFly,
  type ClipKind, type ClipRole, type ClipSet, type ClipPropBeat, type CompanionFamily, type EnergyWords, type CompanionManifest, type FacePatch, type ManifestAlerts,
  type ManifestBall, type ManifestClip, type ManifestCycle, type ManifestFace, type ManifestGait, type ManifestLocomotion,
  type ManifestExaggerate, type ManifestLookAt, type ManifestObstacles, type ManifestShading, type ManifestSocket,
  type ManifestSprings, type ManifestSway, type ManifestTransitions, type PerJoint, type SpringChain, type SpringCollider, type TourStep, type ManifestBrain,
} from '@nakama/contracts/companion';
import { readEnergyWords } from './energyWords.ts';
import type { MoodPool, Moods } from '../v2/moods.ts';

/** The one family path a manifest may name: the family file one folder up, as the importer writes it. */
export const FAMILY_PATH = '../family.json';

/** A path that stays inside the companion's own folder: relative, plain, and never climbing (no `..`). */
export function ownPath(rel: string): boolean {
  return rel.length > 0 && !rel.startsWith('/') && !rel.includes('\\')&& !rel.includes(':') && !rel.split('/').includes('..');
}

/** Tour steps that are not clips: the obstacle course and a round of ball play. */
const TOUR_SPECIALS = new Set(['@course', '@ball']);

type Obj = Record<string, unknown>;
export interface Read<T> { value: T | null; reasons: string[] }

/** One read: each getter records a reason when a key is missing or of the wrong shape, and returns undefined. */
class Reader {
  readonly reasons: string[] = [];
  fail(path: string, want: string): undefined { this.reasons.push(`${path} is not ${want}`); return undefined; }
  obj(v: unknown, path: string): Obj | undefined { return v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : this.fail(path, 'an object'); }
  str(v: unknown, path: string): string | undefined { return typeof v === 'string' && v.length > 0 ? v : this.fail(path, 'a name'); }
  num(v: unknown, path: string): number | undefined { return typeof v === 'number' && Number.isFinite(v) ? v : this.fail(path, 'a number'); }
  bool(v: unknown, path: string): boolean | undefined { return typeof v === 'boolean' ? v : this.fail(path, 'true or false'); }
  arr<T>(v: unknown, path: string, item: (x: unknown, p: string) => T | undefined): T[] | undefined {
    if (!Array.isArray(v)) return this.fail(path, 'a list');
    const out: T[] = [];
    v.forEach((x, i) => { const r = item(x, `${path}[${i}]`); if (r !== undefined) out.push(r); });
    return out.length === v.length ? out : undefined;
  }
  nums<N extends number>(v: unknown, path: string, n: N): number[] | undefined {
    const a = this.arr(v, path, (x, p) => this.num(x, p));
    return a && a.length === n ? a : a ? this.fail(path, `${n} numbers`) : undefined;
  }
  /** A file path inside the companion's own folder. */
  file(v: unknown, path: string): string | undefined {
    const s = this.str(v, path);
    return s === undefined ? undefined : ownPath(s) ? s : this.fail(path, "a path inside the companion's folder");
  }
  names(v: unknown, path: string): string[] | undefined { return this.arr(v, path, (x, p) => this.str(x, p)); }
  /** A map of names to `item`. */
  map<T>(v: unknown, path: string, item: (x: unknown, p: string) => T | undefined): Record<string, T> | undefined {
    const o = this.obj(v, path);
    if (!o) return undefined;
    const out = Object.create(null) as Record<string, T>; // a `__proto__` key stays a key, never the prototype
    let ok = true;
    for (const [k, x] of Object.entries(o)) {
      if (k === 'note' || k.endsWith('_note')) continue; // the package author's prose
      const r = item(x, `${path}.${k}`);
      if (r === undefined) ok = false; else out[k] = r;
    }
    return ok ? out : undefined;
  }
  /** An optional key: absent reads as absent, present must read. */
  opt<T>(o: Obj, key: string, path: string, read: (x: unknown, p: string) => T | undefined): T | undefined {
    return o[key] === undefined ? undefined : read(o[key], `${path}.${key}`);
  }
}

/** Sets only the keys whose value is defined, so an absent optional stays absent. */
function defined<T extends object>(o: T): T {
  for (const k of Object.keys(o) as (keyof T)[]) if (o[k] === undefined) delete o[k];
  return o;
}

const vec3 = (r: Reader, v: unknown, p: string) => r.nums(v, p, 3) as [number, number, number] | undefined;
const pair = (r: Reader, v: unknown, p: string) => r.nums(v, p, 2) as [number, number] | undefined;
const numOrList = (r: Reader, v: unknown, p: string) => (Array.isArray(v) ? r.arr(v, p, (x, q) => r.num(x, q)) : r.num(v, p));

function propBeat(r: Reader, v: unknown, p: string): ClipPropBeat | undefined {
  const o = r.obj(v, p);
  if (!o) return undefined;
  const frame = r.num(o.frame, `${p}.frame`), act = r.str(o.do, `${p}.do`), socket = r.str(o.socket, `${p}.socket`);
  if (frame === undefined || !act || !socket) return undefined;
  return defined({
    frame, do: act, socket,
    at: r.opt(o, 'at', p, (x, q) => vec3(r, x, q)),
    speed: r.opt(o, 'speed', p, (x, q) => r.num(x, q)),
    elevation: r.opt(o, 'elevation', p, (x, q) => r.num(x, q)),
    direction: r.opt(o, 'direction', p, (x, q) => vec3(r, x, q)),
    reach: r.opt(o, 'reach', p, (x, q) => r.num(x, q)),
  });
}

function clip(r: Reader, v: unknown, p: string): ManifestClip | undefined {
  const o = r.obj(v, p);
  if (!o) return undefined;
  const name = r.str(o.name, `${p}.name`), at = name ? `clip '${name}'` : p;
  const frames = r.num(o.frames, `${at}.frames`), loop = r.bool(o.loop, `${at}.loop`);
  // The clip's per-frame travel and turn are read at its fps (body.ts), so it must be a rate.
  const rate = r.num(o.fps, `${at}.fps`), fps = rate === undefined ? undefined : rate > 0 ? rate : r.fail(`${at}.fps`, 'a number above 0');
  const file = r.file(o.file, `${at}.file`), travel = numOrList(r, o.travel, `${at}.travel`);
  const kind = CLIP_KINDS.includes(o.kind as ClipKind) ? (o.kind as ClipKind) : r.fail(`${at}.kind`, `one of ${CLIP_KINDS.join(', ')}`);
  const before = r.reasons.length;
  const out = defined<ManifestClip>({
    name: name!, frames: frames!, fps: fps!, loop: loop!, kind: kind!, file: file!, travel: travel!,
    // The base set's labels are words for the director and the brain, never play data: a word outside the lists (the authoring pipeline's
    // older roles, `locomotion loop`, `hold-loop`, on the shipped Thunder Fox) reads as no label, never a refusal.
    set: CLIP_SETS.includes(o.set as ClipSet) ? (o.set as ClipSet) : undefined,
    role: CLIP_ROLES.includes(o.role as ClipRole) ? (o.role as ClipRole) : undefined,
    // The authoring pipeline's energy words, read as leniently: strings kept, any other shape reads as absent.
    energy: Array.isArray(o.energy) && o.energy.every((x) => typeof x === 'string') ? (o.energy as string[]) : undefined,
    baseRow: r.opt(o, 'baseRow', at, (x, q) => r.str(x, q)),
    beats: r.opt(o, 'beats', at, (x, q) => r.num(x, q)),
    from: r.opt(o, 'from', at, (x, q) => r.str(x, q)),
    to: r.opt(o, 'to', at, (x, q) => r.str(x, q)),
    turn: r.opt(o, 'turn', at, (x, q) => numOrList(r, x, q)),
    turns: r.opt(o, 'turns', at, (x, q) => r.num(x, q)),
    mirrorOf: r.opt(o, 'mirrorOf', at, (x, q) => r.str(x, q)),
    apex: r.opt(o, 'apex', at, (x, q) => r.num(x, q)),
    distance: r.opt(o, 'distance', at, (x, q) => r.num(x, q)),
    prop: r.opt(o, 'prop', at, (x, q) => propBeat(r, x, q)),
    air: r.opt(o, 'air', at, (x, q) => (typeof x === 'boolean' ? x : pair(r, x, q))),
    low: r.opt(o, 'low', at, (x, q) => pair(r, x, q)),
    eyes: r.opt(o, 'eyes', at, (x, q) => r.str(x, q)),
    lift: r.opt(o, 'lift', at, (x, q) => r.num(x, q)),
    bank: r.opt(o, 'bank', at, (x, q) => r.num(x, q)),
    event: r.opt(o, 'event', at, (x, q) => r.str(x, q)),
    variants: r.opt(o, 'variants', at, (x, q) => r.names(x, q)),
  });
  const whole = [name, frames, fps, loop, file, travel, kind].every((x) => x !== undefined);
  return whole && r.reasons.length === before ? out : undefined;
}

function gait(r: Reader, v: unknown, p: string): ManifestGait | null | undefined {
  if (v === null) return null;
  const o = r.obj(v, p);
  const clipName = o && r.str(o.clip, `${p}.clip`), speed = o && r.num(o.speed, `${p}.speed`);
  return clipName && speed !== undefined ? { clip: clipName, speed } : undefined;
}

function locomotion(r: Reader, v: unknown, p: string): ManifestLocomotion | undefined {
  const o = r.obj(v, p);
  if (!o) return undefined;
  let flight: ManifestLocomotion['flight'] | undefined;
  if (o.flight === false) flight = false;
  else {
    const f = r.obj(o.flight, `${p}.flight`);
    if (f) {
      const [hover, forward, takeOff, land] = (['hover', 'forward', 'takeOff', 'land'] as const).map((k) => r.str(f[k], `${p}.flight.${k}`));
      const speed = r.num(f.speed, `${p}.flight.speed`);
      if (hover && forward && takeOff && land && speed !== undefined) flight = { hover, forward, takeOff, land, speed };
    }
  }
  const walk = gait(r, o.walk ?? null, `${p}.walk`), run = gait(r, o.run ?? null, `${p}.run`);
  const turn = r.opt(o, 'turn', p, (x, q) => {
    const t = r.obj(x, q);
    const left = t && r.str(t.left, `${q}.left`), right = t && r.str(t.right, `${q}.right`), degrees = t && r.num(t.degrees, `${q}.degrees`);
    return left && right && degrees !== undefined ? { left, right, degrees } : undefined;
  });
  const jump = r.opt(o, 'jump', p, (x, q) => {
    const j = r.obj(x, q);
    const c = j && r.str(j.clip, `${q}.clip`), height = j && r.num(j.height, `${q}.height`);
    return c && height !== undefined ? { clip: c, height } : undefined;
  });
  const pounce = r.opt(o, 'pounce', p, (x, q) => {
    const j = r.obj(x, q);
    const c = j && r.str(j.clip, `${q}.clip`), distance = j && r.num(j.distance, `${q}.distance`), height = j && r.num(j.height, `${q}.height`);
    return c && distance !== undefined && height !== undefined ? { clip: c, distance, height } : undefined;
  });
  const sprint = r.opt(o, 'sprint', p, (x, q) => gait(r, x, q) ?? undefined);
  if (flight === undefined || walk === undefined || run === undefined) return undefined;
  return defined<ManifestLocomotion>({ flight, walk, run, sprint, turn, jump, pounce });
}

function tourStep(r: Reader, v: unknown, p: string): TourStep | undefined {
  if (!Array.isArray(v) || v.length < 2 || v.length > 3) return r.fail(p, '[clip, seconds] or [clip, seconds, turn]');
  const c = r.str(v[0], `${p}[0]`), secs = r.num(v[1], `${p}[1]`), turn = v.length === 3 ? r.num(v[2], `${p}[2]`) : 0;
  if (!c || secs === undefined || turn === undefined) return undefined;
  return v.length === 3 ? [c, secs, turn] : [c, secs];
}

function cycle(r: Reader, v: unknown, p: string): ManifestCycle | undefined {
  const o = r.obj(v, p);
  if (!o) return undefined;
  const idle = r.str(o.idle, `${p}.idle`), fidgets = r.names(o.fidgets, `${p}.fidgets`), rest = r.names(o.rest, `${p}.rest`);
  const tour = r.arr(o.tour, `${p}.tour`, (x, q) => tourStep(r, x, q));
  const sleep = r.opt(o, 'sleep', p, (x, q) => {
    const s = r.obj(x, q);
    const loop = s && r.str(s.loop, `${q}.loop`), enter = s && r.names(s.enter, `${q}.enter`), leave = s && r.names(s.leave, `${q}.leave`);
    return loop && enter && leave ? { loop, enter, leave } : undefined;
  });
  const idles = r.opt(o, 'idles', p, (x, q) => r.names(x, q)), idleEvery = r.opt(o, 'idleEvery', p, (x, q) => pair(r, x, q));
  const think = r.opt(o, 'think', p, (x, q) => r.names(x, q));
  if (!idle || !fidgets || !rest || !tour || (o.sleep !== undefined && !sleep)) return undefined;
  if ((o.idles !== undefined && !idles) || (o.idleEvery !== undefined && !idleEvery) || (o.think !== undefined && !think)) return undefined;
  return defined<ManifestCycle>({ idle, fidgets, rest, idles, idleEvery, sleep, tour, think });
}

function transitions(r: Reader, v: unknown, p: string): ManifestTransitions | undefined {
  const o = r.obj(v, p);
  if (!o) return undefined;
  const fade = r.map(o.fade, `${p}.fade`, (x, q) => r.num(x, q));
  if (fade && fade.default === undefined) r.fail(`${p}.fade.default`, 'a number');
  const blend = r.arr(o.blend, `${p}.blend`, (x, q) => {
    const b = r.names(x, q);
    return b && b.length === 2 ? ([b[0], b[1]] as [string, string]) : b ? r.fail(q, 'a pair of clips') : undefined;
  });
  const flag = (k: 'seamCut' | 'easedFade' | 'gaitsInStep') => r.opt(o, k, p, (x, q) => r.bool(x, q));
  if (!fade || fade.default === undefined || !blend) return undefined;
  return defined<ManifestTransitions>({ fade: fade as ManifestTransitions['fade'], blend, seamCut: flag('seamCut'), easedFade: flag('easedFade'), gaitsInStep: flag('gaitsInStep') });
}

/** An event's reaction: a name, or a non-empty list of names (its variations; finding 4). */
function variations(r: Reader, v: unknown, p: string): string | string[] | undefined {
  if (!Array.isArray(v)) return r.str(v, p);
  return v.length ? r.names(v, p) : r.fail(p, 'a name or a list of names');
}

function alerts(r: Reader, v: unknown, p: string): ManifestAlerts | undefined {
  const o = r.obj(v, p);
  if (!o) return undefined;
  const e = r.obj(o.entry, `${p}.entry`), back = r.obj(o.return, `${p}.return`);
  const mode = e && (e.mode === 'immediate' ? 'immediate' : r.fail(`${p}.entry.mode`, "'immediate'"));
  const entryFade = e && r.num(e.fade, `${p}.entry.fade`);
  const returnFade = back && r.num(back.fade, `${p}.return.fade`), resume = back && r.names(back.resume, `${p}.return.resume`);
  const queue = r.num(o.queue, `${p}.queue`), reactions = r.map(o.reactions, `${p}.reactions`, (x, q) => variations(r, x, q));
  const air = r.opt(o, 'air', p, (x, q) => r.map(x, q, (y, s) => variations(r, y, s)));
  if (!mode || entryFade === undefined || returnFade === undefined || !resume || queue === undefined || !reactions || (o.air !== undefined && !air)) return undefined;
  return defined<ManifestAlerts>({ entry: { mode, fade: entryFade }, return: { fade: returnFade, resume }, queue, reactions, air });
}

function lookAt(r: Reader, v: unknown, p: string): ManifestLookAt | undefined {
  const o = r.obj(v, p);
  if (!o) return undefined;
  const joints = r.arr(o.joints, `${p}.joints`, (x, q) => {
    if (!Array.isArray(x) || x.length !== 2) return r.fail(q, '[joint, share]');
    const j = r.str(x[0], `${q}[0]`), share = r.num(x[1], `${q}[1]`);
    return j && share !== undefined ? ([j, share] as [string, number]) : undefined;
  });
  const l = r.obj(o.limits, `${p}.limits`);
  const yaw = l && r.num(l.yaw, `${p}.limits.yaw`), up = l && r.num(l.up, `${p}.limits.up`), down = l && r.num(l.down, `${p}.limits.down`);
  const speed = r.num(o.speed, `${p}.speed`), off = r.names(o.off, `${p}.off`);
  if (!joints || yaw === undefined || up === undefined || down === undefined || speed === undefined || !off) return undefined;
  return { joints, limits: { yaw, up, down }, speed, off };
}

function patch(r: Reader, v: unknown, p: string): FacePatch | undefined {
  const o = r.obj(v, p);
  if (!o) return undefined;
  const centre = vec3(r, o.centre, `${p}.centre`), size = pair(r, o.size, `${p}.size`), frames = r.map(o.frames, `${p}.frames`, (x, q) => r.str(x, q));
  const mirror = r.opt(o, 'mirror', p, (x, q) => r.bool(x, q)), depth = r.opt(o, 'depth', p, (x, q) => r.num(x, q));
  if ((o.mirror !== undefined && mirror === undefined) || (o.depth !== undefined && depth === undefined)) return undefined;
  return centre && size && frames ? defined<FacePatch>({ centre, size, mirror, depth, frames }) : undefined;
}

function face(r: Reader, v: unknown, p: string): ManifestFace | undefined {
  const o = r.obj(v, p);
  if (!o) return undefined;
  const nums = (src: unknown, q: string, keys: readonly string[]): Record<string, number> | undefined => {
    const s = r.obj(src, q);
    if (!s) return undefined;
    const out: Record<string, number> = {};
    for (const k of keys) { const n = r.num(s[k], `${q}.${k}`); if (n === undefined) return undefined; out[k] = n; }
    return out;
  };
  const b = r.obj(o.blink, `${p}.blink`), every = b && pair(r, b.every, `${p}.blink.every`), blinkRest = nums(o.blink, `${p}.blink`, ['close', 'hold', 'open', 'double']);
  const speechNums = nums(o.speech, `${p}.speech`, ['charsPerSecond', 'half', 'open', 'attack', 'release']);
  const pause = r.obj(o.speech, `${p}.speech`) && r.map((o.speech as Obj).pause, `${p}.speech.pause`, (x, q) => r.num(x, q));
  const j = r.obj(o.jaw, `${p}.jaw`), jawJoint = j && r.str(j.joint, `${p}.jaw.joint`), jawOpen = j && r.num(j.open, `${p}.jaw.open`);
  const patches = r.map(o.patches, `${p}.patches`, (x, q) => patch(r, x, q));
  const a = r.obj(o.atlas, `${p}.atlas`);
  const atlasFile = a && r.file(a.file, `${p}.atlas.file`), cell = a && r.num(a.cell, `${p}.atlas.cell`), atlasFrames = a && r.names(a.frames, `${p}.atlas.frames`);
  const emotions = r.opt(o, 'emotions', p, (x, q) => r.map(x, q, (y, s) => {
    const e = r.obj(y, s);
    if (!e) return undefined;
    const eye = r.opt(e, 'eye', s, (z, t) => r.str(z, t)), mouth = r.opt(e, 'mouth', s, (z, t) => r.str(z, t));
    return (e.eye !== undefined && !eye) || (e.mouth !== undefined && !mouth) ? undefined : defined({ eye, mouth });
  }));
  if (!every || !blinkRest || !speechNums || !pause || !jawJoint || jawOpen === undefined || !patches || !atlasFile || cell === undefined || !atlasFrames) return undefined;
  if (o.emotions !== undefined && !emotions) return undefined;
  return defined<ManifestFace>({
    blink: { every, close: blinkRest.close!, hold: blinkRest.hold!, open: blinkRest.open!, double: blinkRest.double! },
    speech: { charsPerSecond: speechNums.charsPerSecond!, pause, half: speechNums.half!, open: speechNums.open!, attack: speechNums.attack!, release: speechNums.release! },
    jaw: { joint: jawJoint, open: jawOpen },
    patches,
    atlas: { file: atlasFile, cell, frames: atlasFrames },
    emotions,
  });
}

function socket(r: Reader, v: unknown, p: string): ManifestSocket | undefined {
  const o = r.obj(v, p);
  const joint = o && r.str(o.joint, `${p}.joint`), at = o && vec3(r, o.at, `${p}.at`);
  const holdJaw = o ? r.opt(o, 'holdJaw', p, (x, q) => r.num(x, q)) : undefined;
  return joint && at && (o!.holdJaw === undefined || holdJaw !== undefined) ? defined<ManifestSocket>({ joint, at, holdJaw }) : undefined;
}

const perJoint = (r: Reader, v: unknown, p: string): PerJoint | undefined => numOrList(r, v, p);

function springCollider(r: Reader, v: unknown, p: string): SpringCollider | undefined {
  const o = r.obj(v, p);
  if (!o) return undefined;
  const joint = r.str(o.joint, `${p}.joint`), at = vec3(r, o.at, `${p}.at`), radius = r.num(o.radius, `${p}.radius`);
  const shape = o.shape === undefined || o.shape === 'sphere' ? 'sphere' : o.shape === 'capsule' ? 'capsule' : r.fail(`${p}.shape`, "'sphere' or 'capsule'");
  const to = r.opt(o, 'to', p, (x, q) => vec3(r, x, q));
  if (shape === 'capsule' && o.to === undefined) r.fail(`${p}.to`, 'a point (a capsule has two ends)');
  if (!joint || !at || radius === undefined || !shape || (o.to !== undefined && !to) || (shape === 'capsule' && !to)) return undefined;
  return defined<SpringCollider>({ joint, shape, at, to, radius });
}

function springChain(r: Reader, v: unknown, p: string): SpringChain | undefined {
  const o = r.obj(v, p);
  if (!o) return undefined;
  const before = r.reasons.length;
  const name = r.str(o.name, `${p}.name`), at = name ? `springs chain '${name}'` : p, joints = r.names(o.joints, `${at}.joints`);
  if (joints && !joints.length) r.fail(`${at}.joints`, 'at least one joint');
  const out = defined<SpringChain>({
    name: name!, joints: joints!,
    end: r.opt(o, 'end', at, (x, q) => vec3(r, x, q)),
    stiffness: r.opt(o, 'stiffness', at, (x, q) => perJoint(r, x, q)),
    drag: r.opt(o, 'drag', at, (x, q) => perJoint(r, x, q)),
    gravity: r.opt(o, 'gravity', at, (x, q) => perJoint(r, x, q)),
    gravityDir: r.opt(o, 'gravityDir', at, (x, q) => vec3(r, x, q)),
    radius: r.opt(o, 'radius', at, (x, q) => perJoint(r, x, q)),
    wind: r.opt(o, 'wind', at, (x, q) => r.num(x, q)),
    limit: r.opt(o, 'limit', at, (x, q) => perJoint(r, x, q)),
    colliders: r.opt(o, 'colliders', at, (x, q) => r.names(x, q)),
    floor: r.opt(o, 'floor', at, (x, q) => r.bool(x, q)),
    follow: r.opt(o, 'follow', at, (x, q) => r.num(x, q)),
  });
  return name && joints && r.reasons.length === before ? out : undefined;
}

function springs(r: Reader, v: unknown, p: string): ManifestSprings | undefined {
  const o = r.obj(v, p);
  if (!o) return undefined;
  const before = r.reasons.length;
  const chains = r.arr(o.chains, `${p}.chains`, (x, q) => springChain(r, x, q));
  const colliders = r.opt(o, 'colliders', p, (x, q) => r.map(x, q, (y, s) => springCollider(r, y, s)));
  const floor = o.floor === null ? null : r.opt(o, 'floor', p, (x, q) => r.num(x, q));
  const w = r.opt(o, 'wind', p, (x, q) => r.obj(x, q));
  const wind = w && defined({
    dir: r.opt(w, 'dir', `${p}.wind`, (x, q) => vec3(r, x, q)),
    strength: r.opt(w, 'strength', `${p}.wind`, (x, q) => r.num(x, q)),
    gust: r.opt(w, 'gust', `${p}.wind`, (x, q) => r.num(x, q)),
    period: r.opt(w, 'period', `${p}.wind`, (x, q) => r.num(x, q)),
  });
  const out = defined<ManifestSprings>({
    chains: chains!, colliders, floor, wind,
    follow: r.opt(o, 'follow', p, (x, q) => r.num(x, q)),
    maxSteps: r.opt(o, 'maxSteps', p, (x, q) => r.num(x, q)),
  });
  for (const c of chains ?? []) for (const n of c.colliders ?? []) if (!colliders || !(n in colliders)) r.reasons.push(`springs chain '${c.name}' names collider '${n}', which is no collider`);
  return chains && r.reasons.length === before ? out : undefined;
}

function sway(r: Reader, v: unknown, p: string): ManifestSway | undefined {
  const o = r.obj(v, p);
  const amount = o && r.num(o.amount, `${p}.amount`), inertia = o ? r.opt(o, 'inertia', p, (x, q) => r.num(x, q)) : undefined;
  return o && amount !== undefined && (o.inertia === undefined || inertia !== undefined) ? defined<ManifestSway>({ amount, inertia }) : undefined;
}

function exaggerate(r: Reader, v: unknown, p: string): ManifestExaggerate | undefined {
  const o = r.obj(v, p);
  const amount = o && r.num(o.amount, `${p}.amount`), joints = o && r.names(o.joints, `${p}.joints`);
  return amount !== undefined && joints ? { amount, joints } : undefined;
}

function shading(r: Reader, v: unknown, p: string): ManifestShading | undefined {
  const o = r.obj(v, p);
  if (!o) return undefined;
  const before = r.reasons.length;
  const mode = o.mode === 'standard' || o.mode === 'toon' ? o.mode : r.fail(`${p}.mode`, "'standard' or 'toon'");
  const out = defined<ManifestShading>({
    mode: mode!,
    bands: r.opt(o, 'bands', p, (x, q) => r.arr(x, q, (y, s) => r.num(y, s))),
    ink: r.opt(o, 'ink', p, (x, q) => r.str(x, q)),
    outline: r.opt(o, 'outline', p, (x, q) => r.num(x, q)),
  });
  return mode && r.reasons.length === before ? out : undefined;
}

function obstacles(r: Reader, v: unknown, p: string): ManifestObstacles | undefined {
  const o = r.obj(v, p);
  const actions = o && r.map(o.actions, `${p}.actions`, (x, q) => r.str(x, q)), clears = o && r.num(o.clears, `${p}.clears`);
  return actions && clears !== undefined ? { actions, clears } : undefined;
}

const BALL_CLIPS = ['approach', 'pounce', 'grab', 'carry', 'drop', 'after', 'bat', 'toss'] as const;
function ball(r: Reader, v: unknown, p: string): ManifestBall | undefined {
  const o = r.obj(v, p);
  if (!o) return undefined;
  const before = r.reasons.length;
  const play = r.str(o.play, `${p}.play`);
  const out: ManifestBall = { play: play! };
  for (const k of BALL_CLIPS) out[k] = r.opt(o, k, p, (x, q) => r.str(x, q));
  Object.assign(out, {
    solo: r.opt(o, 'solo', p, (x, q) => r.bool(x, q)),
    rounds: r.opt(o, 'rounds', p, (x, q) => r.num(x, q)),
    hurry: r.opt(o, 'hurry', p, (x, q) => r.num(x, q)),
    dropAt: r.opt(o, 'dropAt', p, (x, q) => vec3(r, x, q)),
  });
  return play && r.reasons.length === before ? defined(out) : undefined;
}

/** Every clip name the manifest uses, with where it is used: each must name a clip the manifest lists. */
function clipRefs(m: CompanionManifest): [string, string][] {
  const refs: [string, string][] = [['base', m.base], ['cycle.idle', m.cycle.idle]];
  const add = (path: string, names: Iterable<string>) => { for (const n of names) refs.push([path, n]); };
  for (const c of m.clips) {
    if (c.from) refs.push([`clip '${c.name}'.from`, c.from]);
    if (c.to) refs.push([`clip '${c.name}'.to`, c.to]);
    if (c.mirrorOf) refs.push([`clip '${c.name}'.mirrorOf`, c.mirrorOf]);
    for (const v of c.variants ?? []) refs.push([`clip '${c.name}'.variants`, v]);
  }
  for (const [k, pool] of Object.entries((m as { moods?: Moods }).moods?.pools ?? {})) add(`moods.pools.${k}.picks`, pool.picks.map((x) => x[0]));
  add('cycle.fidgets', m.cycle.fidgets);
  add('cycle.rest', m.cycle.rest);
  if (m.cycle.idles) add('cycle.idles', m.cycle.idles);
  if (m.cycle.think) add('cycle.think', m.cycle.think);
  if (m.cycle.sleep) add('cycle.sleep', [m.cycle.sleep.loop, ...m.cycle.sleep.enter, ...m.cycle.sleep.leave]);
  add('cycle.tour', m.cycle.tour.map((s) => s[0]).filter((n) => !TOUR_SPECIALS.has(n)));
  add('transitions.blend', m.transitions.blend.flat());
  add('alerts.reactions', Object.values(m.alerts.reactions).flat());
  if (m.alerts.air) add('alerts.air', Object.values(m.alerts.air).flat());
  const L = m.locomotion;
  if (L.flight) add('locomotion.flight', [L.flight.hover, L.flight.forward, L.flight.takeOff, L.flight.land]);
  add('locomotion', [L.walk?.clip, L.run?.clip, L.sprint?.clip, L.turn?.left, L.turn?.right, L.jump?.clip, L.pounce?.clip].filter((n): n is string => !!n));
  if (m.obstacles) add('obstacles.actions', Object.values(m.obstacles.actions));
  if (m.ball) add('ball', BALL_CLIPS.map((k) => m.ball![k]).filter((n): n is string => !!n));
  return refs;
}

/** A stay or a pause: seconds (0 or more), or a [least, most] range with 0 <= least <= most. */
function span(r: Reader, v: unknown, p: string): number | [number, number] | undefined {
  if (typeof v === 'number') { const n = r.num(v, p); return n === undefined || n >= 0 ? n : r.fail(p, 'seconds, 0 or more'); }
  const a = r.arr(v, p, (x, q) => r.num(x, q));
  if (!a) return undefined;
  return a.length === 2 && a[0]! >= 0 && a[0]! <= a[1]! ? [a[0]!, a[1]!] : r.fail(p, 'seconds or a [least, most] pair with 0 <= least <= most');
}

/**
 * The authoring pipeline's mood pools (`moods`, v2/moods.ts reads them as the energies' tours): each Nakama energy names a pool, and a
 * pool's picks are [clip, weight, stay?, turn?]. Without this the block was
 * dropped and Calm, Lively and Hyper played the same day at three paces.
 */
function moods(r: Reader, v: unknown, p: string): Moods | undefined {
  const o = r.obj(v, p);
  if (!o) return undefined;
  const before = r.reasons.length;
  const energy = r.map(o.energy, `${p}.energy`, (x, q) => r.str(x, q));
  const pools = r.map(o.pools, `${p}.pools`, (x, q): MoodPool | undefined => {
    const po = r.obj(x, q);
    if (!po) return undefined;
    const picks = r.arr(po.picks, `${q}.picks`, (k, kq): MoodPool['picks'][number] | undefined => {
      if (!Array.isArray(k) || k.length < 2 || k.length > 4) return r.fail(kq, '[clip, weight, stay?, turn?]');
      const name = r.str(k[0], `${kq}[0]`), n = r.num(k[1], `${kq}[1]`), w = n === undefined || n >= 0 ? n : r.fail(`${kq}[1]`, 'a weight, 0 or more');
      const stay = k.length > 2 && k[2] !== null ? span(r, k[2], `${kq}[2]`) : undefined, turn = k.length > 3 ? r.num(k[3], `${kq}[3]`) : undefined;
      if (name === undefined || w === undefined || (k.length > 2 && k[2] !== null && stay === undefined) || (k.length > 3 && turn === undefined)) return undefined;
      return k.length > 3 ? [name, w, stay, turn] : stay !== undefined ? [name, w, stay] : [name, w];
    });
    const pause = r.opt(po, 'pause', q, (x, pq) => span(r, x, pq));
    return picks ? defined({ pause, picks }) : undefined;
  });
  // The picker's domains (v2/moods.ts moodSteps): noRepeat keeps that many recent clips out of the draw, so a whole
  // number, 0 or more; sticky multiplies a pick's weight, so above 0 (0 read as 1 there, a negative broke the draw).
  const noRepeat = r.opt(o, 'noRepeat', p, (x, q) => { const n = r.num(x, q); return n === undefined || (Number.isInteger(n) && n >= 0) ? n : r.fail(q, 'a whole number, 0 or more'); });
  const sticky = r.opt(o, 'sticky', p, (x, q) => { const n = r.num(x, q); return n === undefined || n > 0 ? n : r.fail(q, 'a number above 0'); });
  if (energy && pools) for (const [k, pool] of Object.entries(energy)) if (pool && !pools[pool]) r.reasons.push(`${p}.energy.${k} names '${pool}', which is no pool`);
  // Review finding 1: every draw must have a clip to take (an empty pool, or one whose noRepeat keeps out all it has,
  // made moodSteps take a pick from nothing). A pool needs more distinct clips of weight above 0 than noRepeat; sticky
  // only scales weights above 0, so it removes none.
  if (pools) for (const [k, pool] of Object.entries(pools)) {
    const live = new Set(pool.picks.filter((x) => x[1] > 0).map((x) => x[0])).size, need = (noRepeat ?? 0) + 1;
    if (live < need) r.reasons.push(`${p}.pools.${k} has ${live} distinct clip(s) of weight above 0; its draws need ${need} (noRepeat ${noRepeat ?? 0})`);
  }
  return energy && pools && r.reasons.length === before ? defined({ noRepeat, sticky, energy, pools }) : undefined;
}

/** The energy words (energyWords.ts: the same shape rules as the v1 card's `behaviour.energy`). */
function energyWords(r: Reader, v: unknown, p: string): EnergyWords | undefined {
  const read = readEnergyWords(v, p);
  r.reasons.push(...read.reasons);
  return read.value ?? undefined;
}

/**
 * The authoring pipeline's list of what the brain is offered by name. It is words for a prompt, never something the engine plays
 * from, so a list that is not in shape is read as absent (the stage then offers the clips by kind) and never refuses
 * the companion.
 */
function brain(v: unknown): ManifestBrain | undefined {
  const list = v && typeof v === 'object' ? (v as Obj).clips : undefined;
  if (!Array.isArray(list)) return undefined;
  const clips = list.flatMap((x) => {
    const o = x && typeof x === 'object' ? (x as Obj) : null;
    return o && typeof o.clip === 'string' && o.clip && typeof o.does === 'string' && o.does ? [{ clip: o.clip, does: o.does }] : [];
  });
  return clips.length ? { clips } : undefined;
}

/**
 * The manifest's own name of the clip asked for: the clip of that name, else the kept clip that stands for that base-set
 * row (`baseRow`: the dragon's `spin` answers to `tail_chase`); null when neither. The engine and the stage's commands
 * resolve every name they are asked for through this.
 */
export function clipNamed(clips: ReadonlyArray<{ name: string; baseRow?: string }>, name: string): string | null {
  return clips.find((c) => c.name === name)?.name ?? clips.find((c) => c.baseRow === name)?.name ?? null;
}

/** `companion.json` v2, read; null with the reasons when it is not one the engine can load. */
export function readManifest(raw: unknown): Read<CompanionManifest> {
  const r = new Reader();
  const o = r.obj(raw, 'companion.json');
  if (!o) return { value: null, reasons: r.reasons };
  if (o.manifest !== COMPANION_MANIFEST_VERSION) return { value: null, reasons: [`manifest is ${JSON.stringify(o.manifest)}, not ${COMPANION_MANIFEST_VERSION}`] };
  const id = r.str(o.id, 'id'), name = r.str(o.name, 'name'), kind = r.str(o.kind, 'kind'), family = r.str(o.family, 'family'), base = r.str(o.base, 'base');
  const cls = r.opt(o, 'class', 'manifest', (x, q) => r.str(x, q));
  const sk = r.obj(o.skeleton, 'skeleton');
  const skeleton = sk && { family: sk.family === FAMILY_PATH ? FAMILY_PATH : r.fail('skeleton.family', `'${FAMILY_PATH}'`), root: r.str(sk.root, 'skeleton.root'), joints: r.num(sk.joints, 'skeleton.joints') };
  const md = r.obj(o.model, 'model');
  const model = md && defined({
    file: r.file(md.file, 'model.file'),
    triangles: r.opt(md, 'triangles', 'model', (x, q) => r.num(x, q)),
    vertices: r.opt(md, 'vertices', 'model', (x, q) => r.num(x, q)),
    bytes: r.opt(md, 'bytes', 'model', (x, q) => r.num(x, q)),
  });
  const sc = r.obj(o.scale, 'scale');
  const scale = sc && {
    unit: sc.unit === 'metre' ? ('metre' as const) : r.fail('scale.unit', "'metre'"),
    height: r.num(sc.height, 'scale.height'), length: r.num(sc.length, 'scale.length'), width: r.num(sc.width, 'scale.width'),
  };
  const clips = r.arr(o.clips, 'clips', (x, p) => clip(r, x, p));
  const canFly = r.opt(o, 'canFly', 'manifest', (x, q) => r.bool(x, q));
  const value = defined({
    manifest: COMPANION_MANIFEST_VERSION, id, name, kind, class: cls, family, skeleton, model, scale, base, canFly,
    locomotion: locomotion(r, o.locomotion, 'locomotion'),
    cycle: cycle(r, o.cycle, 'cycle'),
    transitions: transitions(r, o.transitions, 'transitions'),
    alerts: alerts(r, o.alerts, 'alerts'),
    lookAt: r.opt(o, 'lookAt', 'manifest', (x) => lookAt(r, x, 'lookAt')),
    face: r.opt(o, 'face', 'manifest', (x) => face(r, x, 'face')),
    sockets: r.map(o.sockets ?? {}, 'sockets', (x, p) => socket(r, x, p)),
    springs: r.opt(o, 'springs', 'manifest', (x) => springs(r, x, 'springs')),
    sway: r.opt(o, 'sway', 'manifest', (x) => sway(r, x, 'sway')),
    exaggerate: r.opt(o, 'exaggerate', 'manifest', (x) => exaggerate(r, x, 'exaggerate')),
    shading: r.opt(o, 'shading', 'manifest', (x) => shading(r, x, 'shading')),
    obstacles: r.opt(o, 'obstacles', 'manifest', (x) => obstacles(r, x, 'obstacles')),
    ball: r.opt(o, 'ball', 'manifest', (x) => ball(r, x, 'ball')),
    energy: r.opt(o, 'energy', 'manifest', (x) => energyWords(r, x, 'energy')),
    moods: r.opt(o, 'moods', 'manifest', (x) => moods(r, x, 'moods')),
    brain: brain(o.brain),
    clips,
  }) as CompanionManifest;
  if (r.reasons.length) return { value: null, reasons: r.reasons };
  if (value.canFly !== undefined && value.canFly !== companionCanFly(value)) {
    r.reasons.push(`canFly is ${value.canFly}, but locomotion.flight says it ${companionCanFly(value) ? 'flies' : 'does not fly'} (locomotion.flight wins)`);
  }
  const names = new Set<string>();
  for (const c of value.clips) { if (names.has(c.name)) r.reasons.push(`clip '${c.name}' is listed twice`); names.add(c.name); }
  for (const [path, n] of clipRefs(value)) if (!names.has(n)) r.reasons.push(`${path} names '${n}', which is no clip`);
  // A base row is the name the clip answers to besides its own: never a clip of the package, never shared (clipNamed).
  const rows = new Map<string, string>();
  for (const c of value.clips) {
    if (c.baseRow === undefined) continue;
    if (names.has(c.baseRow)) r.reasons.push(`clip '${c.name}'.baseRow names '${c.baseRow}', which is a clip of its own`);
    else if (rows.has(c.baseRow)) r.reasons.push(`clip '${c.name}'.baseRow names '${c.baseRow}', which clip '${rows.get(c.baseRow)}' names too`);
    else rows.set(c.baseRow, c.name);
  }
  return r.reasons.length ? { value: null, reasons: r.reasons } : { value, reasons: [] };
}

/** `family.json`, read; null with the reasons when it is not a family. */
export function readFamily(raw: unknown): Read<CompanionFamily> {
  const r = new Reader();
  const o = r.obj(raw, 'family.json');
  if (!o) return { value: null, reasons: r.reasons };
  const family = r.str(o.family, 'family'), version = r.num(o.version, 'version'), root = r.str(o.root, 'root');
  const joints = r.arr(o.joints, 'joints', (x, p) => {
    const j = r.obj(x, p);
    const name = j && r.str(j.name, `${p}.name`), parent = j && (j.parent === null ? null : r.str(j.parent, `${p}.parent`));
    return name && parent !== undefined ? { name, parent } : undefined;
  });
  const chains = r.map(o.chains, 'chains', (x, p) => r.names(x, p)), maps = r.map(o.maps, 'maps', (x, p) => r.names(x, p));
  const ab = r.obj(o.abilities, 'abilities');
  const abilities = ab && { flight: r.bool(ab.flight, 'abilities.flight'), walk: r.bool(ab.walk, 'abilities.walk'), run: r.bool(ab.run, 'abilities.run'), jump: r.bool(ab.jump, 'abilities.jump') };
  const look = r.opt(o, 'lookAt', 'family', (x) => lookAt(r, x, 'lookAt'));
  if (r.reasons.length) return { value: null, reasons: r.reasons };
  const names = new Set(joints!.map((j) => j.name));
  if (!names.has(root!)) r.reasons.push(`root '${root}' is no joint`);
  for (const j of joints!) if (j.parent !== null && !names.has(j.parent)) r.reasons.push(`joint '${j.name}' has parent '${j.parent}', which is no joint`);
  if (r.reasons.length) return { value: null, reasons: r.reasons };
  return { value: defined({ family: family!, version: version!, root: root!, joints: joints!, chains: chains!, maps: maps!, abilities: abilities as CompanionFamily['abilities'], lookAt: look }), reasons: [] };
}
