// Complete-action proof windows. Pure: the proofs, their driver and the action record
// (each action's frames named; an action the take never produced is a gap with its reason, never a pass), plus the args.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { parseArgs } from './lib/args.mjs';
import { IDLE_HOLD_S, PROOFS, ProofDriver, proofActions, proofPaths, motionWindows } from './lib/proof.mjs';
import { windowPresents } from './lib/timeline.mjs';
import { flyMessage } from './lib/capture.mjs';

const line = (t, msg, level = 'debug') => ({ t, level, msg });

test('the proofs a review asked for: a complete walk per mode; Calm\'s launch, air turn and landing; Lively\'s landing; Hyper\'s launch and wake; the cruise guard', () => {
  assert.deepEqual(Object.keys(PROOFS).sort(), ['cruise', 'facecam-constrained', 'facecam-day', 'facecam-idle', 'facecam-motion', 'flight-calm', 'landing-lively', 'launch-hyper', 'look-calm', 'studio', 'wake-hyper', 'walk-calm', 'walk-hyper', 'walk-lively'].sort());
  for (const [id, p] of Object.entries(PROOFS)) {
    assert.ok(['calm', 'lively', 'hyper'].includes(p.energy), id);
    assert.ok(p.story.some((s) => s.action), `${id} names its action step`);
    assert.ok(p.story.filter((s) => s.action).every((s) => (s.needs ?? p.needs).length > 0), `${id} names what proves it`);
    assert.ok(p.recoveryS > 0, `${id} keeps a recovery`);
  }
  assert.deepEqual(PROOFS['flight-calm'].needs, ['takeoff', 'airTurn', 'land']);
  assert.deepEqual(PROOFS['walk-lively'].needs, ['walk', 'plantedStop']);
  assert.deepEqual(PROOFS.cruise.needs, ['cruise']);
  // The wake is set up through the posture chain, and only the wake step is the action.
  assert.deepEqual(PROOFS['wake-hyper'].story.filter((s) => s.action).map((s) => s.id), ['wake']);
  // Hyper's walk proof comes down from the face-cam top first; only the walk is the action.
  assert.deepEqual(PROOFS['walk-hyper'].story.map((s) => s.id), ['to the ground', 'walk']);
  assert.deepEqual(PROOFS['walk-hyper'].story.filter((s) => s.action).map((s) => s.id), ['walk']);
});

test('--proof <id> --round <n> parses; an unknown proof or a mode is refused; the files go to ~/Videos/Nakama/proof', () => {
  const a = parseArgs(['--proof', 'walk-calm', '--round', '7']);
  assert.equal(a.action, 'proof');
  assert.equal(a.proof, 'walk-calm');
  assert.equal(a.round, 7);
  assert.equal(a.fps, 30);
  assert.throws(() => parseArgs(['--proof', 'somersault', '--round', '7']), /--proof must be one of/);
  assert.throws(() => parseArgs(['--proof', 'walk-calm', '--round', '7', '--mode', 'calm']), /--proof takes no --mode or --energy/);
  const p = proofPaths('D:/v', 'walk-calm', 7);
  assert.equal(p.video, join('D:/v', 'walk-calm-r7.mp4'));
  assert.equal(p.timeline, join('D:/v', 'walk-calm-r7.timeline.json'));
});

test('the studio controls proof presses Look around, Walk forward, Fly forward, Resting idle and the Lighting hour, each proved by its own need', () => {
  const p = PROOFS.studio;
  assert.equal(p.energy, 'lively');
  assert.deepEqual(p.story.map((s) => s.id), ['to the ground', 'look around', 'walk forward', 'fly forward', 'resting idle', 'lighting hour']);
  assert.deepEqual(p.story.filter((s) => s.action).map((s) => [s.id, s.needs]), [['look around', ['look']], ['walk forward', ['walk', 'plantedStop']], ['fly forward', ['takeoff', 'land']], ['resting idle', ['rest']], ['lighting hour', ['hour']]]);
  const d = new ProofDriver(p, { settleS: 1 });
  assert.deepEqual(d.tick([], 0), { spot: { spot: 'ground' } });
  const tl = [line(0.5, "preview spot 'ground': goes to surface 'ground' (fly)"), line(2, "companion takeoff → 'stand_to_hover' (fade 0s, at seam)"), line(9, "companion land → 'hover_to_stand' (fade 0.3s, at seam)"), line(13, "companion return → 'stand_idle' (fade 0.3s, at seam)")];
  assert.deepEqual(d.tick(tl, 15), { send: 'look_around' });
  tl.push(line(16, "companion fidget → 'look_around' (fade 0.3s, at seam)"), line(20, "companion return → 'stand_idle' (fade 0.3s, at seam)"));
  assert.deepEqual(d.tick(tl, 22), { send: 'walk_forward' });
  tl.push(line(23, "companion walk → 'walk_forward' (fade 0.6s, at seam)"), line(27, "companion return → 'stand_idle' (fade 0.3s, at seam)"));
  assert.deepEqual(d.tick(tl, 29), { send: 'fly_forward' });
  tl.push(line(30, "companion takeoff → 'stand_to_hover' (fade 0s, at seam)"), line(40, "companion land → 'hover_to_stand' (fade 0.3s, at seam)"), line(44, "companion return → 'stand_idle' (fade 0.3s, at seam)"));
  assert.deepEqual(d.tick(tl, 46), { send: 'stand_idle' });
  // The rest pick (the base loop: back home) is answered by the stage, whether or not a clip changes.
  tl.push(line(46.5, "preview pick 'stand_idle': back to rest (the life and the director given back)"));
  assert.deepEqual(d.tick(tl, 47), { hour: 21 });
  tl.push(line(47.2, 'preview hour: 21'));
  assert.deepEqual(d.tick(tl, 48), {});
  assert.deepEqual(d.tick(tl, 48 + p.recoveryS), { done: true });
  const actions = proofActions(p, d.steps, tl, 30);
  assert.deepEqual(actions.map((a) => [a.id, a.outcome]), [['look around', 'proved'], ['walk forward', 'proved'], ['fly forward', 'proved'], ['resting idle', 'proved'], ['lighting hour', 'proved']]);
  // A control that does nothing is a gap with its reason.
  const silent = new ProofDriver(p, { settleS: 1 });
  silent.tick([], 0);
  const none = [line(0.5, "preview spot 'ground': goes to surface 'ground' (fly)"), line(2, "companion return → 'stand_idle' (fade 0.3s, at seam)")];
  for (let t = 4; t < 400; t += 1) if (silent.tick(none, t).done) break;
  const gaps = proofActions(p, silent.steps, none, 30).filter((a) => a.outcome === 'gap').map((a) => a.id);
  assert.ok(gaps.includes('lighting hour') && gaps.includes('look around'), gaps.join(', '));
});

test('the face-cam day, every beat a step proved by its own clip, from asleep on the perch to sitting on it again', () => {
  const p = PROOFS['facecam-day'];
  assert.equal(p.energy, 'hyper');
  assert.deepEqual(p.story.map((s) => s.id), ['wake and lie', 'sit', 'stand', 'fidget', 'release (rest)', 'take off from the top', 'fly across', 'fly back across', 'release (rest) to fly', 'fly low', 'fly high', 'fly in the middle', 'fly away from the camera', 'fly back toward the camera', 'release (rest) again', 'back to the perch', 'sit on the perch']);
  // Up and down is three directed flights (the bridge's op:'fly') at three distinct heights (no depth asked).
  const flights = p.story.filter((s) => s.fly && s.fly.z === undefined);
  assert.equal(flights.length, 3);
  assert.equal(new Set(flights.map((s) => s.fly.height)).size, 3);
  assert.ok(p.story.filter((s) => s.action).every((s) => (s.needs ?? []).length > 0));
  // A spot request is refused while a pick holds it (a take once got: 'pick rest first'): each spot comes after the rest pick.
  for (const [i, s] of p.story.entries()) if (s.spot) assert.equal(p.story[i - 1].pick, 'stand_idle', s.id);
  const d = new ProofDriver(p, { settleS: 1 });
  const tl = [];
  const at = (t, msg, level = 'debug') => tl.push(line(t, msg, level));
  assert.deepEqual(d.tick(tl, 0), { send: 'lie_idle' });
  at(1, "companion edge → 'sleep_to_lie' (fade 0.3s, at seam)"); at(5, "companion rest → 'lie_idle' (fade 0.3s, at seam)");
  assert.deepEqual(d.tick(tl, 7), { send: 'sit_idle' });
  at(8, "companion edge → 'lie_to_sit' (fade 0.3s, at seam)"); at(11, "companion rest → 'sit_idle' (fade 0.3s, at seam)");
  assert.deepEqual(d.tick(tl, 13), { send: 'stand_idle' });
  // The stand ends once sit_to_stand is seen: the rest pick gives Hyper's life back, which is never quiet for long.
  at(14, "companion edge → 'sit_to_stand' (fade 0.3s, at seam)"); at(14.5, "companion fidget → 'curious_tilt' (fade 0.3s, at seam)");
  assert.deepEqual(d.tick(tl, 15), { send: 'tail_flick' });
  at(20, "companion fidget → 'tail_flick' (fade 0.3s, at seam)"); at(23, "companion return → 'stand_idle' (fade 0.3s, at seam)");
  assert.deepEqual(d.tick(tl, 25), { send: 'stand_idle' });
  at(25.5, "preview pick 'stand_idle': back to rest (the life and the director given back)", 'info');
  assert.deepEqual(d.tick(tl, 26), { spot: { spot: 'ground' } });
  at(26, "companion takeoff → 'stand_to_hover' (fade 0s, at seam)"); at(40, "companion land → 'hover_to_stand' (fade 0.3s, at seam)"); at(44, "companion return → 'stand_idle' (fade 0.3s, at seam)");
  assert.deepEqual(d.tick(tl, 46), { send: 'fly_forward' });
  at(47, "companion takeoff → 'stand_to_hover' (fade 0s, at seam)"); at(55, "companion flyIn → 'hover_to_fly' (fade 0.4s, at seam)"); at(58, "companion fly → 'fly_forward' (fade 0.4s, at seam)");
  at(60, "companion flyOut → 'fly_to_hover' (fade 0.4s, at seam)"); at(70, "companion land → 'hover_to_stand' (fade 0.3s, at seam)"); at(74, "companion return → 'stand_idle' (fade 0.3s, at seam)");
  assert.deepEqual(d.tick(tl, 76), { send: 'fly_forward' });
  at(77, "companion takeoff → 'stand_to_hover' (fade 0s, at seam)"); at(85, "companion flyIn → 'hover_to_fly' (fade 0.4s, at seam)"); at(88, "companion fly → 'fly_forward' (fade 0.4s, at seam)");
  at(90, "companion flyOut → 'fly_to_hover' (fade 0.4s, at seam)"); at(100, "companion land → 'hover_to_stand' (fade 0.3s, at seam)"); at(104, "companion return → 'stand_idle' (fade 0.3s, at seam)");
  assert.deepEqual(d.tick(tl, 106), { send: 'stand_idle' });
  at(106.5, "preview pick 'stand_idle': back to rest (the life and the director given back)", 'info');
  // The three heights, then away from the camera and back toward it, each answered at its depth.
  let at0 = 107;
  for (const fl of p.story.filter((s) => s.fly).map((s) => s.fly)) {
    assert.deepEqual(d.tick(tl, at0), { fly: fl });
    const z = fl.z === undefined ? '' : `, z ${fl.z.toFixed(2)}`;
    at(at0 + 0.2, `preview fly ${fl.x.toFixed(2)}, ${fl.height.toFixed(2)}${z}: flies to x ${fl.x.toFixed(2)}, height ${fl.height.toFixed(2)}${z}; held there until the next pick`, 'info');
    at(at0 + 1, "companion takeoff → 'stand_to_hover' (fade 0s, at seam)"); at(at0 + 12, "companion land → 'hover_to_stand' (fade 0.3s, at seam)"); at(at0 + 16, "companion return → 'stand_idle' (fade 0.3s, at seam)");
    at(at0 + 16.2, `stage: the directed flight reached height 0.40 to ${fl.height.toFixed(2)} u (screen y 400 to 769 px), depth z ${(fl.z ?? 0).toFixed(2)} to 0.07 u (body 331 to 348 px tall)`, 'info');
    at0 += 18;
  }
  assert.deepEqual(d.tick(tl, at0), { send: 'stand_idle' });
  const back = at0;
  at(back + 0.5, "preview pick 'stand_idle': back to rest (the life and the director given back)", 'info');
  assert.deepEqual(d.tick(tl, back + 0.6), { spot: { spot: 'facecam_top' } });
  at(back + 1, "companion takeoff → 'stand_to_hover' (fade 0s, at seam)"); at(back + 14, "companion land → 'hover_to_stand' (fade 0.3s, at seam)"); at(back + 18, "companion return → 'stand_idle' (fade 0.3s, at seam)");
  assert.deepEqual(d.tick(tl, back + 20), { send: 'sit_idle' });
  at(back + 21, "companion edge → 'stand_to_sit' (fade 0.3s, at seam)"); at(back + 24, "companion rest → 'sit_idle' (fade 0.3s, at seam)");
  d.tick(tl, back + 26);
  assert.deepEqual(d.tick(tl, back + 26 + p.recoveryS), { done: true });
  const actions = proofActions(p, d.steps, tl, 30);
  assert.deepEqual(actions.map((a) => [a.id, a.outcome]), p.story.filter((s) => s.action).map((s) => [s.id, 'proved']));
  const marks = Object.fromEntries(actions.map((a) => [a.id, a.marks.map((m) => m.label)]));
  assert.deepEqual(marks['wake and lie'], ['sleep_to_lie', 'lie_idle']);
  assert.deepEqual(marks['fly across'], ['take-off', 'hover_to_fly', 'fly_forward', 'fly_to_hover', 'land']);
  assert.deepEqual(marks['sit on the perch'], ['stand_to_sit']);
  const fly = (id) => p.story.find((s) => s.id === id).fly;
  // The measured range: each directed flight's mark carries the range it reached, into the sidecar.
  assert.deepEqual(marks['fly high'], [`fly to height ${fly('fly high').height.toFixed(2)}`, 'reached height 0.40 to 1.00 u (screen y 400 to 769 px), depth z 0.00 to 0.07 u (body 331 to 348 px tall)', 'take-off', 'land']);
  // The excursion's beats are marked at their depth.
  assert.deepEqual(marks['fly away from the camera'], [`fly to height ${fly('fly away from the camera').height.toFixed(2)} at z ${fly('fly away from the camera').z.toFixed(2)}`, 'reached height 0.40 to 0.70 u (screen y 400 to 769 px), depth z -0.25 to 0.07 u (body 331 to 348 px tall)', 'take-off', 'land']);
  // A beat the take never produced is a gap that names its clip.
  const silent = new ProofDriver(p, { settleS: 1 });
  for (let t = 0; t < 4000; t += 1) if (silent.tick([], t).done) break;
  assert.match(proofActions(p, silent.steps, [], 30).find((a) => a.id === 'wake and lie').gap, /no sleep_to_lie/);
});

test('the proof driver runs the story, then holds the recovery before it is done', () => {
  const d = new ProofDriver(PROOFS['walk-calm'], { settleS: 1 });
  assert.deepEqual(d.tick([], 0), { send: 'walk_forward' });
  const tl = [line(1, "companion walk → 'walk_forward' (fade 0.6s, at seam)"), line(5, "companion return → 'stand_idle' (fade 0.3s, at seam)")];
  assert.deepEqual(d.tick(tl, 6.5), {}); // the step settled at 6.5; the recovery begins
  assert.deepEqual(d.tick(tl, 6.5 + PROOFS['walk-calm'].recoveryS - 0.1), {});
  assert.deepEqual(d.tick(tl, 6.5 + PROOFS['walk-calm'].recoveryS), { done: true });
});

test('a complete walk is proved: its frames are named (entry, walk start, the stop fade, planted, recovery end)', () => {
  const p = PROOFS['walk-lively'];
  const d = new ProofDriver(p, { settleS: 1 });
  d.tick([], 2);
  const tl = [line(3, "companion walk → 'walk_forward' (fade 0.6s, at seam)"), line(7, "companion return → 'stand_idle' (fade 0.3s, at seam)")];
  d.tick(tl, 8.5);
  d.tick(tl, 8.5 + p.recoveryS);
  const [a] = proofActions(p, d.steps, tl, 30);
  assert.equal(a.outcome, 'proved');
  assert.equal(a.entry.frame, 60);
  const marks = Object.fromEntries(a.marks.map((m) => [m.label, m.frame]));
  assert.equal(marks['walk start'], 90);
  assert.equal(marks['stop fade'], 210);
  assert.equal(marks.planted, 219); // the stop fade's end (7 + 0.3 s)
  assert.equal(a.recoveryEnd.frame, Math.round((8.5 + p.recoveryS) * 30));
});

test('an action the take never produced is a gap with its reason, never a pass', () => {
  // A refused pick.
  const walk = PROOFS['walk-calm'], d1 = new ProofDriver(walk, { settleS: 1 });
  d1.tick([], 1);
  const refused = [line(1.1, "preview pick 'walk_forward': no walk here: the walk bounds are empty", 'warn')];
  d1.tick(refused, 2);
  const [a1] = proofActions(walk, d1.steps, refused, 30);
  assert.equal(a1.outcome, 'gap');
  assert.match(a1.gap, /refused: no walk here/);
  // A flight with no air turn: the launch and the landing are there, the turn is not.
  const flight = PROOFS['flight-calm'], d2 = new ProofDriver(flight, { settleS: 1 });
  d2.tick([], 1);
  const noTurn = [
    line(2, "companion takeoff → 'stand_to_hover' (fade 0.3s, at seam)"), line(4, "companion hover → 'hover' (fade 0.4s, at seam)"),
    line(9, "companion land → 'hover_to_stand' (fade 0.3s, at seam)"), line(13, "companion return → 'stand_idle' (fade 0.3s, at seam)"),
  ];
  d2.tick(noTurn, 15);
  const [a2] = proofActions(flight, d2.steps, noTurn, 30);
  assert.equal(a2.outcome, 'gap');
  assert.match(a2.gap, /no air turn/);
  assert.deepEqual(a2.marks.map((m) => m.label), ['take-off', 'land']);
  // A walk with no stop inside the take (cut).
  const d3 = new ProofDriver(walk, { settleS: 1 });
  d3.tick([], 1);
  const cut = [line(2, "companion walk → 'walk_forward' (fade 0.6s, at seam)")];
  const [a3] = proofActions(walk, d3.steps, cut, 30);
  assert.equal(a3.outcome, 'gap');
  assert.match(a3.gap, /no planted stop/);
});

test('Calm\'s flight is proved by its launch, an air turn and its landing, each named', () => {
  const p = PROOFS['flight-calm'], d = new ProofDriver(p, { settleS: 1 });
  d.tick([], 1);
  const tl = [
    line(2, "companion takeoff → 'stand_to_hover' (fade 0.3s, at seam)"),
    line(6, 'companion turn: -120.0 deg in 1.40 s (air)'),
    line(12, "companion land → 'hover_to_stand' (fade 0.3s, at seam)"),
    line(16, "companion return → 'stand_idle' (fade 0.3s, at seam)"),
  ];
  d.tick(tl, 18);
  const [a] = proofActions(p, d.steps, tl, 30);
  assert.equal(a.outcome, 'proved', a.gap);
  assert.deepEqual(a.marks.map((m) => [m.label, m.frame]), [['take-off', 60], ['air turn', 180], ['land', 360]]);
});

test('the cruise guard is proved only by the whole edge chain: hover_to_fly, fly_forward and fly_to_hover', () => {
  const p = PROOFS.cruise, d = new ProofDriver(p, { settleS: 1 });
  d.tick([], 1);
  const crossfaded = [line(3, "companion takeoff → 'stand_to_hover' (fade 0.3s, at seam)"), line(8, "companion fly → 'fly_forward' (fade 0.4s, at seam)"), line(14, "companion land → 'hover_to_stand' (fade 0.3s, at seam)")];
  const [a] = proofActions(p, d.steps, crossfaded, 30);
  assert.equal(a.outcome, 'gap');
  assert.match(a.gap, /no whole cruise: missing hover_to_fly, fly_to_hover/);
});

// Calm's quiet look. The life's own look inside a stand, never one the day script directed.
const QUIET = [
  line(-2, 'director phase: script'),
  line(8, "companion fidget → 'look_around' (fade 0.3s, at seam)"), // the day script's play step: directed, not the life's
  line(16, "companion return → 'stand_idle' (fade 0.3s, at seam)"),
  line(20, "companion edge → 'stand_to_sit' (fade 0.3s, at seam)"),
  line(60, 'director phase: awake'),
  line(60.5, "companion edge → 'sit_to_stand' (fade 0.3s, at seam)"),
  line(64.5, "companion rest → 'stand_idle' (fade 0.3s, at seam)"),
  line(72.5, "companion fidget → 'curious_tilt' (fade 0.3s, at seam)"),
  line(76.5, "companion return → 'stand_idle' (fade 0.3s, at seam)"),
];

test('Calm\'s quiet look is proved by a look the life draws inside a stand, outside the day script; the take ends after its recovery', () => {
  const p = PROOFS['look-calm'];
  assert.equal(p.energy, 'calm');
  assert.deepEqual(p.needs, ['quietLook']);
  const d = new ProofDriver(p, { settleS: 1 });
  assert.deepEqual(d.tick([], 0), { life: true }); // the life's turn: nothing is sent
  const upTo = (t) => QUIET.filter((l) => l.t <= t);
  assert.deepEqual(d.tick(upTo(17), 17), {}); // the script's look is not the proof: the step runs on
  assert.deepEqual(d.tick(upTo(73), 73), {}); // the life's look, not yet back in its stand
  assert.deepEqual(d.tick(upTo(78), 78), {}); // back in the stand: the step settles, the recovery begins
  assert.deepEqual(d.tick(upTo(78), 78 + p.recoveryS), { done: true });
  const [a] = proofActions(p, d.steps, QUIET, 30);
  assert.equal(a.outcome, 'proved', a.gap);
  assert.deepEqual(a.marks.map((m) => [m.label, m.frame]), [['stand', Math.round(64.5 * 30)], ['look', Math.round(72.5 * 30)], ['back to stand', Math.round(76.5 * 30)]]);
});

test('a take with only the day script\'s look, or none, is a routing gap with its reason, never a pass', () => {
  const p = PROOFS['look-calm'];
  const scriptOnly = QUIET.slice(0, 7);
  const d = new ProofDriver(p, { settleS: 1 });
  d.tick([], 0);
  d.tick(scriptOnly, p.story[0].timeoutS + 1);
  const [a] = proofActions(p, d.steps, scriptOnly, 30);
  assert.equal(a.outcome, 'gap');
  assert.match(a.gap, /routing gap/);
  assert.match(a.gap, /the day script's/);
  const walked = [line(4, "companion walk → 'walk_forward' (fade 0.6s, at seam)"), line(8, "companion return → 'stand_idle' (fade 0.3s, at seam)")];
  const d2 = new ProofDriver(p, { settleS: 1 });
  d2.tick([], 0);
  d2.tick(walked, p.story[0].timeoutS + 1);
  const [b] = proofActions(p, d2.steps, walked, 30);
  assert.equal(b.outcome, 'gap');
  assert.match(b.gap, /no quiet look in a stand.*walk_forward.*routing gap/);
});

test('a step that ends on its proof is never ended by the chain\'s own "seen": an 8 s look is waited out until it stands again (a look-calm take)', () => {
  const p = PROOFS['look-calm'];
  const d = new ProofDriver(p, { settleS: 1.5 });
  d.tick([], 1);
  // A look-calm take: the life's look at 96.04 s; the chain had ended the step at 98 s ("seen"), before its stand at 104.
  const tl = [
    line(-3, 'director phase: script'), line(2.54, "companion fidget → 'curious_tilt' (fade 0.3s, at seam)"), line(6.54, "companion return → 'stand_idle' (fade 0.3s, at seam)"),
    line(55.41, 'director phase: awake'), line(88.04, "companion rest → 'stand_idle' (fade 0.3s, at seam)"), line(96.04, "companion fidget → 'look_around' (fade 0.3s, at seam)"),
  ];
  assert.deepEqual(d.tick(tl, 98), {});
  assert.equal(d.steps[0].outcome, null);
  const back = [...tl, line(104.04, "companion return → 'stand_idle' (fade 0.3s, at seam)")];
  assert.deepEqual(d.tick(back, 105), {});
  assert.equal(d.steps[0].outcome, 'settled');
  const [a] = proofActions(p, d.steps, back, 30);
  assert.equal(a.outcome, 'proved', a.gap);
  // Cut before it stood again, the gap says so (not "only the day script's").
  const [cut] = proofActions(p, [{ ...d.steps[0], endedAt: 98, outcome: 'cut' }], tl, 30);
  assert.match(cut.gap, /the life's look_around at 96\.0 s was cut before it stood again/);
});

test('a gap quotes the engine\'s own reason when it dropped the move (a walk-hyper take: every goal met a solid)', () => {
  const p = PROOFS['walk-lively'], d = new ProofDriver(p, { settleS: 1 }); // a one-step walk proof (walk-hyper comes down from the face-cam top first)
  d.tick([], 1);
  const tl = [
    line(1, "preview pick 'walk_forward': 'walk_forward' walks", 'info'),
    line(2.74, "companion solid: walk: a goal at x -0.09, z 0.29 is inside 'rock_step_3'; no clear goal, it stays", 'info'),
    line(2.74, 'companion walk: the directed walk is dropped: every goal drawn met a solid (the line before)', 'info'),
  ];
  d.tick(tl, 27);
  const [a] = proofActions(p, d.steps, tl, 30);
  assert.equal(a.outcome, 'gap');
  assert.match(a.gap, /the engine: the directed walk is dropped: every goal drawn met a solid; walk: a goal at x -0\.09, z 0\.29 is inside 'rock_step_3'/);
});

test('the face-cam day flies away from the camera, then back toward it (op fly with z: far is -z, near +z)', () => {
  const p = PROOFS['facecam-day'], ids = p.story.map((s) => s.id);
  const away = p.story.find((s) => s.id === 'fly away from the camera'), back = p.story.find((s) => s.id === 'fly back toward the camera');
  assert.ok(away && back, ids.join(', '));
  assert.equal(ids.indexOf(back.id), ids.indexOf(away.id) + 1); // the excursion: away, then straight back toward
  assert.ok(away.fly.z < 0 && back.fly.z > 0, 'away is far (-z), back is near (+z)');
  assert.deepEqual(away.needs, ['fly', 'takeoff', 'land']);
  // The message the studio's bridge sends: z only when asked (an old preview sees today's shape).
  assert.deepEqual(flyMessage(away.fly), { channel: 'nakama:preview', op: 'fly', x: away.fly.x, height: away.fly.height, z: away.fly.z });
  assert.deepEqual(flyMessage({ x: 1, height: 0.5 }), { channel: 'nakama:preview', op: 'fly', x: 1, height: 0.5 });
  assert.equal('z' in flyMessage({ x: 1, height: 0.5 }), false);
});

// The full-speed windows: one short 60 fps proof of the face-cam motion only, and a presenting
// verdict per motion window. A whole capture holds rests between its beats, where the governor rightly draws less, so the
// verdict that matters is each flight's own, from its take-off to the end of its landing clip.
test('facecam-motion holds the reviewer\'s five windows: off the top, two cruises (the reversal into a drift), away and back, onto the top', () => {
  const p = PROOFS['facecam-motion'];
  assert.equal(p.energy, 'hyper');
  assert.deepEqual(p.story.map((s) => s.id), ['take off from the top', 'fly across', 'fly back across', 'release (rest) to fly', 'fly away from the camera', 'fly back toward the camera', 'release (rest) again', 'back to the perch']);
  assert.deepEqual(p.story[0].spot, { spot: 'ground' }); // asleep on the spawn, nothing holds it: the spot wakes it
  for (const [i, s] of p.story.entries()) if (s.spot && i > 0) assert.equal(p.story[i - 1].pick, 'stand_idle', s.id);
  assert.ok(p.story.find((s) => s.id === 'fly away from the camera').fly.z < 0 && p.story.find((s) => s.id === 'fly back toward the camera').fly.z > 0);
});

test('facecam-constrained stages the three constrained routes a review named: from the top facing out (live 21:11:14), a near target behind (motion f8876), back to the perch from the left edge facing out (day f10138)', () => {
  const p = PROOFS['facecam-constrained'];
  assert.equal(p.energy, 'hyper');
  assert.deepEqual(p.story.map((s) => s.id), ['wake and lie on the top', 'sit on the top', 'turn to face out on the top', 'release (rest) to fly', 'fly from the top, facing out', 'fly to a near target behind', 'fly to the left edge', 'turn to face out at the edge', 'release (rest)', 'back to the perch from the edge, facing out']);
  const by = (id) => p.story.find((s) => s.id === id);
  assert.equal(by('turn to face out on the top').pick, 'turn_in_place_left_90'); // +90 deg: facing +x, past the bound the top lies beyond
  assert.equal(by('turn to face out at the edge').pick, 'turn_in_place_right_90'); // -90 deg: facing -x, out at the left edge
  assert.deepEqual(by('fly from the top, facing out').fly, { x: -0.6, height: 1.2, z: 0.2 }); // the reviewer's own request
  // From the live landing (x -0.6, z 0.2, facing the viewer) the near target lies 0.39 u away at 130 deg, as in f8876.
  const nt = by('fly to a near target behind').fly, dx = nt.x + 0.6, dz = nt.z - 0.2;
  assert.ok(Math.abs(Math.hypot(dx, dz) - 0.39) < 0.01 && Math.abs((Math.atan2(dx, dz) * 180) / Math.PI - 130) < 1);
  assert.deepEqual(p.story.filter((s) => s.action).map((s) => s.id), ['fly from the top, facing out', 'fly to a near target behind', 'back to the perch from the edge, facing out']);
  for (const [i, s] of p.story.entries()) if (s.spot) assert.equal(p.story[i - 1].pick, 'stand_idle', s.id);
  // A held companion refuses a flight: the first flight follows the rest pick; no setup pick wakes a sleeper with the stand.
  assert.equal(p.story[p.story.findIndex((s) => s.fly) - 1].pick, 'stand_idle');
  assert.equal(p.story[0].pick, 'lie_idle');
});

test('facecam-idle holds the four rests (lie, sit, a stand held by a one-shot, sleep), each quiet for IDLE_HOLD_S', () => {
  const p = PROOFS['facecam-idle'];
  assert.deepEqual(p.story.map((s) => s.pick), ['lie_idle', 'sit_idle', 'curious_tilt', 'sleep']);
  for (const s of p.story) {
    assert.equal(s.timeoutS, IDLE_HOLD_S);
    assert.deepEqual(s.expect, ['(held)']); // never a clip: the step ends on its quiet, never on a settle
    assert.equal(s.restOn, null);
  }
  assert.ok(!p.story.some((s) => s.pick === 'stand_idle')); // a stand pick frees the life: never a held rest
});

test('each proved flight beat is a motion window, from its take-off to the end of its landing clip, judged on its own', () => {
  const actions = [
    { id: 'off the top', outcome: 'proved', marks: [{ label: 'take-off', t: 2 }, { label: 'land', t: 20 }] },
    { id: 'a rest', outcome: 'proved', marks: [{ label: 'sit_idle', t: 30 }] },
    { id: 'a gap', outcome: 'gap', marks: [{ label: 'take-off', t: 40 }] },
  ];
  const raw = [line(20, "companion land → 'hover_to_stand' (fade 0.3s, at seam)"), line(24, "companion return → 'stand_idle' (fade 0.3s, at seam)")];
  assert.deepEqual(motionWindows(actions, raw), [{ id: 'off the top', from: 2, to: 24 }]);
  // 60 a second through the window, 10 at rest outside it: the window presents; a dip inside it does not.
  const even = (n, from, to) => Array.from({ length: Math.round(n * (to - from)) }, (_, i) => from + i / n);
  const frames = [...even(10, 0, 2), ...even(60, 2, 24), ...even(10, 24, 40)];
  assert.deepEqual(windowPresents(frames, 2, 24, 60), { fps: 60, meanFps: 60, fullSeconds: 22, span: [0, 22], ok: true });
  const dip = [...even(60, 2, 10), ...even(20, 10, 12), ...even(60, 12, 24)];
  assert.equal(windowPresents(dip, 2, 24, 60).ok, false);
});
