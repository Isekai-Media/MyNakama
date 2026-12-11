/**
 * The timeline sidecar the reviewers timestamp against (contract C2/C3). Its events are the overlay's own telemetry
 * (the renderer's log lines, forwarded to the daemon on the /avatar socket): the companion's clip changes with their
 * reason, fade and seam, interrupts, the navigator's routes and settles, the stage's returns. Pure.
 */

import { KINDS } from './coverage.mjs';

const CLIP = /^companion (\w+) → '([^']+)' \(fade ([\d.]+)s, (at seam|cut in)(?:, heading \+?(-?[\d.]+) deg from the turn clip)?\)/;
const INTERRUPT = /^companion interrupt '([^']+)' (\w+): (.*)$/;
const ROUTE = /^navigator: to '([^']+)' by (.*)$/;
const SETTLE = /^navigator: settled into '([^']+)' on '([^']+)'/;
const GAZE = /^gaze: looks at (.+)$/;
const TURN = /^companion turn: ([+-]?[\d.]+) deg in ([\d.]+) s \(([^)]+)\)$/;
const LEG = /^companion leg: (\w+) ([\d.]+) u in ([\d.]+) s(?: \(edges (whole|crossfaded)\))?$/;

/** The transition kinds the rubric's coverage table asks for, by clip name (D3's names; another species falls to 'other'). */
function category(clip, reason) {
  if (/turn/.test(clip)) return 'turn';
  if (/hover|fly|take_?off|land/.test(clip) || ['takeoff', 'hover', 'fly', 'flyIn', 'flyOut', 'land', 'touchdown'].includes(reason)) return 'flight';
  if (/walk|run|hop|trot/.test(clip)) return 'walk';
  if (/sit|lie|sleep|rest|curl/.test(clip)) return 'rest';
  if (reason === 'fidget') return 'fidget';
  if (/idle/.test(clip)) return 'idle';
  return 'other';
}

export function classify(msg) {
  let m = CLIP.exec(msg);
  if (m) {
    const e = { kind: 'clip', reason: m[1], clip: m[2], fade: Number(m[3]), atSeam: m[4] === 'at seam', category: category(m[2], m[1]) };
    if (m[5] !== undefined) e.turnedDeg = Number(m[5]);
    return e;
  }
  if ((m = INTERRUPT.exec(msg))) return { kind: 'interrupt', interrupt: m[1], outcome: m[2], why: m[3] };
  if ((m = ROUTE.exec(msg))) return { kind: 'route', to: m[1], moves: m[2].split(',').map((s) => s.trim()).filter(Boolean) };
  if ((m = SETTLE.exec(msg))) return { kind: 'settle', posture: m[1], surface: m[2] };
  if ((m = GAZE.exec(msg))) return { kind: 'lookAt', target: m[1] };
  if ((m = TURN.exec(msg))) return { kind: 'turn', degrees: Number(m[1]), seconds: Number(m[2]), why: m[3] };
  if ((m = LEG.exec(msg))) return { kind: 'leg', leg: m[1], distance: Number(m[2]), seconds: Number(m[3]), ...(m[4] ? { edges: m[4] } : {}) };
  if (msg.startsWith('navigator:')) return { kind: 'navigator' };
  if (msg.startsWith('stage')) return { kind: 'stage' };
  return { kind: 'log' };
}

/** Every kind's times, and `missing`: the kinds the mode can produce (`expected`, lib/coverage.mjs) that never came. */
export function coverage(events, expected = KINDS) {
  const at = (pred) => events.filter(pred).map((e) => e.t);
  const c = {};
  for (const k of new Set([...KINDS, 'other'])) c[k] = at((e) => e.kind === 'clip' && e.category === k);
  c.route = at((e) => e.kind === 'route');
  c.settle = at((e) => e.kind === 'settle');
  c.interrupt = at((e) => e.kind === 'interrupt');
  c.lookAt = at((e) => e.kind === 'lookAt' && !e.target.startsWith('nothing'));
  // A pivot is a turn as much as a turn clip is (the engine's own steering, logged since E1); a leg is a flight leg.
  c.turn = [...c.turn, ...at((e) => e.kind === 'turn')].sort((a, b) => a - b);
  c.leg = at((e) => e.kind === 'leg');
  c.missing = expected.filter((k) => (c[k] ?? []).length === 0);
  return c;
}

const round3 = (n) => Math.round(n * 1000) / 1000;

/** Each kind's times in a take (seconds from its start; the warm-up before it is not filmed and does not count). */
export function kindTimes(raw, startWall, expected = KINDS) {
  const events = raw.map((r) => ({ t: round3(r.wall - startWall), ...classify(r.msg) })).filter((e) => e.t >= 0);
  return coverage(events, expected);
}

/**
 * Every kind's count and times for the WHOLE take (so a reviewer of a 30 s window sees what the take held
 * outside it): `{ kind: { count, times } }` over the kinds asked, from `kindTimes`.
 */
export function takeKinds(inTake, expected) {
  return Object.fromEntries(expected.map((k) => { const times = inTake[k] ?? []; return [k, { count: times.length, times }]; }));
}

/**
 * A take presents at its rate when, through its moving span (the first to the last whole second at the rate), every whole
 * second presented at least this share of it (a 60 fps film of a page that presented 30 is a 30 fps film with
 * every frame doubled, and says so). Outside that span the governor's rest rate is the page's own: nothing moves there.
 */
const PRESENT_SHARE = 0.95;

/** Presented frames per second over the window, and the gaps between them (a long gap is a hold: nothing moved, or
 *  the governor stepped). With the film's `fps`, `presents` says whether the page presented at that rate. */
export function captureStats(frameTimes, seconds, fps) {
  const perSecond = Array.from({ length: Math.ceil(seconds) }, () => 0);
  for (const t of frameTimes) perSecond[Math.min(perSecond.length - 1, Math.max(0, Math.floor(t)))]++;
  const presents = (meanFps) => {
    if (!fps) return {};
    const whole = perSecond.slice(0, Math.floor(seconds)), full = whole.flatMap((n, i) => (n >= PRESENT_SHARE * fps ? [i] : []));
    const span = full.length ? [full[0], full[full.length - 1] + 1] : null;
    return { presents: { fps, meanFps, fullSeconds: full.length, span, ok: !!span && whole.slice(span[0], span[1]).every((n) => n >= PRESENT_SHARE * fps) } };
  };
  if (frameTimes.length === 0) return { frames: 0, meanFps: 0, maxGapMs: 0, p95GapMs: 0, perSecond, ...presents(0) };
  const gaps = frameTimes.slice(1).map((t, i) => (t - frameTimes[i]) * 1000).sort((a, b) => a - b);
  const p95 = gaps.length ? gaps[Math.min(gaps.length - 1, Math.floor(gaps.length * 0.95))] : 0;
  return {
    frames: frameTimes.length,
    meanFps: round3(frameTimes.length / seconds),
    maxGapMs: Math.round(gaps.length ? gaps[gaps.length - 1] : 0),
    p95GapMs: Math.round(p95),
    perSecond,
    ...presents(round3(frameTimes.length / seconds)),
  };
}

/**
 * The presenting verdict over one window [from, to) of a take (take seconds): the frames presented inside it,
 * judged as captureStats judges a whole take (its moving span at the rate). A motion window (a flight from take-off to
 * the end of its landing) presents at the rate, or does not, whatever the rests around it drew.
 */
export function windowPresents(frameTimes, from, to, fps) {
  return captureStats(frameTimes.filter((t) => t >= from && t < to).map((t) => t - from), to - from, fps).presents;
}

/**
 * raw: [{ wall (s), level, msg, ctx? }] in arrival order; startWall: the clip's t=0 (s); frameWalls: the kept frames' walls.
 */
export function buildTimeline({ raw, startWall, seconds, frameWalls, meta = {}, expected = KINDS }) {
  const typed = raw.map((r) => ({ t: round3(r.wall - startWall), level: r.level, msg: r.msg, ...classify(r.msg) }));
  const before = typed.filter((e) => e.t < 0 && e.kind === 'clip');
  const events = typed.filter((e) => e.t >= 0 && e.t <= seconds);
  return {
    schema: 'nakama-film-timeline/1',
    ...meta,
    seconds,
    atStart: before.length ? before[before.length - 1] : null,
    preroll: typed.filter((e) => e.t < 0),
    capture: captureStats(frameWalls.map((w) => w - startWall), seconds, meta.fps),
    coverage: coverage(events, expected),
    events,
  };
}
