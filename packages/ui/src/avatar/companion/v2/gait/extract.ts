/**
 * Root motion read off the feet: the authoring pipeline's `extract.js`, ported, not
 * redesigned. Every gait clip is sampled once at load and asked: while a foot is on the ground, how does it move under
 * the body? The body must move the opposite way, by exactly that much, for the foot to stay where it was put down. The
 * answer is a table per clip (sideways, forward, turn, by phase) that the stride lock plays back in step with the legs.
 * Body axes are the node's: x to the side, y up, z to the nose; lengths are node-local (the authoring pipeline's metres).
 * Nakama's difference: the clip copies and the bones come from the engine (the authoring pipeline read them off its kit).
 */
import * as THREE from 'three';

const v = new THREE.Vector3();
const frac = (p: number) => p - Math.floor(p);

/** The stride lock's own copies of the clips, on the body's mixer: time and weight are set by hand, never by the clock. */
export interface Layers { own(name: string): THREE.AnimationAction; readonly all: Map<string, THREE.AnimationAction> }

export function makeLayers(mixer: THREE.AnimationMixer, clips: ReadonlyMap<string, THREE.AnimationClip>): Layers {
  const made = new Map<string, THREE.AnimationAction>();
  const own = (name: string) => {
    let a = made.get(name);
    if (!a) {
      const clip = clips.get(name)!.clone(); clip.name = `${name}@loco`;
      a = mixer.clipAction(clip); a.setEffectiveTimeScale(0); a.setEffectiveWeight(0); a.play();
      made.set(name, a);
    }
    return a;
  };
  return { own, all: made };
}

/** What sampling needs of the body: its mixer, the node, its bones and the action playing now (held off while it samples). */
interface SampleKit { mixer: THREE.AnimationMixer; node: THREE.Object3D; bones: Record<string, THREE.Object3D>; keep: THREE.AnimationAction | null }

type FeetSample = { P: [number, number, number][][]; dur: number };

/** Where each foot is, in body axes, at `count` moments through the clip. */
export function sampleFeet(K: SampleKit, layers: Layers, name: string, feet: string[], count: number, loop: boolean): FeetSample {
  const a = layers.own(name), dur = a.getClip().duration, keep = K.keep, kw = keep?.getEffectiveWeight() ?? 0, kt = keep?.time ?? 0;
  keep?.setEffectiveWeight(0); a.setEffectiveWeight(1);
  const P = feet.map(() => [] as [number, number, number][]), M = loop ? count : count + 1;
  for (let k = 0; k < M; k++) {
    a.time = Math.min((dur * k) / count, dur - 1e-5); K.mixer.update(0); K.node.updateMatrixWorld(true);
    feet.forEach((n, i) => { K.bones[n]!.getWorldPosition(v); K.node.worldToLocal(v); P[i]!.push([v.x, v.y, v.z]); });
  }
  a.setEffectiveWeight(0); if (keep) { keep.setEffectiveWeight(kw); keep.time = kt; } K.mixer.update(0);
  return { P, dur };
}

type P3 = [number, number, number];
/** The body move that keeps the feet on the ground where they are: ps = the feet now, qs = the same feet one step later. */
function solve(ps: P3[], qs: P3[], straight: boolean): { dx: number; dz: number; th: number; miss: number } {
  const n = ps.length; let px = 0, pz = 0, qx = 0, qz = 0;
  for (let i = 0; i < n; i++) { px += ps[i]![0] / n; pz += ps[i]![2] / n; qx += qs[i]![0] / n; qz += qs[i]![2] / n; }
  let th = 0;
  if (n > 1 && !straight) {
    let s = 0, c = 0;
    for (let i = 0; i < n; i++) { const ax = ps[i]![0] - px, az = ps[i]![2] - pz, bx = qs[i]![0] - qx, bz = qs[i]![2] - qz; s += ax * bz - az * bx; c += az * bz + ax * bx; }
    th = Math.atan2(s, c);
  }
  const co = Math.cos(th), si = Math.sin(th), dx = px - (qx * co + qz * si), dz = pz - (-qx * si + qz * co);
  let miss = 0; // what no body move can remove: the feet disagree with each other
  for (let i = 0; i < n; i++) miss += Math.hypot(qs[i]![0] * co + qs[i]![2] * si + dx - ps[i]![0], -qs[i]![0] * si + qs[i]![2] * co + dz - ps[i]![2]);
  return { dx, dz, th, miss };
}

/** A start or stop moment of a gait: its step, its phase (0..1) and how far its feet are from the stand, mm. */
interface Moment { k: number; phase: number; offMm: number }

/** One clip's table (the authoring pipeline's `rootMotion` result). */
export interface RootMotion {
  name: string; dur: number; N: number; loop: boolean; on: boolean[][]; P: P3[][];
  starts: Moment[]; stops: Moment[]; swing: Float32Array[]; ok: Uint8Array;
  /** The plain pick of `starts`, kept when `startOnLift` replaced them. */
  startsPlain?: Moment[];
  rise: number[]; stride: number; speed: number; turn: number; side: number; floorMmPerS: number; groundShare: number;
  /** The body's move while the clip goes from phase p0 to p1 (cycles for a loop, 0..1 for a one-shot): [side, forward, turn]. */
  delta(p0: number, p1: number): [number, number, number];
}

/**
 * One clip's table.
 *   loop      a gait: the table wraps, and `straight` holds the body to no turn and no sideways drift over a cycle
 *   stand     the standing place of each foot [x, z]: where a start and a stop are cheapest (stops[])
 */
export function rootMotion(name: string, S: FeetSample, { loop, straight, lift, tolerance = 0.35, stand }: { loop: boolean; straight: boolean; lift: number; tolerance?: number; stand?: [number, number][] }): RootMotion {
  const { P, dur } = S, M = P[0]!.length, N = loop ? M : M - 1, F = P.length, step = dur / N, nx = (k: number) => (loop ? (k + 1) % M : k + 1);
  const low = P.map((p) => Math.min(...p.map((q) => q[1])));
  // on[i][k]: foot i is planted through the step k -> k+1. Low at both ends; and in a gait, moving back at the stance's own pace
  const on = P.map((p, i) => Array.from({ length: N }, (_, k) => p[k]![1] <= low[i]! + lift && p[nx(k)]![1] <= low[i]! + lift));
  if (straight) {
    const all: number[] = []; for (let i = 0; i < F; i++) for (let k = 0; k < N; k++) if (on[i]![k]) all.push(P[i]![k]![2] - P[i]![nx(k)]![2]);
    const pace = all.sort((a, b) => a - b)[all.length >> 1] || 0;
    for (let i = 0; i < F; i++) for (let k = 0; k < N; k++) if (on[i]![k] && (Math.abs(P[i]![k]![2] - P[i]![nx(k)]![2] - pace) > tolerance * Math.abs(pace) || Math.abs(P[i]![k]![0] - P[i]![nx(k)]![0]) > tolerance * Math.abs(pace))) on[i]![k] = false;
  }
  const dx = new Float64Array(N), dz = new Float64Array(N), dth = new Float64Array(N), ok = new Uint8Array(N);
  let miss = 0, footTime = 0;
  for (let k = 0; k < N; k++) {
    const k1 = nx(k), ps: P3[] = [], qs: P3[] = [];
    for (let i = 0; i < F; i++) if (on[i]![k]) { ps.push(P[i]![k]!); qs.push(P[i]![k1]!); }
    if (!ps.length) continue;
    const r = solve(ps, qs, straight); dx[k] = r.dx; dz[k] = r.dz; dth[k] = r.th; ok[k] = 1; miss += r.miss; footTime += ps.length * step;
  }
  // every foot in the air (the flight of a run): the body keeps the speed it left the ground with, eased to the speed it lands with
  if (loop && ok.some((o) => !o) && ok.some((o) => o)) {
    for (let k = 0; k < N; k++) {
      if (ok[k]) continue;
      let a = k, b = k, na = 0, nb = 0; while (!ok[(a + N) % N]) { a--; na++; } while (!ok[b % N]) { b++; nb++; }
      const t = na / (na + nb), A = (a + N) % N, B = b % N;
      dx[k] = dx[A]! + (dx[B]! - dx[A]!) * t; dz[k] = dz[A]! + (dz[B]! - dz[A]!) * t;
    }
  }
  if (straight) { let m = 0; for (let k = 0; k < N; k++) m += dx[k]! / N; for (let k = 0; k < N; k++) dx[k]! -= m; }
  const cx = new Float64Array(N + 1), cz = new Float64Array(N + 1), cth = new Float64Array(N + 1);
  for (let k = 0; k < N; k++) { cx[k + 1] = cx[k]! + dx[k]!; cz[k + 1] = cz[k]! + dz[k]!; cth[k + 1] = cth[k]! + dth[k]!; }
  const at = (c: Float64Array, p: number) => { const whole = loop ? Math.floor(p) : 0, f = (loop ? p - whole : Math.min(1, Math.max(0, p))) * N, i = Math.min(N - 1, Math.floor(f)); return c[i]! + (c[i + 1]! - c[i]!) * (f - i) + whole * c[N]!; };
  // Where a start and a stop cost least: a START where the feet ON THE GROUND are nearest the stand, a STOP where ALL are.
  let need = Math.min(2, Math.ceil(F / 2)); // a four-legged body starts and stops on two feet at least; a two-legged one on one
  const pick = (everyFoot: boolean): Moment[] => {
    const out: Moment[] = []; if (!loop || !stand) return out;
    const score: number[] = [];
    for (let k = 0; k < N; k++) { let s = 0, n = 0; for (let i = 0; i < F; i++) { const d = (P[i]![k]![0] - stand[i]![0]) ** 2 + (P[i]![k]![2] - stand[i]![1]) ** 2; if (on[i]![k]) { n++; s += d; } else if (everyFoot) s += d; } score.push(n >= need ? Math.sqrt(s / (everyFoot ? F : n)) : Infinity); }
    for (const [s, k] of score.map((s, k) => [s, k] as const).sort((x, y) => x[0] - y[0])) { if (!Number.isFinite(s) || out.length === 2) break; if (out.every((o) => { const d = Math.abs(o.k - k); return Math.min(d, N - d) >= N / 4; })) out.push({ k, phase: k / N, offMm: +(s * 1000).toFixed(1) }); }
    return out;
  };
  let starts = pick(false), stops = pick(true);
  if (need > 1 && (!starts.length || !stops.length)) { need = 1; if (!starts.length) starts = pick(false); if (!stops.length) stops = pick(true); } // a run on the toes never has two contact joints down at once
  // swing[i][k]: how far through its swing contact i is at step k (0..1), or -1 while it is planted
  const swing = on.map((o) => { const s = new Float32Array(N).fill(-1); if (!loop || !o.some(Boolean)) return s; for (let k = 0; k < N; k++) if (!o[k]) { let na = 0, nb = 0; while (!o[(((k - na - 1) % N) + N) % N]) na++; while (!o[(k + nb + 1) % N]) nb++; s[k] = (na + 0.5) / (na + nb + 1); } return s; });
  return {
    name, dur, N, loop, on, P, starts, stops, swing, ok,
    rise: P.map((p, i) => Math.max(...p.map((q) => q[1])) - low[i]!), // how high the clip itself lifts each contact joint
    stride: cz[N]!, speed: cz[N]! / dur, turn: cth[N]!, side: cx[N]!,
    floorMmPerS: footTime ? +((miss / footTime) * 1000).toFixed(2) : 0, // the slide already inside the clip, per foot on the ground
    groundShare: +(on.reduce((n, o) => n + o.filter(Boolean).length, 0) / (F * N)).toFixed(3),
    delta: (p0, p1) => [at(cx, p1) - at(cx, p0), at(cz, p1) - at(cz, p0), at(cth, p1) - at(cth, p0)],
  };
}

/** How far to shift gait B's phase so its feet are down when gait A's are: the two cycles are then blended in step. */
export function alignPhase(A: RootMotion, B: RootMotion): { shift: number; agree: number } {
  let best = 0, top = -1;
  for (let s = 0; s < A.N; s++) {
    let hit = 0;
    for (let i = 0; i < A.on.length; i++) for (let k = 0; k < A.N; k++) if (A.on[i]![k] === B.on[i]![Math.floor(frac((k + s) / A.N) * B.N)]) hit++;
    if (hit > top) { top = hit; best = s; }
  }
  return { shift: best / A.N, agree: +(top / (A.on.length * A.N)).toFixed(3) };
}

/**
 * body.js `startOnLift`: a start is only made on a moment where every foot in the air is no further than `share` through
 * its swing (two feet down at least, not all): it is lifted from where it stands. Replaces `starts` when any is found.
 */
export function startOnLift(R: RootMotion, stand: [number, number][], share: number): void {
  if (!R.starts.length) return;
  const sc: [number, number][] = [];
  for (let k = 0; k < R.N; k++) { let n = 0, d = 0, late = false; R.on.forEach((o, i) => { if (o[k]) { n++; d += (R.P[i]![k]![0] - stand[i]![0]) ** 2 + (R.P[i]![k]![2] - stand[i]![1]) ** 2; } else if (R.swing[i]![k]! > share) late = true; }); if (n >= 2 && !late && n < R.on.length) sc.push([Math.sqrt(d / n), k]); }
  const out: Moment[] = []; for (const [d, k] of sc.sort((x, y) => x[0] - y[0])) { if (out.length === 2) break; if (out.every((o) => Math.min(Math.abs(o.k - k), R.N - Math.abs(o.k - k)) >= R.N / 4)) out.push({ k, phase: k / R.N, offMm: +(d * 1000).toFixed(1) }); }
  if (out.length) { R.startsPlain = R.starts; R.starts = out; }
}
