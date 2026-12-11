import * as THREE from 'three';
import type { ReactionNotice } from '../companion/reactionQueue.ts';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { RGBELoader } from 'three/examples/jsm/loaders/RGBELoader.js';
import type { AvatarCommand, AtmospherePreset } from '../../api/avatar.ts';
import { isTaskName, readReplyLine } from '@nakama/contracts/avatar';
import { PocketVoiceProvider, resolveVoiceProvider, type SpokenPhrase, type VoiceProvider } from '../speech/voice.ts';
import { SILENT, VoiceEnvelope } from '../speech/voiceEnvelope.ts';
import { voiceFrame, type SayTiming } from '../face/jaw.ts';
import { propFootprint } from './nav.ts';
import { extractAffordances, type AffordanceKind } from './props.ts';
import { pickGenreExpression, DEFAULT_ALERT_GENRE, DEFAULT_ALERT_GENRE_BY_KIND } from '../face/moodGenres.ts';
import { initMood, type MoodState } from '../face/mood.ts';
import { loadCompanion, type CompanionActor, type CompanionScene } from '../companion/actor.ts';
import { readPackage } from '../companion/package/creaturePackage.ts';
import { isManifestV2Url, loadEngineV2 } from '../companion/v2/load.ts';
import type { CompanionEngine } from '../companion/v2/engine.ts';
import { cueKind, cutsIn } from '../companion/v2/celebrations.ts';
import { StageHost, type SpotSettle, type TalkAnchor } from '../stage/host/stageHost.ts';
import { isFrameCap, nextDue, waitUntil } from '../governor/frameGovernor.ts';
import type { ShowcaseReadout } from '../stage/moves/showcase.ts';
import { animationLoad, type EngineState } from '../preview/previewHooks.ts';
import type { PreviewLoadReport } from '../../lib/previewBridge.ts';
import { modelSteps, type LoadSteps } from '../loadTimer.ts';
import type { StagePresenter } from '../stage/presenters/presenter.ts';
import type { StageView } from '../stage/host/stageView.ts';
import type { CanvasPx, FacecamRect } from '../stage/space/facecamRect.ts';
import type { StageMarkedSources } from '@nakama/contracts/settings';
import { applyCameraMove, type CameraMove, type Vec3 } from '../preview/previewCamera.ts';
import { chooseRenderSetup, DrawTimes, READOUT_EVERY_MS, readoutLine, readoutSwitchedOn, readRender, type RenderReadout, type RenderSetup } from './renderReadout.ts';
import { replyCrownMoved, replyPanelOwns, replyPanelText } from '../../presenter/replyPanel.ts';
import { REPLY_HOLD_QUIET_MS, ReplyHold } from './replyHold.ts';

const UP = new THREE.Vector3(0, 1, 0);

/** Props with a footprint radius below this don't block the avatar (balls/mugs);
 *  furniture (chairs ~0.22, tables ~0.5) does. Keeps the walk natural. */
const SOLID_PROP_RADIUS = 0.18;
/** Room around a standalone prop's bounding sphere for its resting animation. */
const STANDALONE_PROP_FRAME_MARGIN = 1.2;
const STANDALONE_PROP_CLIP_SAMPLES = 32;
/** L3: anisotropic filtering on the companion's colour texture (crisper wings and tail seen edge-on). */
const COLOUR_ANISOTROPY = 4;
/** How many empty back-to-back frames a renderer may ask to learn the display's frame interval (none once learned). */
const VSYNC_PROBES = 8;

/** Balanced default rig — gentle hemi fill + a key light + rim, tuned to avoid
 *  the flat/washed-out look of a single over-bright ambient. */
const DEFAULT_ATMOSPHERE: AtmospherePreset = {
  name: 'Studio',
  sky: 'transparent',
  exposure: 1,
  rimLight: true,
  lights: [
    { type: 'hemi', sky: '#ffffff', ground: '#3a3a44', intensity: 0.55 },
    { type: 'dir', color: '#ffffff', intensity: 2.0, dir: [-1, -1.4, -1] },
  ],
};

interface ClipEntry {
  id: string;
  category: string;
  action: string;
  group: string; // `${category}/${action}`
  variant: string;
  act: THREE.AnimationAction;
  durationMs: number;
  level?: number; // intensity 0..5 (from _variants.json), for pickByIntensity
  ambient?: boolean; // self-contained idle fidget — ok to play unprompted
  /** Travel speed (m/s) from the clip's own root motion, a field of the humanoid nav that left:
   *  V1 draws no humanoid model, so nothing sets it and nothing reads it (always undefined). */
  groundSpeed?: number;
  /** Net body yaw (radians, signed) the clip turns the hips through, first→last frame
   *  (locomotion only). ~0 for walk/run/strafe; ±~π/2 for a committed turn clip. The
   *  engine COMMITS this into modelYaw at the turn's end so the new heading sticks. */
  turnYaw?: number;
}

/** An interaction anchor on a prop (seat/surface/hold…), local to the prop. */
interface PropAnchor {
  id?: string;
  type?: string;
  pos?: [number, number, number];
  facing?: number;
  clip?: string;
}

/** A prop to place: geometry url + transform + its prop.json anchors. */
interface PropItem {
  /** Resting clip declared by the prop library's sidecar. */
  defaultClip?: string;
  /** A companion's creature card (its `behaviour` block drives companion/); absent → defaultClip as before. */
  creatureUrl?: string;
  /** A scene's own roaming area for a companion (overrides its `behaviour.walk.bounds`). */
  roam?: CompanionScene;
  id?: string;
  url: string;
  pos?: [number, number, number];
  facing?: number;
  anchors?: PropAnchor[];
  /** Explicit collision footprint (asset-contract / FLAG-D). Absent → inferred from bbox. */
  collision?: { solid?: boolean; radius?: number };
}

/** A prop currently in the scene — tracked so the avatar can find it at its
 *  CURRENT position (props move: thrown, knocked, picked up). `vel` set = in
 *  flight under the lite physics integrator. */
interface PlacedProp {
  id: string;
  object: THREE.Object3D;
  anchors: PropAnchor[];
  vel: THREE.Vector3 | null;
  /** Horizontal collision radius (m), from the prop's footprint. */
  radius: number;
  /** Whether this prop blocks the avatar's walk (furniture yes; toys/decor/airborne no).
   *  From explicit `collision.solid` metadata, else inferred (radius ≥ SOLID_PROP_RADIUS). */
  solid: boolean;
  /** Plays the prop's own glTF animation (e.g. a bird's `fly` loop), if any. */
  mixer: THREE.AnimationMixer | null;
  clipDuration: number;
  /** A companion's state machine; it owns its mixer (so `mixer` is null and framing never retimes it). */
  companion: CompanionActor | null;
  /** A v2 companion (port S3), driven through its CompanionEngine seam; it owns its mixer too. */
  engine: CompanionEngine | null;
}

interface RendererCallbacks {
  onReady?: (info: { model: string; expressions: string[]; bones: string[] }) => void;
  onLog?: (level: 'debug' | 'info' | 'warn' | 'error', msg: string, ctx?: Record<string, unknown>) => void;
  onError?: (detail: string) => void;
  /** The user re-framed the camera with the mouse (orbit / pan / wheel). Fires on
   *  interaction end so the OBS Preview framing sliders can mirror the live camera
   *  (WYSIWYG). Not fired by programmatic framing (applyFraming / setCameraState). */
  onCameraChange?: (state: { theta: number; phi: number; radius: number; targetX: number; targetY: number; targetZ: number }) => void;
  /** Renderer-measured round-trip latency for a named leg (e.g. 'say_to_audio', ms). Forwarded
   *  to the daemon as `latency` telemetry → the LatencyTracker (s-voice-latency). */
  onLatency?: (metric: string, ms: number) => void;
  /** A daemon-arbitrated `say` finished playing (echoes its sayId) — advances the say FIFO. */
  onSayDone?: (id: string) => void;
  /** A phrase of a daemon-arbitrated `say` started playing here (talks E1) — the hub's spoken-utterance feed. */
  onSayPhrase?: (id: string, phrase: SpokenPhrase) => void;
  /** Desktop reply panel: a companion line (idle thought or reply), or null when it ends. Absent: the cloud keeps the words. */
  onReplyLine?: (text: string | null) => void;
  /** Desktop reply panel: the crown, when this check would draw and the head moved a whole pixel. */
  onReplyPlace?: (crown: { x: number; y: number } | null) => void;
}

export interface RendererOptions {
  /** Camera framing: 'portrait' (head+torso) or 'full' (whole body). */
  framing?: 'portrait' | 'full';
  /** Show a ground grid + axes (Studio only). */
  helpers?: boolean;
  /** Enable model-viewer controls (drag to spin, wheel to zoom). Default =
   *  helpers. The OBS overlay leaves this off (fixed framing). */
  controls?: boolean;
  /** Ambient idle director — subtle liveliness (idle-variant cycling) when the
   *  avatar is truly idling, so it never reads as a frozen loop. Default on
   *  (off under prefers-reduced-motion). */
  ambient?: boolean;
  callbacks?: RendererCallbacks;
  /**
   * The stage a standalone companion lives on (stage/: the overlay is the world, its size set once). Absent: props
   * frame as before. A v2 stage world on a `scene` command swaps the presenter for that world's.
   */
  stage?: StagePresenter;
  /** The companion's size in stage pixels, overriding its card's `behaviour.stage.heightPx`. */
  stageHeightPx?: number;
  /** LT1: the page's load timer (loadTimer.ts); the renderer marks its steps' real starts and ends on it. */
  loadSteps?: LoadSteps;
  /** C2: the cap on the drawing pixel ratio, fixed at start (default 1.5, `PIXEL_RATIO_CAP`). MSAA follows it (C1). */
  pixelRatioCap?: number;
  /** P2: ask for the low-power graphics chip, fixed at start. The light tier's; off until the tier setting (P1) exists. */
  lowPower?: boolean;
  /** M1: the render readout's debug switch (also `?renderReadout=1` or storage `nakama.renderReadout` = `1`): a log line every 10 s while drawing. */
  renderReadout?: boolean;
}

/**
 * The free `lite`-tier avatar renderer: a self-contained three.js scene that draws the companion (a v2 companion
 * package), its world and its props, the same way in the in-app Studio (WebView2) and the OBS Browser Source
 * overlay. The daemon's AvatarHub drives it via the JSON command protocol (`handleCommand`); it reports back via
 * the callbacks (forwarded to the daemon as telemetry, so OBS-side issues are observable in Nakama). V1 draws no
 * humanoid model: the humanoid clip, look and locomotion code below has no model to drive and is idle.
 */
export class AvatarRenderer {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera: THREE.PerspectiveCamera;
  private clock = new THREE.Clock();
  private lookTarget = new THREE.Object3D();
  private lookGoal = new THREE.Vector3(); // smoothed goal the lookTarget eases toward
  // 'forward' = head rests looking in the body's posed direction (the default at-rest gaze);
  // 'camera' = head tracks the viewer (a 4th-wall beat / head-cam test); 'none' = look-at off;
  // 'fixed' = locked to a world point (figure-8 head test). The eyes EASE between them.
  private lookMode: 'camera' | 'none' | 'fixed' | 'forward' = 'forward';
  private lightGroup = new THREE.Group();
  private worldGroup = new THREE.Group(); // optional 3D scene behind the avatar (Scene mode)
  private propGroup = new THREE.Group(); // interactable props placed in the scene
  private placedProps = new Map<string, PlacedProp>(); // live prop state (positions + physics)
  /** Bumped by every clear of the props: a prop load that began before it is stale and is thrown away, never placed
   *  (a companion switch that lands while the old companion is still loading leaves one body, not two). */
  private propsGen = 0;
  private carriedPropId: string | null = null; // prop pinned to the hand bone (being carried)
  private readonly tmpVec = new THREE.Vector3(); // scratch for per-frame math (no alloc)
  private shadowGroup = new THREE.Group(); // optional contact-shadow rig (gated)
  private shadowsOn = false;
  private groundGlow: THREE.Mesh | null = null; // optional fake-shadow disc (avatar-only overlay)
  private baseAtmosphere: AtmospherePreset = DEFAULT_ATMOSPHERE; // restore target after a flash
  private atmoFlashTimer = 0;
  private pmrem: THREE.PMREMGenerator | null = null;
  private envMap: THREE.Texture | null = null; // HDRI reflection/ambient probe
  private raf = 0;
  /** A governed stage's idle wait before the next frame (stage/stageHost.ts: the governor's frame cap). */
  private frameTimer: ReturnType<typeof setTimeout> | null = null;
  /** The user's frame cap (setFrameCap; Infinity: none), and when the ungoverned loop's next frame is due on its beat. */
  private frameCap = Infinity;
  private capDueAt = -Infinity;
  /** The hit test's fallback boxes on screen (no stage companion: plain props), built once per drawn frame. */
  private hitBoxes: Array<{ minX: number; maxX: number; minY: number; maxY: number }> | null = null;
  private disposed = false;
  /** C1, C2, P2: how this canvas draws, chosen once when its context is made. */
  private readonly setup: RenderSetup;
  /** M1: the last 10 s of draw times; the readout is due at the next draw ('companion load'), or every 10 s on the switch. */
  private readonly drawTimes = new DrawTimes();
  private readoutDue: string | null = null;
  private readoutOn = false;
  private readoutAt = -Infinity;

  // Model-viewer controls (Studio), standard 3D-editor scheme:
  //   LEFT-drag *on the model* → spin the model (spring bones swing the hair on
  //     a fling); on the background it does nothing.
  //   RIGHT-drag → orbit the camera around the model.
  //   MIDDLE-drag → pan the camera. Wheel → zoom (clamped).
  private camTarget = new THREE.Vector3(0, 1.32, 0);
  private camRadius = 1.35;
  private camMinDist = 0.6;
  private camMaxDist = 40; // generous so you can zoom way out to see a whole world
  private camTheta = 0; // azimuth around Y (0 = front)
  private camPhi = Math.PI / 2; // polar from +Y (PI/2 = level)
  private modelYaw = 0;
  private dragMode: 'none' | 'orbit' | 'pan' | 'prop' = 'none';
  // Prop dragging (play with props in the preview): grab a prop, drag it in the
  // camera-facing plane, release → physics (gravity + bounce, reusing updateProps).
  private draggedProp: PlacedProp | null = null;
  private dragPlane = new THREE.Plane();
  private dragPrevLocal = new THREE.Vector3();
  private dragVel = new THREE.Vector3(); // smoothed local velocity → the throw on release
  private dragLastT = 0;
  private propPhysics = true; // physics-on-release for dragged props (Studio toggle)
  private lastX = 0;
  private lastY = 0;
  private raycaster = new THREE.Raycaster();
  private ndc = new THREE.Vector2();
  private boundPointerDown = (e: PointerEvent) => this.onPointerDown(e);
  private boundPointerMove = (e: PointerEvent) => this.onPointerMove(e);
  /** The cursor over the canvas (an OBS preview): the stage companion's gaze follows it. */
  private boundStageCursor = (e: PointerEvent) => {
    const r = this.canvas.getBoundingClientRect();
    if (this.stageHost?.cursor(e.clientX - r.left, e.clientY - r.top)) this.wakeFrames();
  };
  /** The region canvas: on, its size, and the canvas's own style to put back when it ends. */
  private regionOn = false;
  private regionWH = { w: 0, h: 0 };
  private regionStyle: Partial<CSSStyleDeclaration> | null = null;
  /** Last observed stage dimensions so spurious ResizeObserver notifications from applyRegion() are no-ops. */
  private lastStageWH = { w: 0, h: 0 };
  /** True when the non-region WebGL backbuffer must be resized on the next draw() (never cleared out-of-frame). */
  private fullSizeDirty = false;
  /** Cached camera.setViewOffset arguments to skip redundant projection matrix rebuilds when the region stays put. */
  private lastViewOffset: { w: number; h: number; x: number; y: number; rw: number; rh: number } | null = null;
  /** Cached stage DOMRect on fixed desktop overlay (invalidated on resize) to avoid synchronous reflows during cursor polling. */
  private cachedStageRect: DOMRect | null = null;
  /** While true (e.g. canvas hidden during first-run walk-in), simulation still steps without burning GPU/DWM draws. */
  private renderPaused = false;
  /** True once an empty desktop stage has cleared its 1x1 buffer, skipping empty 60 fps startup draws. */
  private desktopEmptyCleared = false;
  /**
   * The display's frame interval (ms), measured only between animation frames asked for back to back (one asked inside
   * the other): a gap the cap or a check spaced out is the cap's beat, not the display's (0: not measured yet).
   */
  private lastRafTs = 0;
  private vsyncMs = 0;
  /** Inside an animation frame's callback (an animation frame asked for now lands on the next display frame). */
  private inRaf = false;
  /** The pending animation frame was asked for inside one (its gap measures the display). */
  private rafChained = false;
  /** The pending animation frame is the cap-paced one (scheduleFrame's direct path): it runs only once the cap is due. */
  private rafPaced = false;
  /** Probe frames asked so far to learn the display's beat (drawFrame; at most VSYNC_PROBES). */
  private vsyncProbes = 0;
  /** A reply is being prepared ('think' on): the user just spoke to it. */
  private listening = false;
  private boundPointerUp = () => this.onPointerUp();
  private boundWheel = (e: WheelEvent) => this.onWheel(e);
  private boundContextMenu = (e: Event) => e.preventDefault();

  // a humanoid's authored clips — keyed by unique id (rel), grouped into action sets
  // whose sibling variants are interchangeable (random-pick / hold-loop).
  private clips = new Map<string, ClipEntry>();
  private groups = new Map<string, string[]>(); // group "cat/action" -> [id]
  private byAction = new Map<string, string[]>(); // bare action name -> [id]
  private currentAction: THREE.AnimationAction | null = null;
  private idleId: string | null = null; // the base idle loop's clip id


  // Spatial navigation (Scene mode only) — straight-line walk to a point / POI.
  // Lite = straight line; pathfinding / obstacle avoidance is a PRO upsell.
  private navState: 'idle' | 'walking' = 'idle';
  // Ambient MOOD drift ("Cycle moods", s-mood-layer): a subtle, always-on emotion the avatar
  // FEELS while she lives — eased drift (relaxed/happy/surprised…) biased to her current activity,
  // running alongside blink + visemes + idle thoughts + speech so she never dead-stares. Modest
  // weights (kept below the blink-suppress threshold so she keeps blinking). Alerts PREEMPT it.
  private moodCycleOn = false;
  private moodState: MoodState | null = null;
  private moodAvail = new Map<string, string>(); // lower-cased emotion → model's actual expr key (cached)
  private alertFaceUntil = 0; // an alert / authored face owns the emotion channel until this time → ambient yields
  private reversedAction: THREE.AnimationAction | null = null; // held clip running at timeScale -1 (backward walk)
  private autoAiEnabled = false; // Sims-style autonomous-living toggle (s-autoai-mode)
  private fourthWallEnabled = true; // user setting: auto turn the HEAD/gaze to the camera on events + speech
  private attentionUntil = 0; // performance.now() until which autonomy yields to the viewer
  private lastAlertEmotion: string | undefined; // last alert-mood emotion shown → rotate (anti-repeat) across alerts
  private pendingReaction: { kind: string; intensity?: number; mood?: string } | null = null; // deferred until the voice starts
  private pendingReactionTimer = 0; // fallback: fire the reaction even if the voice never starts
  private fourthWallActive = false; // a 4th-wall beat is holding the head on the camera (→ restore on end)
  // Floor nav rectangle [x, z]: a 6.4 m box, per axis, so the avatar and props don't drift off the ground.
  private readonly navMin: [number, number] = [-3.2, -3.2];
  private readonly navMax: [number, number] = [3.2, 3.2];

  private signs: THREE.Sprite[] = [];

  // Thought bubble — a head-attached "thinking" cloud (s-think-bubble). Shown the
  // instant the AI starts generating (cmd:'think' on, driven by reply.working) and
  // hidden when the reply lands (cmd:'think' off, or implicitly on the next `say`).
  // Drawn as a billboard sprite (re-uses the sign pattern); animates dots until
  // `thinkText` is set (the future "random idle thoughts" beat shows words instead).
  private thinkBubble: THREE.Sprite | null = null;
  private thinkText: string | null = null; // null → animated dots; string → words
  private thinkPhase = 0; // 0..2 dot cycle
  private thinkNextDraw = 0; // next dot-frame time
  private thinkBornAt = 0; // for the pop-in + bob
  private thinkFadeOutAt = 0; // >0 → fading out; remove when opacity hits 0
  private thinkSafetyAt = 0; // hard auto-hide so a stuck CLI never strands the bubble
  /** The crown last told to the reply film. The film follows the head only when this moves a whole pixel. */
  private lastReplyCrown: { x: number; y: number } | null = null;
  /** The conversation reply the reply panel holds whole (the daemon's `replyLine`), and its quiet safety. */
  private readonly replyHold = new ReplyHold();
  private replyHoldTimer = 0;
  private thinkBaseScale: [number, number] = [0.62, 0.42]; // content-aware sprite size (text grows it)
  /** A stage companion's bubble: its tail across the cloud toward the head (0 left … 1 right); null: the humanoid's drawing. */
  private thinkTail: number | null = null;
  private static readonly THINK_MAX_MS = 45000;


  // Speech. The AUDIO comes from a swappable VoiceProvider (the stable `say` seam — see
  // voice.ts / docs/engine/VOICE_ARCHITECTURE.md); the renderer owns only the MOUTH (viseme) while
  // speaking. Pocket produces audio through the shared library.
  private readonly voiceEnvelope = new VoiceEnvelope();
  /** Where the viewer is (the camera), for a v2 companion that looks at the user or the webcam (one vector, reused each frame). */
  private readonly viewerAt = new THREE.Vector3();
  private voice: VoiceProvider = new PocketVoiceProvider({ envelope: this.voiceEnvelope });
  /** Legacy provider tags share one cached Pocket session. */
  private voiceProviders = new Map<string, VoiceProvider>();
  private sayToken = 0; // bumped per say; only the LATEST say's resolved provider speaks (no overlap)
  private providerResolving = new Map<string, Promise<VoiceProvider>>(); // dedupe concurrent resolves → one worker
  private broadcastAudio = true; // when false, broadcast says are VISUAL-only here (avoid double audio across renderers)
  private visualSayTimers: number[] = []; // timers driving a muted (visual-only) say beat
  private speaking = false; // a say() utterance is currently playing
  /** The playing say's daemon id and its planned end (epoch ms, once its last chunk is scheduled): handed to the stage with the voice. */
  private sayTiming: SayTiming = {};
  private explicitCamera = false;
  /** The studio camera (previewCamera.ts): the stage layout's own camera, taken at each layout (null: no stage camera). */
  private layoutCam: { fov: number; target: THREE.Vector3; distance: number } | null = null;
  /** The studio camera has moved the drawn view off the layout's (session only; a re-layout or a reset gives it back). */
  private previewCamMoved = false;
  private readonly stageHost: StageHost | null;

  constructor(
    private canvas: HTMLCanvasElement,
    private opts: RendererOptions = {},
  ) {
    this.stageHost = opts.stage ? new StageHost(opts.stage, this.scene, { heightPx: opts.stageHeightPx, log: (level, msg, ctx) => this.log(level, msg, ctx), viewer: () => this.camera.getWorldPosition(this.viewerAt) }) : null;
    opts.loadSteps?.begin('gl.context');
    // C1, C2, P2 (renderReadout.ts): the ratio capped, MSAA only under ratio 1.5, low power only when asked.
    // stencil: false drops the unused 8-bit stencil plane and MSAA stencil resolve bandwidth.
    this.setup = chooseRenderSetup(window.devicePixelRatio, opts);
    this.renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: this.setup.antialias, stencil: false, ...(this.setup.powerPreference ? { powerPreference: this.setup.powerPreference } : {}) });
    opts.loadSteps?.end('gl.context');
    this.logGpuInfo();
    this.renderer.setClearColor(0x000000, 0); // transparent — composites over game/OBS
    this.renderer.setPixelRatio(this.setup.pixelRatio);
    this.readoutOn = opts.renderReadout ?? readoutSwitchedOn();
    // Tone-map so a bright daylight HDRI doesn't hard-clip world materials to white.
    // Neutral (Khronos PBR) compresses highlights while preserving hue/saturation —
    // better than ACES for a stylized toon avatar (ACES visibly shifts colours).
    this.renderer.toneMapping = THREE.NeutralToneMapping;
    this.renderer.toneMappingExposure = 1.0;

    this.camera = new THREE.PerspectiveCamera(28, 1, 0.1, 300); // far enough for worlds
    if (this.opts.framing === 'full') {
      this.camTarget.set(0, 1.0, 0);
      this.camRadius = 2.6;
      this.camMinDist = 1.2;
    } else {
      this.camTarget.set(0, 1.32, 0);
      this.camRadius = 1.35;
    }
    this.updateCamera();

    // Configurable lighting rig (atmospheres swap it at runtime). No shadows on
    // lite — perf budget; atmospheres add mood + a rim light for separation.
    this.scene.add(this.lightGroup);
    this.applyAtmosphere(DEFAULT_ATMOSPHERE);
    this.worldGroup.visible = false; // no world by default — transparent overlay
    this.scene.add(this.worldGroup);
    this.scene.add(this.propGroup);
    this.scene.add(this.shadowGroup);
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.scene.add(this.lookTarget);

    if (this.opts.helpers) {
      this.scene.add(new THREE.GridHelper(4, 8, 0x444466, 0x222233));
    }

    canvas.addEventListener?.('pointermove', this.boundStageCursor); // a headless canvas (the tests) has no events
    if (this.opts.controls ?? this.opts.helpers) {
      canvas.style.touchAction = 'none';
      canvas.addEventListener('pointerdown', this.boundPointerDown);
      window.addEventListener('pointermove', this.boundPointerMove);
      window.addEventListener('pointerup', this.boundPointerUp);
      canvas.addEventListener('wheel', this.boundWheel, { passive: false });
      canvas.addEventListener('contextmenu', this.boundContextMenu);
    }

    this.resize();
    // The first frame, at once. Not `loop()`: `resize()` has already asked for the next animation frame, and `loop`
    // drops that handle (`raf = 0`), which left a second frame chain running beside the first (two draws a display frame
    // once nothing merges them through a timer).
    this.hitBoxes = null;
    try { this.frame(); } finally { this.scheduleFrame(); }
  }

  /** Orbit the camera around the target from spherical (radius, theta, phi). */
  private updateCamera(): void {
    const r = this.camRadius;
    const sp = Math.sin(this.camPhi);
    this.camera.position.set(
      this.camTarget.x + r * sp * Math.sin(this.camTheta),
      this.camTarget.y + r * Math.cos(this.camPhi),
      this.camTarget.z + r * sp * Math.cos(this.camTheta),
    );
    this.camera.lookAt(this.camTarget);
  }

  /** The placed prop under the cursor (top-most hit), or null. Excludes a carried prop. */
  private pickProp(clientX: number, clientY: number): PlacedProp | null {
    const rect = this.canvas.getBoundingClientRect();
    this.ndc.set(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    this.raycaster.setFromCamera(this.ndc, this.camera);
    const props = [...this.placedProps.values()].filter((p) => p.id !== this.carriedPropId);
    const hits = this.raycaster.intersectObjects(props.map((p) => p.object), true);
    if (!hits.length) return null;
    for (let n: THREE.Object3D | null = hits[0]!.object; n; n = n.parent) {
      const owner = props.find((p) => p.object === n);
      if (owner) return owner;
    }
    return null;
  }

  /** World point where the cursor ray meets the current drag plane (or null). */
  private cursorOnDragPlane(clientX: number, clientY: number): THREE.Vector3 | null {
    const rect = this.canvas.getBoundingClientRect();
    this.ndc.set(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    this.raycaster.setFromCamera(this.ndc, this.camera);
    const hit = new THREE.Vector3();
    return this.raycaster.ray.intersectPlane(this.dragPlane, hit) ? hit : null;
  }

  private onPointerDown(e: PointerEvent): void {
    this.lastX = e.clientX;
    this.lastY = e.clientY;
    if (e.button === 2) this.dragMode = 'orbit'; // right
    else if (e.button === 1) this.dragMode = 'pan'; // middle
    else if (e.button === 0) {
      // Left: grab a PROP if the click is on one (play with it), else rotate the avatar.
      const prop = this.pickProp(e.clientX, e.clientY);
      if (prop) {
        this.dragMode = 'prop';
        this.draggedProp = prop;
        prop.vel = null; // grabbed — stop any in-flight physics
        if (this.carriedPropId === prop.id) this.carriedPropId = null; // pluck it from the hand
        const camDir = this.camera.getWorldDirection(this.tmpVec).clone();
        const worldPos = prop.object.getWorldPosition(new THREE.Vector3());
        this.dragPlane.setFromNormalAndCoplanarPoint(camDir, worldPos); // screen-facing plane through the prop
        this.dragPrevLocal.copy(prop.object.position);
        this.dragVel.set(0, 0, 0);
        this.dragLastT = performance.now();
        this.canvas.style.cursor = 'grabbing';
      } else {
        this.dragMode = 'none';
      }
    } else this.dragMode = 'none';
    if (this.dragMode !== 'none') e.preventDefault();
  }

  private onPointerMove(e: PointerEvent): void {
    if (this.dragMode === 'none') return;
    const dx = e.clientX - this.lastX;
    const dy = e.clientY - this.lastY;
    this.lastX = e.clientX;
    this.lastY = e.clientY;

    if (this.dragMode === 'orbit') {
      this.camTheta -= dx * 0.01;
      this.camPhi = THREE.MathUtils.clamp(this.camPhi - dy * 0.01, 0.15, Math.PI - 0.15);
      this.updateCamera();
    } else if (this.dragMode === 'pan') {
      this.camera.updateMatrixWorld();
      const right = new THREE.Vector3().setFromMatrixColumn(this.camera.matrixWorld, 0);
      const up = new THREE.Vector3().setFromMatrixColumn(this.camera.matrixWorld, 1);
      const k = this.camRadius * 0.0016;
      this.camTarget.addScaledVector(right, -dx * k).addScaledVector(up, dy * k);
      this.updateCamera();
    } else if (this.dragMode === 'prop' && this.draggedProp) {
      const world = this.cursorOnDragPlane(e.clientX, e.clientY);
      if (world) {
        const local = this.propGroup.worldToLocal(world.clone());
        if (local.y < 0) local.y = 0; // never below the floor
        const now = performance.now();
        const dt = Math.max(0.008, (now - this.dragLastT) / 1000);
        this.dragLastT = now;
        // smoothed local velocity (units/s) → becomes the throw on release
        this.dragVel.multiplyScalar(0.5).addScaledVector(local.clone().sub(this.dragPrevLocal), (1 / dt) * 0.5);
        this.draggedProp.object.position.copy(local);
        this.dragPrevLocal.copy(local);
      }
    }
  }

  private onPointerUp(): void {
    if (this.dragMode === 'prop' && this.draggedProp) {
      const p = this.draggedProp;
      this.draggedProp = null;
      this.canvas.style.cursor = '';
      if (this.propPhysics) {
        // hand off to gravity: a flick arcs/throws; a near-still release just drops
        // straight down. updateProps() takes it from here (bounce + settle to rest).
        p.vel = this.dragVel.clone().clampLength(0, 9);
        if (p.vel.lengthSq() < 0.02) p.vel.set(0, 0, 0);
      } // physics OFF → the prop stays exactly where it was let go (free placement)
    }
    // A finished orbit/pan re-framed the camera → tell the UI so OBS Preview's
    // framing sliders track it (model-spin / prop-drag don't move the camera).
    const reframed = this.dragMode === 'orbit' || this.dragMode === 'pan';
    this.dragMode = 'none';
    if (reframed) this.emitCameraChange();
  }

  /** Toggle physics-on-release for dragged props (Studio "Physics" checkbox). When
   *  OFF, a released prop stays exactly where you let it go (free placement). */
  setPropPhysics(on: boolean): void {
    this.propPhysics = on;
  }

  private onWheel(e: WheelEvent): void {
    e.preventDefault();
    this.camRadius = THREE.MathUtils.clamp(
      this.camRadius + e.deltaY * 0.001 * this.camRadius,
      this.camMinDist,
      this.camMaxDist,
    );
    this.updateCamera();
    this.emitCameraChange();
  }

  /** Notify the UI that the user moved the camera (for live slider mirroring). */
  private emitCameraChange(): void {
    this.opts.callbacks?.onCameraChange?.(this.getCameraState());
  }


  /** Read the current camera framing (to persist what the user dialed in). The
   *  FULL look-target (x,y,z) is captured: panning an orbited/angled view moves the
   *  target in X AND Z, so dropping targetZ would make the OBS overlay reconstruct a
   *  DIFFERENT shot than the Studio preview (the "preview ≠ OBS" framing bug). */
  getCameraState(): { theta: number; phi: number; radius: number; targetX: number; targetY: number; targetZ: number } {
    return {
      theta: this.camTheta,
      phi: this.camPhi,
      radius: this.camRadius,
      targetX: this.camTarget.x,
      targetY: this.camTarget.y,
      targetZ: this.camTarget.z,
    };
  }

  /** Apply a saved/explicit camera framing (overlay restores the user's frame). */
  setCameraState(s: {
    theta?: number;
    phi?: number;
    radius?: number;
    targetX?: number;
    targetY?: number;
    targetZ?: number;
  }): void {
    this.explicitCamera = true;
    if (typeof s.theta === 'number') this.camTheta = s.theta;
    if (typeof s.phi === 'number') this.camPhi = THREE.MathUtils.clamp(s.phi, 0.12, Math.PI - 0.12);
    if (typeof s.radius === 'number') {
      this.camRadius = THREE.MathUtils.clamp(s.radius, this.camMinDist, this.camMaxDist);
    }
    if (typeof s.targetX === 'number') this.camTarget.x = s.targetX;
    if (typeof s.targetY === 'number') this.camTarget.y = s.targetY;
    if (typeof s.targetZ === 'number') this.camTarget.z = s.targetZ;
    // A reframe/Save moves the CAMERA only — it must NOT rotate the avatar. The
    // avatar keeps its world facing (orbiting the camera to a bird's-eye/side angle
    // shows it from that angle, WYSIWYG, instead of snapping it to face the lens).
    this.updateCamera();
    // A reframe can leave the avatar outside the new on-screen frame → walk it back in.
    if (this.worldGroup.visible) this.ensureOnScreen();
  }


  /** Camera distance for framing zoom=1 (full body). zoom·BASE = radius. */
  static readonly FRAMING_BASE_RADIUS = 2.6;

  /**
   * Frame the avatar for the OBS overlay / OBS Preview: zoom (camera distance,
   * <1 = bigger), height (vertical look target), and a horizontal screen offset.
   *
   * `preserveOrbit` (OBS Preview sliders over a world): adjust only distance +
   * look-target so the slider composes with a mouse-orbited/panned view instead
   * of snapping back to a front-on avatar shot. Default (false) is the clean
   * front-on reset used by the avatar-only overlay default + framing presets.
   */
  applyFraming(f: { zoom?: number; height?: number; offsetX?: number }, preserveOrbit = false): void {
    const BASE = AvatarRenderer.FRAMING_BASE_RADIUS;
    if (typeof f.zoom === 'number') {
      this.camRadius = THREE.MathUtils.clamp(BASE * f.zoom, this.camMinDist, this.camMaxDist);
    }
    if (preserveOrbit) {
      if (typeof f.height === 'number') this.camTarget.y = f.height;
      if (typeof f.offsetX === 'number') this.camTarget.x = -f.offsetX;
    } else {
      this.camTarget.set(-(f.offsetX ?? 0), f.height ?? 1.0, 0);
      this.camPhi = Math.PI / 2;
      this.camTheta = 0;
    }
    this.updateCamera();
  }

  /**
   * Swap the lighting rig + sky to an atmosphere preset. Rebuilds the light
   * group from `preset.lights` (dir/point/spot/ambient/hemi), scales by
   * `exposure`, optionally adds a rim light, and sets a transparent (overlay-
   * safe) or solid-colour background.
   */
  applyAtmosphere(
    preset: AtmospherePreset,
    opts: { flash?: boolean; restoreMs?: number; hdriUrl?: string } = {},
  ): void {
    if (this.atmoFlashTimer) {
      window.clearTimeout(this.atmoFlashTimer);
      this.atmoFlashTimer = 0;
    }
    // A flash is transient — remember the base so we can restore it.
    if (!opts.flash) {
      this.baseAtmosphere = preset;
      // HDRI env-map for ambient + reflections (on the world/props PBR). A
      // provided URL loads it; '' clears it; undefined leaves it as-is.
      if (opts.hdriUrl) void this.loadHdri(opts.hdriUrl);
      else if (opts.hdriUrl === '') this.clearHdri();
    }
    for (const child of [...this.lightGroup.children]) {
      this.lightGroup.remove(child);
      (child as Partial<THREE.Light>).dispose?.();
    }
    const mult = preset.exposure ?? 1;
    const lights = preset.lights?.length ? preset.lights : DEFAULT_ATMOSPHERE.lights!;
    for (const L of lights) {
      const intensity = (L.intensity ?? 1) * mult;
      const color = L.color ?? '#ffffff';
      let light: THREE.Light | null = null;
      switch (L.type) {
        case 'ambient':
          light = new THREE.AmbientLight(color, intensity);
          break;
        case 'hemi':
          light = new THREE.HemisphereLight(L.sky ?? '#ffffff', L.ground ?? '#444444', intensity);
          break;
        case 'dir': {
          const d = new THREE.DirectionalLight(color, intensity);
          const dir = L.dir ?? [-1, -1.4, -1];
          d.position.set(-dir[0], -dir[1], -dir[2]); // travels toward `dir`, target at origin
          light = d;
          break;
        }
        case 'point': {
          const p = new THREE.PointLight(color, intensity, 0, 2);
          if (L.position) p.position.set(L.position[0], L.position[1], L.position[2]);
          light = p;
          break;
        }
        case 'spot': {
          const s = new THREE.SpotLight(color, intensity, 0, L.angle ?? Math.PI / 6, 0.4, 1.5);
          if (L.position) s.position.set(L.position[0], L.position[1], L.position[2]);
          const t = L.target ?? [0, 1.3, 0];
          s.target.position.set(t[0], t[1], t[2]);
          this.lightGroup.add(s.target);
          light = s;
          break;
        }
      }
      if (light) this.lightGroup.add(light);
    }
    if (preset.rimLight) {
      // Back-rim PAIR (left + right) so BOTH silhouette edges catch light and the
      // avatar separates from any background — critical over dark gameplay. Kept
      // INDEPENDENT of exposure (a touch stronger in dim scenes): separation
      // matters most in the dark, where an exposure-scaled rim would vanish.
      const rimI = 1.0 + 0.5 * Math.max(0, 1 - mult); // ~1.0 bright … ~1.35 dark
      const rimL = new THREE.DirectionalLight('#cfe0ff', rimI);
      rimL.position.set(-1.6, 1.3, -1.5); // behind-above, model's left edge
      const rimR = new THREE.DirectionalLight('#dfe8ff', rimI);
      rimR.position.set(1.6, 1.3, -1.5); // behind-above, model's right edge
      this.lightGroup.add(rimL, rimR);
    }
    if (preset.sky === 'color' && preset.skyColor) {
      this.renderer.setClearColor(new THREE.Color(preset.skyColor), 1);
    } else {
      this.renderer.setClearColor(0x000000, 0); // transparent — overlay-safe
    }
    this.log('debug', `atmosphere '${preset.name ?? 'custom'}' applied (${lights.length} lights)`);
    if (opts.flash && opts.restoreMs) {
      this.atmoFlashTimer = window.setTimeout(
        () => this.applyAtmosphere(this.baseAtmosphere),
        opts.restoreMs,
      );
    }
  }

  /**
   * Optional contact shadow (gated — not every scene wants one; a grass/empty
   * backdrop shouldn't ground a hard shadow). A transparent shadow-catcher plane
   * shows ONLY the shadow, so it works over the transparent overlay too.
   */
  setShadows(on: boolean): void {
    this.shadowsOn = on;
    this.renderer.shadowMap.enabled = on;
    for (const c of [...this.shadowGroup.children]) {
      this.shadowGroup.remove(c);
      disposeObject(c);
    }
    this.applyShadowCasters();
    if (!on) return;
    // A modest key from above (zero-intensity lights get culled → no shadow).
    const light = new THREE.DirectionalLight(0xffffff, 0.6);
    light.position.set(1.4, 6, 2.4);
    light.castShadow = true;
    light.shadow.mapSize.set(1024, 1024);
    const d = 5;
    Object.assign(light.shadow.camera, { left: -d, right: d, top: d, bottom: -d, near: 0.5, far: 22 });
    light.shadow.bias = -0.0008;
    this.shadowGroup.add(light, light.target);
    // Catcher plane ONLY for the world-less transparent overlay — in a world the
    // real floor (receiveShadow, set in applyShadowCasters) catches it instead, so
    // a coplanar catcher doesn't z-fight or hide under the floor/rug.
    if (!this.worldGroup.visible) {
      const plane = new THREE.Mesh(
        new THREE.PlaneGeometry(24, 24),
        new THREE.ShadowMaterial({ opacity: 0.42 }),
      );
      plane.rotation.x = -Math.PI / 2;
      plane.position.y = 0.002;
      plane.receiveShadow = true;
      this.shadowGroup.add(plane);
    }
  }

  /** Optional soft "ground glow" disc under the feet — fakes a contact shadow on
   *  the transparent avatar-only overlay (no world/floor to catch a real one). */
  setGroundGlow(on: boolean): void {
    if (this.groundGlow) {
      this.scene.remove(this.groundGlow);
      disposeObject(this.groundGlow);
      this.groundGlow = null;
    }
    if (!on) return;
    const cnv = document.createElement('canvas');
    cnv.width = cnv.height = 128;
    const ctx = cnv.getContext('2d');
    if (!ctx) return;
    const g = ctx.createRadialGradient(64, 64, 4, 64, 64, 62);
    g.addColorStop(0, 'rgba(0,0,0,0.45)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 128, 128);
    const tex = new THREE.CanvasTexture(cnv);
    const disc = new THREE.Mesh(
      new THREE.PlaneGeometry(0.95, 0.95),
      new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false }),
    );
    disc.rotation.x = -Math.PI / 2;
    disc.position.y = 0.012;
    this.groundGlow = disc;
    this.scene.add(disc);
  }

  private applyShadowCasters(): void {
    const on = this.shadowsOn;
    // The avatar casts; props cast AND receive; the world (floor/walls) receives —
    // so in a real room the avatar's shadow lands on the actual floor at its true
    // height, instead of on a catcher plane that the floor would hide.
    this.propGroup.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) {
        m.castShadow = on;
        m.receiveShadow = on;
      }
    });
    this.worldGroup.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) m.receiveShadow = on;
    });
  }

  /** Load an equirectangular HDRI → PMREM env-map for reflections + ambient. */
  private async loadHdri(url: string): Promise<void> {
    try {
      if (!this.pmrem) {
        this.pmrem = new THREE.PMREMGenerator(this.renderer);
        this.pmrem.compileEquirectangularShader();
      }
      const tex = await new RGBELoader().loadAsync(url);
      tex.mapping = THREE.EquirectangularReflectionMapping;
      const env = this.pmrem.fromEquirectangular(tex).texture;
      tex.dispose();
      this.clearHdri();
      this.envMap = env;
      this.scene.environment = env;
      this.log('debug', 'hdri env-map loaded');
    } catch (err) {
      this.log('warn', `hdri load failed: ${err instanceof Error ? err.message : 'error'}`);
    }
  }

  private clearHdri(): void {
    this.scene.environment = null;
    this.envMap?.dispose();
    this.envMap = null;
  }

  /** Log the active WebGL GPU renderer/vendor once so software fallbacks (SwiftShader) stand out in the log. */
  private logGpuInfo(): void {
    try {
      const gl = this.renderer.getContext?.();
      if (!gl || typeof gl.getParameter !== 'function') return;
      const dbg = gl.getExtension?.('WEBGL_debug_renderer_info');
      const gpu = String((dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)) ?? 'unknown');
      const vendor = String((dbg ? gl.getParameter(dbg.UNMASKED_VENDOR_WEBGL) : gl.getParameter(gl.VENDOR)) ?? 'unknown');
      const software = /swiftshader|software|llvmpipe|microsoft basic render/i.test(gpu);
      this.log(software ? 'warn' : 'info', `webgl gpu: ${gpu} (${vendor})${software ? ' [software fallback]' : ''}`);
    } catch { /* headless or restricted context */ }
  }

  resize(): void {
    const { w, h } = this.stageSize();
    // Ignore spurious ResizeObserver callbacks triggered when applyRegion() resizes the canvas element itself.
    if (w === this.lastStageWH.w && h === this.lastStageWH.h) return;
    this.lastStageWH = { w, h };
    this.cachedStageRect = null;
    this.lastViewOffset = null;
    this.wakeFrames();
    // Defer the WebGL backbuffer resize to draw() so setSize() never clears the buffer without an immediate render.
    this.fullSizeDirty = true;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.frameStandaloneProps();
  }

  /** The stage's size in CSS pixels: the canvas's, or, while the canvas is only a region, its container's. */
  private stageSize(): { w: number; h: number } {
    const box = this.regionOn && this.canvas.parentElement ? this.canvas.parentElement : this.canvas;
    return { w: box.clientWidth || 1, h: box.clientHeight || 1 };
  }

  /**
   * The region canvas (stage/region.ts): on a governed stage with nothing but the companion,
   * the canvas is sized to the region around it and moved under it, and the camera renders exactly that window of the
   * full view (setViewOffset): the same pixels at the same pixel ratio, a small canvas instead of a full-screen one.
   * Back to the full canvas the moment the stage is not regionable (a world, a flight, a fade).
   */
  /**
   * Is the canvas inside a box that is the stage? The small canvas is a region OF that box: a page
   * whose canvas is its direct child, in a parent with no size of its own, keeps the whole canvas, and nothing is cut.
   */
  private stageBoxed(): boolean {
    const p = this.canvas.parentElement;
    if (!p || !(p.clientWidth > 0) || !(p.clientHeight > 0)) return false;
    return this.regionOn || (Math.abs(p.clientWidth - this.canvas.clientWidth) <= 1 && Math.abs(p.clientHeight - this.canvas.clientHeight) <= 1);
  }

  private applyRegion(): void {
    const { w, h } = this.stageSize();
    // The studio camera's moved view is not the layout view the region's window is cut from: full canvas while moved.
    const at = !this.worldGroup.visible && !this.previewCamMoved && this.stageBoxed() ? this.stageHost?.region({ widthPx: Math.round(w), heightPx: Math.round(h) }) ?? null : null;
    // On whole device pixels: at 125 % a whole page pixel is 1.25 device pixels, and a canvas
    // moved to a fraction of one is resampled, soft while it stands and shimmering while it walks.
    const dpr = typeof window !== 'undefined' ? Math.min(window.devicePixelRatio || 1, 2) : 1;
    const r = at ? { x: Math.round(at.x * dpr) / dpr, y: Math.round(at.y * dpr) / dpr, w: at.w, h: at.h } : null;
    const s = this.canvas.style;
    if (r) {
      if (!this.regionOn) {
        this.regionStyle = {
          position: s.position, left: s.left, top: s.top, right: s.right, bottom: s.bottom,
          width: s.width, height: s.height, transform: s.transform, willChange: s.willChange, contain: s.contain,
        };
      }
      if (!this.regionOn || r.w !== this.regionWH.w || r.h !== this.regionWH.h) {
        s.position = 'absolute'; s.left = '0px'; s.top = '0px'; s.right = 'auto'; s.bottom = 'auto';
        s.width = `${r.w}px`; s.height = `${r.h}px`;
        s.willChange = 'transform'; s.contain = 'strict';
        this.renderer.setSize(r.w, r.h, false);
        this.regionWH = { w: r.w, h: r.h };
      }
      this.regionOn = true;
      this.fullSizeDirty = false;
      const t = `translate(${r.x}px, ${r.y}px)`;
      if (s.transform !== t) s.transform = t;
      const lv = this.lastViewOffset;
      if (!lv || lv.w !== w || lv.h !== h || lv.x !== r.x || lv.y !== r.y || lv.rw !== r.w || lv.rh !== r.h) {
        this.camera.setViewOffset(w, h, r.x, r.y, r.w, r.h);
        this.lastViewOffset = { w, h, x: r.x, y: r.y, rw: r.w, rh: r.h };
      }
    } else if (this.regionOn) {
      Object.assign(s, this.regionStyle ?? {});
      this.regionOn = false;
      this.lastViewOffset = null;
      this.camera.clearViewOffset();
      const full = this.stageSize();
      this.renderer.setSize(full.w, full.h, false);
      this.fullSizeDirty = false;
    } else if (this.fullSizeDirty) {
      this.renderer.setSize(w, h, false);
      this.fullSizeDirty = false;
    }
  }


  /** Cross-fade to a clip by its unique id. Returns false if not loaded. */
  private playClipById(id: string, opts: { loop?: boolean; fadeMs?: number } = {}): boolean {
    const entry = this.clips.get(id);
    if (!entry) return false;
    const next = entry.act;
    const fade = (opts.fadeMs ?? 300) / 1000;
    next.reset();
    next.setLoop(opts.loop ? THREE.LoopRepeat : THREE.LoopOnce, opts.loop ? Infinity : 1);
    next.clampWhenFinished = !opts.loop;
    next.enabled = true;
    next.setEffectiveWeight(1);
    if (this.currentAction && this.currentAction !== next) {
      this.currentAction.crossFadeTo(next, fade, false);
    }
    next.play();
    this.currentAction = next;
    // One-shots return to base via the mixer 'finished' event (full clip length).
    return true;
  }


  /** Pick a clip id from an action group (named variant, random, or first). */
  private pickVariant(group: string, opts: { variant?: string; random?: boolean } = {}): string | null {
    const ids = this.groups.get(group);
    if (!ids || !ids.length) return null;
    if (opts.variant) {
      const exact = ids.find((id) => this.clips.get(id)?.variant === opts.variant);
      if (exact) return exact;
    }
    if (opts.random && ids.length > 1) return ids[Math.floor(Math.random() * ids.length)]!;
    return ids[0]!;
  }

  /** Resolve a bare action name OR a "category/action" group id to a group id. */
  private resolveGroup(nameOrGroup: string): string | null {
    if (this.groups.has(nameOrGroup)) return nameOrGroup;
    const ids = this.byAction.get(nameOrGroup);
    if (ids?.length) return this.clips.get(ids[0]!)!.group;
    return null;
  }

  /** Intensity-aware pick: among the `level`-tagged clips in `scope` (a category,
   *  an action, or a `category/action` group), choose the one whose level is nearest
   *  `intensity` (0..5), random among ties. So `('locomotion', 4)` → run(4) over
   *  walk(2); `('wave', 1)` → the calmest wave. Returns null if nothing in scope is
   *  level-tagged (caller falls back to normal random selection). The "ramp with
   *  hype" core of the alive/unpredictable avatar. */
  private pickByIntensity(scope: string, intensity: number): string | null {
    const cands = [...this.clips.values()].filter(
      (c) => c.level != null && (c.category === scope || c.action === scope || c.group === scope),
    );
    if (!cands.length) return null;
    let best = Infinity;
    for (const c of cands) best = Math.min(best, Math.abs((c.level ?? 0) - intensity));
    const nearest = cands.filter((c) => Math.abs((c.level ?? 0) - intensity) === best);
    const pick = nearest[Math.floor(Math.random() * nearest.length)]!;
    this.log('debug', `intensity ${intensity} → ${pick.group}/${pick.variant} (level ${pick.level})`);
    return pick.id;
  }


  /**
   * Play an action group. mode:
   *   'once' → play one variant, then return to base (idle / held / frozen).
   *   'hold' → that variant becomes the looping base (highlight it in the UI).
   *   'stop' → freeze: stop the loop and hold the current pose (model static).
   * Returns the chosen clip id (so the Studio can confirm/highlight), or null.
   */
  playAction(
    nameOrGroup: string,
    opts: { mode?: 'once' | 'hold' | 'stop'; variant?: string; random?: boolean; intensity?: number } = {},
  ): string | null {
    if (opts.mode === 'stop') {
      this.resetToDefault();
      return null;
    }
    // Intensity-aware: if an intensity is given and the scope has level-tagged
    // clips, pick by nearest level (run vs walk, big vs small wave); else normal.
    let id: string | null = null;
    if (opts.intensity != null) id = this.pickByIntensity(nameOrGroup, opts.intensity);
    if (!id) {
      const r = this.resolveClip(nameOrGroup);
      if (!r) return null;
      id = this.pickVariant(r.group, {
        variant: opts.variant ?? r.variant,
        random: opts.random ?? true,
      });
    }
    if (!id) return null;
    if (opts.mode === 'hold') {
      this.playClipById(id, { loop: true, fadeMs: 350 });
    } else {
      this.playClipById(id, { loop: false });
    }
    return id;
  }

  /** Resolve a name to a clip group (+ variant), matching a "category/action"
   *  group id, a bare action name, OR a variant filename (so a world POI clip
   *  like `idle_look` resolves to that idle variant). */
  private resolveClip(name: string): { group: string; variant?: string } | null {
    if (this.groups.has(name)) return { group: name };
    const byAction = this.byAction.get(name);
    if (byAction?.length) return { group: this.clips.get(byAction[0]!)!.group };
    for (const c of this.clips.values()) {
      if (c.variant === name) return { group: c.group, variant: name };
    }
    return null;
  }

  /** Auto-play every clip in a category in sequence (full clip each, via the
   *  mixer 'finished' event), looping until interrupted. Previews a category. */
  cycleCategoryStart(category: string): void {
    const ids = [...this.clips.values()].filter((c) => c.category === category).map((c) => c.id);
    if (!ids.length) return;
    this.playClipById(ids[0]!, { loop: false });
  }


  /** Stop a running category cycle and return to the default idle. */
  cycleStop(): void {
    this.resetToDefault();
  }

  /** "Stop loop" → drop any held action and reset to the default idle base. */
  resetToDefault(): void {
    if (this.idleId) this.playClipById(this.idleId, { loop: true, fadeMs: 300 });
  }


  /** Drop anything left in the world group (dispose's clear half; the v1 avatar-world path that filled it left Nakama, 2026-12-10). */
  private clearWorld(): void {
    for (const child of [...this.worldGroup.children]) {
      this.worldGroup.remove(child);
      disposeObject(child);
    }
    this.worldGroup.visible = false;
  }

  /** Place props in the scene at given transforms (caller computes positions),
   *  tracking each so the avatar can find it at its current spot. Replaces props. */
  loadProps(items: PropItem[]): void {
    this.endSceneWait(items);
    this.clearProps();
    for (const it of items) void this.loadProp(it);
  }

  private async loadProp(it: PropItem): Promise<void> {
    if (it.creatureUrl && isManifestV2Url(it.creatureUrl)) return this.loadPropV2(it, it.creatureUrl);
    const gen = this.propsGen;
    const stale = () => gen !== this.propsGen;
    // L1: the companion creature's prop is the model and the animations the preview reports (other props are not).
    const creature = !!it.creatureUrl;
    let parsed = false;
    const timed = creature && this.steps ? modelSteps(this.steps, it.url) : null; // LT1: the companion's model only
    try {
      const gltf = await new GLTFLoader().loadAsync(it.url, creature ? (e) => {
        timed?.progress(e);
        this.reportLoad({ stage: 'model', state: 'progress', loaded: e.loaded, ...(e.lengthComputable ? { total: e.total } : {}), unit: 'bytes' });
      } : undefined);
      parsed = true;
      if (stale()) { disposeObject(gltf.scene); return; } // the props were replaced while it loaded
      timed?.parsed();
      gltf.scene.traverse((o) => (o.frustumCulled = false));
      if (it.pos) gltf.scene.position.set(it.pos[0], it.pos[1] ?? 0, it.pos[2]);
      if (typeof it.facing === 'number') gltf.scene.rotation.y = THREE.MathUtils.degToRad(it.facing);
      this.propGroup.add(gltf.scene);
      if (this.shadowsOn) gltf.scene.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.isMesh) m.castShadow = true;
      });
      // Footprint radius for avatar collision (horizontal half-extent of the bbox).
      // An AIRBORNE asset (bird in flight, floating orb) whose footprint rests off
      // the floor is decorative, not furniture — it must NOT block ground nav, so
      // give it a zero (pass-through) footprint. Asset-driven, not bird-specific.
      const box = new THREE.Box3().setFromObject(gltf.scene);
      const size = box.getSize(new THREE.Vector3());
      const airborne = box.min.y > 0.4;
      const bboxRadius = airborne ? 0 : Math.min(Math.max(size.x, size.z) / 2, 1.2);
      // Honor explicit collision metadata (asset-contract / FLAG-D); fall back to bbox.
      const { radius, solid } = propFootprint({
        collision: it.collision,
        bboxRadius,
        airborne,
        solidThreshold: SOLID_PROP_RADIUS,
      });
      const id = it.id ?? `prop_${this.placedProps.size}`;
      // Play the prop's own glTF animation (e.g. a bird's `fly` loop), if any.
      let mixer: THREE.AnimationMixer | null = null;
      let clipDuration = 0;
      let companion: CompanionActor | null = null;
      if (gltf.animations?.length) {
        mixer = new THREE.AnimationMixer(gltf.scene);
        companion = it.creatureUrl ? await loadCompanion(it.creatureUrl, mixer, gltf.animations, (level, msg) => this.log(level, msg), Math.random, { object: gltf.scene, scene: it.roam }, this.steps) : null;
        if (stale()) { companion?.blinkLayer?.dispose(); this.propGroup.remove(gltf.scene); disposeObject(gltf.scene); return; }
        if (!companion) {
          const clip = gltf.animations.find((c) => c.name === it.defaultClip)
            ?? gltf.animations.find((c) => /fly|loop|idle|anim/i.test(c.name)) ?? gltf.animations[0]!;
          mixer.clipAction(clip).play();
          clipDuration = clip.duration;
          this.log('debug', `prop '${id}' animation '${clip.name}' playing`);
        }
      }
      if (creature) this.reportCompanionLoad(companion, gltf.animations ?? []);
      if (creature) this.readoutDue = 'companion load'; // M1: on the first frame drawn with it
      this.placedProps.set(id, { id, object: gltf.scene, anchors: it.anchors ?? [], vel: null, radius, solid, mixer: companion ? null : mixer, clipDuration, companion, engine: null });
      if (companion) this.stageHost?.attach(companion);
      this.frameStandaloneProps();
      this.wakeFrames();
      const kind = airborne ? 'airborne' : solid ? 'solid' : 'pass-through';
      this.log('debug', `prop '${id}' placed (footprint r=${radius.toFixed(2)}m, ${kind}${it.collision ? ', explicit' : ''})`);
    } catch (err) {
      if (stale()) return; // a load the props no longer want: its failure is no one's
      const why = err instanceof Error ? err.message : 'error';
      this.log('warn', `prop load failed: ${why}`);
      if (creature) this.reportLoad({ stage: parsed ? 'animations' : 'model', state: 'failed', error: why });
    }
  }

  /**
   * A v2 companion (port S3): its manifest read first (the model and every clip are files it names), then the engine
   * built and handed to the stage, which drives it through the seam. The item's own `url` is not loaded: the manifest
   * names the model. Not solid (the world's solids and places reach it in S6).
   */
  private async loadPropV2(it: PropItem, url: string): Promise<void> {
    const log = (level: 'debug' | 'info' | 'warn', msg: string) => this.log(level, msg);
    const gen = this.propsGen;
    const stale = () => gen !== this.propsGen;
    const pkg = await readPackage(url, log, this.steps);
    if (stale()) return;
    if (!pkg || pkg.manifest !== 2) {
      if (pkg) this.log('warn', `prop '${it.id ?? url}': '${url}' is a v1 card, not a v2 companion`);
      this.reportLoad({ stage: 'model', state: 'failed', error: 'the companion manifest was refused or did not load' });
      return;
    }
    // Reuse one GLTFLoader instance across the model and all ~200 clips instead of allocating 200 loaders.
    const loader = new GLTFLoader();
    const loaded = await loadEngineV2(pkg, (u) => loader.loadAsync(u), log, {
      anisotropy: this.colourAnisotropy(), // L3
      loadTexture: (u) => new THREE.TextureLoader().loadAsync(u), // the face atlas
      place: (o) => {
        if (it.pos) o.position.set(it.pos[0], it.pos[1] ?? 0, it.pos[2]);
        if (typeof it.facing === 'number') o.rotation.y = THREE.MathUtils.degToRad(it.facing);
      },
    });
    if (stale()) { if (loaded) { loaded.engine.dispose(); disposeObject(loaded.engine.object); } return; }
    if (!loaded) { this.reportLoad({ stage: 'model', state: 'failed', error: 'the companion did not load' }); return; }
    const { engine } = loaded, object = engine.object, id = it.id ?? pkg.id;
    object.traverse((o) => { o.frustumCulled = false; if (this.shadowsOn && (o as THREE.Mesh).isMesh) (o as THREE.Mesh).castShadow = true; });
    this.propGroup.add(object);
    this.placedProps.set(id, { id, object, anchors: it.anchors ?? [], vel: null, radius: 0, solid: false, mixer: null, clipDuration: 0, companion: null, engine });
    this.stageHost?.attachEngine(engine);
    this.readoutDue = 'companion load'; // M1: on the first frame drawn with it
    this.frameStandaloneProps();
    this.wakeFrames();
    this.reportLoad({ stage: 'model', state: 'done' });
    const names = engine.clips.map((c) => c.name);
    for (const r of animationLoad(names, names).reports) this.reportLoad(r);
  }

  /**
   * L1: the companion's model is parsed (the GLTFLoader resolves once its textures are in) and its actor built; the model
   * is done once its blink atlases have settled too (loaded or failed: `BlinkLayer.settled`, polled each update by
   * `pollModelLoad`, no timer). Then one progress per card clip the model holds, and done (the registry and the chain are
   * the actor). A card clip the model lacks is a warning. No actor (a refused or missing card): the animations failed.
   */
  private reportCompanionLoad(companion: CompanionActor | null, clips: THREE.AnimationClip[]): void {
    if (!this.loadSink) return;
    if (companion?.blinkLayer && !companion.blinkLayer.settled) this.modelLoadPending = companion;
    else this.reportLoad({ stage: 'model', state: 'done' });
    if (!companion) { this.reportLoad({ stage: 'animations', state: 'failed', error: clips.length ? 'the creature card was refused or did not load' : 'the model holds no clips' }); return; }
    // Every clip row on the card carries `owns` (Promote writes it), so its keys are the card's clip set.
    const { reports, missing } = animationLoad(Object.keys(companion.data.owns), clips.map((c) => c.name));
    if (missing.length) this.log('warn', `companion '${companion.data.id}': ${missing.length} card clip(s) not in the model: ${missing.join(', ')}`);
    for (const r of reports) this.reportLoad(r);
  }

  /** Fit all loaded props, including depth, in either landscape or portrait. */
  private frameStandaloneProps(): void {
    if (this.layoutStage()) return;
    if (this.worldGroup.visible || this.explicitCamera || !this.placedProps.size) return;
    const box = new THREE.Box3();
    for (const prop of this.placedProps.values()) {
      const time = prop.mixer?.time ?? 0;
      const samples = prop.mixer && prop.clipDuration > 0 ? STANDALONE_PROP_CLIP_SAMPLES : 1;
      try {
        for (let i = 0; i < samples; i++) {
          prop.mixer?.setTime(prop.clipDuration * i / samples);
          prop.object.updateMatrixWorld(true);
          box.union(new THREE.Box3().setFromObject(prop.object, true));
        }
      } finally {
        // Initial fit resets to zero; a resize preserves the playing phase.
        prop.mixer?.setTime(time);
        prop.object.updateMatrixWorld(true);
      }
      const roam = prop.companion?.frameBox(); // a walking companion stays inside the frame
      if (roam) box.union(roam);
    }
    if (box.isEmpty()) return;
    const sphere = box.getBoundingSphere(new THREE.Sphere());
    const halfVertical = THREE.MathUtils.degToRad(this.camera.fov) / 2;
    const halfHorizontal = Math.atan(Math.tan(halfVertical) * this.camera.aspect);
    this.camTarget.copy(sphere.center);
    this.camRadius = Math.max(this.camMinDist,
      sphere.radius * STANDALONE_PROP_FRAME_MARGIN / Math.sin(Math.min(halfVertical, halfHorizontal)));
    this.updateCamera();
  }

  /** A stage holding a standalone companion frames the camera (stage/stageView.ts); false: frame as before. */
  private layoutStage(): boolean {
    if (!this.stageHost || this.worldGroup.visible) return false;
    const stage = this.stageSize();
    const cam = this.stageHost.layout({ widthPx: Math.max(1, Math.round(stage.w)), heightPx: Math.max(1, Math.round(stage.h)) });
    if (!cam) return false;
    this.camera.fov = cam.fovDeg;
    this.camera.updateProjectionMatrix();
    this.camTarget.copy(cam.target);
    this.camRadius = cam.distance;
    this.camPhi = Math.PI / 2;
    this.camTheta = 0;
    this.updateCamera();
    // The studio camera's reset point; a re-layout (a resize, the size setting) gives back the layout's view.
    this.layoutCam = { fov: cam.fovDeg, target: this.camTarget.clone(), distance: cam.distance };
    this.previewCamMoved = false;
    return true;
  }

  /** The user's size setting (0.5 to 2, 1 = natural), live: the stage lays out again exactly as on a resize. */
  /**
   * Is this point (the page's CSS pixels) on the companion? The desktop window polls it (up to 20 times a second) to let
   * clicks through everywhere else. A stage companion answers from its cached screen box (constant time); otherwise each
   * placed object's bounding box on screen, built at most once per drawn frame. A hit is input: it wakes the frames.
   */
  hitTest(x: number, y: number): boolean {
    // Page pixels to stage pixels: the stage is the canvas, or its container while the canvas is only a region.
    const r = this.stageRect();
    const cx = x - r.left, cy = y - r.top;
    const hit = this.stageHost?.governs ? this.stageHost.hitTest(cx, cy) : this.hitsAnyBox(cx, cy);
    // The poll is the cursor too: the gaze follows it; moving near the companion it wakes the frames, parked or far it
    // does not (a hit is input either way: the user is there).
    const moving = !!this.stageHost?.governs && this.stageHost.cursor(cx, cy);
    if (hit) this.stageHost?.noteInput();
    if (moving || (hit && !this.stageHost?.governs)) this.wakeFrames();
    return hit;
  }

  /** The stage's box on the page: the canvas, or its container while the canvas is only a region. */
  private stageRect(): DOMRect {
    if (this.stageHost?.kind === 'desktop' && this.cachedStageRect) return this.cachedStageRect;
    const rect = (this.regionOn && this.canvas.parentElement ? this.canvas.parentElement : this.canvas).getBoundingClientRect();
    if (this.stageHost?.kind === 'desktop') this.cachedStageRect = rect;
    return rect;
  }

  /**
   * A click on the companion (the page tells a click from a drag with
   * stage/pokeGesture.ts): its own poke reaction, else the mention's, cut in at once on this page only. A poke is input.
   */
  poke(): void {
    this.stageHost?.noteInput();
    this.handleCommand({ v: 1, cmd: 'intent', id: 'poke', kind: 'poke' });
  }

  /**
   * Where the companion's head is, in the page's CSS pixels (hitTest's inverse), and whether its body is on stage: the
   * talk box rides it. Null with no stage companion, or none with a head to anchor to.
   */
  talkAnchor(): TalkAnchor | null {
    const a = this.stageHost?.talkAnchor();
    if (!a) return null;
    const r = this.stageRect();
    return { x: a.x + r.left, y: a.y + r.top, onStage: a.onStage };
  }

  /** A fullscreen app has the screen: draw nothing until it goes (governed stages); waking draws at once. */
  setDormant(dormant: boolean): void {
    this.stageHost?.setDormant(dormant);
    if (!dormant) this.wakeFrames();
  }

  /**
   * Pause GPU drawing while the canvas is hidden (e.g. invisible during first-run walk-in): simulation
   * still runs so walk-in hit tests complete, without presenting invisible WebGL frames to DWM.
   */
  setRenderPaused(paused: boolean): void {
    if (this.renderPaused === paused) return;
    this.renderPaused = paused;
    if (!paused) {
      this.stageHost?.requestDraw();
      this.wakeFrames();
    }
  }

  /** True on a bare desktop stage before any companion, prop, world, or bubble exists. */
  private isDesktopEmpty(): boolean {
    return this.stageHost?.kind === 'desktop'
      && !this.stageHost.governs
      && this.placedProps.size === 0
      && !this.worldGroup.visible
      && !this.thinkBubble
      && this.signs.length === 0;
  }

  /**
   * The user's frame cap, frames per second (contract C1): every mode is clamped to it, a governed
   * companion's (full rate and awake included) and the ungoverned loop's (the moments before the companion
   * loads). The app owns the choice (30, 60) and its precedence; this takes a number. False, changing nothing (and
   * logged), when it is not a positive number; Infinity lifts it.
   */
  setFrameCap(fps: number): boolean {
    if (!isFrameCap(fps)) { this.log('warn', `frame cap refused: ${String(fps)} is not a positive number of frames per second`); return false; }
    this.frameCap = fps;
    this.stageHost?.setFrameCap(fps);
    this.log('info', `frame cap: ${Number.isFinite(fps) ? `${fps} fps` : 'none'}`);
    return true;
  }

  /**
   * The idle rate, frames per second. Kept as the app's API and handed to the stage (the
   * governor's own judgement of a still body, stage/v2Still.ts rule 2), but it no longer paces a single frame:
   * every frame is drawn at the user's frame cap, a still companion's
   * too (`scheduleFrame`). False, changing nothing (and logged), when it is not a positive, finite number.
   */
  setIdleFps(fps: number | null): boolean {
    if (!this.stageHost?.setIdleFps(fps)) { this.log('warn', `idle rate refused: ${String(fps)} is not a positive number of frames per second`); return false; }
    this.log('info', `idle rate: ${fps === null ? 'none' : `${fps} fps`} (no pacing effect: every frame is drawn at the frame cap)`);
    this.wakeFrames();
    return true;
  }

  private hitsAnyBox(x: number, y: number): boolean {
    if (!this.hitBoxes) {
      // In stage pixels: while the canvas is only a region of the stage, the camera renders that
      // window of the full view, so a projected point is a pixel of the window, and the window's corner is added back.
      const view = this.regionOn && this.camera.view?.enabled ? this.camera.view : null;
      const w = view ? view.width : this.canvas.clientWidth || 1, h = view ? view.height : this.canvas.clientHeight || 1, v = new THREE.Vector3();
      const ox = view?.offsetX ?? 0, oy = view?.offsetY ?? 0;
      const objects = [...this.placedProps.values()].map((p) => p.object);
      this.hitBoxes = objects.map((o) => {
        const box = new THREE.Box3().setFromObject(o);
        let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
        for (const bx of [box.min.x, box.max.x]) for (const by of [box.min.y, box.max.y]) for (const bz of [box.min.z, box.max.z]) {
          v.set(bx, by, bz).project(this.camera);
          const sx = ox + ((v.x + 1) / 2) * w, sy = oy + ((1 - v.y) / 2) * h;
          minX = Math.min(minX, sx); maxX = Math.max(maxX, sx); minY = Math.min(minY, sy); maxY = Math.max(maxY, sy);
        }
        return { minX, maxX, minY, maxY };
      });
    }
    return this.hitBoxes.some((b) => x >= b.minX && x <= b.maxX && y >= b.minY && y <= b.maxY);
  }

  /**
   * Dormant: a fullscreen app has the screen, and a governed stage draws nothing until woken (the governor's one
   * not-until-woken answer, `frameDelayMs` Infinity).
   */
  private dormantNow(now: number): boolean {
    return !!this.stageHost?.governs && this.stageHost.frameDelayMs(now) === Infinity;
  }

  /**
   * The next frame, always at the user's frame cap, even while the companion rests: governed or not, moving or still; no cap: every display frame.
   * Dormant: not until woken. The governor's idle waits no longer pace the frames, so a dip on the FPS counter is a
   * real dip; the governor still decides dormancy and still keeps its own books (`draw`).
   */
  private scheduleFrame(): void {
    if (this.disposed || this.raf || this.frameTimer) return;
    if (this.isDesktopEmpty() && this.desktopEmptyCleared) return;
    const now = performance.now();
    if (this.dormantNow(now)) return;
    const delay = Number.isFinite(this.frameCap) ? waitUntil(this.capDueAt, now) : 0;
    if (this.renderPaused) {
      // Simulation still ticks on a timer while hidden, without calling requestAnimationFrame.
      this.frameTimer = setTimeout(this.check, Math.max(16, delay));
      return;
    }
    if (delay <= 0) { this.askFrame(this.loop); return; }
    // On a measured display (vsyncMs >= 6 ms):
    // 1. If the cap is at or above native refresh (e.g. 60 fps cap on 60 Hz), rAF directly locks to VSync
    //    without the setTimeout -> missed-VSync double-hop (which juddered 16 ms / 33 ms). That frame is paced: `loop`
    //    skips a display frame that comes before the cap is due, so a wrong estimate never lifts the cap.
    // 2. Otherwise wake setTimeout slightly before the target VSync so check() queues rAF in time for that scanout.
    if (this.vsyncMs >= 6) {
      if (Number.isFinite(this.frameCap) && this.frameCap >= (1000 / this.vsyncMs) - 2) {
        this.askFrame(this.loop, true);
        return;
      }
      if (delay > this.vsyncMs * 0.5) {
        const lead = Math.min(delay - 1, Math.round(this.vsyncMs * 0.35));
        this.frameTimer = setTimeout(this.check, Math.max(1, delay - lead));
        return;
      }
    }
    this.frameTimer = setTimeout(this.check, delay); // a check: an update, and an animation frame only to draw
  }

  /** Something changed (a command, input, a resize): full rate for a while, cutting an idle wait short. */
  private wakeFrames(): void {
    this.stageHost?.wake(performance.now());
    if (this.frameTimer) { clearTimeout(this.frameTimer); this.frameTimer = null; }
    this.scheduleFrame();
  }

  /** The user is there (the app's presence: keys, mouse, foreground): the director keeps the companion awake. */
  noteInput(): void { this.stageHost?.noteInput(); }

  /** A choreographer's script (BehaviourScript) for the director; a refused one is logged with its reasons. */
  playScript(raw: unknown): void {
    const reasons = this.stageHost?.playScript(raw) ?? ['no stage'];
    if (reasons.length) this.log('warn', `behaviour script refused: ${reasons.join('; ')}`);
  }

  /**
   * The studio's preview (previewHooks.ts): play one of the stage companion's clips through its state machine, on this
   * renderer only. False, with the reason logged, when it cannot (no stage companion, a clip it does not hold…).
   */
  playClip(name: string): boolean {
    const r = this.stageHost?.pick(name) ?? { ok: false, reason: 'no stage companion' };
    this.log(r.ok ? 'info' : 'warn', `preview pick '${name}': ${r.reason}`);
    if (r.ok) this.wakeFrames();
    return r.ok;
  }

  /**
   * The studio's preview spot request (contract C7, previewHooks.ts): go to a spot (id or kind) or a surface and settle
   * there perched or edge-sitting, held until the next pick, on this renderer only. One `preview spot` line answers it:
   * info when taken, warn with the reason when refused.
   */
  goToSpot(spot: string, settle?: SpotSettle): boolean {
    const r = this.stageHost?.goToSpot(spot, settle) ?? { ok: false, reason: 'no stage companion' };
    this.log(r.ok ? 'info' : 'warn', `preview spot '${spot}': ${r.reason}`);
    if (r.ok) this.wakeFrames();
    return r.ok;
  }

  /**
   * The studio's directed flight (slice C, the preview's fly op): to the stage's world x at a height above the floor
   * (units), at a world depth z when given (round 9), on this renderer only. One `preview fly` line answers it: info when
   * taken, warn with the reason.
   */
  flyTo(x: number, height: number, z?: number): boolean {
    const r = this.stageHost?.flyTo(x, height, z) ?? { ok: false, reason: 'no stage companion' };
    const n = (v: number) => (Number.isFinite(v) ? v.toFixed(2) : String(v));
    this.log(r.ok ? 'info' : 'warn', `preview fly ${n(x)}, ${n(height)}${z === undefined ? '' : `, z ${n(z)}`}: ${r.reason}`);
    if (r.ok) this.wakeFrames();
    return r.ok;
  }

  /**
   * The studio camera (previewCamera.ts): move the preview's DRAWN camera by an orbit (the
   * right-drag's sign), a pan (stage pixels, the scene following the cursor) and a dolly, on this renderer only. Session
   * only: never fired, saved or broadcast, never setCameraState's explicit path. The stage's bounds, screen box, director
   * and gaze stay on the layout camera, so the companion behaves exactly as before. Each move wakes the governor. False
   * when no stage has laid out a camera.
   */
  cameraMove(move: CameraMove): boolean {
    const layout = this.layoutCam;
    if (!layout) return false;
    const t = this.camTarget;
    const next = applyCameraMove({ theta: this.camTheta, phi: this.camPhi, radius: this.camRadius, target: { x: t.x, y: t.y, z: t.z } }, move,
      { fovDeg: this.camera.fov, stageHeightPx: this.stageSize().h, layoutDistance: layout.distance, avoid: this.companionSphere() });
    this.camTheta = next.theta;
    this.camPhi = next.phi;
    this.camRadius = next.radius;
    t.set(next.target.x, next.target.y, next.target.z);
    this.previewCamMoved = true;
    this.updateCamera();
    this.wakeFrames();
    return true;
  }

  /** The studio camera back to the stage layout's own camera (the overlay's true frame); one `preview camera` line. */
  cameraReset(): boolean {
    const layout = this.layoutCam;
    if (!layout) return false;
    this.camera.fov = layout.fov;
    this.camera.updateProjectionMatrix();
    this.camTarget.copy(layout.target);
    this.camRadius = layout.distance;
    this.camTheta = 0;
    this.camPhi = Math.PI / 2;
    this.previewCamMoved = false;
    this.updateCamera();
    this.wakeFrames();
    this.log('info', 'preview camera: reset to the stage layout');
    return true;
  }

  /** The stage companion's bounding sphere (world units): the studio camera never goes inside it. */
  private companionSphere(): { center: Vec3; radius: number } | null {
    const box = new THREE.Box3();
    for (const p of this.placedProps.values()) if (p.companion) box.expandByObject(p.object);
    if (box.isEmpty()) return null;
    const sphere = box.getBoundingSphere(new THREE.Sphere());
    return { center: { x: sphere.center.x, y: sphere.center.y, z: sphere.center.z }, radius: sphere.radius };
  }

  /**
   * The studio's preview Showcase (previewHooks.ts): every clip the stage companion holds, back to back, on this renderer
   * only, until off. The readout comes to `onReadout` subscribers about once a second, and once more when it stops.
   */
  showcase(on: boolean): boolean {
    const ok = this.stageHost?.showcase(on) ?? false;
    this.log(ok ? 'info' : 'warn', `preview showcase ${on ? 'on' : 'off'}${ok ? '' : ': no stage companion to tour'}`);
    this.wakeFrames();
    this.emitReadout(); // the stopped readout at once
    return ok;
  }

  /** Subscribe to the showcase's readout; returns the unsubscribe. */
  onReadout(cb: (r: ShowcaseReadout) => void): () => void {
    this.readoutSubs.add(cb);
    return () => { this.readoutSubs.delete(cb); };
  }
  private readonly readoutSubs = new Set<(r: ShowcaseReadout) => void>();

  /**
   * R1 (preview only): the stage's engine state, offered after each stage update while `wanted()` (useAvatarStage's hub
   * has a listener); the hub throttles it. One sink; returns its removal. Nothing subscribes on the OBS source.
   */
  onEngineState(cb: (s: EngineState) => void, wanted: () => boolean = () => true): () => void {
    const sink = { cb, wanted };
    this.engineState = sink;
    return () => { if (this.engineState === sink) this.engineState = null; };
  }
  private engineState: { cb: (s: EngineState) => void; wanted: () => boolean } | null = null;

  /**
   * L1 (preview only): the load reports (the model, the animations, the stage), to useAvatarStage's LoadHub, which
   * replays them and keeps each stage done at most once. One sink; returns its removal. Nothing subscribes on the OBS source.
   */
  onLoadProgress(cb: (r: PreviewLoadReport) => void): () => void {
    this.loadSink = cb;
    return () => { if (this.loadSink === cb) this.loadSink = null; };
  }
  private loadSink: ((r: PreviewLoadReport) => void) | null = null;
  /** L1: the companion whose model waits for its blink atlases to settle (null: none waiting). */
  private modelLoadPending: CompanionActor | null = null;
  /** L1: the model is done on the first update after the waiting companion's blink atlases settle; once. */
  private pollModelLoad(): void {
    const c = this.modelLoadPending;
    if (!c || (c.blinkLayer && !c.blinkLayer.settled)) return;
    this.modelLoadPending = null;
    this.reportLoad({ stage: 'model', state: 'done' });
  }
  private stageLoadReported = false;
  private reportLoad(r: PreviewLoadReport): void { this.loadSink?.(r); }
  /** L1's stage: done on the first frame drawn with the companion placed and the world in (or none to load); failed when the world cannot load. */
  private reportStageLoad(): void {
    const world = this.stageHost?.worldLoad;
    if (world?.state === 'failed') { this.stageLoadReported = true; this.reportLoad({ stage: 'stage', state: 'failed', ...(world.error ? { error: world.error } : {}) }); return; }
    const placed = this.stageHost ? !!(this.stageHost.companion || this.stageHost.engine) : [...this.placedProps.values()].some((p) => p.companion || p.engine);
    if (!placed || world?.state === 'loading') return;
    this.stageLoadReported = true;
    this.reportLoad({ stage: 'stage', state: 'done' });
  }

  /** LT1: the page's load timer, when the page gave one (every page that builds a stage does). */
  private get steps(): LoadSteps | undefined { return this.opts?.loadSteps; }
  /** LT1: the first draw with the companion (or the humanoid model) on stage is timed, once. */
  private firstFrameTimed = false;
  /** LT1: a stage world's geometry is loading and timed. */
  private worldStepOpen = false;
  /**
   * LT1: the first draw with the companion on stage (a stage's companion, a placed companion prop, or the humanoid model)
   * is `frame.first` (the draw call pays the GPU upload and the shader compile), and its end ends `load.total`.
   */
  private timeFirstFrame(t0: number): void {
    const steps = this.steps;
    if (!steps || this.firstFrameTimed) return;
    const on = (this.stageHost ? !!(this.stageHost.companion || this.stageHost.engine) : [...this.placedProps.values()].some((p) => p.companion || p.engine));
    if (!on) return;
    this.firstFrameTimed = true;
    const t1 = performance.now();
    steps.begin('frame.first', t0);
    steps.end('frame.first', undefined, t1);
    steps.end('load.total', undefined, t1);
  }
  /** LT1: a stage world taken with geometry to load is timed from here until it is in or failed (polled each update). */
  private openWorldStep(): void {
    if (!this.steps || this.stageHost?.worldLoad.state !== 'loading') return;
    this.steps.begin('world.load');
    this.worldStepOpen = true;
  }
  private pollWorldStep(): void {
    if (!this.worldStepOpen || this.stageHost?.worldLoad.state === 'loading') return;
    this.worldStepOpen = false;
    this.steps?.end('world.load');
  }
  /** LT1: the first scene that carries props ends the page's wait for it (begun at the socket's open). */
  private endSceneWait(items: readonly unknown[]): void {
    if (items.length) this.steps?.end('scene.wait');
  }

  /** Local reaction starts, including the actual fallback clip, for the Studio's event readout. */
  onReaction(cb: (notice: ReactionNotice) => void): () => void {
    return this.stageHost?.onReaction(cb) ?? (() => undefined);
  }

  private emitReadout(): void {
    const r = this.stageHost?.readout();
    if (r) for (const cb of this.readoutSubs) cb(r);
  }

  /** The studio's preview lighting: this stage's tint at that hour (null follows the clock), on this renderer only. */
  setPreviewHour(hour: number | null): void {
    this.stageHost?.setPreviewHour(hour);
    this.wakeFrames();
  }

  /**
   * The stage's contact shadow on or off (stage/shadow.ts, drawn by the stage, never by a clip): on by default, applied
   * at once, kept across every world load. Not `setShadows`, the humanoid studio's shadow-catcher rig.
   */
  setStageShadow(on: boolean): void {
    this.stageHost?.setStageShadow(on);
    this.wakeFrames();
  }

  /**
   * The streamer's face-cam rectangle, in canvas pixels of their OBS canvas `canvasPx` (origin top-left, +y down; null:
   * the world's default box): the face-cam world's adjustable box and its top rebuild live (stage/facecamRect.ts, rulings
   * W1-W3). On a world with no adjustable box it is remembered for the next one.
   */
  setFacecamRect(rect: FacecamRect | null, canvasPx: CanvasPx): void {
    this.stageHost?.setFacecamRect(rect, canvasPx);
    this.wakeFrames();
  }

  /**
   * The LIVE OBS scene's marked sources (obstacles the companion goes around,
   * perches it can sit on), rect in OBS canvas pixels; an empty list clears them. stage/stageHost.ts `setMarkedSources`.
   */
  setMarkedSources(marked: StageMarkedSources): void {
    this.stageHost?.setMarkedSources(marked);
    this.wakeFrames();
  }

  /**
   * One dragon source (the studio's `world` op with null): this page's stage back to its own
   * presenter with no world on it, laid out again at once. Nothing on a page with no stage, or already bare.
   */
  clearStageWorld(): void {
    if (!this.stageHost?.resetWorld()) return;
    this.frameStandaloneProps();
    this.wakeFrames();
  }

  setCompanionSize(k: number): void {
    this.stageHost?.setSize(k);
    this.frameStandaloneProps();
  }

  /** The stage's companion and view (the studio's showcase and the tests read them); null without a stage companion. */
  get stageCompanion(): { actor: CompanionActor; view: StageView } | null { return this.stageHost?.companion ?? null; }
  /** The stage's v2 companion (port S3), through its seam; null until one is placed. */
  get stageEngine(): CompanionEngine | null { return this.stageHost?.engine ?? null; }

  private clearProps(): void {
    this.propsGen++; // every load still in flight is now stale
    this.stageHost?.detach();
    this.modelLoadPending = null; // L1: a disposed blink layer never settles; the next creature prop reports again
    this.carriedPropId = null;
    // The blink's preloaded atlases (face/blink.ts) are textures disposeObject leaves: free them, the embedded map back.
    for (const p of this.placedProps.values()) p.companion?.blinkLayer?.dispose();
    for (const p of this.placedProps.values()) p.engine?.dispose();
    for (const c of [...this.propGroup.children]) {
      this.propGroup.remove(c);
      disposeObject(c);
    }
    this.placedProps.clear();
  }

  /** The avatar's AFFORDANCE map: what it can DO at each placed prop (sit/use/grab/
   *  lean/look) with WORLD anchor positions — the wander director + AutoAI pick a
   *  prop, walk to its anchor, and play its clip. (s-prop-system) */
  propAffordances(): Array<{ propId: string; kind: AffordanceKind; anchorId?: string; clip?: string; pos: [number, number, number] }> {
    const out: Array<{ propId: string; kind: AffordanceKind; anchorId?: string; clip?: string; pos: [number, number, number] }> = [];
    for (const p of this.placedProps.values()) {
      for (const a of extractAffordances([{ id: p.id, anchors: p.anchors }])) {
        const off = new THREE.Vector3(a.offset[0], a.offset[1], a.offset[2]).applyAxisAngle(UP, p.object.rotation.y);
        out.push({
          propId: p.id,
          kind: a.kind,
          anchorId: a.anchorId,
          clip: a.clip,
          pos: [p.object.position.x + off.x, p.object.position.y + off.y, p.object.position.z + off.z],
        });
      }
    }
    return out;
  }

  /**
   * Spatial awareness: walk to a placed prop's interaction anchor at its CURRENT
   * world position (props move — thrown, settled elsewhere) and play that anchor's
   * clip. This is the engine-side contract; the grab/sit *animation* is authored.
   */
  goToProp(id: string, anchorId?: string): void {
    const p = this.placedProps.get(id);
    if (!p) {
      this.log('warn', `no placed prop '${id}' to walk to`);
      return;
    }
    if (this.carriedPropId === id) {
      this.log('debug', `'${id}' is already in hand — no walk needed`);
      return;
    }
    const a =
      (anchorId ? p.anchors.find((x) => x.id === anchorId) : undefined) ??
      p.anchors.find((x) => /sit|use|hold|lean/.test(x.type ?? '')) ??
      p.anchors[0];
    // anchor world XZ = prop position + its local offset rotated by the prop's yaw
    const local = new THREE.Vector3(a?.pos?.[0] ?? 0, 0, a?.pos?.[2] ?? 0);
    local.applyAxisAngle(UP, p.object.rotation.y);
    const wx = p.object.position.x + local.x;
    const wz = p.object.position.z + local.z;
    const sustained = /sit|idle|lean|read/.test(a?.type ?? a?.clip ?? '');
    this.walkTo(wx, wz, {
      facing: this.camTheta, // a seated co-host faces the viewer
      clip: a?.clip,
      mode: sustained ? 'hold' : 'once',
    });
  }

  /** The avatar's hand node (raw/rendered bone preferred, normalized as fallback).
   *  Used to carry a prop — pin it to the palm and throw it from the hand. */
  private handBone(): THREE.Object3D | null {
    return null; // V1 draws no humanoid model, so there is no hand to carry with
  }

  /** Pick a prop up: pin it to the hand bone (it follows the hand each frame until
   *  thrown/dropped). The walk-to is a separate `goto` op the brain sequences first;
   *  the grab *animation* is authored (pro) — this is the engine-side attach. */
  pickUpProp(id: string): void {
    const p = this.placedProps.get(id);
    if (!p) {
      this.log('warn', `no placed prop '${id}' to pick up`);
      return;
    }
    if (!this.handBone()) {
      this.log('warn', 'no hand bone on this model — cannot carry');
      return;
    }
    p.vel = null; // stop any in-flight physics
    this.carriedPropId = id; // updateProps pins it to the hand each frame
    this.log('debug', `picked up '${id}'`);
  }

  /** Throw a prop — it leaves the hand (if carried) and flies under gravity,
   *  bounces, and settles where it stops (the avatar then knows its new position).
   *  No explicit velocity → an arc in the avatar's facing direction. */
  throwProp(id: string, velocity?: [number, number, number]): void {
    const p = this.placedProps.get(id);
    if (!p) return;
    if (this.carriedPropId === id) this.carriedPropId = null; // release from the hand
    if (velocity) {
      p.vel = new THREE.Vector3(velocity[0], velocity[1], velocity[2]);
    } else {
      // Heave along the avatar's facing (forward) with an upward arc, so it sails
      // out into the scene, bounces, and settles — not a sideways toss.
      const fwd = new THREE.Vector3(Math.sin(this.modelYaw), 0, Math.cos(this.modelYaw));
      p.vel = fwd.multiplyScalar(3.0).add(new THREE.Vector3((Math.random() - 0.5) * 0.8, 3.4, 0));
    }
  }

  /** Drop a carried prop straight down (release with ~no horizontal velocity). */
  dropProp(id: string): void {
    const p = this.placedProps.get(id);
    if (!p) return;
    if (this.carriedPropId === id) this.carriedPropId = null;
    p.vel = new THREE.Vector3(0, 0.1, 0); // let gravity take it down from the hand
  }

  private updateProps(dt: number): void {
    // Advance each prop's own glTF animation (e.g. a bird's `fly` loop).
    for (const p of this.placedProps.values()) {
      p.companion?.update(dt); p.mixer?.update(dt);
      if (p.engine && p.engine !== this.stageHost?.engine) p.engine.update(dt); // a stage steps its own v2 companion
    }

    // Carry: pin the held prop to the hand bone's world position each frame, so it
    // travels with the avatar (and is already AT the hand when thrown/dropped).
    if (this.carriedPropId) {
      const held = this.placedProps.get(this.carriedPropId);
      const hand = this.handBone();
      if (held && hand) {
        hand.getWorldPosition(this.tmpVec);
        this.tmpVec.y -= 0.04; // settle into the palm, not the wrist joint
        this.propGroup.worldToLocal(this.tmpVec);
        held.object.position.copy(this.tmpVec);
        held.vel = null; // not in flight while carried
      } else {
        this.carriedPropId = null; // prop gone / no hand — stop carrying
      }
    }

    // Keep thrown props inside the room — the same per-axis nav rectangle the
    // avatar walks within, so a prop never bounces off an invisible wall.
    const [minX, minZ] = this.navMin;
    const [maxX, maxZ] = this.navMax;
    for (const p of this.placedProps.values()) {
      if (!p.vel) continue;
      p.vel.y -= 9.8 * dt; // gravity
      p.object.position.addScaledVector(p.vel, dt);
      p.object.rotation.x += p.vel.length() * dt * 0.6; // tumble in flight
      const pos = p.object.position;
      // soft walls: bounce off the room bounds (no clipping through walls)
      if (pos.x < minX) { pos.x = minX; p.vel.x = Math.abs(p.vel.x) * 0.5; }
      else if (pos.x > maxX) { pos.x = maxX; p.vel.x = -Math.abs(p.vel.x) * 0.5; }
      if (pos.z < minZ) { pos.z = minZ; p.vel.z = Math.abs(p.vel.z) * 0.5; }
      else if (pos.z > maxZ) { pos.z = maxZ; p.vel.z = -Math.abs(p.vel.z) * 0.5; }
      if (pos.y <= 0) {
        pos.y = 0;
        if (Math.abs(p.vel.y) < 0.7 && p.vel.length() < 0.9) {
          p.vel = null; // settled — remains where it stopped
        } else {
          p.vel.y = -p.vel.y * 0.45; // floor bounce
          p.vel.x *= 0.6;
          p.vel.z *= 0.6;
        }
      }
    }
  }

  /** Frame the camera for a mode: portrait/full (avatar) or orbit/birdseye (scene).
   *  `radius` overrides the default distance (e.g. a world's scene.json). Zoom
   *  out far is allowed (camMaxDist) so you can see a whole environment. */
  setCameraMode(mode: 'portrait' | 'full' | 'orbit' | 'birdseye', radius?: number): void {
    switch (mode) {
      case 'full':
        this.camTarget.set(0, 1.0, 0);
        this.camRadius = 2.6;
        this.camPhi = Math.PI / 2;
        this.camTheta = 0;
        break;
      case 'orbit':
        this.camTarget.set(0, 1.1, 0);
        this.camRadius = 4.5;
        this.camPhi = Math.PI / 2 - 0.12;
        break;
      case 'birdseye':
        this.camTarget.set(0, 0.8, 0);
        this.camRadius = 9; // pulled back for a whole-room "Sims" view
        this.camPhi = 0.7; // high, angled-down
        break;
      default: // portrait
        this.camTarget.set(0, 1.32, 0);
        this.camRadius = 1.35;
        this.camPhi = Math.PI / 2;
        this.camTheta = 0;
        break;
    }
    if (radius && radius > 0) this.camRadius = THREE.MathUtils.clamp(radius, this.camMinDist, this.camMaxDist);
    this.updateCamera();
  }

  /**
   * Walk the avatar in a straight line to a world XZ point (Scene mode only —
   * no-op without a world so the default overlay never moves the avatar). Plays
   * a `walk` loop while travelling if the clip set has one, else glides; on
   * arrival faces `facing` and plays an optional interaction clip.
   */
  walkTo(
    x: number,
    z: number,
    opts: { facing?: number; clip?: string; mode?: 'once' | 'hold'; intensity?: number; speed?: number; clampFrame?: boolean } = {},
  ): void {
    this.log('warn', 'walkTo ignored — V1 draws no humanoid model');
  }


  /**
   * Studio-LOCAL locomotion test, kept for the Studio's call (useAvatarStage). V1 draws no humanoid
   * model, so any mode but 'off' only logs that the test is ignored, and `speed` is unread.
   * 'off' un-reverses a backward walk, sets nav to idle, releases a fixed gaze, rests the look
   * forward (unless a fourth-wall beat holds it) and returns to the idle base. NOT broadcast.
   */
  setLocoTest(mode: 'off' | 'walk' | 'run' | 'figure8' | 'orbit' | 'turns' | 'head_cam' | 'backward', speed = 0): void {
    if (this.reversedAction) { this.reversedAction.timeScale = 1; this.reversedAction = null; } // un-reverse a prior backward walk
    if (mode === 'off') {
      this.navState = 'idle';
      this.clearLookFocus(); // release any fixed head-focus lock
      if (!this.fourthWallActive) this.setRestingLook(); // head-cam test off → ease back to forward rest
      if (this.idleId) this.playClipById(this.idleId, { loop: true, fadeMs: 300 });
      return;
    }
    this.log('warn', 'loco test ignored — V1 draws no humanoid model');
  }

  /**
   * Toggle the ambient MOOD drift ("Cycle moods", s-mood-layer): a subtle, always-on emotion the
   * avatar feels while she lives — it eases between calm/content/bright faces, biased to what she's
   * currently doing, and runs alongside blink + visemes + idle thoughts + speech so she reads as
   * alive instead of blank. Alerts PREEMPT it (the persona's alert genre always wins). Broadcast,
   * so the OBS source drifts too (each renderer runs its own). Off → ease the held face to neutral.
   */
  setMoodCycle(on: boolean): void {
    if (on === this.moodCycleOn) return;
    this.moodCycleOn = on;
    if (on) {
      this.moodAvail = this.availableEmotions(); // cache (avoids per-frame work + missing-expr log spam)
      this.moodState = initMood(performance.now());
      this.log('info', 'ambient mood: on');
    } else {
      if (this.moodState) this.setExpression(this.moodAvail.get(this.moodState.current) ?? 'neutral', 0);
      this.moodState = null;
      this.log('info', 'ambient mood: off');
    }
  }


  /** An alert/authored face is taking over: clear the ambient drift's current emotion and reset it
   *  to fade back in fresh once the alert face clears, so the two never stack on the same frame. */
  private suppressAmbientForAlert(): void {
    const s = this.moodState;
    if (!s) return;
    const name = this.moodAvail.get(s.current);
    if (name) this.setExpression(name, 0);
    s.weight = 0;
    s.target = 0;
    s.pending = null;
    s.holdUntil = performance.now(); // re-pick a fresh mood when ambient resumes
  }


  /** Release a fixed gaze lock → ease back to the forward resting gaze. */
  private clearLookFocus(): void {
    if (this.lookMode === 'fixed') this.setRestingLook();
  }


  /** Toggle AutoAI "autonomous living" mode (Sims-style). When ON, the idle heartbeat
   *  runs the deliberate activity scheduler instead of the light ambient wander. Yields
   *  to real events automatically (it only fires from the idle base state). */
  setAutoAi(on: boolean): void {
    if (this.autoAiEnabled === on) return;
    this.autoAiEnabled = on;
    if (on) {
    } else {
      // OFF = stop roaming NOW: abort the current walk/activity + any committed turn and settle to
      // the idle base quickly, so unchecking it visibly stops (no lingering walk-in-place).
      this.navState = 'idle';
      if (this.idleId) this.playClipById(this.idleId, { loop: true, fadeMs: 200 });
    }
    this.log('info', `AutoAI mode ${on ? 'ON' : 'OFF'}`);
  }

  /** Reset the avatar to a clean presentation pose: full STOP (AutoAI/walk/activity/loco/speech all
   *  cancelled), recentre to the world spawn (or origin), and face the viewer looking forward. The
   *  Studio "Reset avatar" button + a definitive way to recover from any weird state. Broadcast so
   *  the live overlay resets too. */
  resetAvatar(): void {
    // Resets a humanoid model to its spawn; V1 draws none, so there is nothing to reset.
  }

  /** Blank/unblank the whole render (transparent) without tearing down the model.
   *  The overlay calls this when the daemon connection drops so OBS shows NOTHING
   *  the moment Nakama closes — the loaded clips would otherwise keep idle-animating
   *  client-side forever. `visible:true` restores instantly on reconnect. */
  setVisible(visible: boolean): void {
    this.scene.visible = visible;
  }


  /**
   * Frame awareness: if the avatar is currently OUTSIDE the on-screen frame (e.g.
   * the user just re-framed the camera so the co-host sits off the edge), stroll it
   * back into view. Called on a reframe. Foundational for the "hides off-screen →
   * comes back in" behaviour; future scripted exits can walk it out deliberately.
   */
  private ensureOnScreen(): void {
  }


  /**
   * The brain's move request (`{ cmd: 'move', action | place }`, channelMessage.ts), answered by the
   * stage's move lane on the log. A page with no stage refuses it there.
   */
  move(raw: unknown): void {
    if (!this.stageHost) { this.log('warn', 'move: request refused (no stage on this page)', { kind: 'moveAnswer', field: null, name: '', outcome: 'refused', reason: 'no stage on this page', state: 'nowhere, waiting' }); return; }
    this.wakeFrames(); // a move may start: draw at full rate for a while
    this.stageHost.move(raw);
  }

  /**
   * Port S6a: with a v2 companion on the stage, `play` and `action` (a manifest clip name) and `locomote` go to the
   * stage's one v2 adapter (stage/v2Commands.ts), never to a v1 path; true when it took the command.
   */
  private v2Command(cmd: { cmd: 'play'; clip: string } | { cmd: 'action'; group: string } | { cmd: 'locomote'; to: readonly number[] }): boolean {
    const v2 = this.stageHost?.v2Commands;
    if (!v2) return false;
    this.wakeFrames();
    const r = cmd.cmd === 'locomote' ? v2.goTo(cmd.to[0] ?? NaN, cmd.to[1] ?? NaN) : v2.play(cmd.cmd === 'play' ? cmd.clip : cmd.group);
    this.log(r.ok ? 'info' : 'debug', `v2 ${cmd.cmd}: ${r.ok ? 'started' : 'refused'} (${r.reason})`);
    return true;
  }

  /** Drive the avatar from a daemon command. */
  handleCommand(cmd: AvatarCommand): void {
    // A presence report moves nothing on screen: no wake (idle cost round 2). Whatever the director then
    // directs wakes the frames itself (a directive moves the companion, and motion draws).
    // Only an active sample is input (noteInput, as a hit on the companion is); the foreground kind goes to the director.
    if (cmd.cmd === 'presence') { if (cmd.active) this.noteInput(); if (cmd.foreground) this.stageHost?.foreground(cmd.foreground.kind); return; }
    this.wakeFrames(); // a command may move it: draw at full rate for a while
    if (cmd.cmd === 'behaviourScript') { this.playScript(cmd.script); return; }
    switch (cmd.cmd) {
      case 'maneuver':
        // M1: the roll or the flip on command (every renderer, as an alert is); the answer is the stage's log line and,
        // on the preview, R1's lastManeuver.
        this.stageHost?.maneuver(cmd.clip);
        break;
      case 'companionPrefs':
        // The user's size setting: the daemon greets each renderer with it and broadcasts every change. The energy and the
        // range go to the stage's director (an old daemon sends neither: calm and everywhere, today).
        this.setCompanionSize(cmd.size);
        this.stageHost?.setEnergy(cmd.energy ?? 'calm', cmd.range ?? 'everywhere');
        this.stageHost?.setBehaviourPreferences({ events: cmd.events ?? {}, idle: cmd.idle ?? {} });
        break;
      case 'express':
        this.setExpression(cmd.name, cmd.weight ?? 1.0);
        break;
      case 'lookAt':
        this.setLookAt(cmd.target);
        this.stageHost?.lookAt(cmd.target);
        break;
      case 'play':
        if (this.v2Command(cmd)) break;
        this.triggerAction(cmd.clip);
        break;
      case 'action':
        if (this.v2Command(cmd)) break;
        this.playAction(cmd.group, { mode: cmd.mode, variant: cmd.variant, random: cmd.random, intensity: cmd.intensity });
        break;
      case 'atmosphere':
        this.applyAtmosphere(
          cmd.preset,
          cmd.flashMs ? { flash: true, restoreMs: cmd.flashMs } : { hdriUrl: cmd.hdriUrl },
        );
        break;
      case 'scene':
        // A v2 stage world goes to the stage (its presenter and geometry). Anything else is not a world the engine draws:
        // the v1 avatar-world path left Nakama (2026-12-10), so an unknown or v1 world, and an old `goto`, are ignored.
        if (cmd.world !== undefined && this.stageHost?.takeManifest(cmd.world ?? undefined, cmd.scene)) { this.openWorldStep(); this.frameStandaloneProps(); }
        if (cmd.props) this.loadProps(cmd.props);
        if (cmd.camera) this.setCameraMode(cmd.camera);
        break;
      case 'autoai':
        this.setAutoAi(cmd.on);
        break;
      case 'voiceWarm':
        // Resolve + cache the shared Pocket worker now so the
        // next say's first audio doesn't pay the cold-start (conversation-mode start).
        void this.ensureProvider(cmd.provider).catch(() => undefined);
        break;
      case 'think':
        this.listening = cmd.on;
        if (cmd.on && !cmd.text) this.replyHold.turn(); // the dots of a new turn: earlier caption ends are not its reply's
        this.setThinking(cmd.on, cmd.text);
        // A companion tilts its head as a reply starts (its data maps the kind 'think'; unmapped = ignored). The staged
        // companion's goes through its stage, as an intent does: a move under way or holding in the air passes it by.
        if (cmd.on) for (const p of this.placedProps.values()) {
          if (p.companion && p.companion === this.stageHost?.companion?.actor) this.stageHost.interrupt('think');
          else p.companion?.interrupt('think');
        }
        break;
      case 'cycle':
        if (cmd.category) this.cycleCategoryStart(cmd.category);
        else this.cycleStop();
        break;
      case 'camera':
        this.setCameraState(cmd);
        break;
      case 'fx':
        if (typeof cmd.shadows === 'boolean') this.setShadows(cmd.shadows);
        if (typeof cmd.groundGlow === 'boolean') this.setGroundGlow(cmd.groundGlow);
        break;
      case 'locomote':
        if (this.v2Command(cmd)) break;
        this.walkTo(cmd.to[0], cmd.to[1], { mode: 'once', intensity: cmd.intensity });
        break;
      case 'intent': {
        // Companions cut in on alerts and chat mentions (their data maps the kind); a mention is theirs alone. The wake's
        // body cue is the mention's cut-in (companion/v2/celebrations.ts cueKind): it never reaches the avatar's alerts.
        const kind = cueKind(cmd.kind);
        for (const p of this.placedProps.values()) {
          if (p.companion && p.companion === this.stageHost?.companion?.actor) this.stageHost.interrupt(kind);
          else p.companion?.interrupt(kind);
        }
        // Finding 4: a v2 companion celebrates through the stage's one v2 adapter. A mention and a poke are reactions, not
        // alerts: they cut in at once (as on v1), with no alert face and no voice to wait for (celebrations.ts cutsIn).
        if (cutsIn(kind)) { if (this.stageHost?.v2Commands) this.celebrateV2(kind); }
        else this.reactToIntent(kind, (cmd.user as string) ?? undefined, cmd.intensity, cmd.mood, cmd.speak);
        break;
      }
      case 'prop':
        if (cmd.op === 'spawn') this.spawnSign(cmd.label ?? cmd.name ?? '');
        else if (cmd.op === 'goto') this.goToProp(cmd.id ?? '', cmd.anchor);
        else if (cmd.op === 'pickup') this.pickUpProp(cmd.id ?? '');
        else if (cmd.op === 'throw') this.throwProp(cmd.id ?? '', cmd.velocity);
        else if (cmd.op === 'drop') this.dropProp(cmd.id ?? '');
        else if (cmd.op === 'watch') this.watchProp(cmd.id ?? '');
        else if (cmd.op === 'unwatch') this.unwatchProp();
        else this.clearSigns();
        break;
      case 'say':
        this.say(cmd.text, { provider: cmd.provider, voice: cmd.voice, rate: cmd.rate, pitch: cmd.pitch, volume: cmd.volume, fx: cmd.fx, face: cmd.face, caption: cmd.caption, sayId: cmd.sayId, audioOwner: cmd.audioOwner, local: false });
        break;
      case 'fourthWall':
        this.fourthWallEnabled = cmd.on;
        break;
      case 'moodCycle':
        this.setMoodCycle(cmd.on);
        break;
      case 'reset':
        this.resetAvatar();
        break;
      case 'silence':
        this.sayToken++;
        this.clearVisualSay();
        this.voice.cancel();
        this.pendingReaction = null;
        if (this.pendingReactionTimer) { clearTimeout(this.pendingReactionTimer); this.pendingReactionTimer = 0; }
        this.speaking = false;
        this.releaseReplyHold(false); // a cut reply's last line never ends: the clear below starts the panel's own hold
        this.setThinking(false);
        break;
      case 'replyLine':
        this.showReplyLine(cmd);
        break;
      case 'setIdle':
      case 'previewOn':
      case 'previewOff':
        // acknowledged but not yet implemented in the lite tier.
        this.log('debug', `command '${cmd.cmd}' acknowledged (not yet implemented in lite tier)`);
        break;
      case 'task': {
        // The Tasks layer. The daemon does not send this yet.
        const state = cmd.state;
        if (state === null || isTaskName(state)) this.stageHost?.engine?.setTask?.(state);
        break;
      }
    }
  }

  private setExpression(name: string, weight: number): void {
  }

  private setLookAt(target: 'cursor' | 'camera' | 'none' | [number, number]): void {
    if (target === 'none') {
      this.lookMode = 'none';
      return;
    }
    if (target === 'camera') {
      this.lookMode = 'camera';
      this.lookGoal.copy(this.camera.position);
    }
    // 'cursor' / explicit coords are handled by the live loop / future work.
  }

  /** Rest the gaze looking FORWARD — eyes/head ease toward a point straight ahead of the body's
   *  posed heading (the at-rest default). The eased lerp in updateLook makes the return from a
   *  4th-wall beat smooth (no snap). Keeps the look-at target so the ease is continuous. */
  private setRestingLook(): void {
    this.lookMode = 'forward';
  }


  /** Track a placed prop with the gaze (head + eyes). A short `look` gesture fires
   *  on start (the "spot something" beat). Pairs with World's animated props. */
  watchProp(id: string): void {
    if (!this.placedProps.has(id)) {
      this.log('warn', `no prop '${id}' to watch`);
      return;
    }
    if (this.resolveGroup('look')) this.triggerAction('look'); // curious double-take
    this.log('debug', `watching prop '${id}'`);
  }

  /** Stop tracking a prop. */
  unwatchProp(): void {
    // The legacy prop gaze left with the humanoid renderer (V1 draws none); the 'unwatch' op stays accepted.
  }

  /** Play an authored action (intensity-selected or random variant) if we have it,
   *  else a procedural stand-in. */
  private triggerAction(name: string, intensity?: number): void {
    if (this.playAction(name, { mode: 'once', random: true, intensity })) {
      this.log('debug', `playing action '${name}'`);
      return;
    }
    this.proceduralGesture(name);
  }


  /** Quick visible reaction with no authored clip: a little bounce + expression. */
  private proceduralGesture(name: string): void {
    const happy = ['wave', 'cheer', 'celebrate', 'clap', 'laugh', 'nod'];
    if (happy.includes(name)) this.flashExpression('happy', 0.9, 1200);
    else if (name === 'gasp' || name === 'surprised') this.flashExpression('surprised', 0.9, 900);
    this.log('debug', `procedural gesture '${name}'`);
  }

  // Alert intent → the clip to play. Distinct per alert so each reads differently; uses
  // the Mixamo reactions pack + a couple of gestures for the lighter/recurring ones. Names
  // resolve cross-category via resolveGroup (reactions/* and gestures/*). Unmapped → nod.
  private static readonly REACTION_CLIP: Record<string, string> = {
    follow: 'welcome',
    sub: 'jump_celebrate',
    resub: 'happy_hands',
    giftsub: 'cheer',
    raid: 'celebrate',
    cheer: 'applause',
    member: 'welcome',
    superchat: 'surprise',
    host: 'acknowledge',
  };

  private reactToIntent(kind: string, user?: string, intensity?: number, mood?: string, speak?: boolean): void {
    this.log('info', `reacting to intent '${kind}'${user ? ` (${user})` : ''}${intensity != null ? ` @${intensity}` : ''}${mood ? ` mood:${mood}` : ''}${speak ? ' (deferred → voice)' : ''}`);
    this.pendingReaction = { kind, intensity, mood };
    if (this.pendingReactionTimer) { clearTimeout(this.pendingReactionTimer); this.pendingReactionTimer = 0; }
    if (speak) {
      // A voice IS coming → keep LIVING (don't break the 4th-wall / play the reaction clip yet),
      // just show the "generating" dots. The reaction fires WHEN THE AUDIO STARTS (say's onStart →
      // firePendingReaction), so the gesture lands with the spoken line — not seconds early.
      // KNOWN failures fire the reaction immediately via the say end-without-start path (see
      // say()); this timer is only the DEAD-MAN ceiling for a say that never arrives or a
      // provider that hangs without erroring. It must comfortably exceed real synthesis
      // (cold Pocket loading takes longer) — firing mid-synthesis was the
      // anim-leads-audio bug (s-voice-anim-sync).
      this.setThinking(true); // dots while the voice renders (avatar keeps walking in AutoAI)
      this.pendingReactionTimer = window.setTimeout(() => {
        this.setThinking(false); // the dots aren't resolving into a caption — clear them
        this.firePendingReaction();
      }, 10_000);
      return;
    }
    this.firePendingReaction(); // no voice → react immediately
  }

  /** Run a deferred alert reaction NOW (turn to camera + genre face + reaction clip). Called the
   *  moment the alert's voice starts (say onStart), or by the fallback timer. Returns true if a
   *  reaction was pending. The on-screen alert TEXT is the say's caption (synced), so no sign here. */
  private firePendingReaction(): boolean {
    const r = this.pendingReaction;
    if (!r) return false;
    this.pendingReaction = null;
    if (this.pendingReactionTimer) { clearTimeout(this.pendingReactionTimer); this.pendingReactionTimer = 0; }
    if (this.stageHost?.v2Commands) { this.celebrateV2(r.kind, r.mood); return true; }
    this.breakFourthWall();
    this.setLookAt('camera');
    this.flashAlertMood(r.kind, r.mood, r.intensity);
    this.triggerAction(AvatarRenderer.REACTION_CLIP[r.kind] ?? 'nod', r.intensity);
    return true;
  }

  /**
   * Finding 4: a stream event on a v2 companion plays its own celebration (the manifest's `alerts.reactions`, an alias or
   * the named default: companion/v2/celebrations.ts), kept up for as long as its voice speaks (stage/moveWindow.ts).
   */
  private celebrateV2(kind: string, mood?: string): void {
    const r = this.stageHost?.v2Commands?.alert(kind, mood); // the intent's mood genre reaches the v2 face (gap 3)
    if (r) this.log(r.ok ? 'info' : 'debug', `v2 alert '${kind}': ${r.ok ? 'celebrates' : 'refused'} (${r.reason})`);
  }

  /** Lower-cased emotion-expression name → the model's ACTUAL expressionMap key (case-preserving).
   *  Used to resolve a genre's candidate emotion to a name setExpression will accept. */
  private availableEmotions(): Map<string, string> {
    // Only neutral (= no face): V1 draws no model with expressions of its own (a v2 companion's face is its stage's).
    return new Map([['neutral', 'neutral']]);
  }

  /**
   * Flash a GENRE-selected expression for an alert (s-mood-layer alert expressions): the persona
   * picks a mood GENRE per alert; the engine rotates through that genre's pool each time (anti-
   * repeat), filtered to the emotions THIS model exposes, and scales the weight by the event's
   * 0..5 intensity so bigger events emote harder. 'neutral' genre / no usable face = no flash.
   */
  private flashAlertMood(kind: string, genre: string | undefined, intensity?: number): void {
    const genreId = genre ?? DEFAULT_ALERT_GENRE_BY_KIND[kind] ?? DEFAULT_ALERT_GENRE;
    const avail = this.availableEmotions();
    const pick = pickGenreExpression(genreId, new Set(avail.keys()), this.lastAlertEmotion, Math.random);
    if (!pick || pick.emotion === 'neutral') return;
    this.lastAlertEmotion = String(pick.emotion);
    const scale = 0.7 + 0.06 * (intensity ?? 3); // ~0.88..1.0 across intensity 0..5
    const w = Math.min(1, pick.intensity * scale);
    this.suppressAmbientForAlert(); // the persona's alert genre always wins over the ambient drift
    this.flashExpression(avail.get(String(pick.emotion).toLowerCase()) ?? String(pick.emotion), w, 1400);
  }

  /**
   * A 4th-wall beat: turn the HEAD/gaze to the camera and hold the viewer's attention for the
   * beat — WITHOUT moving the BODY (it stays in the orientation the user posed in OBS Preview).
   * The prior look mode is captured ONCE per beat so the head returns to where it was when the
   * beat ends (the loop's restore step). Engine-owned: the reaction clip plays at the posed
   * heading; only the head re-aims at the lens, then comes back. (s-fourth-wall)
   */
  private engageViewer(holdMs: number): void {
    this.fourthWallActive = true;
    this.setLookAt('camera'); // head + eyes EASE to the viewer; the body is left untouched
    this.attentionUntil = Math.max(this.attentionUntil, performance.now() + holdMs);
  }

  /** Break the fourth wall on a REAL viewer event: abandon autonomous living, turn the HEAD/gaze
   *  to the camera (eye contact), and hold attention for the beat — the BODY stays put — then the
   *  head returns and the wander / AutoAI director resumes living. (s-fourth-wall) */
  private breakFourthWall(): void {
    if (!this.fourthWallEnabled) return; // user turned off auto-direction to the camera
    if (this.navState === 'walking') {
      this.navState = 'idle'; // stop wandering / abandon the AutoAI activity mid-event
    }
    this.engageViewer(3500); // HEAD to the viewer for the beat — body unchanged
  }

  /** Address the viewer while SPEAKING (s-speak-face-camera): turn the HEAD/gaze to the lens for
   *  the line — the BODY stays in the user-posed orientation (no body re-aim) — then the head
   *  returns when the attention beat ends. */
  private faceCameraForSpeech(): void {
    if (!this.fourthWallEnabled) return; // user turned off auto-direction to the camera
    return; // the head turns to the viewer on a humanoid model; V1 draws none
    this.engageViewer(1500); // gaze to the viewer while speaking — head only, body unchanged
  }

  private flashExpression(name: string, weight: number, ms: number): void {
    // An authored/alert face takes PRECEDENCE over the ambient mood drift for its duration.
    this.alertFaceUntil = Math.max(this.alertFaceUntil, performance.now() + ms);
    this.setExpression(name, weight);
    window.setTimeout(() => this.setExpression(name, 0), ms);
  }

  /** A floating text "sign" — placeholder for the avatar grabbing an alert prop. */
  private spawnSign(label: string): void {
    const cnv = document.createElement('canvas');
    cnv.width = 512;
    cnv.height = 128;
    const ctx = cnv.getContext('2d');
    if (!ctx) return;
    ctx.fillStyle = 'rgba(20,16,32,0.85)';
    roundRect(ctx, 8, 8, 496, 112, 18);
    ctx.fill();
    ctx.fillStyle = '#a78bfa';
    ctx.font = 'bold 44px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label.slice(0, 32), 256, 64);
    const tex = new THREE.CanvasTexture(cnv);
    tex.colorSpace = THREE.SRGBColorSpace;
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true }));
    sprite.scale.set(0.8, 0.2, 1);
    sprite.position.set(0, 1.7, 0.2);
    this.scene.add(sprite);
    this.signs.push(sprite);
    window.setTimeout(() => {
      this.scene.remove(sprite);
      sprite.material.map?.dispose();
      sprite.material.dispose();
      this.signs = this.signs.filter((s) => s !== sprite);
    }, 5000);
  }

  private clearSigns(): void {
    for (const s of this.signs) {
      this.scene.remove(s);
      s.material.map?.dispose();
      s.material.dispose();
    }
    this.signs = [];
  }

  /**
   * Show/hide the head thought bubble (s-think-bubble). `on:true` pops a cloud
   * above the head that animates thinking dots; `text` (future "idle thoughts")
   * shows words instead. `on:false` fades it out. Idempotent — re-asserting `on`
   * just refreshes the text + extends the safety timeout. Engine-owned visual; no
   * model/asset needed (drawn to a CanvasTexture billboard, like the alert signs).
   */
  setThinking(on: boolean, text?: string): void {
    if (!on) {
      // A held reply is cleared when its last line ends (`captionEnded`), not by the dots or a phrase going.
      if (!this.replyHold.holding) {
        this.lastReplyCrown = null;
        this.opts.callbacks?.onReplyLine?.(null);
      }
      if (this.thinkBubble && this.thinkFadeOutAt === 0) this.thinkFadeOutAt = performance.now();
      else if (!this.thinkBubble) this.thinkText = null;
      return;
    }
    const line = replyPanelText(text);
    this.thinkText = line;
    this.thinkFadeOutAt = 0;
    this.thinkSafetyAt = performance.now() + AvatarRenderer.THINK_MAX_MS;
    // A phrase of the reply the panel holds whole: the panel already shows it. The cloud's dots go, as for any line.
    if (line && this.opts.callbacks?.onReplyLine && this.replyHold.owns(line)) {
      this.armReplyHold();
      this.dropThinkSprite();
      return;
    }
    if (!this.replyHold.holding) this.clearReplyHoldTimer(); // another line took the panel
    // Words on the desktop page go to the reply panel. The cloud keeps the dots, and a page with no panel.
    if (line && replyPanelOwns(line, !!this.opts.callbacks?.onReplyLine)) {
      this.opts.callbacks?.onReplyLine?.(line);
      this.dropThinkSprite();
      this.lastReplyCrown = null;
      return;
    }
    if (this.thinkBubble) {
      this.drawThinkBubble(); // refresh content if already up
      return;
    }
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ transparent: true, depthTest: false, depthWrite: false }));
    sprite.renderOrder = 999; // always over the avatar/world
    sprite.scale.set(0.62, 0.42, 1);
    if (this.stageHost?.governs) sprite.visible = false; // the stage places it on the next update
    this.thinkBornAt = performance.now();
    this.thinkPhase = 0;
    this.thinkNextDraw = 0;
    this.thinkBubble = sprite;
    this.scene.add(sprite);
    this.drawThinkBubble();
  }

  /**
   * THE REPLY LINE (`replyHold.ts`): a conversation reply, whole, offered ONCE to the page's reply panel, Markdown and
   * all (the panel reads it; it is never HTML here). Its phrases' captions then stay off the panel, and the panel is
   * cleared when the last one ends. A page with no panel ignores it: the bubble keeps the captions, as before.
   */
  private showReplyLine(cmd: unknown): void {
    const sink = this.opts.callbacks?.onReplyLine;
    const read = readReplyLine(cmd);
    const line = replyPanelText(read?.text);
    if (!sink || !read || !line) return;
    const over = this.replyHold.open(read.spoken);
    this.lastReplyCrown = null;
    sink(line);
    if (over) {
      this.clearReplyHoldTimer();
      sink(null); // nothing left to speak: the panel's own hold starts now
    } else this.armReplyHold();
  }

  /** A say's caption ended (spoken, failed, or shown muted). The held reply's last line ends the hold and clears the panel. */
  private captionEnded(caption: string): void {
    if (this.replyHold.end(caption)) this.clearReplyHoldTimer();
    else if (this.replyHold.holding) this.armReplyHold();
    this.setThinking(false);
  }

  /**
   * The hold ends with no line of its own (a cut, or its lines went quiet). `tell`: the panel is told the reply is over
   * here; a cut passes false, because the dots going right after it tell the panel once.
   */
  private releaseReplyHold(tell = true): void {
    this.clearReplyHoldTimer();
    if (!this.replyHold.holding) return;
    this.replyHold.release();
    if (!tell) return;
    this.lastReplyCrown = null;
    this.opts.callbacks?.onReplyLine?.(null);
  }

  /** The quiet safety: a held reply whose lines stop arriving or ending (a lost say) is released after REPLY_HOLD_QUIET_MS. */
  private armReplyHold(): void {
    this.clearReplyHoldTimer();
    this.replyHoldTimer = window.setTimeout(() => {
      this.replyHoldTimer = 0;
      this.releaseReplyHold();
    }, REPLY_HOLD_QUIET_MS);
  }

  private clearReplyHoldTimer(): void {
    if (this.replyHoldTimer) window.clearTimeout(this.replyHoldTimer);
    this.replyHoldTimer = 0;
  }

  /** Largest font (within [minFont,maxFont]) whose word-wrapped lines all fit the
   *  box — guarantees the FULL sentence renders (never truncated). */
  private fitText(
    ctx: CanvasRenderingContext2D, text: string, maxW: number, maxH: number, maxFont: number, minFont: number,
  ): { fontSize: number; lines: string[] } {
    const words = text.split(/\s+/).filter(Boolean);
    const wrap = (fs: number): string[] => {
      ctx.font = `600 ${fs}px sans-serif`;
      const lines: string[] = [];
      let line = '';
      for (const w of words) {
        const test = line ? `${line} ${w}` : w;
        if (ctx.measureText(test).width <= maxW || !line) line = test;
        else { lines.push(line); line = w; }
      }
      if (line) lines.push(line);
      return lines;
    };
    for (let fs = maxFont; fs >= minFont; fs -= 2) {
      const lines = wrap(fs);
      const fits = lines.every((l) => ctx.measureText(l).width <= maxW) && lines.length * fs * 1.2 <= maxH;
      if (fits) return { fontSize: fs, lines };
    }
    return { fontSize: minFont, lines: wrap(minFont) }; // floor: still the whole sentence, just snug
  }

  /** Redraw the bubble's CanvasTexture — a puffy cloud + either animated dots or the
   *  full thought sentence (font auto-fit to the cloud, never truncated). The cloud
   *  GROWS for text so a one-liner reads cleanly above the head. */
  private drawThinkBubble(): void {
    const sprite = this.thinkBubble;
    if (!sprite) return;
    const isText = !!this.thinkText;
    // Dynamic size: grow the cloud for longer / multi-sentence thoughts so the font
    // stays readable instead of shrinking to nothing (sm / md / lg by text length).
    // Aspect stays 512:352, so the lobes scale UNIFORMLY (round, gap-free).
    const len = this.thinkText?.length ?? 0;
    const f = !isText ? 1 : len <= 55 ? 1.3 : len <= 120 ? 1.6 : 1.9;
    const W = Math.round(512 * f), H = Math.round(352 * f);
    const cnv = document.createElement('canvas');
    cnv.width = W; cnv.height = H;
    const ctx = cnv.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, W, H);
    // The cloud = ALL circles in ONE path, filled nonzero → a single SOLID white
    // union: no internal seams (per-circle fills left faint overlap shadows) and no
    // holes (a single-path evenodd fill punched them). One soft OUTER shadow only,
    // no strokes → reads as a clean white cloud over the transparent OBS canvas.
    // The trailing puffs point at the head: the humanoid's below-left; a stage companion's wherever its head is (thinkTail).
    const u = this.thinkTail, tipX = u === null ? 196 : 100 + 312 * u;
    const tail: [number, number, number][] = u === null ? [[196, 322, 16], [150, 296, 26]] : [[tipX, 326, 16], [(tipX + 256) / 2, 296, 26]];
    const circles: [number, number, number][] = [
      ...tail,                                        // trailing puffs toward the head
      [150, 150, 70], [250, 120, 86], [360, 150, 74], // upper body
      [180, 210, 70], [300, 215, 80], [256, 175, 96], // lower body
    ];
    ctx.save();
    ctx.fillStyle = '#ffffff';
    ctx.shadowColor = 'rgba(30,24,52,0.13)';
    ctx.shadowBlur = 16 * f;
    ctx.shadowOffsetY = 4 * f;
    ctx.beginPath();
    for (const [cx, cy, r] of circles) { ctx.moveTo((cx + r) * f, cy * f); ctx.arc(cx * f, cy * f, r * f, 0, Math.PI * 2); }
    ctx.fill();
    ctx.restore();
    // Content: the full thought (font auto-fit, NEVER truncated) or the thinking dots.
    ctx.fillStyle = '#2a2440';
    if (this.thinkText) {
      const cx = 256 * f, cy = 166 * f;
      const boxW = 300 * f, boxH = 150 * f; // readable inner area within the cloud body
      const { fontSize, lines } = this.fitText(ctx, this.thinkText, boxW, boxH, 40, 16);
      ctx.font = `600 ${fontSize}px sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const lh = fontSize * 1.22;
      lines.forEach((ln, i) => ctx.fillText(ln, cx, cy - ((lines.length - 1) * lh) / 2 + i * lh));
    } else {
      for (let i = 0; i < 3; i++) {
        const active = i === this.thinkPhase;
        ctx.globalAlpha = active ? 1 : 0.4;
        const r = active ? 19 : 14;
        ctx.beginPath(); ctx.arc(190 + i * 66, 168, r, 0, Math.PI * 2); ctx.fill();
      }
      ctx.globalAlpha = 1;
    }
    // Billboard grows with the cloud (dots stay compact). Constant 512:352 aspect.
    const worldW = isText ? 0.7 * f : 0.62;
    this.thinkBaseScale = [worldW, worldW * (352 / 512)];
    const tex = new THREE.CanvasTexture(cnv);
    tex.colorSpace = THREE.SRGBColorSpace;
    const old = sprite.material.map;
    sprite.material.map = tex;
    sprite.material.needsUpdate = true;
    old?.dispose();
  }

  /** Take the cloud off the stage without forgetting the line (the panel is showing it). One draw, then it sits. */
  private dropThinkSprite(): void {
    const sprite = this.thinkBubble;
    if (!sprite) return;
    this.scene.remove(sprite);
    sprite.material.map?.dispose();
    sprite.material.dispose();
    this.thinkBubble = null;
    this.thinkFadeOutAt = 0;
    this.thinkTail = null;
    this.stageHost?.showBubble(null);
    this.stageHost?.requestDraw();
    this.stageHost?.wake(performance.now());
  }

  /**
   * The reply film's crown, from the same check that would draw the body. A still companion
   * (needsDraw false) is not read. The cloud's own tracker is untouched.
   */
  private noteReplyCrown(): void {
    const tell = this.opts.callbacks?.onReplyPlace;
    if (!tell || !this.thinkText || this.thinkBubble) return;
    const host = this.stageHost;
    if (!host || !host.needsDraw(performance.now())) return;
    const anchor = host.talkAnchor();
    const next = anchor ? { x: anchor.x, y: anchor.y } : null;
    if (!replyCrownMoved(this.lastReplyCrown, next)) return;
    this.lastReplyCrown = next ? { x: next.x, y: next.y } : null;
    tell(next);
  }

  private disposeThinkBubble(): void {
    if (!this.thinkBubble) return;
    this.scene.remove(this.thinkBubble);
    this.thinkBubble.material.map?.dispose();
    this.thinkBubble.material.dispose();
    this.thinkBubble = null;
    this.thinkFadeOutAt = 0;
    this.thinkText = null;
    this.thinkTail = null;
    this.stageHost?.showBubble(null); // the region is sized again without it
    this.stageHost?.requestDraw(); // one frame shows it gone
  }

  /**
   * The bubble's own life each update: the safety timeout, the dots (~3/s), the pop-in and the fade. Returns its opacity
   * and pop scale, and whether its look changed (a draw is owed), or null when it faded out and was disposed.
   */
  private thinkLife(now: number): { opacity: number; k: number; changed: boolean } | null {
    // Safety: never strand the bubble if a terminal reply event is somehow missed.
    if (this.thinkFadeOutAt === 0 && now > this.thinkSafetyAt) this.setThinking(false);
    let changed = false;
    if (!this.thinkText && now >= this.thinkNextDraw) {
      this.thinkPhase = (this.thinkPhase + 1) % 3;
      this.thinkNextDraw = now + 320;
      this.drawThinkBubble();
      changed = true;
    }
    const popIn = Math.min(1, (now - this.thinkBornAt) / 180);
    let opacity = 1 - (1 - popIn) * (1 - popIn);
    if (this.thinkFadeOutAt > 0) {
      const f = (now - this.thinkFadeOutAt) / 200;
      if (f >= 1) { this.disposeThinkBubble(); return null; }
      opacity = 1 - f;
    }
    return { opacity, k: 0.7 + 0.3 * popIn, changed: changed || popIn < 1 || this.thinkFadeOutAt > 0 };
  }

  /**
   * A stage companion's bubble: on its head bone, the species' anchor, placed by the stage
   * (stageHost.ts `bubble`: above the crown, sized for it, inside the frame, hidden off stage). It obeys the governor:
   * a draw only when the dots change or while it pops in or fades; the head's own motion draws it otherwise.
   */
  private updateStageBubble(now: number): void {
    const sprite = this.thinkBubble, host = this.stageHost;
    if (!sprite || !host) return;
    const place = host.bubble(this.thinkText);
    if (place && (this.thinkTail === null || Math.abs(place.tail - this.thinkTail) > 0.02)) { this.thinkTail = place.tail; this.drawThinkBubble(); }
    const life = this.thinkLife(now);
    if (!life) return; // faded out: disposed (the stage was told)
    sprite.material.opacity = life.opacity;
    if (place) {
      sprite.visible = place.visible;
      sprite.position.copy(place.position);
      sprite.scale.set(place.worldW * life.k, place.worldH * life.k, 1);
      host.showBubble(place.visible ? place.rectPx : null);
    } else {
      sprite.visible = true; // no anchor on this companion: where it was put, as before
      sprite.scale.set(this.thinkBaseScale[0] * life.k, this.thinkBaseScale[1] * life.k, 1);
    }
    if (life.changed) { host.requestDraw(); if (life.opacity < 1) host.wake(now); }
  }

  /** Ask for an animation frame, noting whether it is chained (asked inside one) and whether it is cap-paced. */
  private askFrame(cb: FrameRequestCallback, paced = false): void {
    this.rafChained = this.inRaf;
    this.rafPaced = paced;
    this.raf = requestAnimationFrame(cb);
  }

  /** An animation frame ran: a chained one's gap from the last is one display frame (the estimate in `vsyncMs`). */
  private noteRaf(ts?: number): void {
    const chained = this.rafChained;
    this.rafChained = false;
    if (typeof ts !== 'number' || !(ts > 0)) return;
    if (chained && this.lastRafTs > 0) {
      const d = ts - this.lastRafTs;
      if (d >= 6 && d <= 25) this.vsyncMs = this.vsyncMs ? this.vsyncMs * 0.8 + d * 0.2 : d;
    }
    this.lastRafTs = ts;
  }

  private loop = (ts?: number): void => {
    if (this.disposed) return;
    this.raf = 0; // this frame runs; the next is scheduled at its end (scheduleFrame: the governor's frame cap)
    const paced = this.rafPaced;
    this.rafPaced = false;
    this.noteRaf(ts);
    this.inRaf = true;
    try {
      // The cap-paced frame came before the cap is due (more than half a display frame early): wait for the next one.
      if (paced && !this.renderPaused && performance.now() < this.capDueAt - this.vsyncMs * 0.5) { this.askFrame(this.loop, true); return; }
      this.hitBoxes = null;
      this.frame();
    } finally {
      this.scheduleFrame();
      this.inRaf = false;
    }
  };

  private frame(): void {
    this.step();
    this.draw();
  }

  /** One update of everything on the stage (the companion, its world, the camera), without drawing. */
  private step(): void {
    const t0 = performance.now();
    this.capDueAt = nextDue(this.capDueAt, t0, this.frameCap);
    try { this.stepNow(); } finally { this.stageHost?.noteWork(performance.now() - t0); }
    this.emitReadout();
  }

  private stepNow(): void {
    const dt = this.clock.getDelta();

    // The companion's jaw follows its voice (face/jaw.ts): the envelope is read only while a line plays or still decays.
    const heard = this.speaking || this.voiceEnvelope.level > 0 ? this.voiceEnvelope.sample(dt) : SILENT;
    this.stageHost?.speech(voiceFrame(this.speaking, heard, this.sayTiming));
    this.updateProps(dt);
    this.stageHost?.spokenTo(this.speaking || this.listening); // spoken to: it looks at the user (or the webcam), head tilted
    this.stageHost?.update(dt);
    this.noteReplyCrown();
    if (this.modelLoadPending) this.pollModelLoad(); // L1: runs on every check, drawn or not
    if (this.worldStepOpen) this.pollWorldStep(); // LT1: the stage world's geometry, until it is in
    if (this.engineState && this.engineState.wanted()) { const st = this.stageHost?.engineState(); if (st) this.engineState.cb(st); }
    if (this.thinkBubble) this.updateStageBubble(performance.now());
  }

  /**
   * Draw this frame: every frame is drawn at the set rate, a still companion's too (`scheduleFrame`). A governed stage's
   * books stay the governor's: `drawn()` (its displacement, its idle-draw budget, its blink and hide state) is told only
   * of the frames it would have drawn itself (`needsDraw`), so drawing more never sheds the breath or the gaze.
   * Dormant draws nothing.
   */
  private draw(): void {
    if (this.renderPaused) return;
    if (this.isDesktopEmpty()) {
      if (!this.desktopEmptyCleared) {
        this.renderer.setSize(1, 1, false);
        this.fullSizeDirty = true;
        this.renderer.render(this.scene, this.camera);
        this.desktopEmptyCleared = true;
      }
      return;
    }
    this.desktopEmptyCleared = false;
    const governed = !!this.stageHost?.governs;
    const at = performance.now();
    if (this.dormantNow(at)) return;
    const governorWanted = governed && this.stageHost!.needsDraw(at);
    if (this.stageHost) {
      this.applyRegion(); // the canvas follows the companion (a region of the stage), or fills it
    } else if (this.fullSizeDirty) {
      const { w, h } = this.stageSize();
      this.renderer.setSize(w, h, false);
      this.fullSizeDirty = false;
    }
    const t0 = performance.now();
    this.renderer.render(this.scene, this.camera);
    this.noteDraw(t0);
    if (this.steps && !this.firstFrameTimed) this.timeFirstFrame(t0);
    if (this.loadSink && !this.stageLoadReported) this.reportStageLoad();
    this.stageHost?.noteWork(performance.now() - t0);
    if (governorWanted) this.stageHost!.drawn();
  }

  /**
   * A governed check on the timer: the update runs here, off the display's frames, and
   * an animation frame is asked for only when there is something to draw. On a WebView2 layered window every animation
   * frame presents, drawn or not, so a check that asked for one presented the window at the governor's cadence while
   * nothing moved (measured: about 12 fps held still).
   */
  private check = (): void => {
    this.frameTimer = null;
    if (this.disposed) return;
    this.hitBoxes = null;
    let draw = false;
    try {
      this.step();
      draw = !this.renderPaused && !(this.isDesktopEmpty() && this.desktopEmptyCleared) && !this.dormantNow(performance.now());
    } finally {
      // The update may have ended the renderer (an unmount it set off): a disposed renderer asks for no frame.
      if (draw && !this.disposed) this.askFrame(this.drawFrame);
      else this.scheduleFrame();
    }
  };

  /** The animation frame a check asked for: draw what the check updated. */
  private drawFrame = (ts?: number): void => {
    if (this.disposed) return;
    this.raf = 0;
    this.noteRaf(ts);
    this.inRaf = true;
    try { this.draw(); } finally {
      // The display's beat not learned yet: one empty frame asked back to back measures it (a few probes at most).
      if (!this.vsyncMs && this.vsyncProbes < VSYNC_PROBES && !this.disposed) { this.vsyncProbes++; this.askFrame(this.probeFrame); } else this.scheduleFrame();
      this.inRaf = false;
    }
  };

  /** A probe frame (drawFrame's): it only measures the display's beat, then schedules as the draw would have. */
  private probeFrame = (ts?: number): void => {
    if (this.disposed) return;
    this.raf = 0;
    this.noteRaf(ts);
    this.inRaf = true;
    try { this.scheduleFrame(); } finally { this.inRaf = false; }
  };

  /** Speak a line. The AUDIO is produced by the active VoiceProvider (the stable `say`
   *  seam — web-speech today, a local Pocket pack / cloud next; see voice.ts +
   *  docs/engine/VOICE_ARCHITECTURE.md). The renderer only drives the MOUTH viseme, the same way
   *  regardless of which engine made the audio — so swapping providers never touches this. */
  /** Speak a line in THIS renderer only (Studio voice audition). NOT broadcast —
   *  a preview must play once, locally, and never leak to the live OBS overlay (the
   *  old preview POSTed a `say` that fanned out to every renderer → double audio). */
  previewSay(text: string, opts: { provider?: string; voice?: string; rate?: number; pitch?: number; volume?: number; fx?: string } = {}): Promise<void> {
    return this.say(text, { ...opts, face: false, local: true }); // local audition — always plays here, never muted
  }

  private say(
    text: string,
    opts: { provider?: string; voice?: string; rate?: number; pitch?: number; volume?: number; fx?: string; face?: boolean; caption?: string; sayId?: string; audioOwner?: boolean; local?: boolean } = {},
  ): Promise<void> {
    const t = (text ?? '').trim();
    if (!t || this.disposed) return Promise.resolve();
    const caption = opts.caption?.trim() || undefined;
    const token = ++this.sayToken; // a newer say supersedes this one (prevents overlapped double-play)
    this.sayTiming = opts.sayId !== undefined ? { sayId: opts.sayId } : {};
    this.clearVisualSay();
    // Broadcast say while THIS renderer's audio is muted (e.g. the Studio preview while a live OBS
    // overlay is the audio output) → show the VISUAL only, so the alert isn't heard TWICE.
    if (!opts.local && !(opts.audioOwner ?? this.broadcastAudio)) {
      this.visualOnlySay(t, caption, token);
      return Promise.resolve();
    }
    // While the voice GENERATES: show the thinking dots (no text yet). The caption text + mouth are
    // revealed together WHEN THE AUDIO STARTS (onStart), so words/voice/mouth all land at once and
    // the mouth doesn't flap into silence. (s-tts-architecture caption sync)
    if (caption) this.setThinking(true);
    else if (this.thinkText == null) this.setThinking(false); // a real reply w/o caption clears stale dots
    // NOTE: addressing the viewer (faceCameraForSpeech) + any deferred alert reaction now happen in
    // onStart — so the avatar keeps LIVING (walking in AutoAI) while the voice generates, then turns
    // + gestures the moment the audio + caption appear.
    this.voice.cancel(); // never overlap lines (cancel the CURRENT provider before any switch)
    // NOTE: mouth stays SHUT until real audio (onStart) — no optimistic `speaking = true`.
    const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
    let reportedAudio = false;
    const nowMs = (): number => (typeof performance !== 'undefined' ? performance.now() : Date.now());
    // A say that produced NO audio (ended/errored without onStart) is a KNOWN TTS failure:
    // fire the deferred alert reaction right then (never on a mid-synthesis clock) + clear the
    // stuck dots, so the alert still plays its beat instead of dying silent. `reportedAudio`
    // guards it — if THIS say did start, any pending reaction belongs to a NEWER alert.
    const onSayDead = (): void => {
      if (token !== this.sayToken || reportedAudio) return;
      if (caption) this.captionEnded(caption); // no caption is coming (a reply line counts as ended)
      this.firePendingReaction();
    };
    const playback = this.ensureProvider(opts.provider)
      .then(() => {
        if (this.disposed || token !== this.sayToken) return; // a later say already took over → don't double-speak
        return this.voice.speak(t, { voice: opts.voice, rate: opts.rate, pitch: opts.pitch, volume: opts.volume, fx: opts.fx, ...(opts.sayId ? { sayId: opts.sayId } : {}) }, {
          onStart: () => {
            if (token !== this.sayToken) return;
            this.speaking = true; // mouth opens WITH the audio, not before
            this.wakeFrames(); // the jaw moves from this frame: cut any idle wait short
            if (caption) this.setThinking(true, caption); // dots → alert text, in sync with the voice
            // Run any deferred alert reaction NOW (turn + gesture land WITH the voice). If none,
            // address the viewer for directed speech (gated to not fight active locomotion).
            if (!this.firePendingReaction() && opts.face !== false) this.faceCameraForSpeech();
            if (!reportedAudio) {
              reportedAudio = true;
              this.opts.callbacks?.onLatency?.('say_to_audio', nowMs() - t0);
            }
          },
          onEnd: () => {
            if (token !== this.sayToken) return; // a newer say owns the mouth/caption now
            this.speaking = false;
            if (caption) this.captionEnded(caption); // hide the caption when speech ends
          },
          onPhrase: (phrase) => { if (token === this.sayToken && opts.sayId) this.opts.callbacks?.onSayPhrase?.(opts.sayId, phrase); },
          onEndsAt: (endsAt) => { if (token === this.sayToken) this.sayTiming = { ...this.sayTiming, endsAt }; },
        });
      })
      .then(() => onSayDead()) // resolved without ever starting = silent failure
      .catch((error: unknown) => {
        this.opts.callbacks?.onError?.(`Pocket speech failed: ${error instanceof Error ? error.message : String(error)}`);
        if (token === this.sayToken) this.speaking = false;
        onSayDead(); // provider threw = known failure
      })
      .finally(() => {
        // Playback settled (finished, failed, or superseded-and-cancelled) → echo the
        // daemon's say-queue id so the FIFO advances the next line (s-voice-in-convo).
        // The MUTED visual path never reports — the audio-playing renderer owns completion.
        if (opts.sayId) this.opts.callbacks?.onSayDone?.(opts.sayId);
      });
    this.log('info', `say (Pocket): chars: ${t.length}`);
    return playback;
  }

  /** Toggle whether THIS renderer plays AUDIO for broadcast `say`s. The Studio preview sets this
   *  off when a live OBS overlay is connected, so an alert/reply isn't heard twice (preview shows
   *  the visual; the overlay is the audio output). Local auditions (previewSay) always play. */
  setBroadcastAudio(on: boolean): void {
    this.broadcastAudio = on;
  }

  /** Mute-mode VISUAL of a say (no audio): dots while "generating", then the caption + mouth for a
   *  plausible beat, then clear. Mirrors the real flow so the preview still shows the avatar talking
   *  while the live overlay produces the actual audio. */
  private visualOnlySay(t: string, caption: string | undefined, token: number): void {
    this.voice.cancel();
    if (caption) this.setThinking(true); // dots (generating)
    const dur = Math.min(6000, 600 + t.length * 55);
    this.visualSayTimers.push(
      window.setTimeout(() => {
        if (token !== this.sayToken) return;
        this.speaking = true;
        this.wakeFrames(); // the jaw flaps from this frame (no audio here: the synthetic flap)
        if (caption) this.setThinking(true, caption);
        this.firePendingReaction(); // gesture lands with the (muted) caption beat on this preview
        this.visualSayTimers.push(
          window.setTimeout(() => {
            if (token !== this.sayToken) return;
            this.speaking = false;
            if (caption) this.captionEnded(caption);
          }, dur),
        );
      }, 450), // ~"generating" beat
    );
  }

  private clearVisualSay(): void {
    for (const id of this.visualSayTimers) clearTimeout(id);
    this.visualSayTimers = [];
  }

  /** Resolve one Pocket session for all legacy provider tags; errors remain visible. */
  private async ensureProvider(_requested?: string): Promise<void> {
    const req = 'local';
    let provider = this.voiceProviders.get(req);
    if (!provider) {
      let resolving = this.providerResolving.get(req);
      if (!resolving) {
        resolving = resolveVoiceProvider({ provider: req, envelope: this.voiceEnvelope });
        this.providerResolving.set(req, resolving);
        void resolving.then(() => this.providerResolving.delete(req), () => this.providerResolving.delete(req));
      }
      provider = await resolving;
      if (this.disposed) { provider.dispose?.(); throw new Error('Renderer disposed'); }
      this.voiceProviders.set(req, provider);
    }
    if (provider !== this.voice) {
      this.voice.cancel();
      this.voice = provider;
      // Surfaced in the Studio trace / daemon log so you can confirm the ACTUAL engine in use
      // Pocket is the only engine; historical provider tags do not select other runtimes.
      this.log('info', `voice engine → ${provider.id} (requested ${req})`);
    }
  }

  /** Inject a voice provider at the existing say seam (also used by isolated proofs). */
  setVoiceProvider(provider: VoiceProvider): void {
    if (provider === this.voice) return;
    this.voice.cancel();
    this.voice.dispose?.();
    this.voice = provider;
  }

  /**
   * The renderer asks for no frame again: the pacing timer and the pending animation frame are dropped, and nothing arms
   * them after (`scheduleFrame`, `check`, `loop`, `drawFrame` and `probeFrame` all stop on `disposed`). Dispose's first
   * half; a test whose GPU and page are stubs (no listeners to remove, no context to lose) ends its renderer with it.
   */
  private haltFrames(): void {
    this.disposed = true;
    if (this.frameTimer) { clearTimeout(this.frameTimer); this.frameTimer = null; }
    if (this.raf) { cancelAnimationFrame(this.raf); this.raf = 0; }
  }

  dispose(): void {
    this.haltFrames();
    if (this.atmoFlashTimer) window.clearTimeout(this.atmoFlashTimer);
    this.canvas.removeEventListener?.('pointermove', this.boundStageCursor);
    this.canvas.removeEventListener('pointerdown', this.boundPointerDown);
    window.removeEventListener('pointermove', this.boundPointerMove);
    window.removeEventListener('pointerup', this.boundPointerUp);
    this.canvas.removeEventListener('wheel', this.boundWheel);
    this.canvas.removeEventListener('contextmenu', this.boundContextMenu);
    this.speaking = false;
    for (const p of this.voiceProviders.values()) {
      p.cancel();
      p.dispose?.();
    }
    this.voiceProviders.clear();
    this.clearSigns();
    this.disposeThinkBubble();
    this.clearReplyHoldTimer();
    this.clearWorld();
    this.clearProps();
    this.setGroundGlow(false);
    this.clearHdri();
    this.pmrem?.dispose();
    this.renderer.dispose();
  }

  /** M1: what the last drawn frame cost, with the draw times of the last 10 s (always readable; the log line is on load and the switch). */
  renderReadout(): RenderReadout {
    // MSAA as the context really got it (a browser may refuse or force it); the choice when the context cannot say.
    const got = this.renderer.getContext?.()?.getContextAttributes?.()?.antialias;
    return readRender(this.renderer.info, this.canvas, this.setup.pixelRatio, this.drawTimes.stats(performance.now()), { ...this.setup, antialias: got ?? this.setup.antialias });
  }

  /** M1's debug switch: a readout line every 10 s while frames are drawn (the first at the next draw). */
  setRenderReadout(on: boolean): void {
    this.readoutOn = on;
    this.readoutAt = -Infinity;
  }

  /** M1: one draw's time into the window, and the readout line when it is due. */
  private noteDraw(t0: number): void {
    const now = performance.now();
    this.drawTimes.note(now, now - t0);
    const why = this.readoutDue ?? (this.readoutOn && now - this.readoutAt >= READOUT_EVERY_MS ? 'debug' : null);
    if (!why) return;
    this.readoutDue = null;
    this.readoutAt = now;
    const r = this.renderReadout();
    this.log('info', readoutLine(r, why), { renderReadout: r });
  }

  /** L3: anisotropy 4 on the companion's colour texture, within what this GPU allows (a test double: none). */
  private colourAnisotropy(): number {
    const max = this.renderer.capabilities?.getMaxAnisotropy?.() ?? 1;
    return Math.min(COLOUR_ANISOTROPY, max);
  }

  private log(level: 'debug' | 'info' | 'warn' | 'error', msg: string, ctx?: Record<string, unknown>): void {
    this.opts.callbacks?.onLog?.(level, msg, ctx);
  }
}


function disposeObject(obj: THREE.Object3D): void {
  obj.traverse((o) => {
    const m = o as THREE.Mesh;
    m.geometry?.dispose?.();
    const mat = m.material as THREE.Material | THREE.Material[] | undefined;
    if (Array.isArray(mat)) mat.forEach((x) => x.dispose?.());
    else mat?.dispose?.();
  });
}


function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
