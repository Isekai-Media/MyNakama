import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useAvatarStage } from '../avatar/useAvatarStage.ts';
import { getPersona } from '../api/personas.ts';
import { getAvatarWorlds } from '../api/avatar.ts';
import { applyScene, type Scene } from './overlayScene.ts';
import { stageWorldFor } from '../lib/overlayLink.ts';
import { useOverlayPreview, type PreviewStage } from './overlayPreview.ts';
import { isPreview } from '../lib/companionStudio.ts';
import { useOverlayFrameCap, type FrameCapStage } from './overlayFrameCap.ts';
import { PRESENCE_CANVAS_CLASS, useOverlayPresence } from './overlayPresence.ts';
import { pageCanvas, useOverlayEnvironment } from './overlayEnvironment.ts';
import { useStudioOps, type StudioOpStage } from './overlayStudio.ts';
import { FpsCounter } from '../components/FpsCounter.tsx';

/** Show FPS counter's box beside the companion, in the OBS view. */
function FpsCounterPlace({ x, y, children }: { x: number; y: number; children: ReactNode }) {
  return (
    <div className="fixed pointer-events-none" style={{ left: x, top: y }}>
      {children}
    </div>
  );
}

/**
 * The OBS Browser Source overlay — a transparent, full-canvas, chrome-less
 * render of the persona's avatar. Add it in OBS as a Browser Source pointing at
 *   http://127.0.0.1:1421/overlay/avatar?persona=<id>   (dev)
 * It connects to the same /avatar control channel as the Studio, so the daemon
 * brain (and Studio test controls) drive both identically. The whole page is
 * transparent so OBS composites the avatar over your game capture.
 */
export function AvatarOverlay() {
  const [params] = useSearchParams();
  const personaId = params.get('persona') ?? '';
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [framing, setFraming] = useState<{ zoom: number; height: number; offsetX: number } | undefined>(undefined);
  const [scene, setScene] = useState<Scene | undefined>(undefined);
  const [fourthWall, setFourthWall] = useState(true);
  const appliedScene = useRef(false);
  // Settings → Streamer → Stage: the link may name the stage world (`?world=obs_stage_wood`).
  const worldParam = params.get('world');
  const [worldOverride, setWorldOverride] = useState<string | null>(null);
  const [worldResolved, setWorldResolved] = useState(false);

  // Make the whole document transparent for OBS, restore on unmount.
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
    if (!personaId) return;
    getPersona(personaId)
      .then((p) => {
        if (p.avatar?.framing) setFraming(p.avatar.framing);
        if (p.avatar?.scene) setScene(p.avatar.scene);
        setFourthWall(p.avatar?.fourthWall?.enabled ?? true);
      })
      .catch(() => undefined);
  }, [personaId]);

  const stage = useAvatarStage({
    canvasRef,
    personaId: personaId || undefined,
    source: 'overlay',
    framing: 'full',
    helpers: false,
    overlayFraming: framing,
  });
  // `apply`, never `fire`: this page runs outside Nakama's window (OBS, the studio's preview iframe) and holds no panel
  // proof, so its own scene goes to its own renderer, never through the daemon.
  const { status, connected, apply } = stage;

  const chosen: Scene | undefined = worldOverride ? { atmosphere: '', props: [], ...scene, world: worldOverride } : scene;
  // Standalone props need the control channel, but no humanoid model.
  useEffect(() => {
    if (!connected || (worldParam && !worldResolved) || !chosen || appliedScene.current) return;
    appliedScene.current = true;
    void applyScene(chosen, apply, true);
  }, [connected, scene, apply, worldParam, worldOverride, worldResolved]);

  useEffect(() => {
    if (!worldParam) return;
    getAvatarWorlds()
      .then(({ worlds }) => {
        const pick = stageWorldFor(worldParam, worlds);
        setWorldOverride(pick.apply);
      })
      .catch(() => undefined)
      .finally(() => setWorldResolved(true));
  }, [worldParam]);

  // Apply the persona's fourth-wall setting once the avatar is ready.
  useEffect(() => {
    if (status === 'Ready') void apply({ cmd: 'fourthWall', on: fourthWall });
  }, [status, fourthWall, apply]);

  // The Companion Studio's OBS preview (`?preview=1`): muted, and listening to the studio (last, so the hooks above
  // keep their order).
  useOverlayPreview(stage as PreviewStage, isPreview(params));
  // The frame cap (`?fps=30|60|120|uncapped`, then companion prefs, then 60) goes to the renderer (last, after the preview's hook).
  useOverlayFrameCap(stage as FrameCapStage, params);
  // The daemon gone (Nakama quit): fade to nothing and rest the renderer; back when it returns (last, after the cap).
  useOverlayPresence(stage, canvasRef);
  // One dragon source: the world the studio swapped onto this OBS page (null until it does; then it wins over the link's).
  const [liveWorld, setLiveWorld] = useState<string | null>(null);
  // The studio's environment for the world on stage (the stage shadow, the face-cam frame), once the stage is ready (last,
  // after presence): the link's world, or the one the studio swapped in live.
  useOverlayEnvironment(stage, liveWorld ?? worldParam, connected, pageCanvas());
  // The studio drives this OBS dragon (one dragon source; ops arrive on the OBS source only): each op through the
  // preview's one mapping, a world swapped live on this renderer (last, after the environment).
  useStudioOps(stage as StudioOpStage, (world) => {
    setLiveWorld(world);
    void stage.setWorld?.(world);
  });

  return (
    <>
      {/* The box is the stage; the canvas fills it, or is only the region of it round the companion while it idles. */}
      <div className="fixed inset-0">
        <canvas ref={canvasRef} className={`absolute inset-0 w-full h-full ${PRESENCE_CANVAS_CLASS}`} style={{ background: 'transparent' }} />
      </div>
      <FpsCounter prefs={stage.onCompanionPrefs} read={stage.frameRate} anchor={stage.talkAnchor} place={FpsCounterPlace} />
      {!personaId && (
        <div className="fixed top-2 left-2 text-xs text-white/70 font-mono bg-black/40 px-2 py-1 rounded">
          add ?persona=&lt;id&gt; to the URL — {status}
        </div>
      )}
    </>
  );
}
