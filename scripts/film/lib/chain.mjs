/**
 * The chain film: the living dragon, ground to air, as ONE
 * take. The air chain first (stand_idle → stand_to_hover → hover → hover_to_fly → fly_forward → fly_to_hover →
 * hover_to_stand → stand_idle), then the ground chain (walk, turns, sit, lie, sleep, startle_up), then a perch and an
 * edge-sit. It is driven through the stage's preview hooks only: the Companion Studio's preview pick (`?preview=1`, a
 * `play` message to the overlay page, played through the state machine, never around it), and for a place, the preview's
 * spot request (contract C7: a `spot` message; the stage goes there and settles, as the director's visits do, which come
 * only every 10-25 minutes). Nothing is staged around the engine: a request the engine refuses, or a step that never
 * settles, is recorded with its reason and the story goes on.
 * Pure: the take (energy-clip.mjs) sends what the driver says and hands it the telemetry.
 */

/** Each step: the pick sent, or a spot request (`spot`: { spot, settle }; with neither, the life: nothing sent), the
 *  clips it should show, the loop it rests on (null: none, it waits for every clip it expects), and how long it may take,
 *  seconds. */
export const CHAIN_STORY = Object.freeze([
  // The air step picks the cruise, so the stage flies a cruise across with the edges whole where one
  // fits (else it says why in a 'companion flight: cruise: …' line and flies as it would): the cruise guard is filmable.
  { id: 'air', pick: 'fly_forward', expect: ['stand_to_hover', 'hover', 'hover_to_fly', 'fly_forward', 'fly_to_hover', 'hover_to_stand'], restOn: 'stand_idle', timeoutS: 75 },
  { id: 'walk', pick: 'walk_forward', expect: ['walk_forward'], restOn: 'stand_idle', timeoutS: 25 },
  { id: 'turn left', pick: 'turn_in_place_left_90', expect: ['turn_in_place_left_90'], restOn: 'stand_idle', timeoutS: 12 },
  { id: 'turn right', pick: 'turn_in_place_right_90', expect: ['turn_in_place_right_90'], restOn: 'stand_idle', timeoutS: 12 },
  { id: 'sit', pick: 'stand_to_sit', expect: ['stand_to_sit', 'sit_idle'], restOn: 'sit_idle', timeoutS: 15 },
  { id: 'lie', pick: 'sit_to_lie', expect: ['sit_to_lie', 'lie_idle'], restOn: 'lie_idle', timeoutS: 15 },
  { id: 'sleep', pick: 'lie_to_sleep', expect: ['lie_to_sleep', 'sleep'], restOn: 'sleep', timeoutS: 15 },
  { id: 'startle', pick: 'startle_up', expect: ['startle_up'], restOn: 'stand_idle', timeoutS: 12 },
  // The base loop is rest: home through the posture chain by the engine's own route (sleep_to_lie, then lie_to_sit and
  // sit_to_stand on D3, each on its loop's seam), and the life given back. The route's clips are recorded as they come.
  { id: 'wake', pick: 'stand_idle', expect: ['sleep_to_lie'], restOn: 'stand_idle', timeoutS: 25 },
  // A place (CH-F6): the lookout on the face-cam's top, perched, then sitting on its edge (from the perch, by the stand).
  { id: 'perch', pick: null, spot: { spot: 'facecam_lookout', settle: 'perch' }, expect: ['stand_to_perch', 'perch'], restOn: 'perch', timeoutS: 40 },
  { id: 'edge-sit', pick: null, spot: { spot: 'facecam_lookout', settle: 'edge_sit' }, expect: ['perch_to_stand', 'stand_to_edge_sit', 'edge_sit'], restOn: 'edge_sit', timeoutS: 40 },
].map((s) => Object.freeze({ ...s, expect: Object.freeze([...s.expect]), ...(s.spot ? { spot: Object.freeze({ ...s.spot }) } : {}) })));

/** Every clip the story should put on film, in story order (the base loop first). */
export function chainClips(story = CHAIN_STORY) {
  return [...new Set(['stand_idle', ...story.flatMap((s) => s.expect)])];
}

const CLIP = /^companion \w+ → '([^']+)'/;
/** A pick's step ends at this many times its timeout, however busy it is. */
const HARD_CAP = 3;
const PICK = /^preview pick '([^']+)': (.*)$/;
/** The stage's answer to a spot request (contract C7): info when taken, warn with the reason when refused. */
const SPOT = /^preview spot '([^']+)': (.*)$/;
/** The Lighting hour acting on the stage (its telemetry line, stage/stageHost.ts setPreviewHour). */
const HOUR = /^preview hour: (.*)$/;
/** A step that sends something (a pick, a spot request or a Lighting hour), as against the life's turn. */
const asks = (s) => !!(s.pick || s.spot || s.hour !== undefined || s.fly);
/** The stage's answer to a directed flight (the bridge's op:'fly'): info when taken, warn with the reason. */
const FLY = /^preview fly (-?[\d.]+), (-?[\d.]+): (.*)$/;

/**
 * The story, one step at a time. `tick(raw, t)` each second of the take, raw: [{ t (take s), level, msg }] (the
 * overlay's telemetry so far). Returns { send: clip } (send this pick now), { spot: { spot, settle } } (send this spot
 * request now), { life: true } (the life's step begins: give it the life), { done: true } (the story is over), or {}
 * (wait). `steps` is the record.
 */
export class ChainDriver {
  constructor(story = CHAIN_STORY, { settleS = 1.5, lifeTimeoutS = null } = {}) {
    this.story = story.map((s) => (!asks(s) && lifeTimeoutS !== null ? { ...s, timeoutS: lifeTimeoutS } : s));
    this.settleS = settleS;
    this.i = -1;
    this.steps = [];
  }

  get current() { return this.steps[this.steps.length - 1] ?? null; }

  /** The longest the story may take: a step that asks at its hard cap, the life's at its own limit. */
  maxSeconds() { return this.story.reduce((a, s) => a + (asks(s) ? HARD_CAP : 1) * s.timeoutS, 0); }

  tick(raw, t) {
    const cur = this.current;
    if (cur && !cur.outcome) {
      const s = this.story[this.i];
      const since = raw.filter((r) => r.t >= cur.sentAt);
      const clips = since.map((r) => ({ t: r.t, clip: CLIP.exec(r.msg)?.[1] })).filter((c) => c.clip);
      cur.clips = clips.map((c) => c.clip);
      const answer = s.pick ? since.map((r) => ({ r, m: PICK.exec(r.msg) })).find(({ m }) => m && m[1] === s.pick)
        : s.spot ? since.map((r) => ({ r, m: SPOT.exec(r.msg) })).find(({ m }) => m && m[1] === s.spot.spot)
          : s.hour !== undefined ? since.map((r) => ({ r, m: HOUR.exec(r.msg) })).find(({ m }) => m)
            : s.fly ? since.map((r) => ({ r, m: FLY.exec(r.msg) })).find(({ m }) => m) : null;
      if (answer) cur.answer = answer.m[s.hour !== undefined ? 1 : s.fly ? 3 : 2];
      const last = clips[clips.length - 1];
      const quiet = last ? t - last.t >= this.settleS : false;
      if (answer && answer.r.level === 'warn') this.end(cur, 'refused', t);
      // An hour, or a pick that is answered rather than played (the rest pick: back home), ends on its answer.
      else if (answer && (s.hour !== undefined || s.answered)) this.end(cur, 'answered', t);
      // A step that ends on its proof (lib/proof.mjs `untilProved`): its driver ends it, else its timeout; never "seen".
      else if (s.untilProved) { if (this.timedOut(s, cur, last, t)) this.end(cur, 'timeout', t); else return {}; }
      else if (s.restOn && quiet && last.clip === s.restOn && cur.clips.some((c) => s.expect.includes(c))) this.end(cur, 'settled', t);
      else if (!s.restOn && s.expect.every((c) => cur.clips.includes(c)) && quiet) this.end(cur, 'seen', t);
      // A step that ends as soon as its clips are seen (a stand given back to Hyper's life, never quiet for long).
      else if (s.seenOnly && s.expect.every((c) => cur.clips.includes(c))) this.end(cur, 'seen', t);
      else if (this.timedOut(s, cur, last, t)) this.end(cur, 'timeout', t);
      else return {};
    }
    this.i++;
    if (this.i >= this.story.length) return { done: true };
    const s = this.story[this.i];
    this.steps.push({ id: s.id, pick: s.pick, ...(s.spot ? { spot: s.spot } : {}), ...(s.hour !== undefined ? { hour: s.hour } : {}), ...(s.fly ? { fly: s.fly } : {}), sentAt: t, clips: [], outcome: null });
    return s.pick ? { send: s.pick } : s.spot ? { spot: s.spot } : s.hour !== undefined ? { hour: s.hour } : s.fly ? { fly: s.fly } : { life: true };
  }

  /**
   * A pick's step times out `timeoutS` after its last clip (an edge waits for its loop's seam, up to a loop's length, so
   * a chain of them is slow but moving), and at three times that however busy it is. The life's step has its plain
   * limit: the life never stops showing clips.
   */
  timedOut(s, cur, last, t) {
    if (!asks(s)) return t - cur.sentAt >= s.timeoutS;
    const progress = last ? Math.max(cur.sentAt, last.t) : cur.sentAt;
    return t - progress >= s.timeoutS || t - cur.sentAt >= HARD_CAP * s.timeoutS;
  }

  end(step, outcome, t) { step.outcome = outcome; step.endedAt = t; }
}

/**
 * Every clip of the story, seen on film or missing with its reason: a pick the engine refused (its answer), a leg the
 * stage crossfades (the stage's own flight line), a step that timed out, or simply not seen in its step.
 */
export function chainCoverage(steps, clips = chainClips(), stageFlight = null, story = CHAIN_STORY) {
  const all = new Set(steps.flatMap((s) => s.clips ?? []));
  const seen = clips.filter((c) => all.has(c));
  const crossfade = typeof stageFlight === 'string' && /crossfades instead/.test(stageFlight) ? stageFlight.replace(/^.*?crossfades: /, '') : null;
  const missing = {};
  for (const c of clips) {
    if (all.has(c)) continue;
    const owner = story.find((s) => s.expect.includes(c));
    const step = owner ? steps.find((s) => s.id === owner.id) : null;
    if (crossfade && (c === 'hover_to_fly' || c === 'fly_to_hover')) missing[c] = `crossfaded on this stage: ${crossfade}`;
    else if (step?.outcome === 'refused') missing[c] = `refused at the '${step.id}' step: ${step.answer}`;
    else if (step?.outcome === 'timeout') missing[c] = `not seen: the '${step.id}' step timed out after ${Math.round((step.endedAt ?? 0) - step.sentAt)} s`;
    else if (!step) missing[c] = owner ? `the '${owner.id}' step never ran (the take ended first)` : 'not in a step';
    else missing[c] = `not seen in the '${step.id}' step`;
  }
  return { seen, missing };
}
