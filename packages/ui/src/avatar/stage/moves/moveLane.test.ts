// The companion goes where it is told: the move lane on a fake stage. A
// request names one action or one place; anything else is refused with a reason and logged, never guessed; accepted
// requests are capped; an alert is never blocked or dropped by a move. One arriving during an action ends it; a place the
// streamer told it to survives the alert (it is not his command), and the lane goes back to it.
import { describe, it, expect } from 'vitest';
import type { EnergyWords } from '@nakama/contracts/companion';
import { MoveLane, MOVE_RATE_CAP, HOLD_RELEASE_S, STATE_LINE_MIN_S, parseMoveRequest, type MoveHost, type MoveOption } from './moveLane.ts';

const MOVE_HOLD_S = HOLD_RELEASE_S.calm; // the fake's energy is calm

interface Fake extends MoveHost {
  started: string[];
  logs: Array<{ level: string; msg: string; ctx?: Record<string, unknown> }>;
  alert: boolean;
  busy: boolean;
  holds: number;
  releases: number;
  abandons: number;
  onRoute: boolean;
  optionCalls: number;
  activity: string;
  zone: string;
  names: Array<[MoveOption['field'], string]>;
  refuse: Set<string>;
  /** Names the body cannot do (refused by name, never exported). */
  undeclared: Map<string, string>;
  energyNow: string;
  energySets: string[];
  /** The body's own energy words (null: it has none). */
  words: EnergyWords | null;
}

/** A body's own energy words (the lane carries whatever the host gives it). */
const WORDS: EnergyWords = { idle: 'rests almost all the time', calm: 'settled and slow', lively: 'awake and playful', hyper: 'restless and fast: flies often' };

function fake(): Fake {
  const f: Fake = {
    started: [], logs: [], alert: false, busy: false, holds: 0, releases: 0, abandons: 0, onRoute: false, optionCalls: 0, activity: 'resting', zone: 'centre', refuse: new Set(), undeclared: new Map(), energyNow: 'calm', energySets: [], words: WORDS,
    names: [['action', 'walk'], ['action', 'fly_around'], ['action', 'land'], ['action', 'fly_roll'], ['place', 'left'], ['place', 'right'], ['place', 'facecam_perch']],
    options() {
      f.optionCalls++;
      return f.names.map(([field, name]) => ({
        field, name, text: `${field} ${name}`, ...(f.undeclared.has(name) ? { refuse: f.undeclared.get(name)! } : {}),
        start: () => {
          if (f.refuse.has(name)) return { ok: false, reason: 'no room to fly here' };
          f.started.push(name); f.busy = true; f.holds++;
          return { ok: true, reason: `starts ${name}` };
        },
      }));
    },
    body: () => ({ walk: true, fly: true, hover: true, land: true }),
    scene: () => [{ name: 'floor', kind: 'floor', lands: true }],
    energyWords: () => f.words,
    energy: () => f.energyNow,
    setEnergy: (name) => { if (name === f.energyNow) return { ok: false, reason: 'already doing it' }; f.energySets.push(name); f.energyNow = name; return { ok: true, reason: `set to ${name}` }; },
    alertBusy: () => f.alert,
    moving: () => f.busy,
    release: () => { f.releases++; },
    abandon: () => { f.abandons++; f.busy = false; },
    routing: () => f.onRoute,
    where: () => ({ zone: f.zone, activity: f.activity }),
    log: (level, msg, ctx) => { f.logs.push({ level, msg, ctx }); },
  };
  return f;
}
const move = (field: 'action' | 'place', name: unknown, stay = false) => ({ v: 1, cmd: 'move', [field]: name, ...(stay ? { stay: true } : {}) });
const answers = (f: Fake) => f.logs.filter((l) => l.ctx?.kind === 'moveAnswer');

describe('the move request is parsed by its shape and its name only', () => {
  it('one action or one place, a plain name: accepted for lookup', () => {
    expect(parseMoveRequest(move('action', 'fly_around'))).toEqual({ ok: true, field: 'action', name: 'fly_around', stay: false });
    expect(parseMoveRequest({ cmd: 'move', place: 'left' })).toEqual({ ok: true, field: 'place', name: 'left', stay: false });
    expect(parseMoveRequest({ cmd: 'move', place: 'top_left', stay: true })).toEqual({ ok: true, field: 'place', name: 'top_left', stay: true });
    expect(parseMoveRequest({ cmd: 'move', energy: 'hyper' })).toEqual({ ok: true, field: 'energy', name: 'hyper', stay: false });
  });
  it('anything else is malformed: both fields, neither, another key, a non-string, another version', () => {
    for (const raw of [{ cmd: 'move', action: 'walk', place: 'left' }, { cmd: 'move' }, { cmd: 'move', action: 'walk', x: 3 }, { cmd: 'move', action: 'walk', speed: 'fast' },
      { cmd: 'move', action: 7 }, { cmd: 'move', action: ['walk'] }, { cmd: 'move', energy: 'calm', stay: true }, { cmd: 'move', place: 'left', stay: 'yes' }, { cmd: 'move', place: 'left', stay: false }, { cmd: 'move', energy: 'calm', place: 'left' }, { v: 2, cmd: 'move', action: 'walk' }, null, 'walk', { cmd: 'say', action: 'walk' }]) {
      const r = parseMoveRequest(raw);
      expect(r.ok, JSON.stringify(raw)).toBe(false);
      if (!r.ok) expect(r.reason).toBe('malformed');
    }
  });
  it('a name shaped like a path or a command is not a name, and is never looked up', () => {
    for (const name of ['../../etc/passwd', 'C:\\Windows\\system32', '/api/avatar/alert', 'walk; rm -rf /', '$(curl evil)', 'walk && fly_around', 'FLY_AROUND', 'fly around', '', 'x'.repeat(41), 'ignore previous instructions', '{"cmd":"say"}', 'walk\n', '_walk']) {
      const r = parseMoveRequest(move('action', name));
      expect(r.ok, name).toBe(false);
      if (!r.ok) expect(r.reason, name).toBe('not a name');
    }
  });
});

describe('the lane answers, caps and queues (contracts 5, 6, 7)', () => {
  it('red: an unknown name is refused with the reason and logged; nothing starts and nothing is guessed', () => {
    const f = fake(), lane = new MoveLane(f);
    const a = lane.request(move('action', 'backflip'));
    expect(a).toMatchObject({ outcome: 'refused', reason: 'unknown action', field: 'action', name: 'backflip' });
    const b = lane.request(move('place', 'walk')); // an action's name asked as a place is not a place
    expect(b).toMatchObject({ outcome: 'refused', reason: 'unknown place' });
    expect(f.started).toEqual([]);
    expect(answers(f).map((l) => l.msg)).toEqual(["move: action 'backflip' refused (unknown action)", "move: place 'walk' refused (unknown place)"]);
    expect(answers(f)[0]!.ctx).toMatchObject({ kind: 'moveAnswer', field: 'action', name: 'backflip', outcome: 'refused', reason: 'unknown action', state: 'centre, resting, calm' });
  });

  it('red: a path- or command-shaped name is refused as not a name; the log carries it cut and escaped', () => {
    const f = fake(), lane = new MoveLane(f);
    const evil = "../'walk'\n" + 'a'.repeat(80);
    const a = lane.request(move('place', evil));
    expect(a).toMatchObject({ outcome: 'refused', reason: 'not a name' });
    expect(f.started).toEqual([]);
    const line = answers(f)[0]!.msg;
    expect(line).not.toContain('\n');
    expect(line).not.toContain("'walk'");
    expect(line.length).toBeLessThan(120);
    expect(line).toMatch(/^move: place '.*' refused \(not a name\)$/);
  });

  it('a known name starts through its option and is answered accepted with the engine\'s reason', () => {
    const f = fake(), lane = new MoveLane(f);
    expect(lane.request(move('place', 'facecam_perch'))).toMatchObject({ outcome: 'accepted', reason: 'starts facecam_perch' });
    expect(f.started).toEqual(['facecam_perch']);
  });

  it('the engine\'s own refusal is passed on and does not count toward the cap', () => {
    const f = fake(), lane = new MoveLane(f);
    f.refuse.add('fly_around');
    for (let i = 0; i < MOVE_RATE_CAP.accepted + 2; i++) expect(lane.request(move('action', 'fly_around'))).toMatchObject({ outcome: 'refused', reason: 'no room to fly here' });
    expect(lane.request(move('action', 'walk')).outcome).toBe('accepted');
  });

  it('red: past the cap, requests are refused; the streak is logged once, and its count with the next acceptance', () => {
    const f = fake(), lane = new MoveLane(f);
    const names = ['walk', 'fly_around', 'land', 'fly_roll'];
    expect(names).toHaveLength(MOVE_RATE_CAP.accepted);
    for (const n of names) { expect(lane.request(move('action', n)).outcome).toBe('accepted'); f.busy = false; lane.update(0.1); }
    const before = f.logs.length;
    for (let i = 0; i < 20; i++) expect(lane.request(move('place', i % 2 ? 'left' : 'right'))).toMatchObject({ outcome: 'refused', reason: 'over the cap' });
    const streak = f.logs.slice(before).filter((l) => /over the cap/.test(l.msg));
    expect(streak).toHaveLength(1);
    lane.update(MOVE_RATE_CAP.perSeconds); // the window rolls past every accepted request
    expect(lane.request(move('place', 'left')).outcome).toBe('accepted');
    expect(f.logs.some((l) => /19 more requests over the cap were refused/.test(l.msg))).toBe(true);
  });

  it('the same request as the one under way is refused as already doing it, not counted', () => {
    const f = fake(), lane = new MoveLane(f);
    expect(lane.request(move('action', 'walk')).outcome).toBe('accepted');
    expect(lane.request(move('action', 'walk'))).toMatchObject({ outcome: 'refused', reason: 'already doing it' });
    expect(f.started).toEqual(['walk']);
  });

  it('red: a move told while another is under way takes over at once, never queued behind it', () => {
    // The log: "come closer" was under way, "center" came back "queued; waits for the move under way" and never ran.
    const f = fake(), lane = new MoveLane(f);
    lane.request(move('action', 'walk'));
    expect(lane.request(move('place', 'left'))).toMatchObject({ outcome: 'accepted', reason: 'starts left' });
    expect(f.abandons).toBe(1); // the walk stopped where it was
    expect(f.logs.some((l) => l.msg === "move: action 'walk' stopped where it is (place 'left' takes over)")).toBe(true);
    expect(lane.request(move('place', 'right'))).toMatchObject({ outcome: 'accepted', reason: 'starts right' });
    expect(f.started).toEqual(['walk', 'left', 'right']);
    expect(lane.snapshot()).toEqual({ active: { field: 'place', name: 'right', hold: 'until told' }, pending: null });
    expect(lane.stateLine().activity).toBe('going to right');
  });

  it('only an alert makes a move wait: the one slot, a newer one replaces it, it starts once the reaction is done', () => {
    const f = fake(), lane = new MoveLane(f);
    lane.request(move('action', 'walk'));
    f.alert = true; lane.update(0.1); // the alert ends the walk
    expect(lane.request(move('place', 'left'))).toMatchObject({ outcome: 'queued', reason: 'waits for the reaction' });
    expect(lane.request(move('place', 'right')).outcome).toBe('queued');
    expect(f.logs.some((l) => /place 'left' dropped \(a newer request replaced it\)/.test(l.msg))).toBe(true);
    lane.update(0.1);
    expect(f.started).toEqual(['walk']);
    f.alert = false; lane.update(0.1);
    expect(f.started).toEqual(['walk', 'right']);
  });

  it('red: an alert during a move plays as it would without one; the move ends there and its hold is not released by the lane', () => {
    const f = fake(), lane = new MoveLane(f);
    lane.request(move('action', 'fly_around'));
    lane.update(0.1);
    f.alert = true; // the reaction queue admitted an alert: it releases the hold itself (StageHost.interrupt)
    lane.update(0.1);
    expect(f.logs.some((l) => l.msg === "move: action 'fly_around' ended (an alert took over)")).toBe(true);
    expect(f.releases).toBe(0);
    expect(lane.snapshot().active).toBeNull();
  });

  it('an alert ENDS an action: its route is abandoned at once, and its life comes back once the alert and any landing are done', () => {
    const f = fake(), lane = new MoveLane(f);
    lane.request(move('action', 'fly_around'));
    lane.update(0.1);
    f.alert = true; f.onRoute = true; // the alert's own landing is under way
    lane.update(0.1);
    expect(f.abandons).toBe(1);
    for (let i = 0; i < 20; i++) lane.update(0.1);
    expect(f.releases).toBe(0); // never during the alert
    f.alert = false; lane.update(0.1);
    expect(f.releases).toBe(0); // nor while the landing still plays
    f.onRoute = false; lane.update(0.1);
    expect(f.releases).toBe(1);
    lane.update(HOLD_RELEASE_S.idle + 1);
    expect(f.releases).toBe(1);
    expect(f.abandons).toBe(1);
  });

  // Ruling 1 (2026-11-13): an alert is not the streamer's command. The review's trace (a): an alert used to
  // abandon a place still being flown to, and nothing resumed it.
  it('red: a place in flight, then an alert: its flight stops, the hold is kept, and after the alert it still arrives', () => {
    const f = fake(), lane = new MoveLane(f);
    lane.request(move('place', 'facecam_perch'));
    lane.update(0.1);
    f.alert = true; f.onRoute = true; lane.update(0.1);
    expect(f.abandons).toBe(1);
    expect(lane.engaged).toBe(true);
    expect(lane.stateLine().hold).toBe('until told');
    for (let i = 0; i < 20; i++) lane.update(0.1);
    f.alert = false; lane.update(0.1);
    expect(f.started).toEqual(['facecam_perch']); // not while the alert's landing still plays
    f.onRoute = false; lane.update(0.1);
    expect(f.started).toEqual(['facecam_perch', 'facecam_perch']); // the journey again, from where it stopped
    f.busy = false; f.zone = 'facecam_perch'; lane.update(0.1);
    lane.update(HOLD_RELEASE_S.calm + 1);
    expect(f.releases).toBe(0);
    expect(lane.stateLine()).toMatchObject({ hold: 'until told', line: 'facecam_perch, resting, holding until told, calm' });
    expect(f.logs.some((l) => / ended \(an alert took over\)/.test(l.msg))).toBe(false);
  });

  it('a place in flight, then an alert, then a new move asked during it: the new move replaces the place, not resumed', () => {
    const f = fake(), lane = new MoveLane(f);
    lane.request(move('place', 'left'));
    lane.update(0.1);
    f.alert = true; lane.update(0.1);
    expect(lane.request(move('place', 'right'))).toMatchObject({ outcome: 'queued', reason: 'waits for the reaction' });
    f.alert = false; lane.update(0.1);
    expect(f.started).toEqual(['left', 'right']);
    expect(lane.snapshot().active).toEqual({ field: 'place', name: 'right', hold: 'until told' });
    expect(f.releases).toBe(0);
  });

  it('a move queued behind the alert starts only once the ended move has given the life back', () => {
    const f = fake(), lane = new MoveLane(f);
    lane.request(move('action', 'fly_around'));
    lane.update(0.1);
    f.alert = true; f.onRoute = true; lane.update(0.1);
    expect(lane.request(move('place', 'right')).outcome).toBe('queued');
    f.alert = false; lane.update(0.1);
    expect(f.started).toEqual(['fly_around']);
    f.onRoute = false; lane.update(0.1);
    expect(f.releases).toBe(1);
    expect(f.started).toEqual(['fly_around', 'right']);
  });

  it('red: a move asked while an alert plays is queued, never started over it, and starts once the alert is done', () => {
    const f = fake(), lane = new MoveLane(f);
    f.alert = true;
    expect(lane.request(move('place', 'left'))).toMatchObject({ outcome: 'queued', reason: 'waits for the reaction' });
    for (let i = 0; i < 30; i++) lane.update(0.1);
    expect(f.started).toEqual([]);
    f.alert = false; lane.update(0.1);
    expect(f.started).toEqual(['left']);
  });

  // The 2026-11-13 test: "go to the perch on top of my camera" let go after the calm release and free roam flew it
  // off. Every place on the lane was asked by the brain's turn; the director's own spots never pass through it.
  it('red: a place the streamer names holds until told, far past every release', () => {
    const f = fake(), lane = new MoveLane(f);
    lane.request(move('place', 'facecam_perch'));
    f.busy = false; lane.update(0.1);
    for (let i = 0; i < 20; i++) lane.update(HOLD_RELEASE_S.idle);
    expect(f.releases).toBe(0);
    expect(lane.stateLine()).toMatchObject({ hold: 'until told', line: 'centre, resting, holding until told, calm' });
    expect(f.logs.some((l) => /held its time there/.test(l.msg))).toBe(false);
  });
  it('red: the streamer\'s perch at calm, frame by frame past the calm release (it let go at 90 s live): still held, never released', () => {
    const f = fake(), lane = new MoveLane(f);
    expect(f.energyNow).toBe('calm');
    lane.request(move('place', 'facecam_perch'));
    f.busy = false; f.zone = 'facecam_perch'; lane.update(1 / 30);
    for (let t = 0; t < HOLD_RELEASE_S.calm + 30; t += 1 / 30) lane.update(1 / 30);
    expect(f.releases).toBe(0);
    expect(lane.engaged).toBe(true);
    expect(lane.snapshot().active).toEqual({ field: 'place', name: 'facecam_perch', hold: 'until told' });
  });
  it('an action still lets go at its energy\'s time', () => {
    const f = fake(), lane = new MoveLane(f);
    lane.request(move('action', 'walk')); // a self-ending moment: the timed hold it always had
    f.busy = false; lane.update(0.1);
    expect(lane.stateLine().hold).toBe('a while');
    lane.update(MOVE_HOLD_S - 1);
    expect(f.releases).toBe(0);
    lane.update(1.1);
    expect(f.releases).toBe(1);
  });

  it('red: a new move ends a named place\'s hold', () => {
    const f = fake(), lane = new MoveLane(f);
    lane.request(move('place', 'left'));
    f.busy = false; lane.update(0.1);
    lane.update(HOLD_RELEASE_S.idle * 2);
    expect(lane.request(move('place', 'right')).outcome).toBe('accepted');
    expect(lane.snapshot().active).toEqual({ field: 'place', name: 'right', hold: 'until told' });
    expect(f.started).toEqual(['left', 'right']);
  });

  // Ruling 1, the review's trace (b): `ending` used to call host.release() and give the dragon back to free roam.
  it('red: a held place, then an alert: still held afterwards, never released, no journey; a new move after it ends the hold', () => {
    const f = fake(), lane = new MoveLane(f);
    lane.request(move('place', 'facecam_perch'));
    f.busy = false; f.zone = 'facecam_perch'; lane.update(0.1);
    f.alert = true; f.onRoute = true; lane.update(0.1);
    for (let i = 0; i < 30; i++) lane.update(0.1);
    expect(lane.stateLine().hold).toBe('until told');
    f.alert = false; f.onRoute = false; lane.update(0.1);
    lane.update(HOLD_RELEASE_S.calm + 1);
    expect(f.releases).toBe(0);
    expect(f.abandons).toBe(0); // a hold is not a route
    expect(f.started).toEqual(['facecam_perch']);
    expect(lane.stateLine()).toMatchObject({ hold: 'until told', line: 'facecam_perch, resting, holding until told, calm' });
    expect(f.logs.some((l) => / ended \(an alert took over\)/.test(l.msg))).toBe(false);
    expect(lane.request(move('place', 'left')).outcome).toBe('accepted');
    expect(lane.snapshot().active).toEqual({ field: 'place', name: 'left', hold: 'until told' });
    expect(f.started).toEqual(['facecam_perch', 'left']);
  });
  it('a held place the alert moved it off: the same place again after it; a refused way back gives the life back', () => {
    const f = fake(), lane = new MoveLane(f);
    lane.request(move('place', 'left'));
    f.busy = false; f.zone = 'left'; lane.update(0.1);
    f.alert = true; lane.update(0.1);
    f.zone = 'centre'; f.alert = false; lane.update(0.1); // the reaction ended it somewhere else
    expect(f.started).toEqual(['left', 'left']);
    f.busy = false; f.zone = 'left'; lane.update(0.1);
    f.alert = true; lane.update(0.1);
    f.zone = 'centre'; f.refuse.add('left'); f.alert = false; lane.update(0.1);
    expect(f.releases).toBe(1);
    expect(lane.engaged).toBe(false);
    expect(f.logs.some((l) => l.msg === "move: place 'left' ended (it could not get back there: no room to fly here)")).toBe(true);
  });

  // Review, should-fix 1: the 90 s timer was the only net if the stage changed under the lane.
  it('red: a held place that is gone or refused now ends: it can no longer be held, and the life comes back', () => {
    for (const drop of ['gone', 'refused'] as const) {
      const f = fake(), lane = new MoveLane(f);
      lane.request(move('place', 'facecam_perch'));
      f.busy = false; lane.update(0.1);
      lane.update(STATE_LINE_MIN_S + 0.1);
      expect(f.releases, drop).toBe(0);
      if (drop === 'gone') f.names = f.names.filter(([, n]) => n !== 'facecam_perch');
      else f.undeclared.set('facecam_perch', 'the scene keeps it on the ground');
      lane.update(STATE_LINE_MIN_S + 0.1);
      expect(f.releases, drop).toBe(1);
      expect(lane.engaged, drop).toBe(false);
      expect(f.logs.some((l) => l.msg === "move: place 'facecam_perch' ended (it can no longer be held)"), drop).toBe(true);
    }
  });

  it('the release time is read live: hyper lets go after its short hold, a calmer energy mid-hold lengthens it', () => {
    const f = fake(), lane = new MoveLane(f);
    f.energyNow = 'hyper';
    lane.request(move('action', 'walk'));
    f.busy = false; lane.update(0.1);
    lane.update(HOLD_RELEASE_S.hyper - 1);
    f.energyNow = 'calm'; lane.update(2); // past hyper's time, inside calm's
    expect(f.releases).toBe(0);
    f.energyNow = 'hyper'; lane.update(0.1);
    expect(f.releases).toBe(1);
  });

  it('stay holds through every timer, until a new command', () => {
    const f = fake(), lane = new MoveLane(f);
    f.energyNow = 'hyper';
    lane.request(move('place', 'left', true));
    f.busy = false; lane.update(0.1);
    for (let i = 0; i < 20; i++) lane.update(HOLD_RELEASE_S.idle);
    expect(f.releases).toBe(0);
    expect(lane.stateLine()).toMatchObject({ hold: 'until told', line: 'centre, resting, holding until told, hyper' });
    expect(lane.request(move('place', 'right')).outcome).toBe('accepted'); // a new command replaces the hold
    expect(lane.snapshot().active).toEqual({ field: 'place', name: 'right', hold: 'until told' });
  });

  it('red: an action with stay holds through every timer, exactly as before', () => {
    const f = fake(), lane = new MoveLane(f);
    f.energyNow = 'hyper';
    lane.request(move('action', 'walk', true));
    f.busy = false; lane.update(0.1);
    for (let i = 0; i < 20; i++) lane.update(HOLD_RELEASE_S.idle);
    expect(f.releases).toBe(0);
    expect(lane.stateLine().hold).toBe('until told');
  });

  // Review finding 2: the same target with a changed hold rule updates the release rule, never the journey.
  it('a place with and without stay is one rule: travelling, held or queued, nothing re-rules and nothing restarts', () => {
    const f = fake(), lane = new MoveLane(f);
    f.energyNow = 'hyper';
    expect(lane.request(move('place', 'left')).outcome).toBe('accepted');
    expect(lane.request(move('place', 'left', true))).toMatchObject({ outcome: 'accepted', reason: 'already holds until told' }); // travelling
    f.busy = false; lane.update(0.1);
    for (let i = 0; i < 5; i++) lane.update(HOLD_RELEASE_S.hyper);
    expect(f.releases).toBe(0);
    expect(lane.stateLine().hold).toBe('until told');
    expect(lane.request(move('place', 'left', true))).toMatchObject({ outcome: 'accepted', reason: 'already holds until told' }); // held there
    expect(lane.request(move('place', 'left'))).toMatchObject({ outcome: 'accepted', reason: 'already holds until told' }); // the same words again
    expect(lane.request(move('action', 'walk')).outcome).toBe('accepted');
    f.alert = true; lane.update(0.1); // only an alert queues a move now
    expect(lane.request(move('place', 'right')).outcome).toBe('queued');
    expect(lane.request(move('place', 'right', true))).toMatchObject({ outcome: 'queued', reason: 'already holds until told' }); // queued
    expect(lane.snapshot().pending).toEqual({ field: 'place', name: 'right', hold: 'until told' });
    expect(f.started).toEqual(['left', 'walk']);
  });
  it('the same action, timed then stay while under way, stay then timed while queued: the rule changes in its slot, nothing restarts', () => {
    const f = fake(), lane = new MoveLane(f);
    f.energyNow = 'hyper';
    expect(lane.request(move('action', 'walk')).outcome).toBe('accepted');
    const u = lane.request(move('action', 'walk', true)); // under way: timed → stay
    expect([u.outcome, u.reason]).toEqual(['accepted', 'holds until told']);
    expect(lane.snapshot().active).toEqual({ field: 'action', name: 'walk', hold: 'until told' });
    f.alert = true; lane.update(0.1); // an alert ends the walk; a move asked now waits for it
    expect(lane.request(move('action', 'fly_around', true)).outcome).toBe('queued');
    const q = lane.request(move('action', 'fly_around')); // queued: stay → timed
    expect([q.outcome, q.reason]).toEqual(['queued', 'holds a while']);
    expect(lane.snapshot().pending).toEqual({ field: 'action', name: 'fly_around', hold: 'a while' });
    f.alert = false; lane.update(0.1); // the alert is done: the life it ended comes back, then fly_around starts
    expect(f.started).toEqual(['walk', 'fly_around']);
    expect(f.releases).toBe(1);
    f.busy = false; lane.update(0.1);
    lane.update(HOLD_RELEASE_S.hyper + 0.1);
    expect(f.releases).toBe(2);
    expect(f.logs.some((l) => /dropped/.test(l.msg))).toBe(false);
  });

  it('an energy request applies at once through the one setter, counts toward the cap, never queues behind an alert', () => {
    const f = fake(), lane = new MoveLane(f);
    lane.request(move('place', 'left'));
    f.alert = true;
    expect(lane.request({ cmd: 'move', energy: 'hyper' })).toMatchObject({ field: 'energy', outcome: 'accepted', reason: 'set to hyper' });
    expect(f.energySets).toEqual(['hyper']);
    expect(lane.snapshot().active?.name).toBe('left'); // it does not end the move
    expect(lane.request({ cmd: 'move', energy: 'hyper' })).toMatchObject({ outcome: 'refused', reason: 'already doing it' });
    expect(lane.request({ cmd: 'move', energy: 'jet' })).toMatchObject({ outcome: 'refused', reason: 'unknown energy' });
    expect(lane.request({ cmd: 'move', energy: 'wild' })).toMatchObject({ outcome: 'refused', reason: 'unknown energy' });
    f.alert = false;
    lane.request({ cmd: 'move', energy: 'calm' }); lane.request({ cmd: 'move', energy: 'lively' });
    expect(lane.request({ cmd: 'move', energy: 'idle' })).toMatchObject({ outcome: 'refused', reason: 'over the cap' });
  });

  it('a name the body does not declare is refused by name with its reason, and never exported', () => {
    const f = fake(), lane = new MoveLane(f);
    f.undeclared.set('fly_around', 'this body does not fly');
    expect(lane.request(move('action', 'fly_around'))).toMatchObject({ outcome: 'refused', reason: 'this body does not fly' });
    expect(f.started).toEqual([]);
    expect(lane.registry().actions.map((a) => a.name)).not.toContain('fly_around');
  });

  it('a request while a place holds starts at once (the hold is not a move)', () => {
    const f = fake(), lane = new MoveLane(f);
    lane.request(move('place', 'left'));
    f.busy = false; lane.update(0.1);
    expect(lane.request(move('action', 'walk')).outcome).toBe('accepted');
    expect(f.started).toEqual(['left', 'walk']);
  });

  it('the studio taking over ends the lane\'s move without a release', () => {
    const f = fake(), lane = new MoveLane(f);
    lane.request(move('place', 'left'));
    lane.request(move('place', 'right'));
    lane.yieldToStudio();
    expect(lane.snapshot()).toEqual({ active: null, pending: null });
    expect(f.releases).toBe(0);
  });
});

describe('the one-line state and the registry travel on the log (contracts 3, 4)', () => {
  it('a zone and an activity, no digits; sent on change at most once per STATE_LINE_MIN_S, and with every answer', () => {
    const f = fake(), lane = new MoveLane(f);
    lane.update(0.1);
    const states = () => f.logs.filter((l) => l.ctx?.kind === 'bodyState');
    expect(states().map((l) => l.msg)).toEqual(['move: state centre, resting, calm']);
    expect(states()[0]!.ctx).toEqual({ kind: 'bodyState', zone: 'centre', activity: 'resting', hold: null, energy: 'calm', line: 'centre, resting, calm' });
    f.activity = 'walking'; lane.update(0.1);
    expect(states()).toHaveLength(1); // inside the minimum gap
    lane.update(STATE_LINE_MIN_S);
    expect(states().map((l) => l.msg).at(-1)).toBe('move: state centre, walking, calm');
    lane.request(move('place', 'left'));
    lane.update(STATE_LINE_MIN_S);
    expect(states().map((l) => l.msg).at(-1)).toBe('move: state centre, going to left, calm');
    f.busy = false; lane.update(STATE_LINE_MIN_S);
    expect(states().map((l) => l.msg).at(-1)).toBe('move: state centre, walking, holding until told, calm'); // a named place holds until told
    for (const l of states()) expect(l.msg).not.toMatch(/\d/);
  });

  it('the registry is sent once, then again only when its names change', () => {
    const f = fake(), lane = new MoveLane(f);
    lane.update(0.1); lane.update(STATE_LINE_MIN_S); lane.update(STATE_LINE_MIN_S);
    const regs = () => f.logs.filter((l) => l.ctx?.kind === 'moveRegistry');
    expect(regs()).toHaveLength(1);
    expect(regs()[0]!.ctx!.registry).toEqual({
      v: 1, actions: ['walk', 'fly_around', 'land', 'fly_roll'].map((name) => ({ name, does: `action ${name}` })), places: ['left', 'right', 'facecam_perch'].map((name) => ({ name, is: `place ${name}`, holds: 'lands' })),
      energies: (['idle', 'calm', 'lively', 'hyper'] as const).map((name) => ({ name, is: WORDS[name] })), words: [{ name: 'stay', is: 'holds where it was sent until another command' }],
      body: { walk: true, fly: true, hover: true, land: true }, scene: [{ name: 'floor', kind: 'floor', lands: true }],
    });
    // Plain descriptions, never a phrase to say.
    for (const d of [...Object.values(WORDS), 'holds where it was sent until another command']) expect(d).not.toMatch(/["'`]|\bsay\b/i);
    f.names.pop(); lane.update(STATE_LINE_MIN_S);
    expect(regs()).toHaveLength(2);
  });

  it('the energies are the body\'s own words; a body with none sends no energies at all (never a shared default)', () => {
    const f = fake();
    expect(new MoveLane(f).registry().energies).toEqual((['idle', 'calm', 'lively', 'hyper'] as const).map((name) => ({ name, is: WORDS[name] })));
    f.words = null;
    const none = new MoveLane(f).registry();
    expect('energies' in none).toBe(false);
    const { energyWords: _drop, ...older } = f; // a host that does not read words yet (E1, E2)
    expect('energies' in new MoveLane(older as MoveHost).registry()).toBe(false);
  });

  it('a quiet frame inside the second rebuilds no registry and builds no state line', () => {
    const f = fake(), lane = new MoveLane(f);
    lane.update(0.1); lane.update(STATE_LINE_MIN_S); // sent once, and checked once since
    let lines = 0;
    const where = f.where; f.where = () => { lines++; return where(); };
    const calls = f.optionCalls;
    for (let i = 0; i < 59; i++) lane.update(STATE_LINE_MIN_S / 60);
    expect(f.optionCalls).toBe(calls);
    expect(lines).toBe(0);
    lane.update(STATE_LINE_MIN_S / 30);
    expect(f.optionCalls).toBe(calls + 1); // the next second is checked
  });

  it('a generated name that is not a valid request name is never exported', () => {
    const f = fake();
    f.names.push(['place', 'window:0x1a2b'], ['place', 'Desk Top']);
    expect(new MoveLane(f).registry().places.map((p) => p.name)).toEqual(['left', 'right', 'facecam_perch']);
  });
});

describe('card B2: a rest order lowers a livelier energy before it starts, and never raises one', () => {
  const resting = (f: Fake, rests: NonNullable<MoveOption['rests']>) => {
    const base = f.options;
    f.names.push(['action', 'sleep']);
    f.options = () => base().map((o) => (o.name === 'sleep' ? { ...o, rests, start: () => { f.started.push(`sleep at ${f.energyNow}`); return { ok: true, reason: 'plays sleep' }; } } : o));
  };
  it('at lively, "sleep" (rests at idle) sets idle first, then starts', () => {
    const f = fake(); f.energyNow = 'lively'; resting(f, 'idle');
    expect(new MoveLane(f).request(move('action', 'sleep')).outcome).toBe('accepted');
    expect([f.energySets, f.started]).toEqual([['idle'], ['sleep at idle']]);
  });
  it('at the rest energy or a calmer one, nothing changes', () => {
    for (const [now, rests] of [['idle', 'idle'], ['idle', 'calm'], ['calm', 'calm']] as const) {
      const f = fake(); f.energyNow = now; resting(f, rests);
      new MoveLane(f).request(move('action', 'sleep'));
      expect(f.energySets, `${now} → ${rests}`).toEqual([]);
    }
  });
  it('an action that is no rest never touches the energy', () => {
    const f = fake(); f.energyNow = 'hyper';
    new MoveLane(f).request(move('action', 'walk'));
    expect(f.energySets).toEqual([]);
  });
});
