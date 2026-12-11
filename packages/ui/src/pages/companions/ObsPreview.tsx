import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { fitScale } from '../../lib/companionStudio.ts';
import type { Pixels } from '../../lib/streamerSetup.ts';
import type { PreviewBridge } from './usePreviewBridge.ts';
import { useFrameView, type FrameView } from './useFrameView.ts';
import { measuredRoom } from './previewView.ts';
import { FrameZoomBar } from './FrameZoomBar.tsx';

const CAMERA_HINT = 'Drag to orbit (Shift: fine) · right-drag to pan · wheel to move the camera in and out';

/** The transparency checker behind the frame (what OBS composites over), from the theme's own panels. */
const CHECKER: CSSProperties = {
  backgroundColor: 'var(--c-panel)',
  backgroundImage:
    'linear-gradient(45deg, var(--c-panel-2) 25%, transparent 25%), linear-gradient(-45deg, var(--c-panel-2) 25%, transparent 25%), linear-gradient(45deg, transparent 75%, var(--c-panel-2) 75%), linear-gradient(-45deg, transparent 75%, var(--c-panel-2) 75%)',
  backgroundSize: '22px 22px',
  backgroundPosition: '0 0, 0 11px, 11px -11px, -11px 0',
};

/** The canvas's cursor: a grab hand while the camera can move, the drag's own while one is under way. */
function cameraCursor(on: boolean, drag: FrameView['drag']): CSSProperties['cursor'] {
  if (!on) return 'default';
  return drag === 'orbit' ? 'grabbing' : drag === 'pan' ? 'move' : 'grab';
}

/**
 * The OBS preview: the overlay link itself, rendered at the stage's own pixels and scaled to fit. The page inside
 * sees exactly the viewport OBS gives it, so its bounds are the stage's bounds; the preview has none of its own.
 *
 * Two zooms (2026-10-28; previewView.ts): the frame zoom scales the whole canvas inside the frame (the bar's
 * buttons, plus and minus, the wheel outside the canvas; the frame scrolls once the canvas is larger), and the camera
 * (left-drag orbits, Shift for a fine orbit, right-drag pans, the wheel inside the canvas dollies) moves the preview's
 * own camera through the bridge, when the preview says it can. A dashed edge on the frame or an accent ring on the
 * canvas says which one the wheel will drive. Session only: nothing is saved, nothing reaches the OBS source.
 * `attempt` reloads the page in the frame (the loading overlay's Retry on a preview stage). `overlay` draws over the canvas
 * at its scale (the face-cam frame), above the camera layer.
 */
export function ObsPreview({ src, stage, bridge, waiting, attempt = 0, overlay }: {
  src: string | null;
  stage: Pixels;
  bridge: PreviewBridge;
  waiting: string;
  attempt?: number;
  overlay?: (scale: number) => ReactNode;
}) {
  const box = useRef<HTMLDivElement | null>(null);
  const [room, setRoom] = useState<Pixels>({ width: 0, height: 0 });
  const cameraOn = bridge.can.camera;
  const fit = fitScale(room, stage);
  const view = useFrameView(fit, cameraOn, bridge.camera);

  useEffect(() => {
    const el = box.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(([entry]) => {
      if (entry) setRoom((last) => measuredRoom(last, { width: entry.contentRect.width, height: entry.contentRect.height }));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const shown = src && fit > 0;
  return (
    <div ref={box} className="relative w-full h-full min-h-0">
      <div
        ref={view.frame}
        onPointerMove={view.onFramePointerMove}
        onPointerLeave={view.onFramePointerLeave}
        className={`absolute inset-0 flex overflow-auto ${view.zone === 'frame' ? 'outline-1 outline-dashed -outline-offset-2 outline-accent' : ''}`}
      >
        {shown ? (
          <div
            className={`relative m-auto shrink-0 overflow-hidden shadow-xl ${view.zone === 'camera' ? 'ring-2 ring-accent' : 'ring-1 ring-line'}`}
            style={{ ...CHECKER, width: stage.width * view.scale, height: stage.height * view.scale }}
          >
            <iframe
              key={`${src}#${attempt}`}
              ref={bridge.frame}
              src={src}
              title="OBS preview"
              onLoad={bridge.onLoad}
              className="absolute top-0 left-0 border-0 pointer-events-none"
              style={{ width: stage.width, height: stage.height, transform: `scale(${view.scale})`, transformOrigin: '0 0', background: 'transparent' }}
            />
            <div
              ref={view.layer}
              {...view.layerHandlers}
              className="absolute inset-0 touch-none"
              style={{ cursor: cameraCursor(cameraOn, view.drag) }}
              title={cameraOn ? CAMERA_HINT : undefined}
            />
            {overlay?.(view.scale)}
            <span className="absolute top-1.5 left-2 text-[10px] font-mono text-ink bg-canvas/70 px-1.5 py-0.5 rounded pointer-events-none">
              OBS preview · {stage.width} × {stage.height} · transparent
            </span>
          </div>
        ) : (
          <p className="m-auto text-xs text-ink-muted">{waiting}</p>
        )}
      </div>
      {shown && <FrameZoomBar view={view} cameraOn={cameraOn} onResetCamera={bridge.resetCamera} />}
    </div>
  );
}
