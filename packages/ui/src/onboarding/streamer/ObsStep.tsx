import { useEffect, useState } from 'react';
import { listDisplays, type Display } from '../../lib/displays.ts';
import { testOverlay } from '../../api/streamerSetup.ts';
import { useStreamerSetup } from '../../store/streamerSetup.ts';
import { OVERLAY_SIZES, TRANSPARENT_NOTE, mainScreen, obsSteps, sizeLabel, sizeOf, suggestedSize, type OverlaySize } from '../../lib/streamerSetup.ts';
import { StepFooter, type StepProps } from './StepFooter.tsx';
import { useOverlayLink } from './useOverlayLink.ts';
import { ObsCheck } from './ObsCheck.tsx';

const COPIED_MS = 1500;
const TEST_SEEN = 'Look at OBS: your companion cheers and says hello.';
const TEST_UNSEEN = 'Nothing is showing the overlay yet: add the Browser Source first, then try again.';
const TEST_FAILED = 'Nakama could not send the test.';

/** Step 2: the overlay link with Copy, the Browser Source steps with the exact values, and Test it. */
export function ObsStep({ onNext, last }: StepProps) {
  const savedSize = useStreamerSetup((s) => s.view?.overlaySize ?? null);
  const patch = useStreamerSetup((s) => s.patch);
  const url = useOverlayLink();
  const [displays, setDisplays] = useState<Display[]>([]);
  const [copied, setCopied] = useState(false);
  const [tested, setTested] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    void listDisplays().then((list) => {
      if (alive) setDisplays(list);
    });
    return () => {
      alive = false;
    };
  }, []);

  const size = savedSize ?? suggestedSize(displays);
  const screen = mainScreen(displays);
  const copy = () => {
    if (!url) return;
    void navigator.clipboard?.writeText(url);
    setCopied(true);
    setTimeout(() => setCopied(false), COPIED_MS);
  };
  const test = () =>
    void testOverlay().then(
      ({ watching }) => setTested(watching ? TEST_SEEN : TEST_UNSEEN),
      () => setTested(TEST_FAILED),
    );

  return (
    <>
      <div className="w-full rounded-xl bg-surface border border-line px-5 py-4 flex items-center justify-between gap-4">
        <span className="min-w-0 text-xs font-mono break-all">{url ?? '…'}</span>
        <button type="button" onClick={copy} disabled={!url} className="px-4 py-2 rounded-full bg-accent text-white text-sm shrink-0 disabled:opacity-40">
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
      <label className="w-full flex items-center justify-between gap-4 text-sm">
        <span>Your stream's size</span>
        <select
          aria-label="Your stream's size"
          value={size}
          onChange={(e) => void patch({ overlaySize: e.target.value as OverlaySize }).catch(() => undefined)}
          className="px-3 py-1.5 rounded-md bg-canvas border border-line text-sm"
        >
          {OVERLAY_SIZES.map((s) => (
            <option key={s} value={s}>{sizeLabel(s, screen)}</option>
          ))}
        </select>
      </label>
      <ol className="w-full list-decimal pl-6 flex flex-col gap-1.5 text-sm">
        {obsSteps(sizeOf(size, screen)).map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ol>
      <p className="w-full text-xs text-ink-muted">{TRANSPARENT_NOTE}</p>
      <ObsCheck />
      <button type="button" onClick={test} className="px-6 py-2 rounded-full border border-line text-sm hover:bg-surface-raised">
        Test it
      </button>
      {tested && <p className="text-sm text-ink-muted text-center">{tested}</p>}
      <StepFooter onNext={onNext} last={last} />
    </>
  );
}
