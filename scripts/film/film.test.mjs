// node --test scripts/film/film.test.mjs
// The capture recipe's pure parts (contract C2): the arguments, the pinned hour, the timeline the reviewers
// timestamp against, the CFR plan that turns presented frames into a 30 fps file, and the contact sheet's picks.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { parseArgs, clipPaths, sheetPath, WORLD_ID, WORLDS, MODES, chainPaths, defaultChainDir } from './lib/args.mjs';
import { CHAIN_STORY, ChainDriver, chainClips, chainCoverage } from './lib/chain.mjs';
import { timezoneForHour } from './lib/clock.mjs';
import { classify, coverage, captureStats, buildTimeline, kindTimes, takeKinds } from './lib/timeline.mjs';
import { TickSampler, tickPlan } from './lib/sampler.mjs';
import { producible, bestWindow, companionOf, stageFlightOf, scriptSpans, windowLine, KINDS } from './lib/coverage.mjs';
import { sheetTimes, sheetRows } from './lib/sheet.mjs';
import { streamerModeHeld, resolveFfmpeg, removeScratch, RESERVED_PORTS, isReservedPort } from './lib/machine.mjs';
import { Stops, holdUntilStop, serveUrls, assetNames, parityLine } from './lib/serve.mjs';
import { animationLog, labelsText } from './lib/labels.mjs';
import { outlineLayer } from './lib/capture.mjs';
import { actionEnd, actionWhole, clipChanges, LOOP_REASONS, TAIL_MAX_S } from './lib/whole.mjs';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { overlayUrl, scratchSettings, daemonEnv } from './lib/stack.mjs';
import { encodeClip, fedFrames, probe, halfSpeedArgs } from './lib/encode.mjs';
import { framedPage, spotMessage } from './lib/capture.mjs';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';

const hasFfmpeg = () => { try { resolveFfmpeg(); return true; } catch { return false; } };

test('a take names its mode and round; 30 fps, 30 s, a 5 s warm-up and 14:00 are the defaults', () => {
  const a = parseArgs(['--mode', 'calm', '--round', '1']);
  assert.equal(a.action, 'take');
  assert.equal(a.mode, 'calm');
  assert.equal(a.round, 1);
  assert.equal(a.fps, 30);
  assert.equal(a.seconds, 30);
  assert.equal(a.warmup, 5);
  assert.equal(a.hour, 14);
  assert.equal(a.force, false);
  assert.equal(a.backdrop, undefined); // the sky plate is retired: every film is on black
  assert.deepEqual(MODES, ['calm', 'lively', 'hyper']);
});

test('the sky plate is retired with its flag: --backdrop is an unknown argument on every action', () => {
  for (const argv of [['--mode', 'calm', '--round', '1'], ['--chain', '--round', '1'], ['--serve', '--mode', 'calm']]) {
    assert.throws(() => parseArgs([...argv, '--backdrop', 'black']), /unknown argument --backdrop/);
  }
});

test('parity: the judged world is the face-cam stage, the one world of every take, chain, proof and --serve', () => {
  assert.equal(WORLD_ID, 'obs_stage_facecam');
  assert.deepEqual(WORLDS, ['obs_stage_facecam']);
  assert.equal(parseArgs(['--mode', 'hyper', '--round', '8']).world, 'obs_stage_facecam');
  assert.equal(parseArgs(['--chain', '--round', '8']).world, 'obs_stage_facecam'); // the chain's place is the face-cam's lookout
  assert.throws(() => parseArgs(['--chain', '--round', '8', '--world', 'obs_stage_stone']), /--world must be one of/);
  assert.equal(parseArgs(['--chain', '--round', '8', '--world', 'obs_stage_facecam']).world, 'obs_stage_facecam');
  assert.equal(parseArgs(['--serve', '--mode', 'hyper', '--world', 'obs_stage_facecam']).world, 'obs_stage_facecam');
  assert.throws(() => parseArgs(['--mode', 'hyper', '--round', '8', '--world', 'moon']), /--world must be one of/);
});

test('parity: the scratch daemon serves the snapshot (NAKAMA_UI_DIST) and its streamer setup holds the take\'s world', () => {
  const st = scratchSettings({ port: 1, panelPort: 2, energy: 'hyper', world: 'obs_stage_facecam' });
  assert.deepEqual(st.streamerSetup, { due: false, done: [], overlayWorld: 'obs_stage_facecam', overlaySize: null });
  const env = daemonEnv({ base: { PATH: 'x' }, dataDir: 'D', seeds: 'S', library: 'L', uiDist: 'U', timezone: 'Etc/GMT', entry: 'file:///e' });
  assert.equal(env.NAKAMA_UI_DIST, 'U');
  assert.equal(env.NAKAMA_DATA_DIR, 'D');
  assert.equal(env.PATH, 'x');
});

test('parity: --serve names the bundle each port serves, and says whether they are one', () => {
  const html = '<script type="module" crossorigin src="/assets/index-AbC123.js"></script><link rel="stylesheet" href="/assets/index-Zz9.css"><link rel="modulepreload" href="/assets/three-Q1.js">';
  assert.deepEqual(assetNames(html), ['index-AbC123.js', 'index-Zz9.css', 'three-Q1.js']);
  assert.deepEqual(assetNames('<html></html>'), []);
  assert.match(parityLine({ port: 5000, names: ['a.js', 'b.css'] }, { port: 6000, names: ['b.css', 'a.js'] }), /^one bundle on both ports/);
  assert.match(parityLine({ port: 5000, names: ['a.js'] }, { port: 6000, names: ['c.js'] }), /^NOT ONE BUNDLE/);
  assert.match(parityLine({ port: 5000, names: [] }, { port: 6000, names: [] }), /^NOT ONE BUNDLE/); // nothing read is never parity
});

test('the overrides parse: a short take into another folder, at another hour, over an old file', () => {
  const a = parseArgs(['--mode', 'hyper', '--round', '2', '--fps', '30', '--seconds', '5', '--out-dir', 'X:\\t', '--hour', '9', '--warmup', '2', '--force']);
  assert.equal(a.mode, 'hyper');
  assert.equal(a.round, 2);
  assert.equal(a.seconds, 5);
  assert.equal(a.outDir, 'X:\\t');
  assert.equal(a.hour, 9);
  assert.equal(a.warmup, 2);
  assert.equal(a.force, true);
});

test('a bad take is refused before anything starts', () => {
  assert.throws(() => parseArgs([]), /--mode/);
  assert.throws(() => parseArgs(['--mode', 'sleepy', '--round', '1']), /--mode/);
  assert.throws(() => parseArgs(['--mode', 'calm']), /--round/);
  assert.throws(() => parseArgs(['--mode', 'calm', '--round', '0']), /--round/);
  assert.throws(() => parseArgs(['--mode', 'calm', '--round', '1', '--fps', '45']), /--fps/);
  assert.throws(() => parseArgs(['--mode', 'calm', '--round', '1', '--seconds', '0']), /--seconds/);
  assert.throws(() => parseArgs(['--mode', 'calm', '--round', '1', '--hour', '24']), /--hour/);
  assert.throws(() => parseArgs(['--mode', 'calm', '--round', '1', '--bogus']), /unknown/);
});

test('--sheet <round> is its own action and takes no mode', () => {
  const a = parseArgs(['--sheet', '1']);
  assert.equal(a.action, 'sheet');
  assert.equal(a.round, 1);
  assert.equal(a.partial, false);
  assert.equal(parseArgs(['--sheet', '2', '--partial']).partial, true);
  assert.throws(() => parseArgs(['--sheet', '1', '--mode', 'calm']), /--sheet/);
});

test('the judged world by default, and the contract names for the files', () => {
  assert.equal(WORLD_ID, 'obs_stage_facecam');
  const p = clipPaths('C:\\v', 'lively', 3);
  assert.equal(p.video, join('C:\\v', 'lively-r3.mp4'));
  assert.equal(p.timeline, join('C:\\v', 'lively-r3.timeline.json'));
  assert.equal(sheetPath('S', 1), join('S', 'Energy clips 2026-10-26 — contact sheet r1.png'));
});

test('the pinned hour: an Etc zone whose local hour is the asked one, whatever the UTC hour', () => {
  for (const utcHour of [0, 5, 13, 23]) {
    for (const hour of [0, 9, 14, 23]) {
      const now = new Date(Date.UTC(2026, 9, 26, utcHour, 40));
      const zone = timezoneForHour(hour, now);
      const local = Number(new Intl.DateTimeFormat('en-GB', { hour: '2-digit', hourCycle: 'h23', timeZone: zone }).format(now));
      assert.equal(local, hour, `${zone} at ${utcHour}:40 UTC`);
    }
  }
});

test('the telemetry lines become typed events', () => {
  assert.deepEqual(classify("companion walk → 'walk_forward' (fade 0.3s, at seam)"),
    { kind: 'clip', reason: 'walk', clip: 'walk_forward', fade: 0.3, atSeam: true, category: 'walk' });
  assert.deepEqual(classify("companion fidget → 'turn_in_place_left_90' (fade 0.25s, cut in)"),
    { kind: 'clip', reason: 'fidget', clip: 'turn_in_place_left_90', fade: 0.25, atSeam: false, category: 'turn' });
  const turned = classify("companion return → 'stand_idle' (fade 0.2s, at seam, heading +90.0 deg from the turn clip)");
  assert.equal(turned.turnedDeg, 90);
  assert.equal(turned.category, 'idle');
  assert.equal(classify("companion rest → 'stand_to_sit' (fade 0.3s, at seam)").category, 'rest');
  assert.equal(classify("companion takeoff → 'stand_to_hover' (fade 0.3s, at seam)").category, 'flight');
  assert.equal(classify("companion fly → 'fly_forward' (fade 0.3s, at seam)").category, 'flight');
  assert.equal(classify("companion fidget → 'tail_flick' (fade 0.3s, at seam)").category, 'fidget');
  assert.deepEqual(classify("companion interrupt 'startle' queued: busy"), { kind: 'interrupt', interrupt: 'startle', outcome: 'queued', why: 'busy' });
  assert.deepEqual(classify("navigator: to 'rock_top' by walk, hop"), { kind: 'route', to: 'rock_top', moves: ['walk', 'hop'] });
  assert.deepEqual(classify("navigator: settled into 'sit' on 'branch'"), { kind: 'settle', posture: 'sit', surface: 'branch' });
  assert.equal(classify('navigator: no route').kind, 'navigator');
  assert.equal(classify('stage: it left by the left; returning (walk-in)').kind, 'stage');
  assert.equal(classify('something else').kind, 'log');
});

test('the coverage lists every transition kind with its times; missing is what the mode can produce and did not', () => {
  const events = [
    { t: 1, kind: 'clip', category: 'walk', clip: 'walk_forward' },
    { t: 4.5, kind: 'clip', category: 'idle', clip: 'stand_idle' },
    { t: 6, kind: 'clip', category: 'turn', clip: 'turn_in_place_left_90' },
    { t: 9, kind: 'clip', category: 'rest', clip: 'stand_to_sit' },
    { t: 12, kind: 'route', to: 'branch', moves: ['walk'] },
  ];
  const c = coverage(events, ['idle', 'walk', 'turn', 'rest', 'flight']);
  assert.deepEqual(c.walk, [1]);
  assert.deepEqual(c.idle, [4.5]);
  assert.deepEqual(c.turn, [6]);
  assert.deepEqual(c.rest, [9]);
  assert.deepEqual(c.flight, []);
  assert.deepEqual(c.route, [12]);
  assert.deepEqual(c.lookAt, []);
  assert.deepEqual(c.missing, ['flight']);
  // Hyper's table never rests: a mode that cannot produce a kind is never short of it.
  assert.deepEqual(coverage(events.filter((e) => e.category !== 'rest'), ['idle', 'walk', 'turn', 'flight']).missing, ['flight']);
  // A look-at counts from the gaze lines (a pick of nothing is not a look).
  const looked = coverage([{ t: 3, kind: 'lookAt', target: 'camera' }, { t: 5, kind: 'lookAt', target: 'nothing' }], ['lookAt']);
  assert.deepEqual(looked.lookAt, [3]);
  assert.deepEqual(looked.missing, []);
});

test('the gaze telemetry line is a look-at event', () => {
  assert.deepEqual(classify('gaze: looks at camera'), { kind: 'lookAt', target: 'camera' });
  assert.deepEqual(classify('gaze: looks at nothing (shed)'), { kind: 'lookAt', target: 'nothing (shed)' });
});

test('what a mode can produce, from the species card: Hyper never rests, the range rules flight and walk, a director looks on its own, fidgets are hunted', () => {
  const card = {
    clips: [{ name: 'turn_in_place_left_90' }, { name: 'walk_forward' }],
    behaviour: {
      fidgets: [{ clip: 'turn_in_place_left_90' }], walk: {}, flight: {}, postures: {},
      director: { energy: { calm: {}, hyper: { rests: false } } },
    },
  };
  const calm = producible(card, 'calm', 'everywhere');
  // The idle gaze (E3) looks unprompted wherever there is a director: look-at is a kind the mode produces (a Calm take showed none).
  assert.deepEqual(calm.expected, ['idle', 'walk', 'turn', 'rest', 'flight', 'leg', 'fidget', 'lookAt']);
  assert.equal(calm.notExpected.lookAt, undefined);
  const hyper = producible(card, 'hyper', 'everywhere');
  assert.deepEqual(hyper.expected, ['idle', 'walk', 'turn', 'flight', 'leg', 'fidget', 'lookAt']);
  assert.match(hyper.notExpected.rest, /rests: false/);
  assert.deepEqual(producible(card, 'calm', 'ground').expected, ['idle', 'walk', 'turn', 'rest', 'fidget', 'lookAt']);
  // Air: flight cycles only, no fidget and no idle look (the idle gaze rests while it flies).
  const air = producible(card, 'calm', 'air');
  assert.deepEqual(air.expected, ['idle', 'flight', 'leg']);
  assert.match(air.notExpected.fidget, /air/);
  assert.match(air.notExpected.lookAt, /air/);
  const plain = producible({ clips: [], behaviour: { walk: {} } }, 'lively', 'everywhere');
  assert.deepEqual(plain.expected, ['idle', 'walk']);
  assert.match(plain.notExpected.fidget, /no fidgets/);
  assert.match(plain.notExpected.lookAt, /no director.*event/);
});

test('fidget is a hunted kind: its times are in the take, so the timeline can say whether one fired anywhere', () => {
  const raw = [{ wall: 1004, level: 'debug', msg: "companion fidget → 'tail_flick' (fade 0.3s, at seam)" }];
  assert.deepEqual(kindTimes(raw, 1000, ['idle', 'fidget']).fidget, [4]);
  assert.ok(KINDS.includes('fidget'));
});

test('the day script\'s spans, from the stage\'s director-phase lines (a script still playing at the end runs to the take\'s end)', () => {
  const raw = [
    { wall: 994.8, level: 'debug', msg: 'director phase: script' },
    { wall: 1054.8, level: 'debug', msg: 'director phase: awake' },
    { wall: 1090, level: 'debug', msg: 'director phase: resting' },
    { wall: 1200, level: 'debug', msg: 'director phase: script' },
  ];
  assert.deepEqual(scriptSpans(raw, 1000, 300), [{ from: -5.2, to: 54.8 }, { from: 200, to: 300 }]);
  assert.deepEqual(scriptSpans([], 1000, 300), []);
});

test('the hunt never falls back silently: the most kinds OUTSIDE the script, and what it misses and why', () => {
  // A Lively take's shape: walk, turn and rest inside the day script's minute; flight and a leg 88 s and 98 s in.
  const times = { idle: [6, 70, 120], walk: [3.5, 66, 130], turn: [2.6, 65, 129], rest: [11, 140], flight: [88], leg: [98], fidget: [7, 72], lookAt: [0.3, 67, 90] };
  const expected = ['idle', 'walk', 'turn', 'rest', 'flight', 'leg', 'fidget', 'lookAt'];
  const w = bestWindow(times, expected, { seconds: 30, take: 300, fps: 30, margin: 1.5, exclude: [{ from: -5.2, to: 54.8 }] });
  assert.ok(w.start >= 54.8 - 1e-9, `the window starts after the script: ${w.start}`);
  assert.equal(w.outsideScript, true);
  assert.equal(w.held, w.covered.length);
  assert.equal(w.of, expected.length);
  // 70 s and 88 s fit in one window with 66 and 98 (64.5 → 94.5 holds walk, turn, idle, flight, fidget, look-at; 98 is out).
  assert.ok(w.covered.includes('flight') && w.covered.includes('walk'), JSON.stringify(w));
  for (const k of w.missing) assert.match(w.why[k], /first at|never|nearest/);
  // Nothing in the take outside the script: the best window inside it, said so.
  const short = bestWindow({ walk: [3] }, ['idle', 'walk'], { seconds: 30, take: 40, fps: 30, margin: 1.5, exclude: [{ from: 0, to: 40 }] });
  assert.equal(short.outsideScript, false);
  assert.match(short.note, /no window outside the script/);
  assert.match(short.why.idle, /never in the 40 s take/);
});

test('the hunt\'s line says what it kept: every kind, or N of M with the misses', () => {
  assert.equal(windowLine({ start: 64.2, held: 8, of: 8, missing: [], why: {}, outsideScript: true }, 30), 'the window at 64.200 s holds every expected kind (8), outside the day script');
  assert.match(windowLine({ start: 64.2, held: 6, of: 8, missing: ['rest', 'leg'], why: { rest: 'nearest at 11.0 s', leg: 'first at 98.0 s' }, outsideScript: true }, 30),
    /no 30 s window held every kind: kept 6 of 8 at 64\.200 s, outside the day script; missing rest \(nearest at 11\.0 s\), leg \(first at 98\.0 s\)/);
});

test('the companion on stage, from its own alive line; each kind\'s times in the take (the warm-up is not filmed)', () => {
  const raw = [
    { wall: 990, level: 'info', msg: "companion 'd3' alive on 'stand_idle' with fidgets [tail_flick]" },
    { wall: 995, level: 'debug', msg: "companion walk → 'walk_forward' (fade 0.3s, at seam)" },
    { wall: 1002.25, level: 'debug', msg: "companion walk → 'walk_forward' (fade 0.3s, at seam)" },
    { wall: 1003, level: 'debug', msg: 'gaze: looks at camera' },
  ];
  assert.equal(companionOf(raw), 'd3');
  assert.equal(companionOf([]), null);
  const times = kindTimes(raw, 1000, ['walk', 'lookAt']);
  assert.deepEqual(times.walk, [2.25]);
  assert.deepEqual(times.lookAt, [3]);
});

test('the coverage-led window: the earliest 30 s of the real take that holds every expected kind, with a margin', () => {
  const times = { idle: [12, 58], walk: [10, 56], turn: [41], rest: [44], flight: [60] };
  const w = bestWindow(times, ['idle', 'walk', 'turn', 'rest', 'flight'], { seconds: 30, take: 90, fps: 30, margin: 1.5 });
  assert.deepEqual(w.missing, []);
  assert.ok(w.start <= 41 - 1.5 + 1e-9 && w.start + 30 >= 60 + 1.5 - 1e-9, `window ${w.start}`);
  assert.equal(Math.round(w.start * 30), w.start * 30); // on the 1/30 s grid
  // Nothing holds them all: the window holding the most, earliest first, and what it lacks.
  const part = bestWindow({ idle: [5], walk: [4], turn: [80] }, ['idle', 'walk', 'turn', 'rest'], { seconds: 30, take: 90, fps: 30, margin: 1.5 });
  assert.deepEqual([...part.missing].sort(), ['rest', 'turn']);
  assert.equal(part.start, 0);
  // A take no longer than the window is the window.
  assert.equal(bestWindow({}, ['idle'], { seconds: 30, take: 30, fps: 30, margin: 1.5 }).start, 0);
});

test('capture stats tell a held frame from a dropped one: gaps, mean rate, the longest hold', () => {
  const s = captureStats([0, 0.033, 0.066, 0.5, 0.533], 1);
  assert.equal(s.frames, 5);
  assert.equal(s.meanFps, 5);
  assert.equal(s.maxGapMs, 434);
  assert.deepEqual(s.perSecond, [5]);
  assert.deepEqual(captureStats([0, 0.5, 1.2, 2.9], 3).perSecond, [2, 1, 1]);
  assert.equal(captureStats([], 2).frames, 0);
  assert.deepEqual(captureStats([], 2).perSecond, [0, 0]);
});

test('the timeline keeps the clip window, the clip at t=0 and a coverage', () => {
  const start = 1000;
  const raw = [
    { wall: 990, level: 'debug', msg: "companion start → 'stand_idle' (fade 0s, at seam)" },
    { wall: 999, level: 'debug', msg: "companion fidget → 'tail_flick' (fade 0.3s, at seam)" },
    { wall: 1002.25, level: 'debug', msg: "companion walk → 'walk_forward' (fade 0.3s, at seam)" },
    { wall: 1040, level: 'debug', msg: "companion return → 'stand_idle' (fade 0.2s, at seam)" },
  ];
  const tl = buildTimeline({ raw, startWall: start, seconds: 30, frameWalls: [1000, 1000.5], meta: { mode: 'calm' } });
  assert.equal(tl.schema, 'nakama-film-timeline/1');
  assert.equal(tl.mode, 'calm');
  assert.equal(tl.atStart.clip, 'tail_flick');
  assert.deepEqual(tl.preroll.map((e) => e.t), [-10, -1]);
  assert.deepEqual(tl.events.map((e) => e.t), [2.25]);
  assert.deepEqual(tl.coverage.walk, [2.25]);
  assert.equal(tl.capture.frames, 2);
});

test('sample and hold on the CFR grid: each tick shows the frame presented last, each frame written once', () => {
  const written = [];
  const s = new TickSampler(10, 10, (data) => { written.push(data); return `${data}.jpg`; });
  s.push(9.5, 'pre');          // before the take: on screen at t=0
  s.push(10.25, 'a');          // ticks 0, 0.1, 0.2 showed 'pre'
  s.push(10.26, 'a2');         // presented between two ticks: 'a' was never on the grid, never written
  s.push(10.5, 'b');           // ticks 0.3, 0.4 showed a2
  s.finish(10.8);              // ticks 0.5 .. 0.7 show b
  assert.deepEqual(s.ticks, ['pre.jpg', 'pre.jpg', 'pre.jpg', 'a2.jpg', 'a2.jpg', 'b.jpg', 'b.jpg', 'b.jpg']);
  assert.deepEqual(written, ['pre', 'a2', 'b']);
  assert.deepEqual(s.walls, [10.25, 10.26, 10.5]); // presented in the take, for the stats
});

test('the CFR plan: runs of one frame become one entry, the window is a slice of ticks', () => {
  const plan = tickPlan(['a.jpg', 'a.jpg', 'b.jpg', 'c.jpg', 'c.jpg', 'c.jpg'], 30, 1, 4);
  assert.match(plan.text, /^ffconcat version 1\.0\n/);
  // Each image is opened at the film's rate (H-F10: the image demuxer's default 1/25 s time base snapped 1/30 s entries
  // onto a 25 Hz grid, a duplicate every 6th output frame).
  assert.match(plan.text, /file 'a\.jpg'\noption framerate 30\nduration 0\.033333\nfile 'b\.jpg'\noption framerate 30\nduration 0\.033333\nfile 'c\.jpg'\noption framerate 30\nduration 0\.066667\n/);
  // The concat demuxer drops the last duration unless the last file is listed again (opened at the same rate).
  assert.match(plan.text, /file 'c\.jpg'\noption framerate 30\n$/);
  assert.equal(plan.ticks, 4);
  assert.equal(plan.distinct, 3); // the frames the film shows (a 30 fps film of a 30 cap in motion: about 30 a second)
  assert.throws(() => tickPlan([], 30, 0, 1), /no frame/);
});

test('60 distinct frames over 2 s reach the encoder as 60 distinct frames: no duplicate, and the film counts what it encoded', { skip: !hasFfmpeg() }, () => {
  const ff = resolveFfmpeg();
  const dir = mkdtempSync(join(tmpdir(), 'nakama-film-test-'));
  try {
    // Every frame its own picture (a gradient that shifts with the frame number).
    const made = spawnSync(ff.ffmpeg, ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', "nullsrc=s=64x36:r=30,geq=lum='mod(N*8+X*2\\,256)':cb=128:cr=128", '-frames:v', '60', '-q:v', '2', join(dir, 'f%06d.jpg')], { windowsHide: true });
    assert.equal(made.status, 0);
    const ticks = Array.from({ length: 60 }, (_, i) => `f${String(i + 1).padStart(6, '0')}.jpg`);
    const plan = tickPlan(ticks, 30, 0, 60);
    assert.equal(plan.distinct, 60);
    writeFileSync(join(dir, 'list.ffconcat'), plan.text);
    const out = join(dir, 'out.mp4');
    const fed = encodeClip({ ffmpeg: ff.ffmpeg, listFile: join(dir, 'list.ffconcat'), framesDir: dir, out, fps: 30, seconds: 2, width: 64, height: 36 });
    assert.equal(fed.frames, 60);
    assert.equal(fed.duplicates, 0);
    assert.equal(fed.distinct, plan.distinct); // distinctOnFilm is the encoder's count, and it matches the plan
    assert.equal(probe(ff.ffprobe, out).frames, 60);
  } finally {
    removeScratch(dir, tmpdir());
  }
});

test('the encoder\'s own count: runs of one checksum after the fps filter are one distinct frame', () => {
  const log = [
    '[Parsed_showinfo_1 @ 0] n:   0 pts:      0 pts_time:0       checksum:AAAAAAAA plane_checksum:[1 2 3]',
    '[Parsed_showinfo_1 @ 0] n:   1 pts:      1 pts_time:0.0333  checksum:AAAAAAAA plane_checksum:[1 2 3]',
    '[Parsed_showinfo_1 @ 0] n:   2 pts:      2 pts_time:0.0667  checksum:BBBBBBBB plane_checksum:[4 5 6]',
    'frame=    3 fps=0.0 q=-1.0 Lsize=       1kB',
  ].join('\n');
  assert.deepEqual(fedFrames(log), { frames: 3, distinct: 2, duplicates: 1 });
});

test('--hunt <s>: a longer real take, filmed from its coverage-led window; never shorter than the clip', () => {
  assert.equal(parseArgs(['--mode', 'calm', '--round', '2']).hunt, 0);
  assert.equal(parseArgs(['--mode', 'calm', '--round', '2', '--hunt', '240']).hunt, 240);
  assert.throws(() => parseArgs(['--mode', 'calm', '--round', '2', '--hunt', '20']), /--hunt/);
});

test('--chain <round>: the ground-to-air story into the chain folder; the life\'s wait and the energy are flags', () => {
  const a = parseArgs(['--chain', '--round', '1']);
  assert.equal(a.action, 'chain');
  assert.equal(a.round, 1);
  assert.equal(a.energy, 'lively');
  assert.equal(a.life, 120);
  assert.equal(a.fps, 30);
  assert.deepEqual(chainPaths('C:\\V', 2), { video: join('C:\\V', 'ground-to-air-r2.mp4'), timeline: join('C:\\V', 'ground-to-air-r2.timeline.json') });
  assert.equal(defaultChainDir().endsWith(join('Videos', 'Nakama', 'chain')), true);
  assert.equal(parseArgs(['--chain', '--round', '1', '--energy', 'hyper', '--life', '60']).life, 60);
  assert.throws(() => parseArgs(['--chain', '--round', '1', '--mode', 'calm']), /--chain takes no --mode/);
  assert.throws(() => parseArgs(['--chain']), /--round/);
});

test('the chain story: the air chain first, then the ground chain, each step a studio pick, ending on two spot requests (C7)', () => {
  const ids = CHAIN_STORY.map((s) => s.id);
  assert.deepEqual(ids, ['air', 'walk', 'turn left', 'turn right', 'sit', 'lie', 'sleep', 'startle', 'wake', 'perch', 'edge-sit']);
  assert.deepEqual(CHAIN_STORY[0].expect, ['stand_to_hover', 'hover', 'hover_to_fly', 'fly_forward', 'fly_to_hover', 'hover_to_stand']);
  assert.equal(CHAIN_STORY[0].pick, 'fly_forward'); // the air step: the cruise pick asks for a cruise across
  // CH-F6: the perch and the edge-sit are directed (the preview's spot op), never waited for (a visit is 10-25 min away).
  assert.deepEqual(CHAIN_STORY.at(-2).spot, { spot: 'facecam_lookout', settle: 'perch' });
  assert.deepEqual(CHAIN_STORY.at(-1).spot, { spot: 'facecam_lookout', settle: 'edge_sit' });
  assert.equal(CHAIN_STORY.at(-2).restOn, 'perch');
  assert.equal(CHAIN_STORY.at(-1).restOn, 'edge_sit');
  assert.equal(CHAIN_STORY.some((s) => !s.pick && !s.spot), false); // no life's wait left in the story
  assert.deepEqual(chainClips(), ['stand_idle', 'stand_to_hover', 'hover', 'hover_to_fly', 'fly_forward', 'fly_to_hover', 'hover_to_stand', 'walk_forward', 'turn_in_place_left_90', 'turn_in_place_right_90', 'stand_to_sit', 'sit_idle', 'sit_to_lie', 'lie_idle', 'lie_to_sleep', 'sleep', 'startle_up', 'sleep_to_lie', 'stand_to_perch', 'perch', 'perch_to_stand', 'stand_to_edge_sit', 'edge_sit']);
});

test('a spot step: the driver asks for the spot, reads the stage\'s `preview spot` answer, settles on the place\'s loop; a refusal is recorded', () => {
  const story = [
    { id: 'perch', spot: { spot: 'facecam_lookout', settle: 'perch' }, expect: ['stand_to_perch', 'perch'], restOn: 'perch', timeoutS: 40 },
    { id: 'edge-sit', spot: { spot: 'facecam_lookout', settle: 'edge_sit' }, expect: ['stand_to_edge_sit', 'edge_sit'], restOn: 'edge_sit', timeoutS: 40 },
  ];
  const d = new ChainDriver(story, { settleS: 1.5 });
  const raw = [];
  const at = (t, msg, level = 'debug') => raw.push({ t, level, msg });
  assert.deepEqual(d.tick(raw, 1), { spot: { spot: 'facecam_lookout', settle: 'perch' } });
  at(1.1, "preview spot 'facecam_lookout': goes to spot 'facecam_lookout', to perch there (fly, settle); held there until the next pick", 'info');
  at(2, "companion takeoff → 'stand_to_hover' (fade 0.3s, at seam)");
  at(12, "companion edge → 'stand_to_perch' (fade 0.3s, at seam)");
  at(14, "companion rest → 'perch' (fade 0.3s, at seam)");
  assert.deepEqual(d.tick(raw, 15), {}); // 1.0 s on its rest
  assert.deepEqual(d.tick(raw, 16), { spot: { spot: 'facecam_lookout', settle: 'edge_sit' } });
  at(16.1, "preview spot 'facecam_lookout': spot 'facecam_lookout': no drop edge of 'facecam_top' is long enough for 'edge_sit'", 'warn');
  assert.deepEqual(d.tick(raw, 17), { done: true });
  assert.deepEqual(d.steps.map((s) => s.outcome), ['settled', 'refused']);
  assert.match(d.steps[0].answer, /to perch there/);
  assert.match(d.steps[1].answer, /no drop edge of 'facecam_top'/);
  assert.deepEqual(d.steps[0].clips, ['stand_to_hover', 'stand_to_perch', 'perch']);
  assert.deepEqual(d.steps.map((s) => s.spot), [{ spot: 'facecam_lookout', settle: 'perch' }, { spot: 'facecam_lookout', settle: 'edge_sit' }]);
  // Refused at the spot step, so its clips are missing with the stage's own reason.
  const c = chainCoverage(d.steps, ['perch', 'edge_sit'], null, story);
  assert.match(c.missing.edge_sit, /refused at the 'edge-sit' step: spot 'facecam_lookout': no drop edge/);
});

test('the preview\'s spot message (C7): the bridge\'s channel and op, the settle only when there is one', () => {
  assert.deepEqual(spotMessage({ spot: 'facecam_lookout', settle: 'perch' }), { channel: 'nakama:preview', op: 'spot', spot: 'facecam_lookout', settle: 'perch' });
  assert.deepEqual(spotMessage({ spot: 'branch' }), { channel: 'nakama:preview', op: 'spot', spot: 'branch' });
});

test('the chain\'s longest take counts a spot step at its hard cap, as a pick', () => {
  const d = new ChainDriver([{ id: 'p', pick: 'a', expect: ['a'], restOn: 'a', timeoutS: 10 }, { id: 's', spot: { spot: 'x' }, expect: ['b'], restOn: 'b', timeoutS: 20 }]);
  assert.equal(d.maxSeconds(), 3 * 10 + 3 * 20);
  assert.equal(new ChainDriver([{ id: 'l', pick: null, expect: ['c'], restOn: null, timeoutS: 30 }]).maxSeconds(), 30);
});

test('the chain driver: send a pick, wait for its clips to settle on its rest, move on; a refusal or a timeout is recorded, never retried', () => {
  const story = [
    { id: 'walk', pick: 'walk_forward', expect: ['walk_forward'], restOn: 'stand_idle', timeoutS: 20 },
    { id: 'startle', pick: 'startle_up', expect: ['startle_up'], restOn: null, timeoutS: 10 },
    { id: 'sit', pick: 'stand_to_sit', expect: ['stand_to_sit'], restOn: 'sit_idle', timeoutS: 5 },
    { id: 'life', pick: null, expect: ['perch'], restOn: null, timeoutS: 30 },
  ];
  const d = new ChainDriver(story, { settleS: 1.5 });
  const raw = [];
  const at = (t, msg, level = 'debug') => raw.push({ t, level, msg });
  assert.deepEqual(d.tick(raw, 1), { send: 'walk_forward' });
  assert.deepEqual(d.tick(raw, 2), {}); // waiting
  at(2.1, "preview pick 'walk_forward': 'walk_forward' walks", 'info');
  at(2.2, "companion walk → 'walk_forward' (fade 0.3s, at seam)");
  at(5.0, "companion return → 'stand_idle' (fade 0.3s, at seam)");
  assert.deepEqual(d.tick(raw, 6), {}); // settling (1.0 s on its rest)
  assert.deepEqual(d.tick(raw, 7), { send: 'startle_up' }); // settled: the next step
  at(7.1, "preview pick 'startle_up': the model does not hold 'startle_up'", 'warn');
  assert.deepEqual(d.tick(raw, 8), { send: 'stand_to_sit' }); // refused: recorded, the story goes on
  assert.deepEqual(d.tick(raw, 13.5), { life: true }); // timed out: the life takes over for the last step
  at(20, "companion edge → 'stand_to_perch' (fade 0.3s, at seam)");
  at(22, "companion rest → 'perch' (fade 0.3s, at seam)");
  assert.deepEqual(d.tick(raw, 24), { done: true });
  const log = d.steps;
  assert.deepEqual(log.map((s) => s.outcome), ['settled', 'refused', 'timeout', 'seen']);
  assert.equal(log[1].answer, "the model does not hold 'startle_up'");
  assert.deepEqual(log[0].clips, ['walk_forward', 'stand_idle']);
  assert.equal(log[0].sentAt, 1);
});

test('the chain driver: a step still showing clips is never cut by its timeout (an edge waits for its loop\'s seam); a hard cap still ends it', () => {
  const story = [{ id: 'sleep', pick: 'lie_to_sleep', expect: ['lie_to_sleep', 'sleep'], restOn: 'sleep', timeoutS: 10 }];
  const d = new ChainDriver(story, { settleS: 1.5 });
  const raw = [];
  assert.deepEqual(d.tick(raw, 0), { send: 'lie_to_sleep' });
  raw.push({ t: 6.4, level: 'debug', msg: "companion edge → 'lie_to_sleep' (fade 0.3s, at seam)" });
  raw.push({ t: 14.5, level: 'debug', msg: "companion rest → 'sleep' (fade 0.3s, at seam)" });
  assert.deepEqual(d.tick(raw, 15), {}); // 15 s from the pick, but 0.5 s from its last clip: still going
  assert.deepEqual(d.tick(raw, 16.5), { done: true });
  assert.equal(d.steps[0].outcome, 'settled');
  // A step that keeps changing clips for ever is ended at three times its timeout.
  const busy = new ChainDriver([{ id: 'x', pick: 'a', expect: ['b'], restOn: 'b', timeoutS: 2 }], { settleS: 1.5 });
  const r2 = [];
  busy.tick(r2, 0);
  for (let t = 0.5; t < 7; t += 1) r2.push({ t, level: 'debug', msg: `companion fidget → '${t % 2 < 1 ? 'c' : 'd'}' (fade 0.3s, at seam)` });
  assert.deepEqual(busy.tick(r2, 5), {});
  assert.deepEqual(busy.tick(r2, 6.1), { done: true });
  assert.equal(busy.steps[0].outcome, 'timeout');
});

test('the wake is the engine\'s own route home: the story expects its first edge only, and records the rest', () => {
  const wake = CHAIN_STORY.find((s) => s.id === 'wake');
  assert.deepEqual(wake.expect, ['sleep_to_lie']);
  assert.equal(chainClips().includes('lie_to_stand'), false);
});

test('the chain\'s coverage: every clip of the story seen or missing, each miss with its reason', () => {
  const steps = [
    { id: 'air', pick: 'stand_to_hover', outcome: 'settled', clips: ['stand_to_hover', 'hover', 'fly_forward', 'hover', 'hover_to_stand', 'stand_idle'] },
    { id: 'startle', pick: 'startle_up', outcome: 'refused', answer: "the model does not hold 'startle_up'", clips: [] },
  ];
  const stageFlight = "legs of 1.44 u per cruise cycle at 0.6 u/s; crossfades: a leg with 'hover_to_fly' and 'fly_to_hover' would not fit (the landing area (1.471 u around the anchor) is narrower than half a fly leg (1.500 u)): crossfades instead";
  const c = chainCoverage(steps, ['stand_idle', 'stand_to_hover', 'hover', 'hover_to_fly', 'fly_forward', 'fly_to_hover', 'hover_to_stand', 'startle_up'], stageFlight);
  assert.deepEqual(c.seen, ['stand_idle', 'stand_to_hover', 'hover', 'fly_forward', 'hover_to_stand']);
  assert.deepEqual(Object.keys(c.missing), ['hover_to_fly', 'fly_to_hover', 'startle_up']);
  assert.match(c.missing.hover_to_fly, /crossfaded on this stage: .*narrower than half a fly leg/);
  assert.match(c.missing.startle_up, /refused at the 'startle' step: the model does not hold 'startle_up'/);
});

test('the contact sheet: six evenly spaced picks per clip, one row per mode in the contract order', () => {
  assert.deepEqual(sheetTimes(30, 6), [2.5, 7.5, 12.5, 17.5, 22.5, 27.5]);
  const rows = sheetRows('V', 1, (p) => !p.includes('lively'), false);
  assert.deepEqual(rows.missing, [join('V', 'lively-r1.mp4')]);
  assert.equal(rows.ready, false);
  const partial = sheetRows('V', 1, (p) => !p.includes('lively'), true);
  assert.equal(partial.ready, true);
  assert.deepEqual(partial.rows.map((r) => r.mode), ['calm', 'hyper']);
});

test('streamer mode holds the take when its marker exists, and nothing else does', () => {
  assert.equal(streamerModeHeld('R', (p) => p === join('R', '.system', 'streamer-mode')), true);
  assert.equal(streamerModeHeld('R', () => false), false);
  assert.equal(streamerModeHeld(null, () => true), false);
});

test('the overlay link names the persona, the one world and the frame cap (the app reads fps=30|60)', () => {
  const u = new URL(overlayUrl('http://127.0.0.1:5000', 30));
  assert.equal(u.pathname, '/overlay/avatar');
  assert.equal(u.searchParams.get('persona'), 'film');
  assert.equal(u.searchParams.get('world'), WORLD_ID);
  assert.equal(u.searchParams.get('fps'), '30');
});

test('honest labels: the take-off after a left turn clip is a clip (a launch-hyper take lost it at 00:02.74)', () => {
  // That take's own line: a negative heading printed as '+-90.0', and the take-off was read as a plain log.
  const r7 = classify("companion takeoff → 'stand_to_hover' (fade 0s, at seam, heading +-90.0 deg from the turn clip)");
  assert.equal(r7.kind, 'clip');
  assert.equal(r7.clip, 'stand_to_hover');
  assert.equal(r7.turnedDeg, -90);
  const now = classify("companion takeoff → 'stand_to_hover' (fade 0s, at seam, heading -90.0 deg from the turn clip)");
  assert.equal(now.kind, 'clip');
  assert.equal(now.turnedDeg, -90);
  const log = animationLog({ clip: 'launch-hyper-r8.mp4', fps: 30, seconds: 6, atStart: null, events: [
    { t: 0, kind: 'clip', clip: 'turn_in_place_right_90', reason: 'fidget', fade: 0.3 },
    { t: 2.74, ...now, msg: "companion takeoff → 'stand_to_hover' (fade 0s, at seam, heading -90.0 deg from the turn clip)" },
  ] });
  assert.deepEqual(log.clips.map((c) => [c.clip, c.from, c.why]), [['turn_in_place_right_90', 0, 'fidget'], ['stand_to_hover', 2.74, 'takeoff']]);
});

test('the face-cam box outline: drawn in films and proofs only, at its declared screen rect, scaled to the film', () => {
  const world = { obstacles: [
    { id: 'facecam', kind: 'box', screen: { canvasPx: [1920, 1080], rectPx: { x: [1408, 1888], y: [778, 1048] }, debugOutline: true } },
    { id: 'rock', kind: 'box' },
    { id: 'quiet', kind: 'box', screen: { canvasPx: [1920, 1080], rectPx: { x: [0, 10], y: [0, 10] }, debugOutline: false } },
  ] };
  const css = outlineLayer(world, { width: 1920, height: 1080 });
  assert.match(css, /left:1408px;top:778px;width:480px;height:270px/);
  assert.equal((css.match(/position:fixed/g) ?? []).length, 1); // only the box that asks for it
  // Declared at 1080p, filmed at 720p: scaled.
  assert.match(outlineLayer(world, { width: 1280, height: 720 }), /left:938.67px;top:518.67px;width:320px;height:180px/);
  assert.equal(outlineLayer({ obstacles: [] }, { width: 1920, height: 1080 }), null);
  assert.equal(outlineLayer(null, { width: 1920, height: 1080 }), null);
});

test('row 10: a take runs to the end of the last action it starts (a Hyper take ended mid-look_around)', () => {
  const raw = [
    { wall: 100, msg: "companion start → 'stand_idle' (fade 0s, at seam)" },
    { wall: 125, msg: "companion fidget → 'look_around' (fade 0.3s, at seam)" },
    { wall: 133.5, msg: "companion return → 'stand_idle' (fade 0.3s, at seam)" },
    { wall: 140, msg: "companion takeoff → 'stand_to_hover' (fade 0s, at seam)" },
    { wall: 143.5, msg: "companion hover → 'hover' (fade 0.4s, at seam)" },
  ];
  const changes = clipChanges(raw, 100);
  assert.deepEqual(changes.map((c) => [c.t, c.clip, c.reason, c.fade]), [[0, 'stand_idle', 'start', 0], [25, 'look_around', 'fidget', 0.3], [33.5, 'stand_idle', 'return', 0.3], [40, 'stand_to_hover', 'takeoff', 0], [43.5, 'hover', 'hover', 0.4]]);
  // A 30 s take ends inside look_around: it runs on to the look's end AND the fade back to the stand (never a
  // cut stop), 33.5 + 0.3 s.
  assert.deepEqual(actionEnd(changes, 30), { end: 33.8, whole: true, clip: 'look_around' });
  // On a loop it stops where it is; a take-off runs to the hover, its fade in included.
  assert.deepEqual(actionEnd(changes, 20), { end: 20, whole: true, clip: 'stand_idle' });
  assert.equal(actionEnd(changes, 41).end, 43.9);
  // Inside the fade back to a loop: the stop is still playing, so it runs to the fade's end.
  assert.deepEqual(actionEnd(changes, 33.6), { end: 33.8, whole: true, clip: 'look_around' });
  // Past what the take holds, it is cut and says so.
  assert.deepEqual(actionEnd(changes, 30, 32), { end: 32, whole: false, clip: 'look_around' });
  assert.equal(actionWhole(raw, 100, 30), false);
  assert.equal(actionWhole(raw, 100, 33.6), false); // the stop fade is still playing
  assert.equal(actionWhole(raw, 100, 34), true);
  assert.equal(actionWhole(raw, 100, 44), true);
  // Slice E (the Hyper r8d take ended 0.3 s into a curious_tilt the life drew the instant wing_settle ended): a take never
  // ends inside a newly drawn action. A new action that starts inside the stop's fade ends the film at its start.
  const tail = clipChanges([
    { wall: 28.47, msg: "companion fidget → 'wing_settle' (fade 0.3s, at seam)" },
    { wall: 32.47, msg: "companion return → 'stand_idle' (fade 0.3s, at seam)" },
    { wall: 32.47, msg: "companion fidget → 'curious_tilt' (fade 0.3s, at seam)" },
  ], 0);
  assert.deepEqual(actionEnd(tail, 30.5, 40), { end: 32.47, whole: true, clip: 'wing_settle' });
  // Inside the fade, a little later: the same rule (the new action's start).
  const later = clipChanges([
    { wall: 28.47, msg: "companion fidget → 'wing_settle' (fade 0.3s, at seam)" },
    { wall: 32.47, msg: "companion return → 'stand_idle' (fade 0.3s, at seam)" },
    { wall: 32.6, msg: "companion fidget → 'curious_tilt' (fade 0.3s, at seam)" },
  ], 0);
  assert.equal(actionEnd(later, 30.5, 40).end, 32.6);
  // A new action after the fade is over is not this one's: the film still ends at the fade's end.
  const after = clipChanges([
    { wall: 28.47, msg: "companion fidget → 'wing_settle' (fade 0.3s, at seam)" },
    { wall: 32.47, msg: "companion return → 'stand_idle' (fade 0.3s, at seam)" },
    { wall: 33.5, msg: "companion fidget → 'curious_tilt' (fade 0.3s, at seam)" },
  ], 0);
  assert.equal(actionEnd(after, 30.5, 40).end, 32.77);
  // Straight from one action into the next (a crossfade, no loop between): the film ends where the new one starts.
  const straight = clipChanges([{ wall: 28.47, msg: "companion fidget → 'wing_settle' (fade 0.3s, at seam)" }, { wall: 32.47, msg: "companion fidget → 'curious_tilt' (fade 0.3s, at seam)" }], 0);
  assert.equal(actionEnd(straight, 30.5, 40).end, 32.47);
  // A Hyper take: the film ended at 32.49 s on the walk's own last frame, the stop fade (0.3 s) and stand cut.
  const walk = [{ wall: 0, msg: "companion walk → 'walk_forward' (fade 0.6s, at seam)" }, { wall: 4, msg: "companion return → 'stand_idle' (fade 0.3s, at seam)" }];
  assert.equal(actionEnd(clipChanges(walk, 0), 3, 10).end, 4.3);
  assert.deepEqual([...LOOP_REASONS].sort(), ['hover', 'rest', 'return', 'start']);
  assert.equal(TAIL_MAX_S, 12);
});

test('honest labels: a full authored cruise is told apart from a crossfaded cruise leg', () => {
  assert.deepEqual(classify('companion leg: cruise 3.00 u in 7.10 s (edges whole)'), { kind: 'leg', leg: 'cruise', distance: 3, seconds: 7.1, edges: 'whole' });
  assert.deepEqual(classify('companion leg: cruise 1.44 u in 3.20 s (edges crossfaded)'), { kind: 'leg', leg: 'cruise', distance: 1.44, seconds: 3.2, edges: 'crossfaded' });
  const text = labelsText(animationLog({ clip: 'c.mp4', fps: 30, seconds: 20, events: [
    { t: 1, kind: 'leg', msg: 'companion leg: cruise 3.00 u in 7.10 s (edges whole)' },
    { t: 12, kind: 'leg', msg: 'companion leg: cruise 1.44 u in 3.20 s (edges crossfaded)' },
    { t: 15, kind: 'leg', msg: 'companion leg: drift 0.80 u in 2.00 s' },
  ] }));
  assert.match(text, /00:01\.00 {2}f30 {2}flight leg: a FULL AUTHORED CRUISE 3\.00 u in 7\.10 s \(hover_to_fly, fly_forward, fly_to_hover, each whole\)/);
  assert.match(text, /00:12\.00 {2}f360 {2}flight leg: a CROSSFADED cruise 1\.44 u in 3\.20 s/);
  assert.match(text, /00:15\.00 {2}f450 {2}flight leg: drift 0\.80 u in 2\.00 s/);
});

test('the engine\'s turn and leg lines become events the coverage counts (a pivot is a turn; a leg is a flight leg)', () => {
  assert.deepEqual(classify('companion turn: -90.0 deg in 1.00 s (facing)'), { kind: 'turn', degrees: -90, seconds: 1, why: 'facing' });
  assert.deepEqual(classify('companion leg: drift 0.75 u in 2.10 s'), { kind: 'leg', leg: 'drift', distance: 0.75, seconds: 2.1 });
  const c = coverage([
    { t: 2, kind: 'turn', degrees: 90, seconds: 1, why: 'walk' },
    { t: 5, kind: 'leg', leg: 'drift', distance: 0.8, seconds: 2 },
    { t: 7, kind: 'clip', category: 'turn', clip: 'turn_in_place_left_90' },
  ], ['turn', 'leg']);
  assert.deepEqual(c.turn, [2, 7]);
  assert.deepEqual(c.leg, [5]);
  assert.deepEqual(c.missing, []);
});

test('a flight leg is expected where the stage allows flight, with the reason when it does not; cruise legs noted', () => {
  const card = { clips: [{ name: 'walk_forward' }], behaviour: { walk: {}, flight: {}, director: { energy: {} } } };
  const legs = producible(card, 'calm', 'everywhere', 'legs of 2.64 u per cruise cycle at 0.6 u/s, flight x [-1.46, 1.46]');
  assert.ok(legs.expected.includes('leg'));
  const hover = producible(card, 'calm', 'everywhere', "hover only: the landing area (0.500 u around the anchor) is narrower than half a fly leg (1.320 u)");
  assert.ok(hover.expected.includes('leg')); // it drifts in the hover
  assert.match(hover.notExpected.cruise, /not available on this stage: the landing area/);
  const off = producible(card, 'calm', 'everywhere', 'off: the stage has no room to fly');
  assert.ok(!off.expected.includes('leg') && !off.expected.includes('flight'));
  assert.match(off.notExpected.leg, /not available on this stage: the stage has no room to fly/);
  assert.match(producible(card, 'calm', 'ground', null).notExpected.leg, /range ground/);
  // Without the stage line (an old build), a leg is expected wherever flight is.
  assert.ok(producible(card, 'calm', 'everywhere', null).expected.includes('leg'));
});

test('the stage\'s flight line, from the overlay telemetry', () => {
  assert.equal(stageFlightOf([{ msg: "companion 'd3': flight on this stage: hover only: x" }, { msg: "companion 'd3': flight on this stage: legs of 2.64 u" }]), 'legs of 2.64 u');
  assert.equal(stageFlightOf([]), null);
});

// CH-F2 (the first chain film: a black sky). The overlay's :root is `color-scheme: dark`; a frame whose scheme differs from
// its embedder's is painted opaque by Chromium (rgb 18,18,18, probed). Every film is on black now, but the frame must stay
// transparent so the overlay composites as OBS shows it.
test('the chain\'s frame page declares the overlay\'s dark scheme, so the frame is never painted opaque under it', () => {
  const html = framedPage('http://127.0.0.1:1/overlay/avatar?preview=1');
  assert.match(html, /<meta name="color-scheme" content="dark">/);
  assert.match(html, /:root\{color-scheme:dark\}/);
});

test('the take carries every kind\'s count and times for the WHOLE take, not just the window (a reviewer of a 30 s window sees what the take held)', () => {
  const raw = [
    { wall: 1004, level: 'debug', msg: "companion fidget → 'tail_flick' (fade 0.3s, at seam)" },
    { wall: 1090, level: 'debug', msg: "companion takeoff → 'stand_to_hover' (fade 0.3s, at seam)" },
    { wall: 1200, level: 'debug', msg: "companion fidget → 'look_around' (fade 0.3s, at seam)" },
  ];
  const kinds = takeKinds(kindTimes(raw, 1000, ['idle', 'fidget', 'flight']), ['idle', 'fidget', 'flight']);
  assert.deepEqual(kinds.fidget, { count: 2, times: [4, 200] });
  assert.deepEqual(kinds.flight, { count: 1, times: [90] });
  assert.equal(kinds.idle.count, kinds.idle.times.length);
});

// The held-open scratch stack for a live review session (`--serve --mode <energy>`): the arguments, the links it
// prints, what ends a session, the teardown order, and the ports it never takes.
test('--serve --mode <energy> parses; 30 fps and 14:00 by default; a round, a proof, the chain or a sheet are refused with it', () => {
  const a = parseArgs(['--serve', '--mode', 'hyper']);
  assert.equal(a.action, 'serve');
  assert.equal(a.mode, 'hyper');
  assert.equal(a.fps, 30);
  assert.equal(a.hour, 14);
  assert.equal(parseArgs(['--serve', '--mode', 'calm', '--hour', '20']).hour, 20);
  assert.throws(() => parseArgs(['--serve']), /--mode must be one of/);
  assert.throws(() => parseArgs(['--serve', '--mode', 'sleepy']), /--mode must be one of/);
  for (const extra of [['--round', '7'], ['--proof', 'walk-calm'], ['--chain'], ['--sheet', '7'], ['--hunt', '300']]) {
    assert.throws(() => parseArgs(['--serve', '--mode', 'hyper', ...extra]), /--serve takes/, extra.join(' '));
  }
});

test('the session\'s links: the studio and the overlay a streamer pastes (the film persona, the one world, the frame cap, no preview hooks)', () => {
  const u = serveUrls('http://127.0.0.1:5123', 30);
  assert.equal(u.studio, 'http://127.0.0.1:5123/companions');
  const o = new URL(u.overlay);
  assert.equal(o.pathname, '/overlay/avatar');
  assert.equal(o.search, '?persona=film&world=obs_stage_facecam&fps=30');
  // The take's world when it is another, and the overlay as the scratch daemon serves it too (the parity check's two ports).
  const v = serveUrls('http://127.0.0.1:5123', 30, { world: 'obs_stage_stone', daemonOrigin: 'http://127.0.0.1:6123' });
  assert.equal(new URL(v.overlay).searchParams.get('world'), 'obs_stage_stone');
  assert.equal(new URL(v.overlayDaemon).origin, 'http://127.0.0.1:6123');
  assert.equal(new URL(v.overlayDaemon).searchParams.get('world'), 'obs_stage_stone');
});

test('a session ends on a `stop` line, on stdin closing, or on SIGINT; other lines do not end it; no listener is left', async () => {
  const run = async (act) => {
    const input = new PassThrough(), signals = new EventEmitter();
    const held = holdUntilStop({ input, signals });
    let ended = null;
    held.then((r) => { ended = r; });
    input.write('hello\n');
    await new Promise((ok) => setImmediate(ok));
    assert.equal(ended, null);
    act(input, signals);
    const reason = await held;
    assert.equal(signals.listenerCount('SIGINT'), 0);
    return reason;
  };
  assert.equal(await run((i) => i.write('  STOP \n')), 'stop');
  assert.equal(await run((i) => i.end()), 'stdin closed');
  assert.equal(await run((_, s) => s.emit('SIGINT')), 'SIGINT');
});

test('the teardown runs in the reverse of the start (the preview, then the daemon, then the scratch), and past a stop that fails', async () => {
  const said = [], stops = new Stops((m) => said.push(m));
  const ran = [];
  stops.push('scratch', () => { ran.push('scratch'); });
  stops.push('daemon', async () => { ran.push('daemon'); throw new Error('no answer'); });
  stops.push('preview', async () => { ran.push('preview'); });
  assert.deepEqual(await stops.run(), ['preview', 'daemon (failed)', 'scratch']);
  assert.deepEqual(ran, ['preview', 'daemon', 'scratch']);
  assert.match(said[0], /stop daemon failed: no answer/);
  assert.deepEqual(await stops.run(), []); // once only
});

test('the stack never takes the user\'s daemon (3737) or the desktop UI\'s port (1421)', () => {
  assert.deepEqual([...RESERVED_PORTS].sort(), [1421, 3737]);
  assert.equal(isReservedPort(3737), true);
  assert.equal(isReservedPort(1421), true);
  assert.equal(isReservedPort(50123), false);
});

// 2026-10-28: every video ships with its animation history, so a reviewer labels movements by the real clip names.
test('the animation list: each clip from its start to the next (the one playing at 0:00 included), with frames, why and its fade; pivots, legs and gaze as notes', () => {
  const tl = {
    clip: 'calm-r7.mp4', fps: 30, seconds: 30,
    atStart: { t: -0.104, kind: 'clip', reason: 'return', clip: 'stand_idle', fade: 0.3, msg: "companion return → 'stand_idle' (fade 0.3s, at seam)" },
    events: [
      { t: 7.897, kind: 'clip', reason: 'fidget', clip: 'look_around', fade: 0.3, msg: "companion fidget → 'look_around' (fade 0.3s, at seam)" },
      { t: 15.896, kind: 'clip', reason: 'return', clip: 'stand_idle', fade: 0.3, msg: "companion return → 'stand_idle' (fade 0.3s, at seam)" },
      { t: 20.5, kind: 'turn', msg: 'companion turn: -90.0 deg in 1.29 s (walk)' },
      { t: 28.5, kind: 'lookAt', msg: 'gaze: looks at peek_grass (idle)' },
    ],
  };
  const log = animationLog(tl);
  assert.deepEqual(log.clips.map((c) => [c.clip, c.from, c.to, c.fromFrame, c.toFrame]), [
    ['stand_idle', 0, 7.897, 0, 237], ['look_around', 7.897, 15.896, 237, 477], ['stand_idle', 15.896, 30, 477, 900],
  ]);
  assert.equal(log.clips[0].why, 'return (already playing at 0:00)');
  assert.deepEqual(log.notes.map((n) => [n.t, n.text]), [[20.5, 'pivot -90.0 deg in 1.29 s (walk)'], [28.5, 'gaze: looks at peek_grass (idle)']]);
  const text = labelsText(log);
  assert.match(text, /^calm-r7\.mp4 · 30 s at 30 fps/);
  assert.match(text, /00:07\.90 – 00:15\.90 {2}f237–f477 {2}look_around {2}fidget, fade 0\.3 s, 8\.0 s/);
  assert.match(text, /00:20\.50 {2}f615 {2}pivot -90\.0 deg/);
  // A take with nothing at its start or no events still lists what it can, never throws.
  assert.deepEqual(animationLog({ clip: 'x.mp4', fps: 30, seconds: 5, events: [] }).clips, []);
});

// Full-speed judging: the film takes 60 fps beside 30, and a take says whether it PRESENTED at
// its rate (the compositor's presented frames, not the CFR file, which repeats frames to fill its grid), so a 60 fps film
// of a page that presented 30 is named for what it is. Plus the 0.5x export: every captured frame shown once, at half the
// rate, no interpolation.
test('--fps takes 60 (the overlay link carries it), and a take presents at its rate when every second of its moving span does (95%)', () => {
  const a = parseArgs(['--mode', 'hyper', '--round', '9', '--fps', '60']);
  assert.equal(a.fps, 60);
  assert.match(overlayUrl('http://127.0.0.1:1', a.fps), /[?&]fps=60(&|$)/);
  assert.equal(a.half, false);
  assert.equal(parseArgs(['--mode', 'hyper', '--round', '9', '--fps', '60', '--half']).half, true);
  assert.equal(parseArgs(['--proof', 'launch-hyper', '--round', '9', '--fps', '60', '--half']).half, true);
  const even = (n, seconds) => Array.from({ length: Math.round(n * seconds) }, (_, i) => i / n);
  assert.deepEqual(captureStats(even(60, 10), 10, 60).presents, { fps: 60, meanFps: 60, fullSeconds: 10, span: [0, 10], ok: true });
  assert.deepEqual(captureStats(even(30, 10), 10, 60).presents, { fps: 60, meanFps: 30, fullSeconds: 0, span: null, ok: false }); // a 30 page filmed at 60
  assert.equal(captureStats(even(57, 10), 10, 60).presents.ok, true); // 95% of 60
  assert.equal(captureStats(even(56, 10), 10, 60).presents.ok, false);
  assert.equal(captureStats(even(30, 10), 10, 30).presents.ok, true);
  // The launch take measured: 60 a second through the motion, then the governor's rest rate (10) once it stands: that rest
  // is the page's own (nothing moves), so the take presents at its rate over its moving span.
  const launch = [...even(60, 16), ...even(10, 6).map((t) => 16 + t)];
  assert.deepEqual(captureStats(launch, 22, 60).presents, { fps: 60, meanFps: 46.364, fullSeconds: 16, span: [0, 16], ok: true });
  // A dip inside the moving span is not presenting at the rate.
  const dip = [...even(60, 5), ...even(30, 1).map((t) => 5 + t), ...even(60, 4).map((t) => 6 + t)];
  assert.equal(captureStats(dip, 10, 60).presents.ok, false);
  assert.equal(captureStats(even(30, 10), 10).presents, undefined); // no rate asked: no verdict (old callers)
});

test('the 0.5x export shows every captured frame once at half the rate (no interpolation, no dropped frame)', () => {
  const args = halfSpeedArgs({ input: 'in.mp4', out: 'out.mp4', fps: 60 });
  const vf = args[args.indexOf('-vf') + 1];
  assert.equal(vf, 'setpts=2*PTS');
  assert.equal(args.includes('-r'), false); // ffmpeg refuses -r beside passthrough; the doubled timestamps halve the rate
  assert.equal(args[args.indexOf('-fps_mode') + 1], 'passthrough');
  assert.ok(!args.join(' ').includes('minterpolate') && !args.join(' ').includes('framerate='), 'no interpolation');
  assert.equal(args[args.length - 1], 'out.mp4');
});
