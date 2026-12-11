/** What the resting preview says while an OBS source holds the dragon (one dragon source, 2026-11-03). */
const LIVE_IN_OBS_COPY = 'Live in OBS: the studio is controlling your OBS dragon';

/** Drawn over the preview's canvas (ObsPreview's overlay slot); clicks pass through, so the camera still drives OBS. */
export function LiveInObsBanner() {
  return (
    <div data-live-in-obs className="absolute inset-0 flex items-center justify-center pointer-events-none bg-canvas/60">
      <p className="text-xs font-medium text-ink bg-surface border border-line rounded-full px-3 py-1.5 shadow-lg inline-flex items-center gap-2">
        <span className="w-1.5 h-1.5 rounded-full bg-ok" />
        {LIVE_IN_OBS_COPY}
      </p>
    </div>
  );
}
