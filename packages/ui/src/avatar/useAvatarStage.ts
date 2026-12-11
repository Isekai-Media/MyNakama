import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { AvatarRenderer } from './renderer/renderer.ts';
import type { FrameRate } from './renderer/renderReadout.ts';
import { ReactionHub, type ReactionNotice } from './companion/reactionQueue.ts';
import { presenterFromUrl } from './stage/presenters/fromUrl.ts';
import { EngineStateHub, LoadHub, previewHooks, ReadoutHub, type EngineState, type ShowcaseReadout } from './preview/previewHooks.ts';
import type { PreviewLoadReport } from '../lib/previewBridge.ts';
import type { CameraMove } from './preview/previewCamera.ts';
import type { CanvasPx, FacecamRect } from './stage/space/facecamRect.ts';
import type { StageMarkedSources } from '@nakama/contracts/settings';
import type { DesktopFeed } from './stage/presenters/desktopPresenter.ts';
import type { TalkAnchor } from './stage/host/stageHost.ts';
import { CompanionPrefsFeed, deliverCommand, type CompanionPrefsCommand } from './channelMessage.ts';
import { LoadTimer, loadSourceFor, newRunId } from './loadTimer.ts';
import { socketKind } from './preview/socketKind.ts';
import { StudioWatch, type StudioTelemetry } from './preview/studioWatch.ts';
import { stageWorldCommand } from './stageWorld.ts';
import {
  avatarWsUrl,
  postAvatarCommand,
  type AvatarCommand,
  type AvatarTelemetry,
} from '../api/avatar.ts';

/** One local apply on a renderer, routed as the channel routes a message (channelMessage.ts `deliverCommand`): the wire
 *  shape `{ v: 1, ...cmd }`, `move` to the move lane only, everything else to `handleCommand`; a throw stays here. */
function applyTo(renderer: AvatarRenderer, cmd: AvatarCommand): void {
  const wire = { v: 1, ...cmd } as AvatarCommand;
  try {
    if ((cmd as { cmd?: unknown }).cmd === 'move') renderer.move(wire);
    else renderer.handleCommand(wire);
  } catch { /* the renderer logs its own failures */ }
}

export interface AvatarStageOpts {
  canvasRef: RefObject<HTMLCanvasElement | null>;
  /** The persona this stage renders for. */
  personaId: string | undefined;
  /** Renderer client tag. */
  source: 'studio' | 'overlay';
  framing: 'portrait' | 'full';
  helpers: boolean;
  /** Apply this OBS framing (zoom/height/offsetX) once the model is loaded. */
  overlayFraming?: { zoom: number; height: number; offsetX: number };
  /** Fired when the user re-frames the camera with the mouse (orbit/pan/wheel) —
   *  lets the OBS Preview sliders mirror the live camera (WYSIWYG). */
  onCameraChange?: (state: { theta: number; phi: number; radius: number; targetX: number; targetY: number; targetZ: number }) => void;
  /** The desktop presenter's window feed (the app's `LiveDesktopFeed`); without it a stub reads the screen. */
  desktopFeed?: DesktopFeed;
  /** Desktop reply panel: a companion line, or null when that line ends. Absent on the OBS overlay and in the Studio. */
  onReplyLine?: (text: string | null) => void;
  /** Desktop reply panel: the crown when the head moves. Absent wherever the panel is absent. */
  onReplyPlace?: (crown: { x: number; y: number } | null) => void;
}

/**
 * Shared avatar "stage" lifecycle used by BOTH the Studio preview and the OBS
 * overlay: creates the three.js renderer on the canvas and connects to the
 * daemon `/avatar` control channel (receives commands → drives the renderer,
 * forwards the renderer's logs back as telemetry).
 */
export function useAvatarStage(opts: AvatarStageOpts): {
  status: string;
  connected: boolean;
  onReaction?: (cb: (notice: ReactionNotice) => void) => () => void;
  fire: (cmd: AvatarCommand) => Promise<void>;
  /** Apply a command to THIS page's renderer only, as the channel delivers it (`move` to the move lane): no HTTP, no
   *  daemon, never broadcast. A page putting its own scene on its own stage (the OBS source, the studio's preview, the
   *  desktop presenter) uses this, not `fire`. Calls made before the renderer exists are held, in order, and applied once
   *  when it is built. Resolves even when the renderer throws (it logs its own failures, as on the channel). */
  apply: (cmd: AvatarCommand) => Promise<void>;
  applyFraming: (f: { zoom: number; height: number; offsetX: number }, preserveOrbit?: boolean) => void;
  getCamera: () => { theta: number; phi: number; radius: number; targetX: number; targetY: number; targetZ: number } | undefined;
  /** Studio-LOCAL locomotion test pacer — drives THIS renderer only (not broadcast), so
   *  perfecting the walk/run speed never disturbs a live OBS overlay. */
  setLocoTest: (mode: 'off' | 'walk' | 'run' | 'figure8' | 'orbit' | 'turns' | 'head_cam' | 'backward', speed?: number) => void;
  /** Toggle physics-on-release for dragged props (local to this renderer). */
  setPropPhysics: (on: boolean) => void;
  /** Toggle whether broadcast `say`s play AUDIO here. The Studio mutes this when a live OBS overlay
   *  is connected so alerts/replies aren't heard twice (preview = visual; overlay = audio output). */
  setBroadcastAudio: (on: boolean) => void;
  /** Speak a line in THIS renderer only (Studio voice audition — not broadcast). */
  previewSay: (text: string, opts?: { provider?: string; voice?: string; rate?: number; pitch?: number; volume?: number; fx?: string }) => Promise<void>;
  /** Is this point (the page's CSS pixels) on the companion? Constant time on a stage (the desktop window polls it). */
  hitTest: (x: number, y: number) => boolean;
  /** A fullscreen app has the screen: rest (draw nothing) or wake. */
  setDormant: (dormant: boolean) => void;
  /** Pause GPU drawing while the canvas is hidden (simulation still runs, e.g. during walk-in). */
  setRenderPaused: (paused: boolean) => void;
  /** A click on the companion (the page tells it from a drag with stage/pokeGesture.ts): its poke reaction, this page only. */
  poke: () => void;
  /** Where the head is: the crown in the page's CSS pixels and whether the body is on stage; null with no head to read. */
  talkAnchor: () => TalkAnchor | null;
  /** The companion's frame rate and its recent low (`FrameRate`, renderReadout.ts), from the frames the renderer really
   *  drew, read through its own readout (no second meter); null before a renderer exists. The FPS counter reads it. */
  frameRate: () => FrameRate | null;
  /** The user's frame cap, frames per second (the page resolves 30 / 60 and its precedence); false when refused. */
  setFrameCap: (fps: number) => boolean;
  /** The `frameCap` of the last `companionPrefs` command on the channel (undefined until one carries it): the page
   *  resolves its precedence (the link's `fps`, then this, then 30) and calls `setFrameCap`. */
  prefsFrameCap: number | undefined;
  /** The idle rate: the renderer's setter (null: none), and the `idleRate` of the last
   *  `companionPrefs` command (undefined until one carries it). The page resolves the precedence, as for the cap. */
  setIdleFps: (fps: number | null) => boolean;
  prefsIdleRate: number | undefined;
  /** Each `companionPrefs` command on this page's channel, after the renderer ran it: a (re)connect's greeting, a prefs
   *  change, a profile change, a companion switch. It does not name the species: a page that follows a switch reads the
   *  species again and re-applies its scene when the companion differs (the OBS live swap card's Part A contract). Every
   *  page kind; a subscriber before the socket opens hears the first. Returns the unsubscribe. */
  onCompanionPrefs: (cb: (cmd: CompanionPrefsCommand) => void) => () => void;
  /** The stage's contact shadow on or off (the shadow card; `renderer.setStageShadow`). A call before the renderer exists
   *  is kept and applied when it is built. */
  setStageShadow: (on: boolean) => void;
  /** The streamer's face-cam rectangle in canvas pixels of their OBS canvas, null: the world's default box (the face-cam
   *  card; `renderer.setFacecamRect`). A call before the renderer exists is kept and applied when it is built. */
  setFacecamRect: (rect: FacecamRect | null, canvasPx: CanvasPx) => void;
  /** The LIVE OBS scene's marked sources (`renderer.setMarkedSources`): obstacles
   *  and perches, rect in OBS canvas pixels. A call before the renderer exists is kept and applied when it is built. */
  setMarkedSources: (marked: StageMarkedSources) => void;
  /** One dragon source (contract 3): each `{ cmd: 'studio', op }` on this page's channel, as it came
   *  (channel data: the page's mapping reads it field by field). Fires on the OBS source's page only; returns the unsubscribe. */
  onStudioOp: (cb: (op: unknown) => void) => () => void;
  /** One dragon source: swap this page's stage world live (a world name, today's seasonal variant first; null: the page's
   *  own stage), by the scene command the page fires on load, on THIS renderer only. The preview and the OBS source. */
  setWorld?: (world: string | null) => Promise<void>;
  /** The studio's preview only (`?preview=1` on the overlay; absent elsewhere): play one of the stage companion's clips
   *  through its state machine, on THIS renderer. False when it cannot (the reason is logged). Never broadcast. */
  playClip?: (name: string) => boolean;
  /** The studio's preview only: light this stage at an hour (null follows the clock). Never broadcast. */
  setPreviewHour?: (hour: number | null) => void;
  /** The studio's preview only: tour every clip back to back on THIS renderer until off (never the live overlay). */
  showcase?: (on: boolean) => boolean;
  /** The studio's preview only: the showcase's readout, about once a second; returns the unsubscribe. */
  onReadout?: (cb: (r: ShowcaseReadout) => void) => () => void;
  /** The studio's preview only: move the drawn camera (orbit, pan in stage pixels, dolly). Session only, never broadcast;
   *  the companion's stage stays on the layout camera (previewCamera.ts). */
  cameraMove?: (move: CameraMove) => void;
  /** The studio's preview only: back to the stage layout's own camera (the overlay's true frame). */
  cameraReset?: () => void;
  /** R1, the studio's preview only: what the engine is doing (energy, clip, Idle phase, reaction queue, last maneuver),
   *  on change and at most 4 times a second; returns the unsubscribe. The OBS source never builds it. */
  onEngineState?: (cb: (s: EngineState) => void) => () => void;
  /** L1, the studio's preview only: the model, the animations and the stage as they load (the latest per stage replayed to
   *  a late subscriber; each stage done at most once); returns the unsubscribe. The OBS source never builds it. */
  onLoadProgress?: (cb: (r: PreviewLoadReport) => void) => () => void;
} {
  const rendererRef = useRef<AvatarRenderer | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const [connected, setConnected] = useState(false);
  const [status, setStatus] = useState('Initialising…');

  const { canvasRef, source, framing, helpers } = opts;
  // The preview's hooks, decided once per page (the flag is in the URL the page loaded with); stable for the effects.
  const [hub] = useState(() => new ReadoutHub());
  const [reactionHub] = useState(() => new ReactionHub());
  const onReaction = useCallback((cb: (notice: ReactionNotice) => void) => reactionHub.on(cb), [reactionHub]);
  const [engineHub] = useState(() => new EngineStateHub());
  const [loadHub] = useState(() => new LoadHub());
  // LT1: the page's load timer, one per page load (every page that builds a stage: the OBS source, its studio preview,
  // the studio canvas); its steps go to the daemon on this hook's socket once it is open.
  const [loadTimer] = useState(() => new LoadTimer({
    source: loadSourceFor(source, typeof window === 'undefined' ? '' : window.location.search),
    run: newRunId(),
    origin: performance.timeOrigin,
    now: () => performance.now(),
  }));
  const [preview] = useState(() => previewHooks(typeof window === 'undefined' ? '' : window.location.search, source, () => rendererRef.current, hub, engineHub, loadHub));
  // One dragon source (contract 1): what kind of page this is, named on the socket (preview, overlay, presenter, studio).
  const [kind] = useState(() => socketKind(source, typeof window === 'undefined' ? '' : window.location.search));
  // Contract 3: the studio's ops, heard by the page (subscribers before the socket opens still hear them).
  const [studioOps] = useState(() => new Set<(op: unknown) => void>());
  // The OBS live swap's Part A: every companionPrefs command, heard by the page (subscribers before the socket opens too).
  const [prefsFeed] = useState(() => new CompanionPrefsFeed());
  // Contract 4: the OBS source's engine state, reactions and load reports, sent only while a studio watches.
  const [studioWatch] = useState(() => new StudioWatch({ engine: engineHub, reactions: reactionHub, loads: loadHub }, (msg: StudioTelemetry) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
  }));

  // Keep the latest onCameraChange in a ref so the mount-once renderer always
  // calls the current handler without being recreated.
  const onCameraChangeRef = useRef(opts.onCameraChange);
  useEffect(() => {
    onCameraChangeRef.current = opts.onCameraChange;
  }, [opts.onCameraChange]);
  const onReplyLineRef = useRef(opts.onReplyLine);
  useEffect(() => {
    onReplyLineRef.current = opts.onReplyLine;
  }, [opts.onReplyLine]);
  const onReplyPlaceRef = useRef(opts.onReplyPlace);
  useEffect(() => {
    onReplyPlaceRef.current = opts.onReplyPlace;
  }, [opts.onReplyPlace]);
  const [prefsFrameCap, setPrefsFrameCap] = useState<number | undefined>(undefined);
  const [prefsIdleRate, setPrefsIdleRate] = useState<number | undefined>(undefined);

  // Create the renderer + control-channel connection once per mount.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    // LT1: the page's code is in (from the page's origin to this mount); the load runs until the first frame on stage.
    loadTimer.span('page.code', 0, performance.now());
    loadTimer.begin('load.total', 0);

    let closed = false;
    let latestReady: Extract<AvatarTelemetry, { evt: 'ready' }> | null = null;
    const forward = (msg: AvatarTelemetry) => {
      if (closed) return;
      const ws = wsRef.current;
      if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
    };
    // LT1's sink: a step is taken only while the socket is open (the rest wait in the timer for the open).
    loadTimer.setSink((msg) => {
      const ws = wsRef.current;
      if (!ws || ws.readyState !== WebSocket.OPEN) return false;
      ws.send(JSON.stringify(msg));
      return true;
    });

    const stage = source === 'overlay'
      ? presenterFromUrl(window.location.search, window.screen as Screen & { availTop?: number }, opts.desktopFeed)
      : undefined;
    const desktop = stage?.kind === 'desktop';
    const renderer = new AvatarRenderer(canvas, {
      framing,
      helpers,
      loadSteps: loadTimer,
      // The overlay is the world (stage/): the page OBS loads is the OBS stage, `?stage=desktop` the desktop one. The Studio frames as before.
      ...(stage ? { stage } : {}),
      // Desktop mode: cap drawing pixel ratio at 1 (never > 1x on 4K/HiDPI).
      // In desktop mode Nakama asks for the low-power GPU on purpose: on a laptop with integrated and discrete graphics the
      // companion stays on the integrated GPU and leaves the discrete one free for games.
      ...(desktop ? { pixelRatioCap: 1, lowPower: true } : {}),
      callbacks: {
        onReady: (info) => {
          latestReady = { v: 1, evt: 'ready', model: info.model, clipsLoaded: info.expressions };
          forward(latestReady);
        },
        onLog: (level, msg, ctx) => forward({ v: 1, evt: 'log', level, msg, ctx }),
        onError: (detail) => forward({ v: 1, evt: 'error', detail }),
        onCameraChange: (s) => onCameraChangeRef.current?.(s),
        onLatency: (metric, ms) => forward({ v: 1, evt: 'latency', metric, ms }),
        onSayDone: (id) => forward({ v: 1, evt: 'sayDone', id }),
        onSayPhrase: (id, phrase) => forward({ v: 1, evt: 'sayPhrase', id, ...phrase }),
        // Only a page that asked (the desktop presenter) gets the callback. The wrapper reads the ref, so a
        // later render's handler is the one the mount-once renderer calls. OBS and Studio pass nothing.
        ...(opts.onReplyLine ? { onReplyLine: (text: string | null) => onReplyLineRef.current?.(text) } : {}),
        ...(opts.onReplyPlace ? { onReplyPlace: (crown: { x: number; y: number } | null) => onReplyPlaceRef.current?.(crown) } : {}),
      },
    });
    rendererRef.current = renderer;
    // An overlay is ready on construction: audio commands do not depend on a model loading.
    if (source === 'overlay') latestReady = { v: 1, evt: 'ready', model: 'companion' };
    if (capRef.current !== null) renderer.setFrameCap(capRef.current);
    if (idleRef.current !== undefined) renderer.setIdleFps(idleRef.current);
    if (renderPausedRef.current !== undefined) renderer.setRenderPaused?.(renderPausedRef.current);
    // The environment calls made before this renderer was built (the studio's strip, the overlay's saved setting).
    const env = envRef.current;
    if (env.shadow !== undefined) renderer.setStageShadow(env.shadow);
    if (env.facecam) renderer.setFacecamRect(env.facecam.rect, env.facecam.canvasPx);
    if (env.marked) renderer.setMarkedSources(env.marked);
    // The local applies made before this renderer was built, in order, each once.
    for (const cmd of heldRef.current.splice(0)) applyTo(renderer, cmd);
    const offReadout = renderer.onReadout((r) => hub.emit(r)); // the preview's showcase readout, to the page's hub
    const offReaction = renderer.onReaction((r) => reactionHub.emit(r));
    // R1: the preview (its bridge) and the OBS source (a watching studio, contract 4); the renderer builds a state only
    // while someone listens, so an unwatched OBS source builds none.
    const studioSide = kind === 'preview' || kind === 'overlay';
    const offEngineState = studioSide ? renderer.onEngineState((s) => engineHub.offer(s), () => engineHub.listening) : () => undefined;
    // L1: the same pages; the renderer reports into the page's hub before anyone subscribes (it replays: a studio that
    // starts watching late still sees the load, its "ready" chip).
    const offLoad = studioSide ? renderer.onLoadProgress((r) => loadHub.emit(r)) : () => undefined;

    const ro = new ResizeObserver(() => renderer.resize());
    // When the canvas lives inside a sized stage box, observe only that container so region-canvas style resizes
    // never fire spurious ResizeObserver callbacks back into renderer.resize().
    const parent = canvas.parentElement;
    if (parent && parent.clientWidth > 0 && parent.clientHeight > 0) ro.observe(parent);
    else {
      ro.observe(canvas);
      if (parent) ro.observe(parent);
    }

    // Control-channel lifecycle with auto-reconnect. Critically for the OBS overlay:
    // when the daemon goes away (Nakama closed → POST /api/shutdown → daemon exits),
    // the WS drops. The loaded model would otherwise keep idle-animating client-side
    // forever, so the OBS source must BLANK. We hide the render after a short grace
    // (so a transient daemon reload doesn't flicker the stream) and restore on
    // reconnect. The Studio (source:'studio') is an editing surface — never blank it.
    // Contracts 3 and 4: only the OBS source's page takes the studio's ops and its watch (the daemon sends them to no other).
    const studioHandlers = kind === 'overlay' ? {
      onStudioOp: (op: unknown) => { for (const cb of [...studioOps]) { try { cb(op); } catch { /* the page's */ } } },
      onStudioWatch: (on: boolean) => studioWatch.set(on),
    } : undefined;
    let reconnectTimer: ReturnType<typeof setTimeout> | undefined;
    let blankTimer: ReturnType<typeof setTimeout> | undefined;
    const BLANK_GRACE_MS = 1500;
    const RECONNECT_MS = 1500;

    const connect = (): void => {
      if (closed) return;
      loadTimer.begin('socket.open'); // LT1: the first connect only (a step is sent once per page load)
      // The socket's kind (contract 1). api/avatar.ts types the source as studio | overlay (the app's to widen): the
      // daemon reads it as the query string it is.
      const ws = new WebSocket(avatarWsUrl(kind as Parameters<typeof avatarWsUrl>[0]));
      wsRef.current = ws;
      ws.addEventListener('open', () => {
        if (closed || wsRef.current !== ws) return;
        loadTimer.end('socket.open');
        loadTimer.begin('scene.wait'); // ends on the first scene with props (the renderer's loadProps)
        loadTimer.flush();
        if (blankTimer) { clearTimeout(blankTimer); blankTimer = undefined; }
        renderer.setVisible(true); // restore after a reconnect
        setConnected(true);
        setStatus('Connected');
        // The hub gates each connection separately, including after a daemon restart.
        if (latestReady) forward(latestReady);
      });
      ws.addEventListener('message', (e) => deliverCommand(e.data, renderer, (cmd) => { if (typeof cmd.frameCap === 'number') setPrefsFrameCap(cmd.frameCap); if (typeof cmd.idleRate === 'number') setPrefsIdleRate(cmd.idleRate); prefsFeed.emit(cmd); }, studioHandlers));
      ws.addEventListener('close', () => {
        studioWatch.set(false); // the daemon sends studioWatch again on the next connect if a studio still watches
        if (closed) return;
        setConnected(false);
        setStatus('Disconnected');
        // Overlay only: blank the OBS source if the daemon doesn't come back quickly.
        if (source === 'overlay' && !blankTimer) {
          blankTimer = setTimeout(() => renderer.setVisible(false), BLANK_GRACE_MS);
        }
        reconnectTimer = setTimeout(connect, RECONNECT_MS); // keep trying so a restart recovers
      });
    };
    connect();

    return () => {
      closed = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (blankTimer) clearTimeout(blankTimer);
      ro.disconnect();
      offReadout();
      offReaction();
      offEngineState();
      offLoad();
      studioWatch.set(false);
      loadTimer.setSink(null);
      wsRef.current?.close();
      wsRef.current = null;
      renderer.dispose();
      rendererRef.current = null;
    };
    // framing/source/helpers are constant per page — intentionally mount-once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const fire = useCallback(async (cmd: AvatarCommand) => {
    await postAvatarCommand(cmd);
  }, []);

  // The local apply: the held calls live here until the mount effect builds the renderer and drains them.
  const heldRef = useRef<AvatarCommand[]>([]);
  const apply = useCallback(async (cmd: AvatarCommand) => {
    const r = rendererRef.current;
    if (r) applyTo(r, cmd); else heldRef.current.push(cmd);
  }, []);

  const applyFraming = useCallback(
    (f: { zoom: number; height: number; offsetX: number }, preserveOrbit?: boolean) => {
      rendererRef.current?.applyFraming(f, preserveOrbit);
    },
    [],
  );

  const getCamera = useCallback(() => rendererRef.current?.getCameraState(), []);

  const setLocoTest = useCallback((mode: 'off' | 'walk' | 'run' | 'figure8' | 'orbit' | 'turns' | 'head_cam' | 'backward', speed = 0) => {
    rendererRef.current?.setLocoTest(mode, speed);
  }, []);

  const setPropPhysics = useCallback((on: boolean) => {
    rendererRef.current?.setPropPhysics(on);
  }, []);

  const setBroadcastAudio = useCallback((on: boolean) => {
    rendererRef.current?.setBroadcastAudio(on);
  }, []);

  const previewSay = useCallback(
    (text: string, opts?: { provider?: string; voice?: string; rate?: number; pitch?: number; volume?: number; fx?: string }) => {
      return rendererRef.current?.previewSay(text, opts) ?? Promise.reject(new Error('Voice preview unavailable'));
    },
    [],
  );

  // The desktop window's hooks (the app's stageHooksOf): the click-through hit test and the rest signal.
  const hitTest = useCallback((x: number, y: number) => rendererRef.current?.hitTest(x, y) ?? false, []);
  const setDormant = useCallback((dormant: boolean) => rendererRef.current?.setDormant(dormant), []);
  const renderPausedRef = useRef<boolean | undefined>(undefined);
  const setRenderPaused = useCallback((paused: boolean) => {
    renderPausedRef.current = paused;
    rendererRef.current?.setRenderPaused?.(paused);
  }, []);
  // The talk box: a click on the companion pokes it, and the page reads where its
  // head is (page pixels, and whether the body is on stage). Before a renderer exists: nothing, and null.
  const poke = useCallback(() => rendererRef.current?.poke(), []);
  const talkAnchor = useCallback(() => rendererRef.current?.talkAnchor() ?? null, []);
  const frameRate = useCallback((): FrameRate | null => {
    const r = rendererRef.current;
    if (!r) return null;
    const { fps, lowFps } = r.renderReadout();
    return { fps, lowFps };
  }, []);
  // The frame cap (C1): a cap set before the renderer exists is kept and applied when it does.
  const capRef = useRef<number | null>(null);
  const setFrameCap = useCallback((fps: number) => {
    const r = rendererRef.current;
    if (!r) { capRef.current = fps; return true; }
    return r.setFrameCap(fps);
  }, []);
  // The idle rate (C8): one set before the renderer exists is kept and applied when it does (undefined: never set).
  const idleRef = useRef<number | null | undefined>(undefined);
  const setIdleFps = useCallback((fps: number | null) => {
    idleRef.current = fps;
    return rendererRef.current?.setIdleFps(fps) ?? true;
  }, []);

  // The environment calls (the shadow and face-cam cards): straight through to the renderer, and the last of each kept
  // here so a call before the renderer exists (or before a remount builds a new one) is applied when it is built.
  const envRef = useRef<{ shadow?: boolean; facecam?: { rect: FacecamRect | null; canvasPx: CanvasPx }; marked?: StageMarkedSources }>({});
  const setStageShadow = useCallback((on: boolean) => {
    envRef.current.shadow = on;
    rendererRef.current?.setStageShadow(on);
  }, []);
  const setFacecamRect = useCallback((rect: FacecamRect | null, canvasPx: CanvasPx) => {
    envRef.current.facecam = { rect: rect ? { ...rect } : null, canvasPx: { ...canvasPx } };
    rendererRef.current?.setFacecamRect(rect, canvasPx);
  }, []);

  const setMarkedSources = useCallback((marked: StageMarkedSources) => {
    envRef.current.marked = marked;
    rendererRef.current?.setMarkedSources(marked);
  }, []);

  const onStudioOp = useCallback((cb: (op: unknown) => void) => { studioOps.add(cb); return () => { studioOps.delete(cb); }; }, [studioOps]);
  const onCompanionPrefs = useCallback((cb: (cmd: CompanionPrefsCommand) => void) => prefsFeed.on(cb), [prefsFeed]);

  // One dragon source: a world op swaps this page's stage world live. The last call wins (a world list fetch can resolve
  // out of order); a world the library does not have, or a failed fetch, changes nothing.
  const worldSeq = useRef(0);
  const setWorld = useCallback(async (world: string | null) => {
    const seq = ++worldSeq.current;
    if (world === null) { rendererRef.current?.clearStageWorld(); return; }
    const cmd = await stageWorldCommand(world).catch(() => null);
    if (cmd && seq === worldSeq.current) rendererRef.current?.handleCommand(cmd);
  }, []);
  const studioSide = kind === 'preview' || kind === 'overlay';

  return { status, connected, fire, apply, applyFraming, getCamera, setLocoTest, setPropPhysics, setBroadcastAudio, previewSay, hitTest, setDormant, setRenderPaused, poke, talkAnchor, frameRate, setFrameCap, prefsFrameCap, setIdleFps, prefsIdleRate, onCompanionPrefs, setStageShadow, setFacecamRect, setMarkedSources, onStudioOp, ...(studioSide ? { setWorld } : {}), ...preview, ...(preview.onReadout ? { onReaction } : {}) };
}
