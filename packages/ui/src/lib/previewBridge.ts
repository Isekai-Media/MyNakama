/**
 * The Companion Studio talks to its OBS preview (the overlay page in an iframe, `?preview=1`) by window messages:
 * the preview is the daemon's own page, another origin than the app, so nothing else can reach it. Every message
 * the preview acts on is local to that one page (it never reaches the daemon or the live OBS source).
 *
 * studio → preview: `hello` (answer with `ready`), `play` a clip, set the lighting's `hour` (null follows the clock),
 * `audition` a tracked voice sample (legacy `say` no longer plays), turn the `showcase` on or off, send the companion to a `spot` (by id or kind) to perch or edge-sit
 * there (the stage's `goToSpot` answers in its own log line), `fly` to a world x and a height above the floor,
 * with an optional world z for depth (the stage's `flyTo` clamps both to the stage and answers in its own `preview fly` log line; the bridge only validates),
 * move the preview's `camera` (an orbit in radians, a pan in stage pixels, a dolly as a distance factor; the stage's
 * `cameraMove` clamps to its world) or `cameraReset` it to the overlay's true frame. The camera is the session's only:
 * it lives in that one page and is never broadcast or saved.
 * preview → studio: `ready`, with capabilities and an audition session id; `auditionSettled` echoes the request after playback;
 * the showcase's `readout` about once a second while it runs, and once more when it stops; and each `reaction` the
 * stage plays for a stream event (the event and the variant it drew), so a pressed test button can say which one played;
 * and each `load` report while the preview loads (the model, the animations, the stage: progress, done or failed), so the
 * studio's loading overlay ticks on real events; and the engine's `state` (the
 * energy, the clip, the idle phase, the reaction queue and the last maneuver), on change and at most 4 a second, for
 * the readout line under the canvas.
 *
 * Messages are data: each is read field by field and anything else is dropped.
 */
import { COMPANION_EVENTS, type CompanionEvent } from '@nakama/contracts/settings';

export const PREVIEW_CHANNEL = 'nakama:preview';
/** Separate from legacy say: an older preview must never play an untracked request. */
interface PreviewAuditionId { session: string; request: number }
const AUDITION_SESSION = /^[a-zA-Z0-9-]{1,64}$/;
function readAuditionId(raw: unknown): PreviewAuditionId | null {
  if (!isObj(raw) || typeof raw.session !== 'string' || !AUDITION_SESSION.test(raw.session)
    || !Number.isSafeInteger(raw.request) || (raw.request as number) < 1) return null;
  return { session: raw.session, request: raw.request as number };
}

export interface PreviewVoice {
  provider?: string;
  voice?: string;
  rate?: number;
  pitch?: number;
  volume?: number;
  fx?: string;
}

export type ToPreview =
  | { channel: typeof PREVIEW_CHANNEL; op: 'hello' }
  | { channel: typeof PREVIEW_CHANNEL; op: 'play'; clip: string }
  | { channel: typeof PREVIEW_CHANNEL; op: 'hour'; hour: number | null }
  | { channel: typeof PREVIEW_CHANNEL; op: 'say'; text: string; voice: PreviewVoice }
  | ({ channel: typeof PREVIEW_CHANNEL; op: 'audition'; text: string; voice: PreviewVoice } & PreviewAuditionId)
  | { channel: typeof PREVIEW_CHANNEL; op: 'showcase'; on: boolean }
  | { channel: typeof PREVIEW_CHANNEL; op: 'spot'; spot: string; settle?: PreviewSettle }
  | { channel: typeof PREVIEW_CHANNEL; op: 'fly'; x: number; height: number; z?: number }
  | ({ channel: typeof PREVIEW_CHANNEL; op: 'camera' } & PreviewCameraMove)
  | { channel: typeof PREVIEW_CHANNEL; op: 'cameraReset' }
  | { channel: typeof PREVIEW_CHANNEL; op: 'shadow'; on: boolean }
  | { channel: typeof PREVIEW_CHANNEL; op: 'facecamRect'; rect: PreviewRect | null; canvasPx: PreviewCanvas }
  | { channel: typeof PREVIEW_CHANNEL; op: 'dormant'; on: boolean }
  /** Speak broadcast replies (conversation, chat `say`) aloud, or show them visual-only: the studio says on exactly while
   *  no OBS page is connected (`previewSpeaks`), so a reply plays once. The preview's own default is off (muted). */
  | { channel: typeof PREVIEW_CHANNEL; op: 'broadcastAudio'; on: boolean };

/** A preview op as the studio builds it (the channel is added when it is posted). */
export type PreviewOp = ToPreview extends infer M ? (M extends { channel: string } ? Omit<M, 'channel'> : never) : never;

/**
 * One companion on stream, one source of truth for it: a studio control for the OBS companion, relayed by the
 * daemon (`POST /api/avatar/studio`) to the OBS source(s) only. The preview ops less `hello`, `say` (a voice audition
 * never speaks on stream), `dormant` and `broadcastAudio` (the studio's own preview only), plus `world`. The one shape: the studio sends
 * it, the daemon relays it by name (`STUDIO_OP_NAMES`, pinned equal to `STUDIO_OPS`), the OBS page reads it here.
 */
export type StudioOp = Exclude<PreviewOp, { op: 'hello' | 'say' | 'audition' | 'dormant' | 'broadcastAudio' }> | { op: 'world'; world: string | null };

/** Every studio op name, once (the record makes the list exhaustive at compile time). */
const STUDIO_OP_SET: Record<StudioOp['op'], true> = {
  play: true, hour: true, showcase: true, spot: true, fly: true, camera: true, cameraReset: true, shadow: true, facecamRect: true, world: true,
};
export const STUDIO_OPS = Object.keys(STUDIO_OP_SET) as ReadonlyArray<StudioOp['op']>;
/** A world becomes an asset folder: a plain folder name only (the daemon's `overlayWorld` rule). */
const WORLD_NAME = /^[a-z0-9][a-z0-9_-]*$/i;

/** A rectangle in canvas pixels of the streamer's OBS canvas (origin top-left, +y down): the face-cam frame. */
export interface PreviewRect { x: number; y: number; w: number; h: number }
/** The canvas a rectangle is drawn on, pixels. */
export interface PreviewCanvas { w: number; h: number }

/**
 * One move of the preview's camera, gathered over a frame: `orbit` adds [azimuth, polar] in radians, `pan` slides the
 * scene by [right, down] stage pixels (it follows the cursor), `dolly` multiplies the camera's distance (above 1 is
 * farther). The stage clamps the result to its world; a message carries at least one part.
 */
export interface PreviewCameraMove {
  orbit?: [number, number];
  pan?: [number, number];
  dolly?: number;
}

/** The most one message may carry: half a turn of orbit, a stage's width of pan, ten times nearer or farther. */
const CAMERA_LIMITS = Object.freeze({ orbit: Math.PI, pan: 8192, dollyMin: 0.1, dollyMax: 10 });

/** How the companion settles at a spot it was sent to; no settle is the director's plain visit. */
const PREVIEW_SETTLES = ['perch', 'edge_sit'] as const;
export type PreviewSettle = (typeof PREVIEW_SETTLES)[number];

export interface PreviewCan {
  play: boolean;
  hour: boolean;
  say: boolean;
  showcase: boolean;
  spot: boolean;
  fly: boolean;
  camera: boolean;
  /** The stage reports its load; false: an engine build without the emitter. */
  load: boolean;
  /** The stage reports what the engine is doing; false: an engine build without the emitter. */
  state: boolean;
  /** The stage shadow can be switched (the stage's `setStageShadow`); false: an engine build without it. */
  shadow: boolean;
  /** The face-cam frame can be set live (the stage's `setFacecamRect`); false: an engine build without it. */
  facecam: boolean;
}

/** The preview's own load stages (the studio's first stage, the app, is the studio's). */
export const PREVIEW_LOAD_STAGES = ['model', 'animations', 'stage'] as const;
export type PreviewLoadStage = (typeof PREVIEW_LOAD_STAGES)[number];
const LOAD_STATES = ['progress', 'done', 'failed'] as const;
const LOAD_UNITS = ['bytes', 'clips'] as const;

/**
 * One load report from the preview's stage: a stage's progress (`loaded` of `total`, in bytes for the model
 * and clips for the animations; `total` absent when unknown), its completion, or its failure with the reason.
 */
export interface PreviewLoadReport {
  stage: PreviewLoadStage;
  state: (typeof LOAD_STATES)[number];
  loaded?: number;
  total?: number;
  unit?: (typeof LOAD_UNITS)[number];
  error?: string;
}

/** The longest failure reason a report may carry (the studio shortens it again before showing it). */
const MAX_LOAD_ERROR = 300;

/** The showcase's readout (the engine's `ShowcaseReadout`): fps drawn, behaviours a minute, the engine's work in ms a second. */
export interface PreviewReadout {
  running: boolean;
  fps: number;
  behavioursPerMinute: number;
  workMsPerSecond: number;
}

/** The Idle phase, as the engine's idle director reads it. */
const IDLE_PHASES = ['sleep', 'stir', 'sit', 'lap', 'rest', 'wake'] as const;
type PreviewIdlePhase = (typeof IDLE_PHASES)[number];

/** The stage's reaction queue (seconds and counts, finite and not negative). */
interface PreviewReactionQueue {
  playing: { kind: string; variant: string } | null;
  pending: string[];
  cooldownLeft: Record<string, number>;
  dropped: number;
  expired: number;
}

/** What the engine is doing now, for the readout line under the canvas. */
export interface PreviewEngineState {
  energy: string;
  clip: string;
  idlePhase: PreviewIdlePhase | null;
  reactions: PreviewReactionQueue;
  /** The last maneuver asked for: played, or refused with the engine's reason. */
  lastManeuver: { clip: string; ok: boolean; reason?: string } | null;
  /** Where the companion is on the frame and whether it is away on purpose (a v2 companion's engine reports it). */
  stage?: PreviewStagePresence;
}

const FRAME_WHERE = ['inside', 'crossing', 'outside'] as const;
const FRAME_EDGES = ['left', 'right', 'top'] as const;
const AWAY_STATES = ['leaving', 'out', 'returning'] as const;
interface PreviewStagePresence { where: (typeof FRAME_WHERE)[number]; edge: (typeof FRAME_EDGES)[number] | null; away: (typeof AWAY_STATES)[number] | null }

/** The most a state's queue and cooldown table may hold (the engine's queue limit is 5; this is only a bound on data). */
const MAX_QUEUE = 32;

/** One reaction the preview's stage played (the engine's report): the stream event and the variant it drew. */
export interface PreviewReaction {
  event: CompanionEvent;
  variant: string;
}

export type FromPreview =
  | { channel: typeof PREVIEW_CHANNEL; op: 'ready'; can: PreviewCan; auditionSession?: string }
  | ({ channel: typeof PREVIEW_CHANNEL; op: 'auditionSettled'; outcome: 'settled' | 'uncertain' } & PreviewAuditionId)
  | ({ channel: typeof PREVIEW_CHANNEL; op: 'readout' } & PreviewReadout)
  | ({ channel: typeof PREVIEW_CHANNEL; op: 'reaction' } & PreviewReaction)
  | ({ channel: typeof PREVIEW_CHANNEL; op: 'load' } & PreviewLoadReport)
  | ({ channel: typeof PREVIEW_CHANNEL; op: 'state' } & PreviewEngineState);

const CLIP_NAME = /^[a-z0-9_]{1,64}$/i;
const SPOT_NAME = /^[a-z0-9_-]{1,64}$/i;
const SHORT_NAME = /^[\w .:-]{1,64}$/;
const MAX_SAY = 280;
const HOURS_IN_DAY = 24;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

function readVoice(raw: unknown): PreviewVoice {
  if (!isObj(raw)) return {};
  const v: PreviewVoice = {};
  if (typeof raw.provider === 'string' && SHORT_NAME.test(raw.provider)) v.provider = raw.provider;
  if (typeof raw.voice === 'string' && SHORT_NAME.test(raw.voice)) v.voice = raw.voice;
  if (typeof raw.fx === 'string' && SHORT_NAME.test(raw.fx)) v.fx = raw.fx;
  for (const k of ['rate', 'pitch', 'volume'] as const) if (finite(raw[k])) v[k] = raw[k] as number;
  return v;
}

const isSettle = (v: unknown): v is PreviewSettle => (PREVIEW_SETTLES as readonly unknown[]).includes(v);

/** A spot request: a plain spot name, and a settle only when it is one of the known ones (an unknown one is refused). */
function readSpot(data: Record<string, unknown>): ToPreview | null {
  if (typeof data.spot !== 'string' || !SPOT_NAME.test(data.spot)) return null;
  if (data.settle === undefined) return { channel: PREVIEW_CHANNEL, op: 'spot', spot: data.spot };
  return isSettle(data.settle) ? { channel: PREVIEW_CHANNEL, op: 'spot', spot: data.spot, settle: data.settle } : null;
}

/**
 * A directed flight: a finite world x and a finite height at or above the floor (units), and an optional world z for
 * depth that is finite when present; a bad z refuses the whole message. The stage clamps all three.
 */
function readFly(data: Record<string, unknown>): ToPreview | null {
  if (!finite(data.x) || !finite(data.height) || data.height < 0) return null;
  if (data.z === undefined) return { channel: PREVIEW_CHANNEL, op: 'fly', x: data.x, height: data.height };
  return finite(data.z) ? { channel: PREVIEW_CHANNEL, op: 'fly', x: data.x, height: data.height, z: data.z } : null;
}

/** A pair of finite numbers, each within ±max. */
function readPair(v: unknown, max: number): [number, number] | null {
  if (!Array.isArray(v) || v.length !== 2 || !v.every((n) => finite(n) && Math.abs(n) <= max)) return null;
  return [v[0] as number, v[1] as number];
}

/** A camera move: any of orbit, pan and dolly, at least one; a part present but out of shape refuses the whole message. */
function readCamera(data: Record<string, unknown>): ToPreview | null {
  const move: PreviewCameraMove = {};
  if (data.orbit !== undefined) {
    const orbit = readPair(data.orbit, CAMERA_LIMITS.orbit);
    if (!orbit) return null;
    move.orbit = orbit;
  }
  if (data.pan !== undefined) {
    const pan = readPair(data.pan, CAMERA_LIMITS.pan);
    if (!pan) return null;
    move.pan = pan;
  }
  if (data.dolly !== undefined) {
    if (!finite(data.dolly) || data.dolly < CAMERA_LIMITS.dollyMin || data.dolly > CAMERA_LIMITS.dollyMax) return null;
    move.dolly = data.dolly;
  }
  return Object.keys(move).length > 0 ? { channel: PREVIEW_CHANNEL, op: 'camera', ...move } : null;
}

/** The face-cam op field by field: a finite rectangle with a size (or null) on a canvas with a size; else null. */
function readFacecam(data: Record<string, unknown>): ToPreview | null {
  const c = data.canvasPx;
  if (!isObj(c) || !finite(c.w) || !finite(c.h) || c.w <= 0 || c.h <= 0) return null;
  const canvasPx = { w: c.w, h: c.h };
  if (data.rect === null) return { channel: PREVIEW_CHANNEL, op: 'facecamRect', rect: null, canvasPx };
  const r = data.rect;
  if (!isObj(r) || !finite(r.x) || !finite(r.y) || !finite(r.w) || !finite(r.h) || r.w <= 0 || r.h <= 0) return null;
  return { channel: PREVIEW_CHANNEL, op: 'facecamRect', rect: { x: r.x, y: r.y, w: r.w, h: r.h }, canvasPx };
}

/** A message the preview may act on, or null. */
export function readToPreview(data: unknown): ToPreview | null {
  if (!isObj(data) || data.channel !== PREVIEW_CHANNEL) return null;
  if (data.op === 'hello') return { channel: PREVIEW_CHANNEL, op: 'hello' };
  if (data.op === 'play') return typeof data.clip === 'string' && CLIP_NAME.test(data.clip) ? { channel: PREVIEW_CHANNEL, op: 'play', clip: data.clip } : null;
  if (data.op === 'hour') {
    if (data.hour === null) return { channel: PREVIEW_CHANNEL, op: 'hour', hour: null };
    return finite(data.hour) && data.hour >= 0 && data.hour < HOURS_IN_DAY ? { channel: PREVIEW_CHANNEL, op: 'hour', hour: data.hour } : null;
  }
  if (data.op === 'showcase') return typeof data.on === 'boolean' ? { channel: PREVIEW_CHANNEL, op: 'showcase', on: data.on } : null;
  if (data.op === 'spot') return readSpot(data);
  if (data.op === 'fly') return readFly(data);
  if (data.op === 'camera') return readCamera(data);
  if (data.op === 'cameraReset') return { channel: PREVIEW_CHANNEL, op: 'cameraReset' };
  if (data.op === 'shadow') return typeof data.on === 'boolean' ? { channel: PREVIEW_CHANNEL, op: 'shadow', on: data.on } : null;
  if (data.op === 'facecamRect') return readFacecam(data);
  if (data.op === 'dormant') return typeof data.on === 'boolean' ? { channel: PREVIEW_CHANNEL, op: 'dormant', on: data.on } : null;
  if (data.op === 'broadcastAudio') return typeof data.on === 'boolean' ? { channel: PREVIEW_CHANNEL, op: 'broadcastAudio', on: data.on } : null;
  if (data.op === 'audition') {
    const id = readAuditionId(data);
    if (!id || typeof data.text !== 'string' || !data.text.trim()) return null;
    return { channel: PREVIEW_CHANNEL, op: 'audition', ...id, text: data.text.slice(0, MAX_SAY), voice: readVoice(data.voice) };
  }
  if (data.op === 'say') {
    if (typeof data.text !== 'string' || !data.text.trim()) return null;
    return { channel: PREVIEW_CHANNEL, op: 'say', text: data.text.slice(0, MAX_SAY), voice: readVoice(data.voice) };
  }
  return null;
}

/** A studio op the OBS page may act on, read by the preview's own field rules (a world by its folder name), or null. */
export function readStudioOp(data: unknown): StudioOp | null {
  if (!isObj(data) || typeof data.op !== 'string' || !(STUDIO_OPS as readonly string[]).includes(data.op)) return null;
  if (data.op === 'world') {
    const w = data.world;
    return w === null || (typeof w === 'string' && WORLD_NAME.test(w)) ? { op: 'world', world: w } : null;
  }
  const read = readToPreview({ ...data, channel: PREVIEW_CHANNEL });
  if (!read) return null;
  const { channel: _channel, ...op } = read;
  return op as StudioOp;
}

const oneOf = <T extends string>(list: readonly T[], v: unknown): v is T => typeof v === 'string' && (list as readonly string[]).includes(v);

/** A load report field by field: a known stage and state, counts that are finite and not negative, a known unit. */
function readLoad(data: Record<string, unknown>): FromPreview | null {
  if (!oneOf(PREVIEW_LOAD_STAGES, data.stage) || !oneOf(LOAD_STATES, data.state)) return null;
  const report: PreviewLoadReport = { stage: data.stage, state: data.state };
  for (const k of ['loaded', 'total'] as const) {
    if (data[k] === undefined) continue;
    if (!finite(data[k]) || (data[k] as number) < 0) return null;
    report[k] = data[k] as number;
  }
  if (data.unit !== undefined) {
    if (!oneOf(LOAD_UNITS, data.unit)) return null;
    report.unit = data.unit;
  }
  if (typeof data.error === 'string' && data.error) report.error = data.error.slice(0, MAX_LOAD_ERROR);
  return { channel: PREVIEW_CHANNEL, op: 'load', ...report };
}

const plainName = (v: unknown): v is string => typeof v === 'string' && CLIP_NAME.test(v);
const count = (v: unknown): v is number => finite(v) && v >= 0 && Number.isInteger(v);

/** The reaction queue field by field: plain names, finite non-negative seconds, whole counts, bounded lengths. */
function readQueue(raw: unknown): PreviewReactionQueue | null {
  if (!isObj(raw) || !Array.isArray(raw.pending) || !isObj(raw.cooldownLeft) || !count(raw.dropped) || !count(raw.expired)) return null;
  let playing: PreviewReactionQueue['playing'] = null;
  if (raw.playing !== null) {
    if (!isObj(raw.playing) || !plainName(raw.playing.kind) || !plainName(raw.playing.variant)) return null;
    playing = { kind: raw.playing.kind, variant: raw.playing.variant };
  }
  if (raw.pending.length > MAX_QUEUE || !raw.pending.every(plainName)) return null;
  const cooldowns = Object.entries(raw.cooldownLeft);
  if (cooldowns.length > MAX_QUEUE || !cooldowns.every(([k, v]) => CLIP_NAME.test(k) && finite(v) && v >= 0)) return null;
  return { playing, pending: [...(raw.pending as string[])], cooldownLeft: Object.fromEntries(cooldowns) as Record<string, number>, dropped: raw.dropped, expired: raw.expired };
}

/** The last maneuver: a plain clip and whether it played; the reason is kept only on a refusal. */
function readManeuver(raw: unknown): PreviewEngineState['lastManeuver'] | undefined {
  if (raw === null) return null;
  if (!isObj(raw) || !plainName(raw.clip) || typeof raw.ok !== 'boolean') return undefined;
  if (!raw.ok && typeof raw.reason === 'string' && SHORT_NAME.test(raw.reason)) return { clip: raw.clip, ok: false, reason: raw.reason };
  return { clip: raw.clip, ok: raw.ok };
}

/** The stage part: absent is fine (an engine that does not report it); present and out of shape refuses the state. */
function readStage(raw: unknown): PreviewStagePresence | null | undefined {
  if (raw === undefined) return undefined;
  if (!isObj(raw) || !oneOf(FRAME_WHERE, raw.where)) return null;
  if (raw.edge !== null && !oneOf(FRAME_EDGES, raw.edge)) return null;
  if (raw.away !== null && !oneOf(AWAY_STATES, raw.away)) return null;
  return { where: raw.where, edge: raw.edge as PreviewStagePresence['edge'], away: raw.away as PreviewStagePresence['away'] };
}

/** The engine's state field by field; any field out of shape refuses the whole state. */
function readState(data: Record<string, unknown>): FromPreview | null {
  if (!plainName(data.energy) || !plainName(data.clip)) return null;
  if (data.idlePhase !== null && !oneOf(IDLE_PHASES, data.idlePhase)) return null;
  const reactions = readQueue(data.reactions);
  const lastManeuver = readManeuver(data.lastManeuver);
  const stage = readStage(data.stage);
  if (!reactions || lastManeuver === undefined || stage === null) return null;
  return { channel: PREVIEW_CHANNEL, op: 'state', energy: data.energy, clip: data.clip, idlePhase: data.idlePhase as PreviewIdlePhase | null, reactions, lastManeuver, ...(stage ? { stage } : {}) };
}

/** The preview's answer, or null. */
export function readFromPreview(data: unknown): FromPreview | null {
  if (!isObj(data) || data.channel !== PREVIEW_CHANNEL) return null;
  if (data.op === 'auditionSettled') {
    const id = readAuditionId(data);
    return id && (data.outcome === 'settled' || data.outcome === 'uncertain')
      ? { channel: PREVIEW_CHANNEL, op: 'auditionSettled', ...id, outcome: data.outcome } : null;
  }
  if (data.op === 'readout') {
    const counts = [data.fps, data.behavioursPerMinute, data.workMsPerSecond];
    if (typeof data.running !== 'boolean' || !counts.every((n) => finite(n) && n >= 0)) return null;
    return { channel: PREVIEW_CHANNEL, op: 'readout', running: data.running, fps: data.fps as number, behavioursPerMinute: data.behavioursPerMinute as number, workMsPerSecond: data.workMsPerSecond as number };
  }
  if (data.op === 'load') return readLoad(data);
  if (data.op === 'state') return readState(data);
  if (data.op === 'reaction') {
    if (typeof data.event !== 'string' || !(COMPANION_EVENTS as readonly string[]).includes(data.event)) return null;
    if (typeof data.variant !== 'string' || !CLIP_NAME.test(data.variant)) return null;
    return { channel: PREVIEW_CHANNEL, op: 'reaction', event: data.event as CompanionEvent, variant: data.variant };
  }
  if (data.op !== 'ready' || !isObj(data.can)) return null;
  const can = data.can;
  const auditionSession = typeof data.auditionSession === 'string' && AUDITION_SESSION.test(data.auditionSession) ? data.auditionSession : undefined;
  return { channel: PREVIEW_CHANNEL, op: 'ready', ...(auditionSession ? { auditionSession } : {}), can: { play: can.play === true, hour: can.hour === true, say: can.say === true, showcase: can.showcase === true, spot: can.spot === true, fly: can.fly === true, camera: can.camera === true, load: can.load === true, state: can.state === true, shadow: can.shadow === true, facecam: can.facecam === true } };
}

export const NOTHING: PreviewCan = Object.freeze({ play: false, hour: false, say: false, showcase: false, spot: false, fly: false, camera: false, load: false, state: false, shadow: false, facecam: false });
