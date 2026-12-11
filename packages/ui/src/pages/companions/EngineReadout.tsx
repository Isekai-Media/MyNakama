import { engineReadoutLine } from '../../lib/engineReadout.ts';
import type { PreviewEngineState } from '../../lib/previewBridge.ts';

/** The one line under the canvas (contract R1): what the preview's engine is doing, or that this build does not say. */
export function EngineReadout({ state, canReport }: { state: PreviewEngineState | null; canReport: boolean }) {
  const line = engineReadoutLine(state, canReport);
  return (
    <p data-engine-readout className="w-full text-right text-mono font-mono text-ink-muted truncate" title={line} aria-live="polite">
      {line}
    </p>
  );
}
