import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import type { CanvasSizePx, FacecamRectPx } from '../../lib/streamerSetup.ts';
import { dragFrame, type FrameCorner, type FrameDrag } from './facecamFrame.ts';

const CORNERS: readonly FrameCorner[] = ['nw', 'ne', 'sw', 'se'];
const CORNER_CURSOR: Record<FrameCorner, string> = { nw: 'nwse-resize', se: 'nwse-resize', ne: 'nesw-resize', sw: 'nesw-resize' };
/** A handle's half size, CSS pixels (it sits centred on its corner). */
const HANDLE_HALF_PX = 6;
/** Arrow keys move the selected frame this far (canvas pixels); with Shift, the far step. */
const KEY_STEP_PX = 1;
const KEY_FAR_STEP_PX = 10;
const ARROWS: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

interface Drag { mode: FrameDrag; x: number; y: number; start: FacecamRectPx; last: FacecamRectPx }

/**
 * The face-cam frame drawn over the studio's preview: the streamer's rectangle on the OBS canvas,
 * at the preview's scale. Click it to select it, drag it to move it, drag a corner handle to resize it (arrow keys nudge
 * it while selected). Every step goes to `onChange` (the preview follows live); the drop goes to `onCommit` (saved).
 * Only the frame takes the pointer: the rest of the canvas stays the camera's.
 */
export function FacecamFrame({ rect, canvas, scale, onChange, onCommit }: {
  rect: FacecamRectPx;
  canvas: CanvasSizePx;
  scale: number;
  onChange: (rect: FacecamRectPx) => void;
  onCommit: (rect: FacecamRectPx) => void;
}) {
  const [selected, setSelected] = useState(false);
  const drag = useRef<Drag | null>(null);
  const box = useRef<HTMLDivElement | null>(null);

  // A press anywhere outside the frame lets go of it.
  useEffect(() => {
    if (!selected || typeof document === 'undefined') return;
    const away = (e: Event): void => {
      if (!box.current?.contains(e.target as Node)) setSelected(false);
    };
    document.addEventListener('pointerdown', away);
    return () => document.removeEventListener('pointerdown', away);
  }, [selected]);

  const begin = (mode: FrameDrag) => (e: PointerEvent<HTMLElement>): void => {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.currentTarget.setPointerCapture?.(e.pointerId);
    setSelected(true);
    drag.current = { mode, x: e.clientX, y: e.clientY, start: rect, last: rect };
  };
  const move = (e: PointerEvent<HTMLElement>): void => {
    const d = drag.current;
    if (!d || !(scale > 0)) return;
    d.last = dragFrame(d.start, d.mode, (e.clientX - d.x) / scale, (e.clientY - d.y) / scale, canvas);
    onChange(d.last);
  };
  const end = (): void => {
    const d = drag.current;
    drag.current = null;
    if (d && d.last !== d.start) onCommit(d.last);
  };
  const nudge = (e: KeyboardEvent<HTMLDivElement>): void => {
    const dir = ARROWS[e.key];
    if (!dir) return;
    e.preventDefault();
    const step = e.shiftKey ? KEY_FAR_STEP_PX : KEY_STEP_PX;
    const next = dragFrame(rect, { kind: 'move' }, dir[0] * step, dir[1] * step, canvas);
    onChange(next);
    onCommit(next);
  };
  const pointer = { onPointerMove: move, onPointerUp: end, onPointerCancel: end };

  return (
    <div className="absolute inset-0 pointer-events-none" data-facecam-frame>
      <div
        ref={box}
        role="group"
        aria-label={`Face-cam frame, ${rect.w} by ${rect.h} at ${rect.x}, ${rect.y}`}
        tabIndex={0}
        onPointerDown={begin({ kind: 'move' })}
        onKeyDown={nudge}
        onFocus={() => setSelected(true)}
        {...pointer}
        className={[
          'absolute pointer-events-auto cursor-move touch-none bg-accent/10 border-2 focus-visible:outline-none',
          selected ? 'border-solid border-accent' : 'border-dashed border-accent/80',
        ].join(' ')}
        style={{ left: rect.x * scale, top: rect.y * scale, width: rect.w * scale, height: rect.h * scale }}
      >
        <span className="absolute top-1 left-1.5 text-[10px] font-mono text-ink bg-canvas/70 px-1 rounded pointer-events-none whitespace-nowrap">
          Face cam · {rect.w} × {rect.h}
        </span>
        {selected &&
          CORNERS.map((c) => (
            <div
              key={c}
              data-corner={c}
              onPointerDown={begin({ kind: 'resize', corner: c })}
              {...pointer}
              className="absolute w-3 h-3 rounded-sm bg-ink border border-accent pointer-events-auto touch-none"
              style={{
                cursor: CORNER_CURSOR[c],
                [c[0] === 'n' ? 'top' : 'bottom']: -HANDLE_HALF_PX,
                [c[1] === 'w' ? 'left' : 'right']: -HANDLE_HALF_PX,
              }}
            />
          ))}
      </div>
    </div>
  );
}
