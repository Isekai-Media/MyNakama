/**
 * Complete-action proof windows. A mode film picks its 30 s window by
 * the kinds it holds, so an arrival, a landing or a launch can fall outside it, or be cut mid-action. A proof is a short
 * serial take of ONE whole action, its entry, the action and its recovery, driven through the studio preview (the same
 * bridge as the chain, lib/chain.mjs: picks played through the state machine, never around it), with the action's frames
 * named in the sidecar. An action the take never produced is a GAP with its reason (a refusal, a missing beat, a cut),
 * never a pass.
 * Pure: the take (energy-clip.mjs) sends what the driver says and hands the record its telemetry.
 */
import { join } from 'node:path';
import { homedir } from 'node:os';
import { CHAIN_STORY, ChainDriver } from './chain.mjs';

const step = (id) => CHAIN_STORY.find((s) => s.id === id);
const WALK = Object.freeze({ id: 'walk', pick: 'walk_forward', expect: ['walk_forward'], restOn: 'stand_idle', timeoutS: 25, action: true });
const FLIGHT = Object.freeze({ id: 'flight', pick: 'stand_to_hover', expect: ['stand_to_hover', 'hover', 'hover_to_stand'], restOn: 'stand_idle', timeoutS: 75, action: true });
/** The cruise guard: the cruise pick asks the stage for a flight across it that holds the edge clips whole. */
const CRUISE = Object.freeze({ id: 'cruise', pick: 'fly_forward', expect: ['hover_to_fly', 'fly_forward', 'fly_to_hover'], restOn: 'stand_idle', timeoutS: 90, action: true });
const WAKE = Object.freeze({ ...step('wake'), action: true });
/** Down from the face-cam top (it starts asleep there; the top takes no walk). It has come down when it has landed: the wake's stand is not yet the ground. */
const TO_GROUND = Object.freeze({ id: 'to the ground', pick: null, spot: Object.freeze({ spot: 'ground' }), expect: Object.freeze(['hover_to_stand']), restOn: 'stand_idle', timeoutS: 60 });
/**
 * The face-cam day (the face-cam story) on `obs_stage_facecam`, through the studio bridge as it
 * stands: asleep on the perch (the spawn) → wake and lie → sit → stand → a cute fidget → take off from the top (a route
 * to the ground: a flight pick is refused on the top) → fly across (a cruise pick, the edges whole where they fit) →
 * across again → up and down (a flight pick: hover, drifts and its drawn heights) → back to the perch (a route to the
 * top) → land → sit on it. Each beat is a step proved by the clip that shows it. The bridge has no directed flyTo, so
 * the direction and the heights of each flight are the stage's own (read from the sidecar, never claimed).
 */
const beat = (id, pick, expect, needs, timeoutS = 40, restOn = 'stand_idle') => ({ id, pick, expect, restOn, timeoutS, action: true, needs });
/** The rest pick before a spot request: a pick holds it, and a spot is refused while held ('pick rest first'). Not a beat. */
const RELEASE = (id) => ({ id, pick: 'stand_idle', expect: [], restOn: null, timeoutS: 10, answered: true, needs: [] });
/** A directed flight (op:'fly'; at a depth `z` when given): proved by its answer, its take-off and its landing. */
const FLY = (id, x, height, z) => ({ id, pick: null, fly: Object.freeze({ x, height, ...(z === undefined ? {} : { z }) }), expect: ['stand_to_hover', 'hover_to_stand'], restOn: 'stand_idle', timeoutS: 90, action: true, needs: ['fly', 'takeoff', 'land'] });
const FACECAM_DAY = Object.freeze([
  beat('wake and lie', 'lie_idle', ['sleep_to_lie', 'lie_idle'], ['clip:sleep_to_lie', 'clip:lie_idle'], 40, 'lie_idle'),
  beat('sit', 'sit_idle', ['lie_to_sit'], ['clip:lie_to_sit'], 30, 'sit_idle'),
  { ...beat('stand', 'stand_idle', ['sit_to_stand'], ['clip:sit_to_stand'], 30), seenOnly: true },
  beat('fidget', 'tail_flick', ['tail_flick'], ['clip:tail_flick|curious_tilt|look_around'], 25),
  RELEASE('release (rest)'),
  { ...beat('take off from the top', null, ['hover_to_stand'], ['takeoff', 'land'], 90), spot: Object.freeze({ spot: 'ground' }) },
  beat('fly across', 'fly_forward', ['stand_to_hover', 'hover_to_stand'], ['takeoff', 'clip:hover_to_fly', 'clip:fly_forward', 'clip:fly_to_hover', 'land'], 120),
  beat('fly back across', 'fly_forward', ['stand_to_hover', 'hover_to_stand'], ['takeoff', 'clip:fly_forward', 'land'], 120),
  // Up and down is three directed flights through the bridge (op:'fly'), low, high and in between, each to its
  // own x and height (stage units: x across, the height of the anchor above the floor).
  RELEASE('release (rest) to fly'),
  FLY('fly low', -1.0, 0.45),
  FLY('fly high', 0.6, 1.0),
  FLY('fly in the middle', -0.4, 0.7),
  // Depth: away from the camera (far, -z), then back toward it (near, +z) across the stage, so the turn back
  // is a banked curve and the excursion reads as size and overlap.
  FLY('fly away from the camera', 0.3, 0.7, -0.25),
  FLY('fly back toward the camera', -0.5, 0.7, 0.25),
  RELEASE('release (rest) again'),
  { ...beat('back to the perch', null, ['hover_to_stand'], ['takeoff', 'land'], 120), spot: Object.freeze({ spot: 'facecam_top' }) },
  beat('sit on the perch', 'sit_idle', ['stand_to_sit'], ['clip:stand_to_sit'], 30, 'sit_idle'),
].map((s) => Object.freeze({ ...s, expect: Object.freeze([...s.expect]), needs: Object.freeze([...s.needs]) })));

/**
 * The Companion Studio's controls (the studio-controls proof): Look around, Walk forward, Fly forward, Resting
 * idle and the Lighting hour, each pressed through the same bridge as the studio's buttons (usePreviewBridge) and proved
 * by its own need. On the face-cam stage it starts asleep on the top, which takes no walk: it is sent to the ground first.
 */
const STUDIO = Object.freeze([
  TO_GROUND,
  { id: 'look around', pick: 'look_around', expect: ['look_around'], restOn: 'stand_idle', timeoutS: 20, action: true, needs: ['look'] },
  { id: 'walk forward', pick: 'walk_forward', expect: ['walk_forward'], restOn: 'stand_idle', timeoutS: 25, action: true, needs: ['walk', 'plantedStop'] },
  { id: 'fly forward', pick: 'fly_forward', expect: ['stand_to_hover', 'hover_to_stand'], restOn: 'stand_idle', timeoutS: 90, action: true, needs: ['takeoff', 'land'] },
  { id: 'resting idle', pick: 'stand_idle', expect: [], restOn: null, timeoutS: 10, answered: true, action: true, needs: ['rest'] },
  { id: 'lighting hour', pick: null, hour: 21, expect: [], restOn: null, timeoutS: 10, action: true, needs: ['hour'] },
].map((s) => Object.freeze({ ...s, expect: Object.freeze([...s.expect]), ...(s.needs ? { needs: Object.freeze([...s.needs]) } : {}) })));
/** The looks Calm's quiet stand draws (creature.json behaviour.director.energy.calm.quietLooks). */
const QUIET_LOOKS = Object.freeze(['look_around', 'curious_tilt']);
/**
 * Calm's quiet look: the life's turn, nothing sent. The step ends once the life has drawn a
 * look inside a stand and stood again (`untilProved`), outside the daemon's day script, whose directed play look would
 * prove nothing of the routing; it runs past the script's first minute.
 */
const QUIET = Object.freeze({ id: 'quiet look', pick: null, expect: QUIET_LOOKS, restOn: null, timeoutS: 120, action: true, untilProved: true });

/**
 * The full-speed windows: the face-cam motion only, for the 60 fps capture and its 0.5x export: the
 * take-off from the top (asleep on the spawn, nothing holds it: the spot wakes it), two cruises across (the second ends
 * in the banked reversal into a drift), away from the camera and back toward it, and the landing on the top.
 */
const FACECAM_MOTION = Object.freeze([
  { ...beat('take off from the top', null, ['hover_to_stand'], ['takeoff', 'land'], 90), spot: Object.freeze({ spot: 'ground' }) },
  beat('fly across', 'fly_forward', ['stand_to_hover', 'hover_to_stand'], ['takeoff', 'clip:hover_to_fly', 'clip:fly_forward', 'clip:fly_to_hover', 'land'], 120),
  beat('fly back across', 'fly_forward', ['stand_to_hover', 'hover_to_stand'], ['takeoff', 'clip:fly_forward', 'land'], 120),
  RELEASE('release (rest) to fly'),
  FLY('fly away from the camera', 0.3, 0.7, -0.25),
  FLY('fly back toward the camera', -0.5, 0.7, 0.25),
  RELEASE('release (rest) again'),
  { ...beat('back to the perch', null, ['hover_to_stand'], ['takeoff', 'land'], 120), spot: Object.freeze({ spot: 'facecam_top' }) },
].map((s) => Object.freeze({ ...s, expect: Object.freeze([...s.expect]), needs: Object.freeze([...s.needs]) })));

/**
 * The three constrained routes on film, each staged to its own geometry (the life's draws
 * do not bring them back on demand). Setup steps (the wake, the turns, the flight to the edge's landing) set them up.
 * - Live 21:11:14.551: woken on the face-cam top, a quarter turn left (+90 deg: facing +x, out past the flight bounds,
 *   where the top lies), then the reviewer's own request, fly to x -0.6, height 1.2, z 0.2.
 * - Motion f8876: from that landing (facing the viewer again), a near target behind it: x -0.3, z -0.05, 0.39 u at 130
 *   deg, as in the depth proof's away flight.
 * - Day f10138: down at the left landing edge, a quarter turn right (-90 deg: facing -x, out), then back to the perch.
 */
const FACECAM_CONSTRAINED = Object.freeze([
  // Woken by picks, as the day wakes (a stand pick on a sleeper is the rest pick: it frees the life instead), held by them.
  { id: 'wake and lie on the top', pick: 'lie_idle', expect: ['sleep_to_lie', 'lie_idle'], restOn: 'lie_idle', timeoutS: 40, needs: [] },
  { id: 'sit on the top', pick: 'sit_idle', expect: ['lie_to_sit'], restOn: 'sit_idle', timeoutS: 30, needs: [] },
  { id: 'turn to face out on the top', pick: 'turn_in_place_left_90', expect: ['turn_in_place_left_90'], restOn: 'stand_idle', timeoutS: 30, needs: [] },
  // A held companion refuses a flight ('pick rest first'): the rest pick, then the flight at once.
  RELEASE('release (rest) to fly'),
  FLY('fly from the top, facing out', -0.6, 1.2, 0.2),
  FLY('fly to a near target behind', -0.3, 0.7, -0.05),
  { ...FLY('fly to the left edge', -1.6, 0.6, 0), action: false },
  { id: 'turn to face out at the edge', pick: 'turn_in_place_right_90', expect: ['turn_in_place_right_90'], restOn: 'stand_idle', timeoutS: 15, needs: [] },
  RELEASE('release (rest)'),
  { ...beat('back to the perch from the edge, facing out', null, ['hover_to_stand'], ['takeoff', 'land'], 120), spot: Object.freeze({ spot: 'facecam_top' }) },
].map((s) => Object.freeze({ ...s, expect: Object.freeze([...s.expect]), needs: Object.freeze([...s.needs]) })));

/** The quiet the idle proof keeps in each held rest, seconds (the rest's rate is read over it). */
export const IDLE_HOLD_S = 12;
/** A held rest: the pick routes to it and holds it; the step never settles on a clip (none is named '(held)'), so it ends
 *  IDLE_HOLD_S after the last clip change: the rest, quiet, for that long. */
const HOLD = (id, pick, shows) => ({ id, pick, expect: ['(held)'], restOn: null, timeoutS: IDLE_HOLD_S, action: true, needs: [`clip:${shows}`], hold: true });
/**
 * The idle re-read, in the harness: the four rests held through the studio bridge on the face-cam stage, each
 * quiet for IDLE_HOLD_S, so the sidecar's presented frames a second read each rest's rate (the governor's rest cap; the
 * brief's bar: at or under 31). The stand is held by a one-shot pick (a stand pick is the rest pick: it frees the life).
 */
const FACECAM_IDLE = Object.freeze([
  HOLD('lie (held)', 'lie_idle', 'lie_idle'),
  HOLD('sit (held)', 'sit_idle', 'sit_idle'),
  HOLD('stand (held, after a tilt)', 'curious_tilt', 'curious_tilt'),
  HOLD('sleep (held)', 'sleep', 'sleep'),
].map((x) => Object.freeze({ ...x, expect: Object.freeze([...x.expect]), needs: Object.freeze([...x.needs]) })));

/**
 * Each proof: the energy it is filmed in, its story (the action step marked; the steps before it set it up), what proves
 * it (`needs`, in order) and the recovery kept after the story settles, seconds.
 */
export const PROOFS = Object.freeze({
  'walk-calm': { energy: 'calm', story: [WALK], needs: ['walk', 'plantedStop'], recoveryS: 2.5 },
  'facecam-motion': { energy: 'hyper', story: FACECAM_MOTION, needs: [], recoveryS: 3 },
  'walk-lively': { energy: 'lively', story: [WALK], needs: ['walk', 'plantedStop'], recoveryS: 2.5 },
  // On the face-cam stage it starts asleep on the top, which takes no walk: down to the ground first.
  'walk-hyper': { energy: 'hyper', story: [TO_GROUND, WALK], needs: ['walk', 'plantedStop'], recoveryS: 2.5 },
  'flight-calm': { energy: 'calm', story: [FLIGHT], needs: ['takeoff', 'airTurn', 'land'], recoveryS: 2.5 },
  'landing-lively': { energy: 'lively', story: [FLIGHT], needs: ['land'], recoveryS: 3 },
  'launch-hyper': { energy: 'hyper', story: [FLIGHT], needs: ['takeoff'], recoveryS: 2.5 },
  'wake-hyper': { energy: 'hyper', story: [step('sit'), step('lie'), step('sleep'), WAKE], needs: ['wake'], recoveryS: 3 },
  cruise: { energy: 'lively', story: [CRUISE], needs: ['cruise'], recoveryS: 2.5 },
  'look-calm': { energy: 'calm', story: [QUIET], needs: ['quietLook'], recoveryS: 2.5 },
  studio: { energy: 'lively', story: STUDIO, needs: [], recoveryS: 2 },
  'facecam-day': { energy: 'hyper', story: FACECAM_DAY, needs: [], recoveryS: 3 },
  'facecam-constrained': { energy: 'hyper', story: FACECAM_CONSTRAINED, needs: [], recoveryS: 3 },
  'facecam-idle': { energy: 'hyper', story: FACECAM_IDLE, needs: [], recoveryS: 1 },
});

export const defaultProofDir = () => join(homedir(), 'Videos', 'Nakama', 'proof');
export function proofPaths(dir, id, round) {
  const base = join(dir, `${id}-r${round}`);
  return { video: `${base}.mp4`, timeline: `${base}.timeline.json` };
}

/** The story through the chain's driver, then the recovery held before it is done. */
export class ProofDriver {
  constructor(proof, opts = {}) {
    this.proof = proof;
    this.chain = new ChainDriver(proof.story, opts);
    this.recoverFrom = null;
  }

  get steps() { return this.chain.steps; }
  get current() { return this.chain.current; }
  maxSeconds() { return this.chain.maxSeconds() + this.proof.recoveryS; }

  tick(raw, t) {
    if (this.recoverFrom === null) {
      // A life's step that ends on its proof: once every need is met inside it, it has settled.
      const cur = this.chain.current, s = this.chain.story[this.chain.i];
      if (cur && !cur.outcome && s?.untilProved && proved(this.proof, raw.filter((l) => l.t >= cur.sentAt), raw, s.needs ?? this.proof.needs)) this.chain.end(cur, 'settled', t);
      const a = this.chain.tick(raw, t);
      if (!a.done) return a;
      this.recoverFrom = t;
    }
    return t - this.recoverFrom >= this.proof.recoveryS ? { done: true } : {};
  }
}

const CLIP = /^companion (\w+) → '([^']+)'(?:.*?\(fade ([\d.]+)s)?/;
const AIR_TURN = /^companion turn: ([+-]?[\d.]+) deg in ([\d.]+) s \(air\)/;
const CRUISE_CLIPS = ['hover_to_fly', 'fly_forward', 'fly_to_hover'];

const clipsOf = (lines) => lines.map((l) => ({ t: l.t, m: CLIP.exec(l.msg) })).filter((c) => c.m).map((c) => ({ t: c.t, reason: c.m[1], clip: c.m[2], fade: Number(c.m[3] ?? 0) }));
const PHASE = /^director phase: (\w+)/;
/** Whether the director was in the day script at take second `t` (its last phase line at or before `t`). */
const inScript = (all, t) => {
  let phase = null;
  for (const l of all) { if (l.t > t) break; const m = PHASE.exec(l.msg); if (m) phase = m[1]; }
  return phase === 'script';
};

/**
 * Calm's quiet look: a look the life drew (a `fidget` line outside the day script) straight from a stand, and the stand
 * it returns to. Marks: the stand it came from, the look, back to stand. Else why, as a routing gap.
 */
function quietLook(lines, all) {
  if (!lines.length) return { why: 'no quiet look in a stand (the take showed nothing yet): a routing gap' };
  const every = clipsOf(all), from = lines[0].t, to = lines[lines.length - 1].t;
  const looks = every.filter((c) => c.t >= from && c.t <= to && c.reason === 'fidget' && QUIET_LOOKS.includes(c.clip));
  for (const look of looks) {
    if (inScript(all, look.t)) continue;
    const i = every.indexOf(look), before = every[i - 1], after = every[i + 1];
    if (before?.clip !== 'stand_idle' || after?.clip !== 'stand_idle') continue;
    return { marks: [['stand', before.t], ['look', look.t], ['back to stand', after.t]] };
  }
  const unfinished = looks.find((c) => !inScript(all, c.t));
  if (unfinished) return { why: `the life's ${unfinished.clip} at ${unfinished.t.toFixed(1)} s was cut before it stood again (the step ended first)` };
  const scripted = looks.find((c) => inScript(all, c.t));
  if (scripted) return { why: `the only look was the day script's (${scripted.clip} at ${scripted.t.toFixed(1)} s), none drawn by the life inside a stand: a routing gap` };
  const drawn = [...new Set(clipsOf(lines).map((c) => c.clip).filter((c) => c !== 'stand_idle'))];
  return { why: `no quiet look in a stand (the life drew ${drawn.join(', ') || 'nothing'}): a routing gap` };
}

/** The engine's own reason for dropping a move inside the step: its drop line, then the solid that refused it. */
const DROPPED = /^companion (?:walk|flight): (.*(?:dropped|refused|no take-off|no leg|cruise:).*)$/;
const SOLID = /^companion solid: (.*?)(?:; (?:no clear goal, it stays|another goal drawn))?$/;
function engineReason(lines) {
  const drop = lines.map((l) => DROPPED.exec(l.msg)).find(Boolean);
  if (!drop) return null;
  const solid = lines.map((l) => SOLID.exec(l.msg)).find(Boolean);
  return [drop[1].replace(/ \(the line before\)$/, ''), solid?.[1]].filter(Boolean).join('; ');
}

/** Every need of the proof met inside the step's lines. */
const proved = (proof, lines, all, needs = proof.needs) => needs.every((n) => find(n, lines, all).marks);

/** What each need looks for in the action's lines: its marks (label, take seconds) or null with why it is missing. */
function find(need, lines, all = lines) {
  const clips = clipsOf(lines);
  const first = (clip) => clips.find((c) => c.clip === clip);
  // `clip:a|b`: the first of these clips inside the step (a beat proved by the clip that shows it).
  if (need.startsWith('clip:')) {
    const names = need.slice(5).split('|'), c = clips.find((x) => names.includes(x.clip));
    return c ? { marks: [[c.clip, c.t]] } : { why: `no ${names.join(' or ')}` };
  }
  switch (need) {
    case 'walk': { const w = first('walk_forward'); return w ? { marks: [['walk start', w.t]] } : { why: 'no walk' }; }
    case 'plantedStop': {
      const w = first('walk_forward');
      const stop = w ? clips.find((c) => c.t > w.t && c.clip !== 'walk_forward') : null;
      return stop ? { marks: [['stop fade', stop.t], ['planted', stop.t + stop.fade]] } : { why: 'no planted stop inside the take' };
    }
    case 'takeoff': { const c = first('stand_to_hover'); return c ? { marks: [['take-off', c.t]] } : { why: 'no take-off' }; }
    case 'airTurn': {
      const turn = lines.find((l) => AIR_TURN.test(l.msg));
      return turn ? { marks: [['air turn', turn.t]] } : { why: 'no air turn' };
    }
    case 'land': { const c = first('hover_to_stand'); return c ? { marks: [['land', c.t]] } : { why: 'no landing' }; }
    case 'wake': { const c = first('sleep_to_lie'); return c ? { marks: [['wake', c.t]] } : { why: 'no wake' }; }
    case 'cruise': {
      const missing = CRUISE_CLIPS.filter((c) => !first(c));
      return missing.length ? { why: `no whole cruise: missing ${missing.join(', ')}` } : { marks: CRUISE_CLIPS.map((c) => [c, first(c).t]) };
    }
    case 'quietLook': return quietLook(lines, all);
    case 'fly': {
      const a = lines.find((l) => /^preview fly /.test(l.msg) && l.level !== 'warn'), h = a ? /height (-?[\d.]+)/.exec(a.msg)?.[1] : null;
      const z = a ? /flies to [^;]*, z (-?[\d.]+)/.exec(a.msg)?.[1] : null;
      if (!a || !h) return { why: 'the directed flight was not taken' };
      // The measured range: the stage's line at the landing, what the flight actually reached.
      const reach = lines.find((l) => l.t >= a.t && /^stage: the directed flight reached /.test(l.msg));
      const marks = [[`fly to height ${Number(h).toFixed(2)}${z ? ` at z ${Number(z).toFixed(2)}` : ''}`, a.t]];
      if (reach) marks.push([reach.msg.replace(/^stage: the directed flight /, ''), reach.t]);
      return { marks };
    }
    case 'look': { const c = first('look_around'); return c ? { marks: [['look around', c.t]] } : { why: 'no look_around' }; }
    case 'rest': {
      const a = lines.find((l) => /^preview pick 'stand_idle': /.test(l.msg) && l.level !== 'warn');
      return a ? { marks: [['back to rest', a.t]] } : { why: 'the rest pick was not answered' };
    }
    case 'hour': {
      const h = lines.find((l) => /^preview hour: /.test(l.msg));
      return h ? { marks: [['lighting hour', h.t]] } : { why: 'the Lighting hour never reached the stage' };
    }
    default: return { why: `unknown need '${need}'` };
  }
}

/**
 * The motion windows of a proof, one per proved action with a take-off and a landing: from the take-off to the
 * end of its landing clip (the next clip change after the landing starts), take seconds. Pure.
 */
export function motionWindows(actions, raw) {
  const clipAt = (t) => raw.find((l) => l.t > t && /^companion \w+ → '/.test(l.msg))?.t;
  return actions.flatMap((a) => {
    const up = a.marks.find((m) => m.label === 'take-off'), down = a.marks.find((m) => m.label === 'land');
    if (a.outcome !== 'proved' || !up || !down) return [];
    const end = clipAt(down.t + 1e-6);
    return end === undefined ? [] : [{ id: a.id, from: up.t, to: end }];
  });
}

/**
 * The record of each action step: proved (every need met inside it) or a gap with the first reason (a refusal first),
 * its entry (the request), its marks and its recovery's end, each as take seconds and a frame at `fps`.
 * `raw`: the take's telemetry [{ t, level, msg }]; the steps as the driver left them.
 */
export function proofActions(proof, steps, raw, fps) {
  const at = (t) => ({ t: Math.round(t * 1000) / 1000, frame: Math.round(t * fps) });
  return proof.story.filter((s) => s.action).map((s) => {
    const st = steps.find((x) => x.id === s.id);
    if (!st) return { id: s.id, outcome: 'gap', gap: `the '${s.id}' step never ran (the take ended first)`, marks: [] };
    const end = st.endedAt ?? Infinity;
    const lines = raw.filter((l) => l.t >= st.sentAt && l.t <= end);
    const marks = [], whys = [];
    for (const need of s.needs ?? proof.needs) {
      const r = find(need, lines, raw);
      if (r.marks) for (const [label, t] of r.marks) marks.push({ label, ...at(t) });
      else whys.push(r.why);
    }
    const base = st.outcome === 'refused' ? `refused: ${st.answer}` : whys.length ? whys.join('; ') + (st.outcome === 'timeout' ? ` (the step timed out)` : st.outcome === 'cut' || !st.outcome ? ' (the take ended first)' : '') : null;
    const engine = base ? engineReason(lines) : null;
    const gap = base && engine ? `${base}; the engine: ${engine}` : base;
    return {
      id: s.id, outcome: gap ? 'gap' : 'proved', ...(gap ? { gap } : {}), entry: at(st.sentAt), marks,
      ...(Number.isFinite(end) ? { settled: at(end), recoveryEnd: at(end + proof.recoveryS) } : {}),
    };
  });
}
