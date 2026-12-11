/**
 * The capture recipe's arguments and names (contract C2). Pure.
 *   every action below also takes [--world obs_stage_facecam] (the judged face-cam stage, the one filmable world)
 *   take:  --mode calm|lively|hyper --round <n> [--fps 30] [--seconds 30] [--warmup 5] [--hour 14]
 *          [--hunt <max s>] [--out-dir <dir>] [--force]
 *   sheet: --sheet <round> [--out-dir <dir>] [--sheet-out <png>] [--partial]
 *   chain: --chain --round <n> [--energy calm|lively|hyper] [--life <max s>] [--fps 30] [--warmup 5] [--hour 14]
 *          [--out-dir <dir>] [--force]   (the ground-to-air chain film, lib/chain.mjs)
 *   proof: --proof <id> --round <n> [--fps 30] [--warmup 5] [--hour 14] [--out-dir <dir>] [--force]
 *          (one complete action, its entry, the action and its recovery, lib/proof.mjs; the energy is the proof's own)
 *   serve: --serve --mode calm|lively|hyper [--fps 30] [--hour 14]
 *          (the held-open scratch stack for a live session, lib/serve.mjs: prints the studio and overlay links, holds until
 *          a `stop` line, stdin closing or SIGINT, then tears it down; films nothing)
 */
import { homedir } from 'node:os';
import { join } from 'node:path';
import { PROOFS } from './proof.mjs';
import { V1_FPS, V1_SHOTS } from './v1.mjs';

export const MODES = ['calm', 'lively', 'hyper'];
/**
 * The worlds a take is filmed on (`--world`). The judged one is the
 * empty OBS scene with the streamer's face-cam as a solid box, `obs_stage_facecam`: the world of every take, chain,
 * proof and `--serve`, its lookout on the face-cam's top included (the chain's place). Every film is on black, as
 * the overlay is in OBS before the game shows under it.
 */
export const WORLDS = ['obs_stage_facecam'];
export const WORLD_ID = 'obs_stage_facecam';
export const RANGE = 'everywhere';
/** The companion size pref: 1 = the species' natural height, D3's `behaviour.stage.heightPx` 240 px. */
export const SIZE = 1;
export const STAGE = { width: 1920, height: 1080 };
/** Only 30 today: the file is CFR 30 whatever the overlay draws. */
/** 60 beside 30, for the full-speed proof windows (and their 0.5x export, `--half`). */
export const FPS = [30, 60];
export const SHEET = { columns: 6, series: 'Energy clips 2026-10-26' };

const DEFAULTS = { fps: 30, seconds: 30, warmup: 5, hour: 14 };
/** The longest hunt: ten minutes of real take (its frames are bounded by the CFR grid, lib/sampler.mjs). */
const MAX_HUNT_SECONDS = 600;

export const defaultClipsDir = () => join(homedir(), 'Videos', 'Nakama', 'energy-clips');
/** The chain films (`~/Videos/Nakama/chain/ground-to-air-r<n>.mp4`). */
export const defaultChainDir = () => join(homedir(), 'Videos', 'Nakama', 'chain');
/** How long a story's life step waits, seconds (default and bounds). The default story has none since C7: its perch and edge-sit are spot requests. */
const LIFE = { seconds: 120, min: 10, max: 600 };

export function chainPaths(dir, round) {
  const base = join(dir, `ground-to-air-r${round}`);
  return { video: `${base}.mp4`, timeline: `${base}.timeline.json` };
}

export function clipPaths(dir, mode, round) {
  const base = join(dir, `${mode}-r${round}`);
  return { video: `${base}.mp4`, timeline: `${base}.timeline.json` };
}

export function sheetPath(dir, round) {
  return join(dir, `${SHEET.series} — contact sheet r${round}.png`);
}

function whole(name, value, min, max) {
  const n = Number(value);
  if (!Number.isInteger(n) || n < min || (max !== undefined && n > max)) throw new Error(`${name} must be a whole number from ${min}${max !== undefined ? ` to ${max}` : ' up'} (got ${value})`);
  return n;
}

/** The flags a take and the chain share: the frame rate, the world, the warmup and the hour. */
function common(flags) {
  const fps = whole('--fps', flags['--fps'] ?? DEFAULTS.fps, 1);
  if (!FPS.includes(fps)) throw new Error(`--fps must be one of ${FPS.join(', ')}`);
  const world = flags['--world'] ?? WORLD_ID;
  if (!WORLDS.includes(world)) throw new Error(`--world must be one of ${WORLDS.join(', ')}`);
  return {
    fps, world, half: flags['--half'] === true,
    warmup: whole('--warmup', flags['--warmup'] ?? DEFAULTS.warmup, 0, 600),
    hour: whole('--hour', flags['--hour'] ?? DEFAULTS.hour, 0, 23),
  };
}

export function parseArgs(argv) {
  const flags = {};
  const BOOL = new Set(['--force', '--partial', '--chain', '--serve', '--half']);
  const VALUE = new Set(['--mode', '--round', '--fps', '--seconds', '--hunt', '--warmup', '--hour', '--out-dir', '--sheet', '--sheet-out', '--energy', '--life', '--proof', '--world', '--v1']);
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (BOOL.has(a)) flags[a] = true;
    else if (VALUE.has(a)) {
      if (i + 1 >= argv.length) throw new Error(`${a} needs a value`);
      flags[a] = argv[++i];
    } else throw new Error(`unknown argument ${a}`);
  }
  const outDir = flags['--out-dir'] ?? null;
  // --serve: the held-open scratch stack for a live session (lib/serve.mjs), in --mode's energy; nothing is filmed.
  if (flags['--serve']) {
    const filmOnly = ['--round', '--proof', '--chain', '--sheet', '--hunt', '--seconds', '--energy', '--life', '--out-dir', '--force', '--partial', '--sheet-out', '--warmup', '--half'].filter((f) => flags[f] !== undefined);
    if (filmOnly.length) throw new Error(`--serve takes only --mode, --fps, --hour and --world (not ${filmOnly.join(', ')}): it films nothing`);
    if (!MODES.includes(flags['--mode'])) throw new Error(`--mode must be one of ${MODES.join(', ')}`);
    const { fps, hour, world } = common(flags);
    return { action: 'serve', mode: flags['--mode'], fps, hour, world };
  }
  if (flags['--sheet'] !== undefined) {
    if (flags['--mode'] !== undefined) throw new Error('--sheet takes no --mode: it reads the three clips of its round');
    return { action: 'sheet', round: whole('--sheet', flags['--sheet'], 1), outDir, sheetOut: flags['--sheet-out'] ?? null, partial: !!flags['--partial'] };
  }
  // --v1 <shot>: the V1 state-machine film (lib/v1.mjs) on the COMMITTED bundle (packages/ui/dist), at 60 fps by default.
  if (flags['--v1'] !== undefined) {
    if (!Object.hasOwn(V1_SHOTS, flags['--v1'])) throw new Error(`--v1 must be one of ${Object.keys(V1_SHOTS).join(', ')}`);
    if (flags['--mode'] !== undefined || flags['--energy'] !== undefined) throw new Error('--v1 takes no --mode or --energy: each shot sets its own');
    if (flags['--round'] === undefined) throw new Error('--round <n> is required');
    return { action: 'v1', shot: flags['--v1'], round: whole('--round', flags['--round'], 1), ...common({ '--fps': String(V1_FPS), ...flags }), outDir, force: !!flags['--force'] };
  }
  if (flags['--proof'] !== undefined) {
    if (!Object.hasOwn(PROOFS, flags['--proof'])) throw new Error(`--proof must be one of ${Object.keys(PROOFS).join(', ')}`);
    if (flags['--mode'] !== undefined || flags['--energy'] !== undefined) throw new Error('--proof takes no --mode or --energy: each proof is filmed in its own energy');
    if (flags['--round'] === undefined) throw new Error('--round <n> is required');
    return { action: 'proof', proof: flags['--proof'], round: whole('--round', flags['--round'], 1), ...common(flags), outDir, force: !!flags['--force'] };
  }
  if (flags['--chain']) {
    if (flags['--mode'] !== undefined) throw new Error('--chain takes no --mode: its energy is --energy (the life between the picks)');
    if (flags['--round'] === undefined) throw new Error('--round <n> is required');
    const energy = flags['--energy'] ?? 'lively';
    if (!MODES.includes(energy)) throw new Error(`--energy must be one of ${MODES.join(', ')}`);
    // The chain's story names the face-cam stage's lookout (facecam_lookout), on the world every film uses.
    return { action: 'chain', round: whole('--round', flags['--round'], 1), energy, life: whole('--life', flags['--life'] ?? LIFE.seconds, LIFE.min, LIFE.max), ...common(flags), outDir, force: !!flags['--force'] };
  }
  if (!MODES.includes(flags['--mode'])) throw new Error(`--mode must be one of ${MODES.join(', ')}`);
  if (flags['--round'] === undefined) throw new Error('--round <n> is required');
  const { fps, world, half } = common(flags);
  const seconds = whole('--seconds', flags['--seconds'] ?? DEFAULTS.seconds, 1, 600);
  // --hunt <max>: a longer real take (up to max seconds, stopping once a window holds every kind), filmed from its window.
  const hunt = flags['--hunt'] === undefined ? 0 : whole('--hunt', flags['--hunt'], seconds, MAX_HUNT_SECONDS);
  return {
    world,
    half,
    action: 'take',
    mode: flags['--mode'],
    round: whole('--round', flags['--round'], 1),
    fps,
    seconds,
    hunt,
    warmup: whole('--warmup', flags['--warmup'] ?? DEFAULTS.warmup, 0, 600),
    hour: whole('--hour', flags['--hour'] ?? DEFAULTS.hour, 0, 23),
    outDir,
    force: !!flags['--force'],
  };
}
