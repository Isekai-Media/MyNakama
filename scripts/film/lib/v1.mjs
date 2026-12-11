/**
 * The V1 state-machine film (the integrated film): the living
 * state machine on the page OBS loads, on the committed bundle, with counts. Three shots, each one take:
 * - idle-startle: Idle asleep on the face-cam top, a follow alert, the startle wake into the event.
 * - interrupts: an event cut in from a walk, from a flight (an air entry lands first) and from Idle.
 * - maneuvers: at the 0.5 size, down to the ground, then Roll and Flip through M1 (`POST /api/avatar/maneuver`).
 * Alerts go through the daemon's own route as the studio's silent test does (contract S1: `speak: false`, the body only).
 * Each step sends one thing (a preview pick or spot, a settings change, an alert, a maneuver) or waits, and ends on what
 * the overlay's own telemetry shows: an event clip (landed), the maneuver's answer and its clip (played), a clip seen,
 * or its timeout. Nothing is staged around the engine: a refusal or a drop is recorded with its reason.
 * Pure: the take (energy-clip.mjs) sends what the driver says and hands it the telemetry.
 */
import { join } from 'node:path';
import { homedir } from 'node:os';

/** The take's own frame rate (the overlay's `fps` cap and the film's CFR): the V1 film is judged at 60. */
export const V1_FPS = 60;
/** A presented frame interval longer than this is a frame under 60 fps (1.5 frames at 60: one missed vsync or more). */
export const UNDER_60_MS = 1000 / 60 * 1.5;

const settle = (id, restOn = 'stand_idle', timeoutS = 30) => ({ id, wait: { clip: restOn, quietS: 2 }, timeoutS });
const ALERT = (id, kind, timeoutS = 45) => ({ id, alert: kind, timeoutS, motion: true });
const MANEUVER = (id, clip, timeoutS = 90) => ({ id, maneuver: clip, timeoutS, motion: true });
const TO_GROUND = { id: 'down to the ground', spot: { spot: 'ground' }, until: { clip: 'hover_to_stand' }, then: { clip: 'stand_idle', quietS: 2 }, timeoutS: 90 };

export const V1_SHOTS = Object.freeze({
  'idle-startle': {
    energy: 'idle', size: 1, recoveryS: 4,
    story: [
      { id: 'asleep on the perch', wait: { seconds: 6 }, timeoutS: 10 },
      ALERT('a follow wakes him (the startle)', 'follow'),
      { id: 'the reaction and after', wait: { seconds: 20 }, timeoutS: 25 },
    ],
  },
  interrupts: {
    energy: 'lively', size: 1, recoveryS: 4,
    story: [
      TO_GROUND,
      { id: 'walk', pick: 'walk_forward', until: { clip: 'walk_forward' }, timeoutS: 25 },
      ALERT('a cheer cuts into the walk', 'cheer'),
      settle('back to the stand'),
      { id: 'fly across', pick: 'fly_forward', until: { clip: 'fly_forward' }, timeoutS: 60 },
      ALERT('a sub in the air (it lands first)', 'sub', 60),
      settle('back to the stand again'),
      { id: 'Idle', settings: { energy: 'idle' }, timeoutS: 5 },
      { id: 'Idle settles', wait: { clip: 'sleep', quietS: 3 }, timeoutS: 150 },
      ALERT('a mention in Idle', 'mention'),
      { id: 'after the mention', wait: { seconds: 12 }, timeoutS: 15 },
    ],
  },
  maneuvers: {
    energy: 'lively', size: 0.5, recoveryS: 4,
    story: [
      TO_GROUND,
      MANEUVER('Roll (M1)', 'fly_roll'),
      settle('down after the roll', 'stand_idle', 60),
      MANEUVER('Flip (M1)', 'fly_flip'),
      settle('down after the flip', 'stand_idle', 60),
    ],
  },
});

export const defaultV1Dir = () => join(homedir(), 'Videos', 'Nakama', 'v1');
export function v1Paths(dir, shot, round) {
  const base = join(dir, `v1-${shot}-r${round}`);
  return { video: `${base}.mp4`, timeline: `${base}.timeline.json` };
}

const CLIP = /^companion (\w+) → '([^']+)'/;
const MANEUVER_ANSWER = /^stage: maneuver '([^']+)' (admitted|refused \(([^)]+)\))/;
const EVENT_CLIP = /^(event_|react_)/;
const clipsOf = (lines) => lines.map((l) => ({ t: l.t, m: CLIP.exec(l.msg) })).filter((c) => c.m).map((c) => ({ t: c.t, reason: c.m[1], clip: c.m[2] }));

/** The step's request, as the take sends it. */
function request(s) {
  if (s.pick) return { pick: s.pick };
  if (s.spot) return { spot: s.spot };
  if (s.settings) return { settings: s.settings };
  if (s.alert) return { alert: s.alert };
  if (s.maneuver) return { maneuver: s.maneuver };
  return {};
}

/**
 * The shot, one step at a time. `tick(lines, t)` each second of the take, lines: [{ t (take s), level, msg }] (the
 * overlay's telemetry so far). Returns the request to send now (`pick`, `spot`, `settings`, `alert` or `maneuver`), or
 * { done: true } once the story and its recovery are over, or {} (wait). `steps` is the record.
 */
export class V1Driver {
  constructor(shot) {
    this.shot = shot;
    this.i = -1;
    this.steps = [];
    this.recoverFrom = null;
  }

  get current() { return this.steps[this.steps.length - 1] ?? null; }
  maxSeconds() { return this.shot.story.reduce((a, s) => a + s.timeoutS, 0) + this.shot.recoveryS; }

  tick(lines, t) {
    if (this.recoverFrom !== null) return t - this.recoverFrom >= this.shot.recoveryS ? { done: true } : {};
    const cur = this.current;
    if (cur && !cur.outcome) {
      const s = this.shot.story[this.i];
      const since = lines.filter((l) => l.t >= cur.sentAt);
      const clips = clipsOf(since);
      cur.clips = clips.map((c) => c.clip);
      const ended = this.judge(s, cur, since, clips, t);
      if (!ended) {
        if (t - cur.sentAt >= s.timeoutS) this.end(cur, s.alert ? 'dropped' : s.maneuver && cur.answer === 'admitted' ? 'admitted, not played' : 'timeout', t);
        else return {};
      }
    }
    this.i++;
    if (this.i >= this.shot.story.length) { this.recoverFrom = t; return {}; }
    const s = this.shot.story[this.i];
    const prior = clipsOf(lines.filter((l) => l.t < t));
    this.steps.push({ id: s.id, ...request(s), sentAt: t, before: prior[prior.length - 1]?.clip ?? null, clips: [], outcome: null, motion: !!s.motion });
    return request(s);
  }

  /** Whether the step is over now (and its outcome recorded). */
  judge(s, cur, since, clips, t) {
    const lastClip = clips[clips.length - 1];
    const quietFor = (q) => (lastClip ? t - lastClip.t >= q : t - cur.sentAt >= q);
    if (s.alert) {
      const ev = clips.find((c) => EVENT_CLIP.test(c.clip));
      if (!ev) return false;
      const startle = clips.find((c) => c.clip === 'startle_up' && c.t <= ev.t);
      cur.landed = { clip: ev.clip, reason: ev.reason, after: Math.round((ev.t - cur.sentAt) * 1000) / 1000, ...(startle ? { startle: true } : {}) };
      this.end(cur, 'landed', t);
      return true;
    }
    if (s.maneuver) {
      const a = since.map((l) => MANEUVER_ANSWER.exec(l.msg)).find((m) => m && m[1] === s.maneuver);
      if (a && !cur.answer) cur.answer = a[2] === 'admitted' ? 'admitted' : a[3];
      if (cur.answer && cur.answer !== 'admitted') { this.end(cur, `refused (${cur.answer})`, t); return true; }
      if (cur.answer === 'admitted' && clips.some((c) => c.clip === s.maneuver) && lastClip?.clip !== s.maneuver) { this.end(cur, 'played', t); return true; }
      return false;
    }
    if (s.settings) { this.end(cur, 'sent', t); return true; }
    if (s.until) {
      const hit = clips.find((c) => c.clip === s.until.clip);
      if (!hit) return false;
      if (!s.then) { this.end(cur, 'seen', t); return true; }
      if (lastClip?.clip === s.then.clip && quietFor(s.then.quietS)) { this.end(cur, 'settled', t); return true; }
      return false;
    }
    if (s.wait?.seconds !== undefined) { if (t - cur.sentAt >= s.wait.seconds) { this.end(cur, 'waited', t); return true; } return false; }
    if (s.wait?.clip) {
      // The clip in force: the last change since the step began, or (none since) the one before it.
      if (lastClip?.clip === s.wait.clip && quietFor(s.wait.quietS)) { this.end(cur, 'settled', t); return true; }
      if (!lastClip && cur.before === s.wait.clip && quietFor(s.wait.quietS)) { this.end(cur, 'settled', t); return true; }
      return false;
    }
    return false;
  }

  end(step, outcome, t) { step.outcome = outcome; step.endedAt = t; }
}

/**
 * The shot's counts: interrupts landed of fired (and how many woke with the startle), maneuvers admitted and played of
 * asked, and the frames under 60 fps inside the motion steps (each step from its request to its end; a presented
 * interval over UNDER_60_MS is one). `frameTimes`: the presented frames' take seconds.
 */
export function v1Counts(steps, frameTimes) {
  const alerts = steps.filter((s) => s.alert), moves = steps.filter((s) => s.maneuver);
  const windows = steps.filter((s) => s.motion && s.endedAt !== undefined).map((s) => ({ id: s.id, from: s.sentAt, to: s.endedAt }));
  let intervals = 0, under = 0, worstMs = 0;
  for (const w of windows) {
    const inside = frameTimes.filter((f) => f >= w.from && f <= w.to);
    for (let i = 1; i < inside.length; i++) {
      const ms = (inside[i] - inside[i - 1]) * 1000;
      intervals++;
      if (ms > UNDER_60_MS) under++;
      if (ms > worstMs) worstMs = ms;
    }
  }
  return {
    interrupts: { fired: alerts.length, landed: alerts.filter((s) => s.outcome === 'landed').length, startled: alerts.filter((s) => s.landed?.startle).length },
    maneuvers: { asked: moves.length, ok: moves.filter((s) => s.answer === 'admitted').length, played: moves.filter((s) => s.outcome === 'played').length, refused: moves.filter((s) => s.answer && s.answer !== 'admitted').map((s) => `${s.maneuver}: ${s.answer}`) },
    frames: { windows: windows.length, intervals, under60: under, worstMs: Math.round(worstMs * 10) / 10, rule: `a presented interval over ${UNDER_60_MS.toFixed(1)} ms inside a motion step` },
  };
}
