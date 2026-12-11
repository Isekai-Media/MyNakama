import { zoomPercent } from './previewView.ts';
import type { FrameView } from './useFrameView.ts';

const BUTTON = 'px-2 py-0.5 rounded text-xs hover:bg-surface-raised disabled:opacity-40 disabled:hover:bg-transparent';

/** The frame's zoom and the camera's reset, in one place: the frame's bottom-left corner. */
export function FrameZoomBar({ view, cameraOn, onResetCamera }: { view: FrameView; cameraOn: boolean; onResetCamera: () => void }) {
  return (
    <div className="absolute bottom-2 left-2 z-10 flex items-center gap-0.5 rounded-lg bg-surface/90 border border-line px-1 py-0.5 shadow">
      <button type="button" className={BUTTON} onClick={view.zoomOut} title="Zoom the frame out (−, or the wheel outside the canvas)" aria-label="Zoom the frame out">−</button>
      <button type="button" className={`${BUTTON} font-mono w-12`} onClick={view.fit} title="Fit the canvas to the frame (0)" aria-label="Fit the canvas to the frame">
        {zoomPercent(view.zoom)}
      </button>
      <button type="button" className={BUTTON} onClick={view.zoomIn} title="Zoom the frame in (+, or the wheel outside the canvas)" aria-label="Zoom the frame in">+</button>
      <button type="button" className={BUTTON} onClick={view.fit} title="Fit the canvas to the frame (0)">Fit</button>
      <span className="w-px h-4 bg-line mx-1" />
      <button
        type="button"
        className={BUTTON}
        disabled={!cameraOn}
        onClick={onResetCamera}
        title={cameraOn ? "Back to the overlay's own frame (what OBS shows)" : 'This preview cannot move its camera yet'}
      >
        Reset view
      </button>
    </div>
  );
}
