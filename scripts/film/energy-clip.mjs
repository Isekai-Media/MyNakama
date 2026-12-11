#!/usr/bin/env node
/**
 * Energy clips on film (contract C2): one take of D3 on the OBS overlay route in one energy.
 *
 *   node scripts/film/energy-clip.mjs --mode calm|lively|hyper --round <n> [--fps 30]
 *        [--seconds 30] [--warmup 5] [--hour 14] [--out-dir <dir>] [--force]
 *   node scripts/film/energy-clip.mjs --sheet <round> [--out-dir <dir>] [--sheet-out <png>] [--partial]
 *   node scripts/film/energy-clip.mjs --chain --round <n> [--energy lively] [--life 120] [--out-dir <dir>] [--force]
 *   node scripts/film/energy-clip.mjs --proof <id> --round <n> [--out-dir <dir>] [--force]
 *   node scripts/film/energy-clip.mjs --serve --mode calm|lively|hyper   (the held-open scratch stack, lib/serve.mjs)
 *
 * --proof films ONE complete action (lib/proof.mjs: a walk with its arrival and planted brake per mode, Calm's launch,
 * air turn and landing, Lively's landing, Hyper's launch and wake, the cruise guard, Calm's quiet look in a stand) as a short serial take through the
 * studio preview, into ~/Videos/Nakama/proof/<id>-r<n>.mp4; its sidecar names the action's frames, or the gap and why.
 *
 * --chain films the ground-to-air story (lib/chain.mjs) as one take of the overlay as the studio's preview: the air
 * chain, the ground chain, then the life's perch and edge-sit, into ~/Videos/Nakama/chain/ground-to-air-r<n>.mp4 with
 * its timeline (each step's pick, answer, clips and outcome; every clip of the story seen or missing with why).
 *
 * The local hour is pinned by timezone (default 14:00) so every round films the same light and the same daily mood;
 * the overlay is filmed on black, as OBS shows it before the game is under it. Exit 3 = held for
 * stream.
 *
 * A take builds a UI snapshot into its own %TEMP% folder, starts a scratch daemon (own data dir, free port) and a
 * preview server for the snapshot, opens /overlay/avatar?persona=film&world=obs_stage_facecam at 1920x1080 with the
 * companion at its natural 240 px, the named energy and range Everywhere, films the frames the overlay presents in
 * real time, and writes <mode>-r<round>.mp4 (CFR H.264) and <mode>-r<round>.timeline.json to the clips folder
 * (default ~/Videos/Nakama/energy-clips). Everything it started is stopped and its scratch deleted by named file.
 * It refuses to start while the workspace's take flag is set, in the workspace NAKAMA_FILM_WORKSPACE names (unset: no check).
 * Contact sheets go to NAKAMA_FILM_SHEET_DIR, or to scripts/film/sheets/ in the checkout (gitignored).
 */
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { RANGE, SIZE, STAGE, chainPaths, clipPaths, defaultChainDir, defaultClipsDir, parseArgs, sheetPath } from './lib/args.mjs';
import { CHAIN_STORY, ChainDriver, chainClips, chainCoverage } from './lib/chain.mjs';
import { PROOFS, ProofDriver, defaultProofDir, proofActions, proofPaths, motionWindows } from './lib/proof.mjs';
import { timezoneForHour } from './lib/clock.mjs';
import { buildTimeline, kindTimes, takeKinds, windowPresents } from './lib/timeline.mjs';
import { encodeClip, probe, encodeHalfSpeed } from './lib/encode.mjs';
import { tickPlan } from './lib/sampler.mjs';
import { KINDS, bestWindow, companionOf, producible, scriptSpans, stageFlightOf, windowLine } from './lib/coverage.mjs';
import { fontFile, renderSheet, sheetRows } from './lib/sheet.mjs';
import { freePort, removeScratch, resolveFfmpeg, resolvePlaywright, sheetDir, streamerModeHeld, treeOf, workspaceRoot } from './lib/machine.mjs';
import { buildSnapshot, overlayUrl, reportActive, startDaemon, startPreview } from './lib/stack.mjs';
import { outlineLayer, takeClip } from './lib/capture.mjs';
import { Stops, holdUntilStop, serveUrls, assetNames, parityLine } from './lib/serve.mjs';
import { actionEnd, clipChanges } from './lib/whole.mjs';
import { writeLabels } from './lib/labels.mjs';
import { V1Driver, V1_SHOTS, defaultV1Dir, v1Counts, v1Paths } from './lib/v1.mjs';

const NAKAMA_ROOT = resolve(import.meta.dirname, '..', '..');
const HELD_FOR_STREAM = 3;
/** Lead-in and settle kept around each event in a coverage-led window, seconds. */
const WINDOW_MARGIN_S = 1.5;

/** The species package's own card (read only, once per companion); null when it cannot be read. */
const cards = new Map();
function cardOf(companion) {
  if (!cards.has(companion)) {
    try { cards.set(companion, JSON.parse(readFileSync(join(NAKAMA_ROOT, 'library', 'props', companion ?? '', 'creature.json'), 'utf8'))); }
    catch { cards.set(companion, null); }
  }
  return cards.get(companion);
}

/** The kinds a mode can produce on this stage: the card, the energy, the range and the stage's own flight line (the
 *  overlay's telemetry); every kind when the card cannot be read. */
function producibleFor(raw, energy) {
  const companion = companionOf(raw), card = cardOf(companion);
  if (!card) return { expected: [...KINDS], notExpected: { note: `the companion's card could not be read (${companion ?? 'unknown'})` } };
  return producible(card, energy, RANGE, stageFlightOf(raw));
}
const say = (msg) => process.stdout.write(`[film] ${msg}\n`);

/**
 * The stack itself, started in order (the UI snapshot into the scratch, the scratch daemon in the energy, the preview
 * server); each part's stop is pushed on `stops` as it starts, so a teardown runs the reverse. Shared by a film and
 * `--serve`: the same stack.
 */
async function bootStack({ scratch, energy, hour, stops, world, size, committed = false }) {
  const timezone = timezoneForHour(hour);
  const tree = treeOf(NAKAMA_ROOT);
  // The V1 film: the committed bundle (packages/ui/dist, built from HEAD at merge time), served read-only; never a snapshot of
  // a working tree someone else is editing. Every other take: a snapshot of this tree into its own scratch.
  const ui = committed ? join(NAKAMA_ROOT, 'packages', 'ui', 'dist') : join(scratch, 'ui');
  if (committed) {
    if (!existsSync(join(ui, 'index.html'))) throw new Error(`no committed bundle at ${ui}: build it first`);
    say(`the committed bundle ${ui} (HEAD ${tree.head}${tree.uiDirty ? '; packages/ui source differs from HEAD, not filmed' : ''})`);
  } else {
    say(`snapshot of the UI tree ${tree.head}${tree.uiDirty ? ' (packages/ui differs from HEAD)' : ''} → ${scratch}`);
    buildSnapshot(NAKAMA_ROOT, ui);
  }
  const daemonPort = await freePort();
  const panelPort = await freePort();
  // The daemon serves the overlay from this take's bundle (NAKAMA_UI_DIST) on the take's world (parity: the studio and every link on one stage).
  const daemon = await startDaemon({ nakamaRoot: NAKAMA_ROOT, scratch, port: daemonPort, panelPort, energy, timezone, world, uiDist: ui, ...(size === undefined ? {} : { size }) });
  stops.push('daemon', daemon.stop);
  say(`scratch daemon on :${daemonPort} (the overlay from ${committed ? 'the committed bundle' : 'the snapshot'}; world ${world})`);
  const server = await startPreview({ nakamaRoot: NAKAMA_ROOT, snapshotDir: ui, port: panelPort, daemonPort, scratch });
  stops.push('preview', server.stop);
  return { timezone, tree, daemon, server };
}

/**
 * The stack a film runs on, started and always stopped: a UI snapshot, a scratch daemon in the energy, the preview server
 * and the overlay's link; `run` gets them and films. Scratch is deleted by named file whatever happens.
 */
async function withStack({ name, energy, hour, fps, world, preview = false, size, committed = false }, run) {
  const playwright = resolvePlaywright();
  const scratch = await mkdtemp(join(tmpdir(), `nakama-film-${name}-`));
  const framesDir = join(scratch, 'frames');
  await mkdir(framesDir);
  const stops = new Stops(say);
  const cleanup = () => stops.run();
  const onSignal = () => { cleanup().finally(() => { removeScratch(scratch, tmpdir()); process.exit(130); }); };
  process.once('SIGINT', onSignal);
  try {
    const { timezone, tree, daemon, server } = await bootStack({ scratch, energy, hour, stops, world, size, committed });
    const url = overlayUrl(server.origin, fps, { preview, world });
    say(`overlay ${url} (${energy}, ${RANGE}, local hour ${hour} via ${timezone})`);
    // The bundle this take films (every take carries its hash line, as --serve does).
    const served = assetNames(await (await fetch(url)).text().catch(() => ''));
    say(`assets :${new URL(url).port} ${served.join(', ') || 'none read'} (the take's snapshot of ${tree.head}${tree.uiDirty ? ', packages/ui differs from HEAD' : ''})`);
    const outline = outlineLayer(JSON.parse(readFileSync(join(NAKAMA_ROOT, 'library', 'worlds', world, 'scene.json'), 'utf8')), STAGE);
    if (outline) say(`${world}: the debug outline drawn (films and proofs only)`);
    return await run({ playwright, timezone, tree, framesDir, url, outline, served, daemonUrl: daemon.url, onActive: () => reportActive(daemon.url), stop: cleanup });
  } finally {
    await cleanup();
    process.removeListener('SIGINT', onSignal);
    const files = removeScratch(scratch, tmpdir());
    say(`scratch removed (${files} files)`);
  }
}

/** Someone at the keys every this often while a session is held (the overlay hears a live presence, as in a take). */
const SERVE_ACTIVE_MS = 20_000;

/**
 * `--serve`: the same scratch stack, held open for a person (a live review session), never the user's daemon. It prints
 * the studio and overlay links, holds until a `stop` line, stdin closing or SIGINT, then tears down in the reverse of
 * the start: the preview, the daemon, then the scratch.
 */
/** The take presents at its rate, or does not (timeline.captureStats). */
const presentsLine = (c) => {
  const p = c.presents;
  if (!p) return 'no rate asked';
  const span = p.span ? `, s ${p.span[0]}-${p.span[1]} at the rate (${p.fullSeconds} s)` : '';
  return `presents at ${p.fps} fps through its moving span: ${p.ok ? 'yes' : 'NO'} (${p.meanFps} a second over the window${span})`;
};

async function serve(args) {
  const scratch = await mkdtemp(join(tmpdir(), `nakama-film-serve-${args.mode}-`));
  const stops = new Stops(say);
  stops.push('scratch', () => { say(`scratch removed (${removeScratch(scratch, tmpdir())} files)`); });
  // SIGINT during the boot still tears down whatever started; once held, SIGINT ends the hold instead.
  const onBootSignal = () => { stops.run().finally(() => process.exit(130)); };
  process.once('SIGINT', onBootSignal);
  let ended = 'boot failed';
  try {
    const { timezone, daemon, server } = await bootStack({ scratch, energy: args.mode, hour: args.hour, stops, world: args.world });
    process.removeListener('SIGINT', onBootSignal);
    const urls = serveUrls(server.origin, args.fps, { world: args.world, daemonOrigin: daemon.url });
    const active = setInterval(() => { reportActive(daemon.url).catch(() => {}); }, SERVE_ACTIVE_MS);
    stops.push('presence', () => clearInterval(active));
    await reportActive(daemon.url).catch(() => {});
    say(`serving ${args.mode}, ${RANGE} on a scratch daemon (its clock pinned to local hour ${args.hour} via ${timezone}; a browser keeps its own)`);
    say(`studio  ${urls.studio}`);
    say(`overlay ${urls.overlay}`);
    say(`overlay (the daemon) ${urls.overlayDaemon}`);
    // Parity as a line of evidence: the bundle each port serves, by its hashed asset names.
    const served = async (url) => ({ port: new URL(url).port, names: assetNames(await (await fetch(url)).text().catch(() => '')) });
    const [preview, own] = await Promise.all([served(urls.overlay), served(urls.overlayDaemon)]).catch(() => [{ port: '?', names: [] }, { port: '?', names: [] }]);
    say(`assets :${preview.port} ${preview.names.join(', ') || 'none read'}`);
    say(`assets :${own.port} ${own.names.join(', ') || 'none read'}`);
    say(parityLine(preview, own));
    say('type stop (or close stdin, or Ctrl+C) to end the session');
    ended = await holdUntilStop({ input: process.stdin, signals: process });
  } finally {
    process.removeListener('SIGINT', onBootSignal);
    say(`session ended (${ended}): tearing down`);
    const ran = await stops.run();
    say(`stopped: ${ran.join(' → ')}`);
    process.stdin.destroy();
  }
}

async function take(args, ff) {
  const clipsDir = args.outDir ? resolve(args.outDir) : defaultClipsDir();
  const out = clipPaths(clipsDir, args.mode, args.round);
  if (!args.force && (existsSync(out.video) || existsSync(out.timeline))) throw new Error(`${out.video} already exists; pass --force to film it again`);
  await mkdir(clipsDir, { recursive: true });
  await withStack({ name: `${args.mode}-r${args.round}`, energy: args.mode, hour: args.hour, fps: args.fps, world: args.world }, async (st) => {
    const { playwright, timezone, tree, framesDir, url } = st;
    // What this mode can produce, from the species' own card (read once the companion is on stage).
    const canOf = (raw) => producibleFor(raw, args.mode);
    // A hunt may stop once a window outside the day script holds every kind the mode can produce.
    const enough = (raw, startWall, elapsed) => {
      const { expected } = canOf(raw);
      const w = bestWindow(kindTimes(raw, startWall, expected), expected, { seconds: args.seconds, take: elapsed, fps: args.fps, margin: WINDOW_MARGIN_S, exclude: scriptSpans(raw, startWall, elapsed) });
      return w.missing.length === 0 && w.outsideScript !== false;
    };
    const shot = await takeClip({
      playwright, url, outline: st.outline, timezone, seconds: args.seconds, maxSeconds: args.hunt || args.seconds, fps: args.fps,
      enough: args.hunt ? enough : null, warmup: args.warmup, framesDir, onActive: st.onActive, log: say,
    });
    await st.stop();

    const { expected, notExpected } = canOf(shot.raw);
    const inTake = kindTimes(shot.raw, shot.startWall, expected);
    const script = scriptSpans(shot.raw, shot.startWall, shot.takeSeconds);
    const window = args.hunt
      ? bestWindow(inTake, expected, { seconds: args.seconds, take: shot.takeSeconds, fps: args.fps, margin: WINDOW_MARGIN_S, exclude: script })
      : { start: 0 };
    if (args.hunt) say(windowLine(window, args.seconds));
    // Row 10: the film runs to the end of the action playing at its planned end, inside what the take holds.
    const tail = actionEnd(clipChanges(shot.raw, shot.startWall), window.start + args.seconds, shot.takeSeconds);
    const filmSeconds = Math.round((tail.end - window.start) * args.fps) / args.fps;
    if (filmSeconds > args.seconds) say(`row 10: the film runs ${(filmSeconds - args.seconds).toFixed(2)} s past ${args.seconds} s to finish '${tail.clip}'`);
    if (!tail.whole) say(`row 10 finding: '${tail.clip}' is still playing at the take's end (${shot.takeSeconds} s): cut`);
    const from = Math.round(window.start * args.fps);
    const plan = tickPlan(shot.sampler.ticks, args.fps, from, Math.round(filmSeconds * args.fps));
    const listFile = join(framesDir, 'list.ffconcat');
    await writeFile(listFile, plan.text);
    const startWall = shot.startWall + from / args.fps;
    const frameWalls = shot.sampler.walls.filter((w) => w >= startWall && w < startWall + filmSeconds);
    say(`encoding ${plan.ticks} ticks (${plan.distinct} distinct, ${frameWalls.length} presented frames) to CFR ${args.fps}${args.hunt ? `, the window at ${window.start.toFixed(3)} s of a ${shot.takeSeconds} s take` : ''}`);
    const fed = encodeClip({ ffmpeg: ff.ffmpeg, listFile, framesDir, out: out.video, fps: args.fps, seconds: filmSeconds, width: STAGE.width, height: STAGE.height });
    if (fed.distinct !== plan.distinct) say(`film finding: the encoder was fed ${fed.distinct} distinct frames, the list planned ${plan.distinct}`);
    const probed = probe(ff.ffprobe, out.video);
    const neverInTake = expected.filter((k) => inTake[k].length === 0);
    const timeline = buildTimeline({
      raw: [...shot.raw, ...shot.pageErrors.map((e) => ({ ...e, level: 'error', msg: `page error: ${e.msg}` }))].sort((a, b) => a.wall - b.wall),
      startWall,
      seconds: filmSeconds,
      frameWalls,
      expected,
      meta: {
        clip: `${args.mode}-r${args.round}.mp4`, mode: args.mode, round: args.round, fps: args.fps,
        world: args.world, range: RANGE, size: SIZE, stage: STAGE, route: '/overlay/avatar', backdrop: 'black',
        hour: args.hour, timezone, warmup: args.warmup, startedAt: new Date(startWall * 1000).toISOString(),
        tree, gpu: shot.gpu, visibility: shot.visibility, probe: probed, distinctOnFilm: fed.distinct, distinctInPlan: plan.distinct,
        producible: { expected, notExpected },
        take: {
          selection: args.hunt ? 'the coverage-led window of one longer real take (unedited, contiguous)' : 'the whole take',
          seconds: shot.takeSeconds, windowStart: window.start, huntMax: args.hunt || null, script,
          lastAction: { planned: args.seconds, filmed: filmSeconds, clip: tail.clip, whole: tail.whole }, // row 10
          window: args.hunt ? { held: window.held, of: window.of, covered: window.covered, missing: window.missing, why: window.why, outsideScript: window.outsideScript, ...(window.note ? { note: window.note } : {}) } : null,
          firstInTake: Object.fromEntries(expected.map((k) => [k, inTake[k][0] ?? null])),
          kinds: takeKinds(inTake, expected), // every kind's count and times over the whole take
          neverInTake,
        },
      },
    });
    if (args.hunt) for (const k of neverInTake) say(`director finding: no ${k} in the whole ${shot.takeSeconds} s take, though ${args.mode} can produce one`);
    await writeFile(out.timeline, `${JSON.stringify(timeline, null, 2)}\n`);
    say(`ffprobe: ${probed.codec} (${probed.profile}) ${probed.width}x${probed.height} r=${probed.rFrameRate} avg=${probed.avgFrameRate} frames=${probed.frames} ${probed.pixFmt} ${probed.duration.toFixed(3)} s`);
    say(`timeline: ${timeline.events.length} events; presented ${timeline.capture.frames} frames (${timeline.capture.meanFps} fps, longest hold ${timeline.capture.maxGapMs} ms); ${presentsLine(timeline.capture)}; missing kinds: ${timeline.coverage.missing.join(', ') || 'none'}`);
    say(`wrote ${out.video}`);
    if (args.half) say(`wrote ${encodeHalfSpeed({ ffmpeg: ff.ffmpeg, input: out.video, fps: args.fps })} (0.5x: every frame of the ${args.fps} fps capture once, at ${args.fps / 2} fps)`);
    say(`wrote ${out.timeline}`);
    say(`wrote ${writeLabels(out.timeline)}`);
  });
}

/** The chain film: the story's picks sent through the preview bridge, the whole take on film. */
async function chainFilm(args, ff) {
  const dir = args.outDir ? resolve(args.outDir) : defaultChainDir();
  const out = chainPaths(dir, args.round);
  if (!args.force && (existsSync(out.video) || existsSync(out.timeline))) throw new Error(`${out.video} already exists; pass --force to film it again`);
  await mkdir(dir, { recursive: true });
  const driver = new ChainDriver(CHAIN_STORY, { lifeTimeoutS: args.life });
  // The longest the story may take: every step at its hard cap (lib/chain.mjs), never past 15 minutes; it ends sooner.
  const maxSeconds = Math.min(900, driver.maxSeconds() + 30);
  await withStack({ name: `chain-r${args.round}`, energy: args.energy, hour: args.hour, fps: args.fps, world: args.world, preview: true }, async (st) => {
    const drive = async ({ raw, startWall, elapsed, send, spot }) => {
      const tl = raw.map((r) => ({ t: r.wall - startWall, level: r.level, msg: r.msg })).filter((r) => r.t >= 0);
      const a = driver.tick(tl, elapsed);
      if (a.send) { say(`chain ${elapsed} s: the '${driver.current.id}' step, pick '${a.send}'`); await send(a.send); }
      if (a.spot) { say(`chain ${elapsed} s: the '${driver.current.id}' step, spot '${a.spot.spot}'${a.spot.settle ? ` (${a.spot.settle})` : ''}`); await spot(a.spot); }
      if (a.life) say(`chain ${elapsed} s: the '${driver.current.id}' step, the life's turn (up to ${args.life} s)`);
      return !!a.done;
    };
    const shot = await takeClip({
      playwright: st.playwright, url: st.url, outline: st.outline, timezone: st.timezone, seconds: 1, maxSeconds, fps: args.fps,
      drive, framed: true, warmup: args.warmup, framesDir: st.framesDir, onActive: st.onActive, log: say,
    });
    await st.stop();
    const seconds = shot.takeSeconds;
    const plan = tickPlan(shot.sampler.ticks, args.fps, 0, seconds * args.fps);
    const listFile = join(st.framesDir, 'list.ffconcat');
    await writeFile(listFile, plan.text);
    const frameWalls = shot.sampler.walls.filter((w) => w >= shot.startWall && w < shot.startWall + seconds);
    say(`encoding ${plan.ticks} ticks (${plan.distinct} distinct, ${frameWalls.length} presented frames) to CFR ${args.fps}: the whole ${seconds} s take`);
    const fed = encodeClip({ ffmpeg: ff.ffmpeg, listFile, framesDir: st.framesDir, out: out.video, fps: args.fps, seconds, width: STAGE.width, height: STAGE.height });
    if (fed.distinct !== plan.distinct) say(`film finding: the encoder was fed ${fed.distinct} distinct frames, the list planned ${plan.distinct}`);
    const probed = probe(ff.ffprobe, out.video);
    for (const step of driver.steps) if (!step.outcome) { step.outcome = 'cut'; step.endedAt = seconds; }
    const { seen, missing } = chainCoverage(driver.steps, chainClips(), stageFlightOf(shot.raw));
    const timeline = buildTimeline({
      raw: [...shot.raw, ...shot.pageErrors.map((e) => ({ ...e, level: 'error', msg: `page error: ${e.msg}` }))].sort((a, b) => a.wall - b.wall),
      startWall: shot.startWall, seconds, frameWalls,
      meta: {
        clip: `ground-to-air-r${args.round}.mp4`, chain: true, energy: args.energy, round: args.round, fps: args.fps,
        world: args.world, range: RANGE, size: SIZE, stage: STAGE, route: '/overlay/avatar?preview=1 (framed: the studio preview bridge)', backdrop: 'black',
        hour: args.hour, timezone: st.timezone, warmup: args.warmup, startedAt: new Date(shot.startWall * 1000).toISOString(),
        tree: st.tree, gpu: shot.gpu, visibility: shot.visibility, probe: probed, distinctOnFilm: fed.distinct, distinctInPlan: plan.distinct,
        story: { steps: driver.steps, seen, missing, stageFlight: stageFlightOf(shot.raw) },
      },
    });
    await writeFile(out.timeline, `${JSON.stringify(timeline, null, 2)}\n`);
    for (const step of driver.steps) say(`step '${step.id}': ${step.outcome}${step.answer ? ` (${step.answer})` : ''}; clips ${step.clips.join(', ') || 'none'}`);
    say(`chain: ${seen.length} of ${chainClips().length} clips on film${Object.keys(missing).length ? `; missing ${Object.entries(missing).map(([c, why]) => `${c} (${why})`).join('; ')}` : ''}`);
    say(`ffprobe: ${probed.codec} (${probed.profile}) ${probed.width}x${probed.height} r=${probed.rFrameRate} avg=${probed.avgFrameRate} frames=${probed.frames} ${probed.pixFmt} ${probed.duration.toFixed(3)} s`);
    say(`capture: ${presentsLine(timeline.capture)}`);
    say(`wrote ${out.video}`);
    if (args.half) say(`wrote ${encodeHalfSpeed({ ffmpeg: ff.ffmpeg, input: out.video, fps: args.fps })} (0.5x: every frame of the ${args.fps} fps capture once, at ${args.fps / 2} fps)`);
    say(`wrote ${out.timeline}`);
    say(`wrote ${writeLabels(out.timeline)}`);
  });
}

/** A proof: one complete action, the whole short take on film, its frames named (or its gap) in the sidecar. */
async function proofFilm(args, ff) {
  const proof = PROOFS[args.proof];
  const dir = args.outDir ? resolve(args.outDir) : defaultProofDir();
  const out = proofPaths(dir, args.proof, args.round);
  if (!args.force && (existsSync(out.video) || existsSync(out.timeline))) throw new Error(`${out.video} already exists; pass --force to film it again`);
  await mkdir(dir, { recursive: true });
  const driver = new ProofDriver(proof);
  const maxSeconds = Math.min(600, driver.maxSeconds() + 30);
  await withStack({ name: `proof-${args.proof}-r${args.round}`, energy: proof.energy, hour: args.hour, fps: args.fps, world: args.world, preview: true }, async (st) => {
    let tl = [];
    const drive = async ({ raw, startWall, elapsed, send, spot, hour, fly }) => {
      // Lines from before the take are kept: a need may read the director's phase from the warm-up (the day script).
      tl = raw.map((r) => ({ t: r.wall - startWall, level: r.level, msg: r.msg }));
      const a = driver.tick(tl, elapsed);
      if (a.send) { say(`proof ${elapsed} s: the '${driver.current.id}' step, pick '${a.send}'`); await send(a.send); }
      if (a.spot) { say(`proof ${elapsed} s: the '${driver.current.id}' step, spot '${a.spot.spot}'`); await spot(a.spot); }
      if (a.hour !== undefined) { say(`proof ${elapsed} s: the '${driver.current.id}' step, hour ${a.hour}`); await hour(a.hour); }
      if (a.fly) { say(`proof ${elapsed} s: the '${driver.current.id}' step, fly to x ${a.fly.x}, height ${a.fly.height}${a.fly.z === undefined ? '' : `, z ${a.fly.z}`}`); await fly(a.fly); }
      return !!a.done;
    };
    const shot = await takeClip({
      playwright: st.playwright, url: st.url, outline: st.outline, timezone: st.timezone, seconds: 1, maxSeconds, fps: args.fps,
      drive, framed: true, warmup: args.warmup, framesDir: st.framesDir, onActive: st.onActive, log: say,
    });
    await st.stop();
    const seconds = shot.takeSeconds;
    const plan = tickPlan(shot.sampler.ticks, args.fps, 0, seconds * args.fps);
    const listFile = join(st.framesDir, 'list.ffconcat');
    await writeFile(listFile, plan.text);
    const frameWalls = shot.sampler.walls.filter((w) => w >= shot.startWall && w < shot.startWall + seconds);
    const fed = encodeClip({ ffmpeg: ff.ffmpeg, listFile, framesDir: st.framesDir, out: out.video, fps: args.fps, seconds, width: STAGE.width, height: STAGE.height });
    if (fed.distinct !== plan.distinct) say(`film finding: the encoder was fed ${fed.distinct} distinct frames, the list planned ${plan.distinct}`);
    const probed = probe(ff.ffprobe, out.video);
    for (const step of driver.steps) if (!step.outcome) { step.outcome = 'cut'; step.endedAt = seconds; }
    const all = shot.raw.map((r) => ({ t: r.wall - shot.startWall, level: r.level, msg: r.msg }));
    const actions = proofActions(proof, driver.steps, all, args.fps);
    // Each flight's own presenting verdict (its take-off to the end of its landing), whatever the rests drew.
    const frameTimes = frameWalls.map((w) => w - shot.startWall);
    const motion = motionWindows(actions, all).map((w) => ({ ...w, presents: windowPresents(frameTimes, w.from, w.to, args.fps) }));
    const timeline = buildTimeline({
      raw: [...shot.raw, ...shot.pageErrors.map((e) => ({ ...e, level: 'error', msg: `page error: ${e.msg}` }))].sort((a, b) => a.wall - b.wall),
      startWall: shot.startWall, seconds, frameWalls,
      meta: {
        clip: `${args.proof}-r${args.round}.mp4`, proof: args.proof, energy: proof.energy, round: args.round, fps: args.fps,
        world: args.world, range: RANGE, size: SIZE, stage: STAGE, route: '/overlay/avatar?preview=1 (framed: the studio preview bridge)', backdrop: 'black',
        hour: args.hour, timezone: st.timezone, warmup: args.warmup, startedAt: new Date(shot.startWall * 1000).toISOString(),
        tree: st.tree, gpu: shot.gpu, visibility: shot.visibility, probe: probed, distinctOnFilm: fed.distinct, distinctInPlan: plan.distinct,
        actions, motion, steps: driver.steps, stageFlight: stageFlightOf(shot.raw),
      },
    });
    await writeFile(out.timeline, `${JSON.stringify(timeline, null, 2)}
`);
    for (const a of actions) say(`action '${a.id}': ${a.outcome}${a.gap ? ` (${a.gap})` : ''}; ${a.marks.map((m) => `${m.label} @${m.frame}`).join(', ') || 'no marks'}`);
    for (const m of motion) say(`motion '${m.id}' ${m.from.toFixed(2)}-${m.to.toFixed(2)} s: ${presentsLine({ presents: m.presents })}`);
    say(`ffprobe: ${probed.codec} (${probed.profile}) ${probed.width}x${probed.height} r=${probed.rFrameRate} avg=${probed.avgFrameRate} frames=${probed.frames} ${probed.pixFmt} ${probed.duration.toFixed(3)} s`);
    say(`capture: ${presentsLine(timeline.capture)}`);
    say(`wrote ${out.video}`);
    if (args.half) say(`wrote ${encodeHalfSpeed({ ffmpeg: ff.ffmpeg, input: out.video, fps: args.fps })} (0.5x: every frame of the ${args.fps} fps capture once, at ${args.fps / 2} fps)`);
    say(`wrote ${out.timeline}`);
    say(`wrote ${writeLabels(out.timeline)}`);
  });
}

/** The scratch daemon's own routes, as the studio calls them (never the user's daemon). */
async function daemonCall(daemonUrl, method, path, body) {
  const res = await fetch(`${daemonUrl}${path}`, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${text}`);
  return text ? JSON.parse(text) : null;
}

/**
 * The V1 state-machine film (lib/v1.mjs): one shot as one take on the committed bundle, framed as the studio's preview
 * (its picks and spots), with the daemon's own routes for the rest: the companion settings (energy, size), the silent test
 * alert (contract S1, as the studio's test buttons send it) and the maneuver (contract M1). Its counts in the sidecar.
 */
async function v1Film(args, ff) {
  const shot = V1_SHOTS[args.shot];
  const dir = args.outDir ? resolve(args.outDir) : defaultV1Dir();
  const out = v1Paths(dir, args.shot, args.round);
  if (!args.force && (existsSync(out.video) || existsSync(out.timeline))) throw new Error(`${out.video} already exists; pass --force to film it again`);
  await mkdir(dir, { recursive: true });
  const driver = new V1Driver(shot);
  const maxSeconds = Math.min(900, driver.maxSeconds() + 30);
  await withStack({ name: `v1-${args.shot}-r${args.round}`, energy: shot.energy, hour: args.hour, fps: args.fps, world: args.world, preview: true, size: shot.size, committed: true }, async (st) => {
    const call = (method, path, body) => daemonCall(st.daemonUrl, method, path, body);
    const drive = async ({ raw, startWall, elapsed, send, spot }) => {
      const tl = raw.map((r) => ({ t: r.wall - startWall, level: r.level, msg: r.msg }));
      const a = driver.tick(tl, elapsed);
      const id = driver.current?.id;
      try {
        if (a.pick) { say(`v1 ${elapsed} s: '${id}', pick '${a.pick}'`); await send(a.pick); }
        if (a.spot) { say(`v1 ${elapsed} s: '${id}', spot '${a.spot.spot}'`); await spot(a.spot); }
        if (a.settings) {
          const now = await call('GET', '/api/settings');
          await call('PUT', '/api/settings', { companion: { ...now.companion, ...a.settings } });
          say(`v1 ${elapsed} s: '${id}', companion ${JSON.stringify(a.settings)}`);
        }
        if (a.alert) { const r = await call('POST', '/api/avatar/alert', { kind: a.alert, user: 'FilmViewer', voice: { provider: 'web-speech' }, speak: false }); say(`v1 ${elapsed} s: '${id}', alert '${a.alert}' (silent): ${JSON.stringify(r)}`); }
        if (a.maneuver) { const r = await call('POST', '/api/avatar/maneuver', { clip: a.maneuver }); say(`v1 ${elapsed} s: '${id}', maneuver '${a.maneuver}': ${JSON.stringify(r)}`); }
      } catch (e) {
        say(`v1 ${elapsed} s: '${id}' could not be sent: ${e.message}`);
        if (driver.current && !driver.current.outcome) driver.end(driver.current, `not sent: ${e.message}`, elapsed);
      }
      return !!a.done;
    };
    const shotTake = await takeClip({
      playwright: st.playwright, url: st.url, outline: st.outline, timezone: st.timezone, seconds: 1, maxSeconds, fps: args.fps,
      drive, framed: true, warmup: args.warmup, framesDir: st.framesDir, onActive: st.onActive, log: say,
    });
    await st.stop();
    const seconds = shotTake.takeSeconds;
    const plan = tickPlan(shotTake.sampler.ticks, args.fps, 0, seconds * args.fps);
    const listFile = join(st.framesDir, 'list.ffconcat');
    await writeFile(listFile, plan.text);
    const frameWalls = shotTake.sampler.walls.filter((w) => w >= shotTake.startWall && w < shotTake.startWall + seconds);
    const fed = encodeClip({ ffmpeg: ff.ffmpeg, listFile, framesDir: st.framesDir, out: out.video, fps: args.fps, seconds, width: STAGE.width, height: STAGE.height });
    if (fed.distinct !== plan.distinct) say(`film finding: the encoder was fed ${fed.distinct} distinct frames, the list planned ${plan.distinct}`);
    const probed = probe(ff.ffprobe, out.video);
    for (const step of driver.steps) if (!step.outcome) { step.outcome = 'cut'; step.endedAt = seconds; }
    const counts = v1Counts(driver.steps, frameWalls.map((w) => w - shotTake.startWall));
    const timeline = buildTimeline({
      raw: [...shotTake.raw, ...shotTake.pageErrors.map((e) => ({ ...e, level: 'error', msg: `page error: ${e.msg}` }))].sort((a, b) => a.wall - b.wall),
      startWall: shotTake.startWall, seconds, frameWalls,
      meta: {
        clip: `v1-${args.shot}-r${args.round}.mp4`, v1: args.shot, energy: shot.energy, size: shot.size, round: args.round, fps: args.fps,
        world: args.world, range: RANGE, stage: STAGE, route: '/overlay/avatar?preview=1 (framed: the studio preview bridge)', backdrop: 'black',
        bundle: { committed: 'packages/ui/dist', assets: st.served, tree: st.tree },
        hour: args.hour, timezone: st.timezone, warmup: args.warmup, startedAt: new Date(shotTake.startWall * 1000).toISOString(),
        gpu: shotTake.gpu, visibility: shotTake.visibility, probe: probed, distinctOnFilm: fed.distinct, distinctInPlan: plan.distinct,
        steps: driver.steps, counts,
      },
    });
    await writeFile(out.timeline, `${JSON.stringify(timeline, null, 2)}\n`);
    for (const s of driver.steps) say(`step '${s.id}' @${s.sentAt}-${s.endedAt} s: ${s.outcome}${s.landed ? ` (${s.landed.clip} after ${s.landed.after} s${s.landed.startle ? ', after the startle' : ''})` : ''}${s.answer ? ` [${s.answer}]` : ''}; clips ${s.clips.join(', ') || 'none'}`);
    say(`counts: interrupts ${counts.interrupts.landed} landed of ${counts.interrupts.fired} fired (${counts.interrupts.startled} after a startle); maneuvers ${counts.maneuvers.ok} admitted, ${counts.maneuvers.played} played of ${counts.maneuvers.asked} asked${counts.maneuvers.refused.length ? ` (refused: ${counts.maneuvers.refused.join('; ')})` : ''}; frames under 60 fps ${counts.frames.under60} of ${counts.frames.intervals} intervals in ${counts.frames.windows} motion steps (worst ${counts.frames.worstMs} ms)`);
    say(`ffprobe: ${probed.codec} (${probed.profile}) ${probed.width}x${probed.height} r=${probed.rFrameRate} avg=${probed.avgFrameRate} frames=${probed.frames} ${probed.pixFmt} ${probed.duration.toFixed(3)} s`);
    say(`capture: ${presentsLine(timeline.capture)}`);
    say(`wrote ${out.video}`);
    say(`wrote ${out.timeline}`);
    say(`wrote ${writeLabels(out.timeline)}`);
  });
}

async function sheet(args, ff) {
  const clipsDir = args.outDir ? resolve(args.outDir) : defaultClipsDir();
  const { rows, missing, ready } = sheetRows(clipsDir, args.round, existsSync, args.partial);
  if (!ready) throw new Error(`the sheet needs every clip of round ${args.round}; missing: ${missing.join(', ')}${rows.length ? ' (--partial renders the rows that exist)' : ''}`);
  const out = args.sheetOut ? resolve(args.sheetOut) : sheetPath(sheetDir(NAKAMA_ROOT), args.round);
  await mkdir(resolve(out, '..'), { recursive: true });
  const scratch = await mkdtemp(join(tmpdir(), `nakama-film-sheet-r${args.round}-`));
  try {
    renderSheet({ ffmpeg: ff.ffmpeg, rows, duration: (v) => probe(ff.ffprobe, v).duration, out, scratch, label: existsSync(fontFile()) });
    say(`wrote ${out} (${rows.length} rows${missing.length ? `; missing ${missing.join(', ')}` : ''})`);
  } finally {
    removeScratch(scratch, tmpdir());
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (streamerModeHeld(workspaceRoot())) {
    say("held for stream: the workspace's take flag is set; nothing started");
    process.exitCode = HELD_FOR_STREAM;
    return;
  }
  if (args.action === 'serve') { await serve(args); return; } // films nothing: no ffmpeg
  const ff = resolveFfmpeg();
  if (args.action === 'sheet') await sheet(args, ff);
  else if (args.action === 'chain') await chainFilm(args, ff);
  else if (args.action === 'proof') await proofFilm(args, ff);
  else if (args.action === 'v1') await v1Film(args, ff);
  else await take(args, ff);
}

main().catch((e) => {
  process.stderr.write(`[film] ${e.message}\n`);
  process.exitCode = 1;
});

