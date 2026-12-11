/**
 * Reference row 10 (2026-10-28): a take or proof runs to the end of the last action it starts. The
 * end of an action is the end of the fade into the loop after it (its stop), never the next clip's first frame. A Hyper take ended
 * mid-`look_around`: the film stopped on its clock, not on the dragon. Once a take reaches its planned end (its seconds,
 * a hunt's coverage, a driver's done), it keeps filming until the clip playing then is a loop (the stand, a rest loop,
 * the hover: a place to stop), at most `TAIL_MAX_S` more. A hunt's window is extended the same way. Pure.
 */
import { classify } from './timeline.mjs';

/** The clip reasons that are loops: a place a film may end. Every other clip (a fidget, an edge, a take-off, a landing, a walk, a leg's cruise) is an action in progress. */
export const LOOP_REASONS = new Set(['start', 'return', 'rest', 'hover']);
/** The most a take runs past its planned end to finish its last action, seconds. */
export const TAIL_MAX_S = 12;

/** The clip changes in a capture's raw lines, on the take's clock (seconds from `startWall`), in order. */
export function clipChanges(raw, startWall) {
  const out = [];
  for (const r of raw) {
    const e = classify(r.msg);
    if (e.kind === 'clip') out.push({ t: r.wall - startWall, clip: e.clip, reason: e.reason, fade: Number.isFinite(e.fade) ? e.fade : 0 });
  }
  return out.sort((a, b) => a.t - b.t);
}

/**
 * Where the action playing at `t` ends: `t` itself when a loop (or nothing) plays then; else the next clip change after
 * `t`, when it comes by `until`. `whole` is false when the action runs past `until` (the film cuts it, and says so).
 */
export function actionEnd(changes, t, until = Infinity) {
  let now = null, before = null;
  for (const c of changes) { if (c.t <= t + 1e-9) { before = now; now = c; } else break; }
  const round = (v) => Math.round(v * 1e6) / 1e6;
  // A loop still fading in is the action before it, stopping (the stop fade whole).
  if (now && LOOP_REASONS.has(now.reason) && before && !LOOP_REASONS.has(before.reason) && t < now.t + now.fade - 1e-9) return { end: round(now.t + now.fade), whole: true, clip: before.clip };
  if (!now || LOOP_REASONS.has(now.reason)) return { end: t, whole: true, clip: now?.clip ?? null };
  const next = changes.find((c) => c.t > t + 1e-9);
  // The action ends when the clip after it has faded in (its stop), never on the next clip's first frame; and never
  // inside a NEW action (slice E): one that starts before that fade is over ends the film at its start.
  if (next && next.t + next.fade <= until + 1e-9) {
    const intrudes = LOOP_REASONS.has(next.reason) ? changes.find((c) => c !== next && c.t >= next.t - 1e-9 && c.t < next.t + next.fade - 1e-9 && !LOOP_REASONS.has(c.reason)) : null;
    return { end: round(intrudes ? intrudes.t : LOOP_REASONS.has(next.reason) ? next.t + next.fade : next.t), whole: true, clip: now.clip };
  }
  return { end: Number.isFinite(until) ? Math.max(t, until) : t, whole: false, clip: now.clip };
}

/** Does a loop play at `elapsed` (no action in progress)? The capture's stop test once its planned end has come. */
export function actionWhole(raw, startWall, elapsed) {
  const e = actionEnd(clipChanges(raw, startWall), elapsed, elapsed);
  return e.whole && e.end <= elapsed + 1e-9;
}
