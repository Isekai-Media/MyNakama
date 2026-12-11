/** The shape a no-entry mark fills: a box, or a circle inside its box. */
export type NoEntryShape = 'box' | 'circle';

/** Where the mark sits in its positioned parent, in CSS pixels (a picture's zone at the picture's scale). */
export interface NoEntryPlace { left: number; top: number; width: number; height: number }

/** The X's two strokes in the mark's own 0 to 100 square, corner to corner of the box, or across the inscribed
 *  circle (its 45° points, 50 ± 50/√2) so the X stays inside the circle. */
const INSET: Record<NoEntryShape, number> = { box: 0, circle: 50 - 50 / Math.SQRT2 };
const VIEW = 100;

/**
 * An area the companion never moves into (the Studio's no-movement zones: the face cam today), drawn over a picture:
 * an action-tinted outline with an X across it and a short plain label in the middle. It sits at `at` in its
 * positioned parent (it fills the parent without one) and never takes the pointer, so whatever sits under it (a frame
 * the streamer drags) keeps working.
 */
export function NoEntryMark({ label, shape = 'box', at }: { label: string; shape?: NoEntryShape; at?: NoEntryPlace }) {
  const a = INSET[shape];
  const b = VIEW - a;
  return (
    <span
      role="img"
      aria-label={label}
      data-no-entry={shape}
      style={at}
      className={[
        at ? 'absolute' : 'absolute inset-0',
        'pointer-events-none flex items-center justify-center text-action bg-action/10 border border-dashed border-action',
        shape === 'circle' ? 'rounded-pill' : 'rounded-control',
      ].join(' ')}
    >
      <svg aria-hidden="true" className="absolute inset-0 w-full h-full" viewBox={`0 0 ${VIEW} ${VIEW}`} preserveAspectRatio="none">
        <line x1={a} y1={a} x2={b} y2={b} vectorEffect="non-scaling-stroke" className="stroke-current stroke-2" />
        <line x1={b} y1={a} x2={a} y2={b} vectorEffect="non-scaling-stroke" className="stroke-current stroke-2" />
      </svg>
      <span className="relative text-badge font-bold uppercase tracking-wider text-action bg-canvas/80 px-1.5 py-0.5 rounded-control whitespace-nowrap">
        {label}
      </span>
    </span>
  );
}
