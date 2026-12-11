import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { useAvatarStage, type AvatarStageOpts } from '../avatar/useAvatarStage.ts';
import type { DesktopFeed } from '../avatar/stage/presenters/desktopPresenter.ts';
import { getPersona, listPersonas } from '../api/personas.ts';
import { getOnboarding } from '../api/onboarding.ts';
import { getSpecies } from '../api/species.ts';
import { applyScene, desktopScene, type Scene } from './overlayScene.ts';
import { isTauri } from '../lib/daemon.ts';
import { companionPersona } from '../lib/overlayLink.ts';
import { LiveDesktopFeed } from '../presenter/desktopFeed.ts';
import { ClickThroughGate, type Cursor } from '../presenter/clickThrough.ts';
import { stageHooksOf, type DesktopStageHooks } from '../presenter/stageHooks.ts';
import { withDesktopStage } from '../presenter/stageParam.ts';
import { walkIn } from '../presenter/walkIn.ts';
import { useOverlayFrameCap, type FrameCapStage } from './overlayFrameCap.ts';
import { PresenterPress } from './presenterPress.ts';
import { ReplyPanelHost } from './replyPanel/ReplyPanelHost.tsx';
import { FpsCounter } from '../components/FpsCounter.tsx';
import { replyPanelHit, tellOnPanel, type ReplyPanelRect } from '../presenter/replyPanel.ts';
import { QuickMenu } from './quickMenu/QuickMenu.tsx';
import { openQuickMenu } from './quickMenu/menuModel.ts';
import { MENU_BOX } from './quickMenu/place.ts';
import { rightClickOnCompanion } from './quickMenu/rightClick.ts';

/** Per-frame position for the quick menu. This page is the presenter overlay, which already carries those positions. */
function QuickMenuPlace({ x, y, children }: { x: number; y: number; children: ReactNode }) {
  return (
    <div className="fixed z-30" style={{ left: x, top: y, width: MENU_BOX.width }}>
      {children}
    </div>
  );
}

/** Show FPS counter's box beside the companion. It takes no clicks and is never one of the click-through hit rects. */
function FpsCounterPlace({ x, y, children }: { x: number; y: number; children: ReactNode }) {
  return (
    <div className="fixed z-20 pointer-events-none" style={{ left: x, top: y }}>
      {children}
    </div>
  );
}

/** The shell's events and commands (src-tauri/src/presenter.rs). */
const FEED_EVENT = 'desktop-feed';
const REST_EVENT = 'presenter-rest';
const CURSOR_EVENT = 'presenter-cursor';
/** The system hand (no custom image): shown while the click-through gate says a click reaches the companion. */
export const HAND_CURSOR = 'pointer';

/**
 * The desktop presenter window's page (`/presenter/desktop?stage=desktop`): a transparent,
 * chrome-less render of the companion over one monitor's work area. The engine lays it out with
 * its desktop presenter (chosen by `?stage=desktop`); the shell's live window feed is offered to it
 * as `desktopFeed`; clicks pass through except on the companion once the engine answers the hit
 * test; a fullscreen app puts it to rest (the shell hides the window and the engine is told).
 */
export function DesktopPresenterRoute() {
  const location = useLocation();
  const search = withDesktopStage(location.search);
  if (search !== null) return <Navigate to={{ pathname: location.pathname, search }} replace />;
  return <DesktopPresenter />;
}

/**
 * Follows the companion in use. The window places its scene once, and the companion in it
 * is the one the daemon named then, so a Load in the Companion Studio (or a choice in Settings) left the old companion
 * on the desktop. Every choice publishes the companion prefs to every renderer; on each, the daemon's choice is read and,
 * when it is not the companion already placed, the scene is placed again (the renderer replaces its props). The first
 * answer is the companion the scene was placed with. Before the scene is placed nothing is redone: the first placing
 * reads the choice itself. The newest answer wins. Returns the stop.
 */
export function followChosenCompanion(o: {
  prefs: (heard: () => void) => () => void;
  chosen: () => Promise<string | null>;
  placedScene: () => boolean;
  place: () => unknown;
}): () => void {
  let placed: string | null | undefined;
  let asked = 0;
  let live = true;
  const look = (): void => {
    const ask = ++asked;
    void o.chosen().then((id) => {
      if (!live || ask !== asked || id === null || id === placed) return;
      const first = placed === undefined;
      placed = id;
      if (!first && o.placedScene()) void o.place();
    }, () => undefined);
  };
  look();
  const off = o.prefs(look);
  return () => {
    live = false;
    off();
  };
}

export function DesktopPresenter() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [personaId, setPersonaId] = useState<string | undefined>(undefined);
  const [scene, setScene] = useState<Scene | undefined>(undefined);
  const appliedScene = useRef(false);
  // The walk-in (presenter/walkIn.ts): the canvas is hidden until the daemon says no walk-in is owed, or the body
  // has walked to the edge unseen. Asked once, as the page opens.
  const [owed] = useState(() => getOnboarding().then((s) => s.arrival != null, () => false));
  const [shown, setShown] = useState(false);
  const [personaRead, setPersonaRead] = useState(false);
  const [placed, setPlaced] = useState(false);
  const walking = useRef(false);
  const feed = useMemo(() => new LiveDesktopFeed({ widthPx: window.innerWidth, heightPx: window.innerHeight }), []);

  useEffect(() => {
    const html = document.documentElement.style.background;
    const body = document.body.style.background;
    document.documentElement.style.background = 'transparent';
    document.body.style.background = 'transparent';
    return () => {
      document.documentElement.style.background = html;
      document.body.style.background = body;
    };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    // The companion: the props of its scene (a standalone companion species).
    listPersonas(controller.signal)
      .then(async (personas) => {
        const id = companionPersona(personas);
        if (!id) return;
        const persona = await getPersona(id);
        setPersonaId(id);
        setScene(desktopScene(persona.avatar?.scene));
        setPersonaRead(true);
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, []);

  // The live feed rides along for the engine (its ask: useAvatarStage builds the desktop presenter
  // from `opts.desktopFeed` instead of its screen stub). Until then the stub reads window.screen.
  const opts: AvatarStageOpts & { desktopFeed: DesktopFeed } = {
    canvasRef,
    personaId,
    source: 'overlay',
    framing: 'full',
    helpers: false,
    desktopFeed: feed,
    onReplyLine: (text) => replySink.current(text),
    onReplyPlace: (crown) => placeSink.current(crown),
  };
  const stage = useAvatarStage(opts);
  const hooks = stageHooksOf(stage);
  const hooksRef = useRef<DesktopStageHooks | null>(null);
  hooksRef.current = hooks;
  const gateRef = useRef<ClickThroughGate | null>(null);
  const engineReady = hooks !== null;
  const stageRef = useRef(stage);
  stageRef.current = stage;
  const shownRef = useRef(false);
  shownRef.current = shown;
  // The reply panel: the renderer delivers a line here, and the host publishes the boxes that take clicks (every film).
  const replySink = useRef<(text: string | null) => void>(() => {});
  const placeSink = useRef<(crown: { x: number; y: number } | null) => void>(() => {});
  const panelRects = useRef<ReplyPanelRect[]>([]);

  // Place the companion once the stage is connected (a standalone companion needs only the channel). Through `apply`, its
  // own renderer: the presenter window holds no panel proof, so a daemon post is refused.
  useEffect(() => {
    if (!stage.connected || !scene || appliedScene.current) return;
    appliedScene.current = true;
    void applyScene(scene, stage.apply, true).finally(() => setPlaced(true));
  }, [stage.connected, stage.apply, scene]);

  // Not owed (arrivedAt is set, or the daemon is unreadable): the companion is shown at once, every launch.
  useEffect(() => {
    let gone = false;
    void owed.then((o) => !o && !gone && setShown(true));
    return () => {
      gone = true;
    };
  }, [owed]);

  // Owed: once the companion is on the stage (its scene placed, or its model ready when it has no scene), it walks in.
  const ready = engineReady && personaRead && (scene ? placed : stage.status === 'Ready');
  useEffect(() => {
    if (!ready || walking.current) return;
    walking.current = true;
    const stop = { stopped: false };
    void walkIn({
      owed: () => owed,
      fire: stage.apply,
      hitTest: (x, y) => hooksRef.current?.hitTest(x, y) ?? false,
      size: () => ({ width: window.innerWidth, height: window.innerHeight }),
      show: () => setShown(true),
      sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    }, stop);
    return () => {
      stop.stopped = true;
      walking.current = false;
    };
  }, [ready, owed, stage.apply]);

  // The window feed and the rest signal from the shell, combined with page visibility (lock screen / virtual desktop).
  const shellRestingRef = useRef(false);
  useEffect(() => {
    const syncDormant = () => {
      const dormant = shellRestingRef.current || Boolean(document.hidden);
      hooksRef.current?.setDormant(dormant);
      gateRef.current?.rest(dormant);
    };
    const onVisibility = () => syncDormant();
    document.addEventListener?.('visibilitychange', onVisibility);
    if (!isTauri()) {
      syncDormant();
      return () => document.removeEventListener?.('visibilitychange', onVisibility);
    }
    const rest = (resting: boolean) => {
      shellRestingRef.current = resting;
      syncDormant();
    };
    void invoke<[unknown, boolean]>('presenter_snapshot')
      .then(([snapshot, resting]) => {
        if (snapshot) feed.update(snapshot);
        rest(resting);
      })
      .catch(() => undefined);
    const unlisten = [listen(FEED_EVENT, (e) => void feed.update(e.payload)), listen<boolean>(REST_EVENT, (e) => rest(e.payload === true))];
    return () => {
      document.removeEventListener?.('visibilitychange', onVisibility);
      unlisten.forEach((u) => void u.then((stop) => stop()).catch(() => undefined));
    };
  }, [feed]);

  // Click-through except on the companion and the reply panel: only once the engine can say where the companion is.
  // The shell reports the cursor only when it moves; a still cursor costs no IPC. A click on the panel is not a poke.
  useEffect(() => {
    if (!engineReady || !isTauri()) return;
    const gate = new ClickThroughGate({
      cursor: () => invoke<Cursor>('presenter_cursor'),
      onCursor: (moved) => {
        const unlisten = listen<Cursor>(CURSOR_EVENT, (e) => moved(e.payload ?? null));
        return () => void unlisten.then((stop) => stop()).catch(() => undefined);
      },
      hitTest: (x, y) => replyPanelHit(panelRects.current, x, y) || (hooksRef.current?.hitTest(x, y) ?? false),
      setThrough: (through) => invoke('presenter_click_through', { through }),
      // The system hand while a click reaches the companion, on the canvas only, so the reply panel and the menu keep
      // their own cursors. Off it the window is click-through and the OS shows the arrow of whatever is under it.
      hand: (on) => {
        if (canvasRef.current) canvasRef.current.style.cursor = on ? HAND_CURSOR : '';
      },
    });
    gateRef.current = gate;
    gate.start();
    return () => {
      gate.stop();
      gateRef.current = null;
    };
  }, [engineReady]);

  // A click on the companion: its poke, and the talk box above its head (presenterPress.ts). Only the shell's own
  // presenter commands: this window holds no panel proof (the security ruling).
  useEffect(() => {
    if (!engineReady || !isTauri()) return;
    const press = new PresenterPress({
      hitTest: (x, y) => hooksRef.current?.hitTest(x, y) ?? false,
      shown: () => shownRef.current,
      poke: () => stageRef.current.poke(),
      anchor: () => stageRef.current.talkAnchor(),
      talk: (x, y) => invoke<boolean>('presenter_talk', { x, y }),
      follow: (x, y) => invoke('presenter_talk_anchor', { x, y }),
      every: (ms, fn) => {
        const id = setInterval(fn, ms);
        return () => clearInterval(id);
      },
      now: () => Date.now(),
    });
    const down = (e: PointerEvent) => {
      if (e.isPrimary && e.button === 0) press.down(e.clientX, e.clientY);
    };
    const up = (e: PointerEvent) => {
      if (e.isPrimary && e.button === 0) void press.up(e.clientX, e.clientY);
    };
    const cancel = () => press.cancel();
    window.addEventListener('pointerdown', down);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', cancel);
    return () => {
      window.removeEventListener('pointerdown', down);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', cancel);
      press.stop();
    };
  }, [engineReady]);

  // A right click on the companion: the poke at once, and the quick menu beside it. The left click above is unchanged.
  // Off the body this listener does nothing. The menu's own shell command is the typed send; this page holds no token.
  useEffect(() => {
    if (!engineReady || !isTauri()) return;
    const onContext = (event: MouseEvent) => {
      rightClickOnCompanion(event, {
        shown: () => shownRef.current,
        hitTest: (x, y) => hooksRef.current?.hitTest(x, y) ?? false,
        poke: () => stageRef.current.poke(),
        open: (x, y) => openQuickMenu(x, y),
      });
    };
    window.addEventListener('contextmenu', onContext);
    return () => window.removeEventListener('contextmenu', onContext);
  }, [engineReady]);

  // Pause GPU draws while the canvas is invisible (before first reveal or during walk-in); simulation still runs.
  useEffect(() => {
    stageRef.current.setRenderPaused?.(!shown);
  }, [shown]);

  // The frame cap from companion prefs (or the page's `fps=`), like every renderer.
  // Default desktop idle rate to 15 fps immediately before the daemon's first companionPrefs packet arrives.
  const desktopCapStage: FrameCapStage = {
    ...(stage as FrameCapStage),
    prefsIdleRate: stage.prefsIdleRate ?? 15,
  };
  useOverlayFrameCap(desktopCapStage, new URLSearchParams(window.location.search));

  // The companion in use, followed: a Load in the Companion Studio places the scene again with the new companion.
  const sceneRef = useRef(scene);
  sceneRef.current = scene;
  useEffect(() => followChosenCompanion({
    prefs: stage.onCompanionPrefs,
    chosen: async () => (await getSpecies()).chosen,
    placedScene: () => appliedScene.current,
    place: () => (sceneRef.current ? applyScene(sceneRef.current, stageRef.current.apply, true) : undefined),
  }), [stage.onCompanionPrefs]);

  // The engine's desktop presenter lays the whole work area out (the ground is the taskbar's top).
  // The box is the stage; the canvas fills it, or is only the region of it round the companion while it idles.
  return (
    <div className="fixed inset-0">
      <canvas ref={canvasRef} className={shown ? 'absolute inset-0 w-full h-full' : 'absolute inset-0 w-full h-full invisible'} style={{ background: 'transparent' }} />
      <ReplyPanelHost
        bind={(deliver) => { replySink.current = deliver; }}
        onPlace={(deliver) => { placeSink.current = deliver; }}
        prefs={stage.onCompanionPrefs}
        anchor={() => {
          const crown = stageRef.current.talkAnchor();
          return crown ? { x: crown.x, y: crown.y } : null;
        }}
        onRect={(rects) => { panelRects.current = rects; }}
      />
      <FpsCounter prefs={stage.onCompanionPrefs} read={() => stageRef.current.frameRate()} anchor={() => stageRef.current.talkAnchor()} place={FpsCounterPlace} />
      <QuickMenu
        place={QuickMenuPlace}
        onOpenChange={(open) => gateRef.current?.hold(open)}
        onUndelivered={(line) => tellOnPanel(replySink.current, line)}
      />
    </div>
  );
}
