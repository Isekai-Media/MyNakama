/**
 * The avatar control protocol on `/avatar`: the commands the daemon sends a renderer, the telemetry a renderer
 * sends back, and the avatar configuration a persona carries.
 */
import type { BehaviourScript, ForegroundKind } from './agents.js';
import type { CompanionEvent, CompanionIdle, EventReaction } from './settings.js';
import type { SpokenSource } from './voice.js';
import type { PictureSpot } from './places.js';

/**
 * LatencyTracker — measurement for s-voice-latency: the round-trip from an event to the
 * co-host's reaction (and per-leg: ingest→coalesce, coalesce→dispatch, say→first-audio). You
 * can't optimize what you don't measure; these percentiles feed the diagnostics ring so we can
 * see + cut latency. Bounded ring per metric → O(cap) stats, no unbounded growth.
 */
export interface LatencyStats {
  count: number;
  mean: number;
  p50: number;
  p95: number;
  p99: number;
  max: number;
}

/** Per-persona avatar configuration (extends the old `sprite` placeholder). */
export interface AvatarConfig {
  enabled: boolean;
  scale: number;
  anchor: 'bottom-left' | 'bottom-center' | 'bottom-right' | 'free';
  /** Screen-space 0..1 box the avatar may roam within. */
  roamBounds: { x0: number; y0: number; x1: number; y1: number };
  /** Default idle loop id (e.g. "idle_look"). */
  idleSet: string;
  lookAt: 'cursor' | 'camera' | 'none';
  /** Event kind -> reaction behavior. */
  reactions: Record<string, { intent: string; cooldownMs?: number; enabled?: boolean }>;
  /** How the avatar is framed in the OBS overlay (and the Studio's OBS Preview). */
  framing: OverlayFraming;
  /** The scene shown in the OBS overlay: world + atmosphere + placed props. */
  scene: SceneConfig;
  render: AvatarRenderConfig;
  /** How the co-host speaks (see docs/engine/VOICE_ARCHITECTURE.md). */
  voice: VoiceConfig;
  /** Alert kind → spoken line template (`{user}`/`{count}` tokens). FREE = these
   *  templates; PRO will AI-generate from a user seed. Empty falls back to defaults. */
  alertVoice: Record<string, string>;
  /** Alert kind → mood GENRE id (e.g. 'happy'|'sad'|'angry') for the avatar's FACE on that alert.
   *  The engine rotates an expression from the genre each time (so a sub reads happy then ecstatic).
   *  Empty/unset for a kind = a per-kind default (mostly celebratory). See ui/avatar/moodGenres.ts. */
  alertMoods?: Record<string, string>;
  /** Idle "random thoughts" the bubble shows ~per minute while idle (s-idle-thoughts).
   *  Per-persona so different bots think differently. User-typed one-liners (each
   *  1–3 sentences); empty falls back to the built-in generic pool. These also SEED
   *  the future AI-batch generation (s-pro-ai-cues). */
  thoughtSeeds?: string[];
  /** Read events aloud (Lite Local TTS). `enabled` is the master switch; the rest
   *  pick which event categories speak. A NEW persona starts with all of it on except idle thoughts;
   *  a saved persona reads a missing switch as `READ_ALOUD_SAVED_GAPS`. `mentions` governs whether the Chat CLI's mention
   *  replies are said aloud (the Chat CLI is the one chat road since 2026-12-07). The avatar's `voice` config supplies the actual voice. */
  tts?: {
    enabled: boolean;
    alerts: boolean;
    commands: boolean;
    thoughts: boolean;
    mentions: boolean;
  };
  /** Fourth-wall behaviour — auto-turn the body+gaze to the camera on events + while
   *  speaking (alerts/commands). `enabled` default true. (Webcam-anchor focus target
   *  is the forward s-cam-focus-target.) */
  fourthWall?: { enabled: boolean };
}
/** Per-persona voice settings. FREE tier = `web-speech` with limited knobs. */
export interface VoiceConfig {
  enabled: boolean;
  /** `web-speech` (overlay browser TTS, free) — local/cloud are paid tiers. */
  provider: 'web-speech' | 'local' | 'cloud';
  /** Selected voice TIER (entitlement-gated): lite = web-speech/Pocket WASM (free), pro =
   *  local-expressive (Chatterbox) or cloud, ultra = top fidelity. Drives provider selection. */
  tier?: 'lite' | 'pro' | 'ultra';
  /** Voice PACK id (library/voices/<id>) for local/pro providers; '' = the provider default. */
  pack?: string;
  /** Voice id from the installed Pocket catalog (a native voice like `azelma`, or a profile `voice_*`). */
  voiceId?: string;
  /** Legacy web-speech OS voice name (kept for back-compat; prefer `voiceId`). */
  voiceName?: string;
  /** rate 0.1..10; pitch 0..2 (clamped, limited on lite). */
  rate?: number;
  pitch?: number;
  /** Output volume 0..1 (master gain on the voice) — default 1. */
  volume?: number;
  /** Voice-FX preset id (the authoring pipeline's voice effects, e.g. 'radio'|'megaphone'|…) layered at runtime on
   *  Web-Audio providers; '' / 'none' = clean. PRO 'voice FX' unlock — runs on any voice. */
  fx?: string;
}
/** Persisted overlay scene (library ids) the OBS overlay loads on startup. */
export interface SceneConfig {
  /** Library world id, or '' for the transparent avatar-only overlay. */
  world: string;
  /** Atmosphere id (library) or built-in key (e.g. 'studio'); '' = default. */
  atmosphere: string;
  /** Library prop ids placed in the scene. */
  props: string[];
  /** The user's framed camera (orbit/pitch/distance/pan); omitted = world default.
   *  targetZ is part of the look-target — required so an orbited/angled framing
   *  reloads EXACTLY in the OBS overlay (WYSIWYG). Optional for back-compat. */
  camera?: { theta: number; phi: number; radius: number; targetX: number; targetY: number; targetZ?: number };
  /** Optional grounding FX saved with the scene (so the OBS overlay shows them on
   *  load without a manual toggle). Off unless set. */
  shadows?: boolean;
  groundGlow?: boolean;
}
/** Camera framing for the full-screen OBS overlay (avatar-only, no world). */
export interface OverlayFraming {
  /** Camera-distance multiplier: 1 = full body, <1 = zoomed in (avatar bigger). */
  zoom: number;
  /** Vertical look height in metres (~1.0 = mid-body; higher frames the face). */
  height: number;
  /** Horizontal screen offset (-1..1; positive nudges the avatar toward the right). */
  offsetX: number;
}
export interface AvatarRenderConfig {
  /** lite = the three.js renderer in the OBS Browser Source (free, no sidecar). balanced/ultra = Unity sidecar (paid). */
  tier: 'ultra' | 'balanced' | 'lite';
  fpsCap: number;
  /** Drop to ~10-15fps while only idling; ramp on motion. */
  onDemandIdle: boolean;
  resolution: [number, number];
  priority: 'belowNormal' | 'normal';
  postFx: boolean;
  cloth: boolean;
}
export function defaultAvatarConfig(): AvatarConfig {
  return {
    enabled: false,
    scale: 1.0,
    anchor: 'bottom-center',
    roamBounds: { x0: 0.05, y0: 0.55, x1: 0.95, y1: 0.98 },
    idleSet: 'idle',
    lookAt: 'camera',
    reactions: {},
    framing: { zoom: 1, height: 1.0, offsetX: 0 },
    scene: { world: '', atmosphere: '', props: [] },
    render: {
      tier: 'lite',
      fpsCap: 30,
      onDemandIdle: true,
      resolution: [1920, 1080],
      priority: 'belowNormal',
      postFx: false,
      cloth: false,
    },
    voice: { enabled: true, provider: 'web-speech', tier: 'lite', rate: 1, pitch: 1 },
    alertVoice: {},
    alertMoods: {},
    thoughtSeeds: [],
    // A new persona reads aloud: alerts, command replies and mentions. Idle thoughts stay off.
    tts: { enabled: true, alerts: true, commands: true, thoughts: false, mentions: true },
    fourthWall: { enabled: true },
  };
}

/** How a SAVED persona's missing read-aloud switches read, in the daemon and the panel alike: the reading every saved
 *  file had before the new-persona default turned read aloud on, so no saved persona starts speaking.
 *  A file with no `avatar` stays silent; one with no `mentions` keeps mentions off. */
export const READ_ALOUD_SAVED_GAPS = { enabled: false, alerts: true, commands: true, thoughts: false, mentions: false } as const;
export interface CmdIntent {
  v: 1; cmd: 'intent'; id: string; kind: string; user?: string;
  params?: Record<string, unknown>;
  /** 0..5 event intensity — the renderer picks the level-appropriate reaction
   *  variant + scales the emote (small follow ≈1, raid/hype-milestone ≈5). */
  intensity?: number;
  /** Mood GENRE id (e.g. 'happy'|'sad'|'angry') for the alert FACE — the renderer rotates an
   *  expression from that genre's pool. From the persona's `alertMoods[kind]`; omit = per-kind default. */
  mood?: string;
  /** Whether a voice (`say`) will follow this intent. When true, the renderer DEFERS the reaction
   *  animation until the audio starts (so the gesture lands with the spoken line); false = react now. */
  speak?: boolean;
}
export interface CmdPlay {
  v: 1; cmd: 'play'; clip: string; blendMs?: number; loop?: boolean; layer?: string;
}
/** Play an action group with variant randomization / hold-loop (Studio + brain). */
export interface CmdAction {
  v: 1; cmd: 'action'; group: string; mode?: 'once' | 'hold' | 'stop';
  variant?: string; random?: boolean;
  /** 0..5 — pick the level-tagged variant/action nearest this intensity (run vs
   *  walk, big vs small wave). Omit for random. See _variants.json `level`. */
  intensity?: number;
}
/** Auto-cycle every clip in a category in sequence (full clip each), or stop (null). */
export interface CmdCycle {
  v: 1; cmd: 'cycle'; category?: string | null;
}
/** Frame the scene camera (orbit/pitch/distance/pan) — the user's OBS framing. */
export interface CmdCamera {
  v: 1; cmd: 'camera';
  theta?: number; phi?: number; radius?: number;
  /** Full look-target (x,y,z). targetZ matters for orbited/angled shots — panning
   *  moves the target in X AND Z, so it must be carried for WYSIWYG OBS framing. */
  targetX?: number; targetY?: number; targetZ?: number;
}
/** Toggle optional cosmetic effects (gated) — contact shadow, ground glow, etc. */
export interface CmdFx {
  v: 1; cmd: 'fx'; shadows?: boolean; groundGlow?: boolean;
}
/** Swap the lighting rig + sky to an atmosphere preset (Studio + scene mode).
 *  `flashMs` set = transient flash that auto-restores the prior atmosphere. */
export interface CmdAtmosphere {
  v: 1; cmd: 'atmosphere'; preset: Record<string, unknown>; flashMs?: number;
  /** URL of an equirectangular HDRI for reflections/ambient; '' clears it. */
  hdriUrl?: string;
}
/** Scene mode: load a world behind the avatar + pick a camera framing.
 *  world: null = clear (transparent overlay), 'debug' = procedural room, else a
 *  world id/url (loaded once world assets exist). */
export interface CmdScene {
  v: 1; cmd: 'scene'; world?: string | null;
  /** The world's scene.json (spawn / camera / pointsOfInterest), when loading a real world. */
  scene?: Record<string, unknown>;
  camera?: 'portrait' | 'full' | 'orbit' | 'birdseye';
  /** Navigate to a named world point-of-interest + play its interaction clip. */
  goto?: string;
  /** Props to place (url + transform + interaction anchors). */
  props?: Array<{
    id?: string; url: string; pos?: [number, number, number]; facing?: number;
    anchors?: Array<Record<string, unknown>>;
    /** Explicit collision footprint; absent → inferred from the bounding box. */
    collision?: { solid?: boolean; radius?: number };
  }>;
}
export interface CmdLocomote {
  v: 1; cmd: 'locomote'; to: [number, number]; speed?: 'walk' | 'run';
  /** 0..5 — picks the locomotion clip by intensity (calm walk → excited run). */
  intensity?: number;
}
export interface CmdLookAt {
  v: 1; cmd: 'lookAt'; target: 'cursor' | 'camera' | 'none' | [number, number];
}
export interface CmdExpress {
  v: 1; cmd: 'express'; name: string; weight?: number; ms?: number;
}
export interface CmdProp {
  v: 1; cmd: 'prop'; op: 'spawn' | 'despawn' | 'goto' | 'pickup' | 'throw' | 'drop' | 'watch' | 'unwatch';
  name?: string; label?: string;
  /** placed-prop id for goto/pickup/throw/drop/watch. */
  id?: string;
  /** anchor id for goto. */
  anchor?: string;
  /** throw velocity [x,y,z] m/s (omit for an arc in the avatar's facing dir). */
  velocity?: [number, number, number];
}
export interface CmdSetIdle { v: 1; cmd: 'setIdle'; set: string; }
/** Studio preview frame stream toggle (renderer emits `preview` only while on). */
export interface CmdPreview { v: 1; cmd: 'previewOn' | 'previewOff'; }
/** Toggle AutoAI autonomous-living mode (engine-driven Sims-style behavior; no events/TTS). */
export interface CmdAutoAi { v: 1; cmd: 'autoai'; on: boolean; }
/** Pre-warm a TTS provider on the renderers (Pocket WASM load / sidecar probe) so the
 *  next say's first audio doesn't pay the engine cold-start — fired when the Studio mic
 *  toggles on (conversation mode) with the picked provider. */
export interface CmdVoiceWarm { v: 1; cmd: 'voiceWarm'; provider?: 'web-speech' | 'local' | 'cloud'; }
/** Thought-bubble over the avatar's head. Shown the instant the AI starts "thinking"
 *  (a mention/command is being generated) and hidden when the reply lands. `text` is
 *  reserved for the future "random idle thoughts" beat — when set, the bubble shows
 *  words instead of the animated thinking dots (NOT spoken; this is the visual channel). */
export interface CmdThink { v: 1; cmd: 'think'; on: boolean; text?: string; }
/** Speak a line (provider-neutral — see docs/engine/VOICE_ARCHITECTURE.md). The FREE
 *  `web-speech` provider runs in the overlay (browser speechSynthesis); local/cloud
 *  providers are added later without touching the brain. The renderer drives the
 *  mouth visemes while speaking regardless of provider. */
export interface ListenReady { v: 1; cmd: 'listenReady'; rendererId: string }
export interface CmdSay {
  v: 1; cmd: 'say'; text: string;
  /** Playback grant: all OBS overlays play for scene mixing; other surfaces use one elected recipient.
   * False keeps the visual say only. Absent preserves legacy page behavior. Receipts remain elected. */
  audioOwner?: boolean;
  /** Provider hint; omitted/`web-speech` = browser TTS in the overlay (free tier). */
  provider?: 'web-speech' | 'local' | 'cloud';
  /** web-speech voice name (OS voice), and 0.1..10 rate / 0..2 pitch. */
  voice?: string; rate?: number; pitch?: number;
  /** Output volume 0..1 (master gain) — default 1. Keeps alerts from blasting viewers. */
  volume?: number;
  /** Voice-FX preset id (the authoring pipeline's voice effects) layered on Web-Audio providers; '' / 'none' = clean. */
  fx?: string;
  /** Should the avatar turn to ADDRESS the viewer for this line? Default true
   *  (alerts/commands face the camera); idle thoughts set `false` so a passing
   *  musing doesn't spin the body around. Gated by the 4th-wall setting too. */
  face?: boolean;
  /** Optional speech CAPTION — the renderer reveals this in the thought bubble WHEN THE AUDIO
   *  STARTS (not on arrival) and hides it when speech ends, so the bubble + voice are in sync
   *  (s-tts-architecture). Used by idle thoughts so the words land with the audio, not seconds
   *  before it. Omit for alerts/replies that don't want an on-screen caption. */
  caption?: string;
  /** Say-queue correlation id (assigned by the hub when the AvatarChannel arbitrates). The
   *  renderer echoes it in `evt:'sayDone'` at playback end so the FIFO advances on the REAL
   *  finish — an id mismatch marks a stale completion from a superseded line. */
  sayId?: string;
}
/** Enable/disable the fourth-wall behaviour (auto turn body+gaze to the camera on
 *  events + while speaking). User setting; default on. */
export interface CmdFourthWall { v: 1; cmd: 'fourthWall'; on: boolean; }
/** Ambient mood-drift toggle ("Cycle moods"): each renderer runs a subtle, always-on emotion
 *  drift biased to its activity (alerts preempt it). Broadcast so the OBS source drifts too. */
export interface CmdMoodCycle { v: 1; cmd: 'moodCycle'; on: boolean; }
/** Reset the avatar to a clean pose: full stop + recentre + face the viewer ("Reset avatar"). */
export interface CmdReset { v: 1; cmd: 'reset'; }
export interface CmdSilence { v: 1; cmd: 'silence'; }
/** The maneuvers the studio tests on command : never played on their own. */
export type ManeuverClip = 'fly_roll' | 'fly_flip';
/** Perform a maneuver: grounded, the companion takes off and reaches `fly_forward` first; the engine
 *  refuses with a reason (no room, clearance, busy, unknown clip) that the studio's readout shows. */
export interface CmdManeuver { v: 1; cmd: 'maneuver'; clip: ManeuverClip; }
/** A move the daemon asks the body for (the body contract, `body.ts`): one action name, one place name or one energy
 *  name, nothing else; an action or a place may carry `stay`, and the free place (`places.ts` `SPOT_PLACE`) its spot `at`.
 *  The engine validates, caps and queues it. */
export type CmdMove = { v: 1; cmd: 'move'; action: string; stay?: true } | { v: 1; cmd: 'move'; place: string; stay?: true; at?: PictureSpot } | { v: 1; cmd: 'move'; energy: string }
  /** Not a move: the part of the picture the OBS scene shows (`@nakama/contracts/body` `ShownPart`), on the same door to the stage. */
  | { v: 1; cmd: 'move'; shown: readonly [number, number] | null };
/**
 * One companion on stream, one source of truth for it: the studio's controls, relayed by the daemon to the
 * OBS source(s) only. The ops are the studio preview's bridge ops less `hello`, `say` (a voice audition never speaks on
 * stream) and `dormant` (the studio's own preview only), plus `world`. The ui's `StudioOp` type (lib/previewBridge.ts)
 * is the one shape; the daemon checks only the name and the size, and the OBS page reads every field before it acts.
 */
export const STUDIO_OP_NAMES = ['play', 'hour', 'showcase', 'spot', 'fly', 'camera', 'cameraReset', 'shadow', 'facecamRect', 'world'] as const;
export type StudioOpName = (typeof STUDIO_OP_NAMES)[number];
export type StudioOpWire = { op: StudioOpName } & Record<string, unknown>;
/** A studio control for the OBS dragon (sent to `overlay` renderers only). */
export interface CmdStudio { v: 1; cmd: 'studio'; op: StudioOpWire; }
/** A studio is open and live: while on, an OBS renderer reports its engine state, reactions and loads. */
export interface CmdStudioWatch { v: 1; cmd: 'studioWatch'; on: boolean; }
/** How often the companion does something new (the director's cadence): idle (rests; events wake it), calm (today),
 *  lively, hyper. */
export type CompanionEnergy = 'idle' | 'calm' | 'lively' | 'hyper';
/** Where the companion may move: everywhere, ground only (no flight), air only (flight cycles, perches allowed). */
export type CompanionRange = 'everywhere' | 'ground' | 'air';
/** The user's size (Settings → Size), sent to a renderer on connect and on every change. */
export interface CmdCompanionPrefs {
  v: 1;
  cmd: 'companionPrefs';
  size: number;
  /** Resolved by the daemon (the profile decides when the user has not). Absent (an old daemon): calm. */
  energy?: CompanionEnergy;
  /** Resolved by the daemon. Absent (an old daemon): everywhere. */
  range?: CompanionRange;
  /** The most frames per second to draw, resolved by the daemon (unset is 60; FRAME_CAP_UNCAPPED is no cap). A
   *  page's `fps=` wins over it on that page. Absent (an old daemon): the page's or 60. */
  frameCap?: number;
  /** The idle rate, frames per second, resolved by the daemon for the profile (0 = none: drawn as often as its motion
   *  needs). A page's `idlefps=` wins over it on that page. Absent (an old daemon): none. */
  idleRate?: number;
  /** Per stream event (mention, follow, sub_or_gift, raid, cheer): react or not, and the cooldown in seconds (null = the
   *  engine's data). Always all five from this daemon; absent (an old daemon): every reaction on, the data's cooldowns. */
  events?: Record<CompanionEvent, EventReaction>;
  /** Idle's lap and rest in seconds (null = the engine's data). Absent (an old daemon): the data's. */
  idle?: CompanionIdle;
  /** Bubbles follow the companion's head. Absent (an old daemon): they follow. */
  bubbleFollow?: boolean;
  /** Show FPS counter: the page shows the companion's frame rate and its recent low beside it. Absent (an old daemon): off. */
  showFps?: boolean;
}
/** The choreographer's script, for the engine's director to play (agents/scriptChannel.ts). */
export interface CmdBehaviourScript {
  v: 1;
  cmd: 'behaviourScript';
  script: BehaviourScript;
}
/** Someone at the keys or mouse, and the foreground app's coarse kind (agents/presence.ts); never a title. */
export interface CmdPresence {
  v: 1;
  cmd: 'presence';
  active: boolean;
  foreground?: { kind: ForegroundKind };
}
/**
 * The Tasks layer over the energy (working, presenting, waiting are loops; done and failed play once).
 * `null` clears it and the energy's own life returns. The daemon sends working and presenting.
 * waiting, done and failed are not sent yet.
 */
export const TASK_LOOPS = ['working', 'presenting', 'waiting'] as const;
export const TASK_SHOTS = ['done', 'failed'] as const;
export const TASK_SETS = [...TASK_LOOPS, ...TASK_SHOTS] as const;
export type TaskName = (typeof TASK_SETS)[number];
export function isTaskName(v: unknown): v is TaskName {
  return typeof v === 'string' && (TASK_SETS as readonly string[]).includes(v);
}
export interface CmdTask {
  v: 1;
  cmd: 'task';
  /** A task to show, or null to clear the layer. */
  state: TaskName | null;
}
/**
 * THE REPLY LINE. One conversation reply, whole, for a page that shows replies as text (the desktop
 * presenter's reply panel). It goes beside the `say`s that speak the reply and changes none of them: `text` is the
 * reply as the brain wrote it, line breaks kept, read as Markdown by the page (never an HTML string); `spoken` is the
 * exact captions of this reply's `say`s, in order, so the renderer knows which captions the panel already holds and
 * when the last one ends. A page with no text panel ignores it; the bubble keeps the captions.
 */
export interface CmdReplyLine {
  v: 1;
  cmd: 'replyLine';
  text: string;
  spoken: string[];
}
/** The longest reply line sent, characters. Past it the text ends at a line break and an ellipsis. */
export const REPLY_LINE_MAX_CHARS = 8000;

/** The reply line's text inside the cap: whole when it fits, else cut at the last line break before the cap. */
export function fitReplyLine(text: string): string {
  const t = String(text ?? '').trim();
  if (t.length <= REPLY_LINE_MAX_CHARS) return t;
  const head = t.slice(0, REPLY_LINE_MAX_CHARS - 2);
  const at = head.lastIndexOf('\n');
  return `${(at > 0 ? head.slice(0, at) : head).trimEnd()}\n…`;
}

/** A received command read as a reply line, or null when it is not a well-formed one (a string text; spoken strings only). */
export function readReplyLine(cmd: unknown): { text: string; spoken: string[] } | null {
  const c = cmd as Partial<CmdReplyLine> | null;
  if (!c || c.cmd !== 'replyLine' || typeof c.text !== 'string') return null;
  const spoken = Array.isArray(c.spoken) ? c.spoken.filter((s): s is string => typeof s === 'string') : [];
  return { text: c.text, spoken };
}
export type AvatarCommand =
  | CmdIntent | CmdPlay | CmdAction | CmdCycle | CmdCamera | CmdFx | CmdAtmosphere | CmdScene
  | CmdLocomote | CmdLookAt | CmdExpress
  | CmdProp | CmdSetIdle | CmdPreview | CmdSay | CmdAutoAi | CmdVoiceWarm | CmdThink | CmdFourthWall | CmdMoodCycle | CmdReset | CmdSilence | CmdCompanionPrefs
  | CmdBehaviourScript | CmdPresence | CmdManeuver | CmdMove | CmdStudio | CmdStudioWatch | CmdTask | CmdReplyLine;
export interface EvtReady {
  v: 1; evt: 'ready'; model?: string; clipsLoaded?: string[]; clipsMissing?: string[];
}
export interface EvtState {
  v: 1; evt: 'state'; base?: string; speed?: number; pos?: [number, number]; fps?: number;
}
export interface EvtIntentDone { v: 1; evt: 'intentDone'; id: string; }
export interface EvtPreview { v: 1; evt: 'preview'; fmt: string; data: string; }
/** Renderer forwards its own console logs so OBS-browser-source issues are visible in Nakama. */
export interface EvtLog {
  v: 1; evt: 'log'; level: 'debug' | 'info' | 'warn' | 'error'; msg: string;
  ctx?: Record<string, unknown>;
}
export interface EvtError { v: 1; evt: 'error'; detail: string; id?: string; }
/** Renderer-measured round-trip latency (ms) for a named leg, e.g. 'say_to_audio'
 *  (a `say` command arriving → first audio playing). Feeds the LatencyTracker (s-voice-latency). */
export interface EvtLatency { v: 1; evt: 'latency'; metric: string; ms: number; }
/** A `say` finished PLAYING (audio ended, or the degrade beat closed). Echoes the say's
 *  `sayId` so the AvatarChannel's FIFO advances the queued line (s-voice-in-convo). */
export interface EvtSayDone { v: 1; evt: 'sayDone'; id?: string; }
/** The audio renderer started playing one phrase of a daemon-arbitrated `say`: the phrase as handed
 *  to Pocket, its 0-based index, and epoch-ms timing (`endedAt` when known). The hub turns it into ONE
 *  `spoken.utterance` for the say lane's active line. Muted renderers and auditions never send it. */
export interface EvtSayPhrase { v: 1; evt: 'sayPhrase'; id: string; index: number; text: string; startedAt: number; endedAt?: number; }
/** Where a `say` was born. It rides beside the command into the hub, never on the wire to a renderer. */
export interface SaySpoken { personaId?: string; source: SpokenSource; }
/** Who timed a load step. The daemon records its own; the shell posts its steps. */
export type LoadStepSource = 'overlay' | 'studio' | 'daemon' | 'shell';
export type LoadStepCache = 'cold' | 'warm' | 'unknown';
export interface LoadStepDetail { bytes?: number; cache?: LoadStepCache; }
/**
 * One timed load step: `run` is one id per page load or process start, `step` is dotted
 * (e.g. 'model.fetch'), `durationMs` is finite and ≥ 0. Names and numbers only: never a path or a persona id.
 */
export interface EvtLoadStep {
  v: 1; evt: 'loadStep'; source: LoadStepSource; run: string; step: string;
  startEpochMs: number; durationMs: number; detail?: LoadStepDetail;
}
/** While watched (`studioWatch`), an OBS renderer's engine state, each reaction it plays, and its load reports: the same
 *  shapes the preview bridge carries (`state`, `reaction`, `load`), which the studio reads field by field. */
export type EvtStudioState = { v: 1; evt: 'studioState' } & Record<string, unknown>;
export type EvtStudioReaction = { v: 1; evt: 'studioReaction' } & Record<string, unknown>;
export type EvtStudioLoad = { v: 1; evt: 'studioLoad'; stage?: unknown } & Record<string, unknown>;
export type AvatarTelemetry =
  | EvtReady | EvtState | EvtIntentDone | EvtPreview | EvtLog | EvtError | EvtLatency | EvtSayDone | EvtSayPhrase | EvtLoadStep
  | EvtStudioState | EvtStudioReaction | EvtStudioLoad;
/** One entry in the avatar diagnostics ring — a command sent or telemetry received. */
export interface AvatarDiagEntry {
  ts: number;
  dir: 'out' | 'in';
  /** The `cmd` or `evt` name. */
  kind: string;
  /** Correlation id (intent id) when present, to trace a reaction end-to-end. */
  intentId?: string;
  /** Which renderer (overlay / unity / studio), when known. */
  source?: string;
  detail?: Record<string, unknown>;
}
