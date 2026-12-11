import { useState } from 'react';
import { Btn, Collapsible } from '@nakama/kit';
import type { OverlayId } from '@nakama/contracts/overlays';
import { copyDeskUrl } from '../../../lib/chatWidget.ts';
import { useObsScene } from '../../../store/obsScene.ts';
import { overlayPlace } from './overlayPlace.ts';
import type { OverlayRowParts } from './rowParts.ts';

/** The source link with Copy: the streamer adds it to the OBS scene as a Browser source and places it there by hand. */
function SourceLink({ link }: { link: string | null }) {
  const [status, setStatus] = useState('');
  if (!link) return <p role="status" className="text-caption text-ink-muted">Reading the link…</p>;
  return (
    <div data-part="source-link" className="flex flex-wrap items-center gap-2 min-w-0">
      <code className="text-mono font-mono text-ink-muted break-all select-all">{link}</code>
      <Btn variant="secondary" onClick={async () => setStatus(await copyDeskUrl(link))}>Copy link</Btn>
      <span role="status" className="text-caption text-ink">{status}</span>
    </div>
  );
}

/**
 * One overlay in the Overlays area, the body of its tab (the tab names it): where it sits on the live scene (read from OBS, never saved), its link
 * with Copy, its live preview and its look. The place line keeps room beside it for one switch, the companion keeps
 * out of this overlay (`OVERLAY_KEEP_OUT`), rendered later; this row renders none.
 */
export function OverlayRow({ overlay, parts }: { overlay: { readonly id: OverlayId; readonly name: string }; parts: OverlayRowParts }) {
  const link = parts.useLink();
  const place = overlayPlace(useObsScene((s) => s.snapshot), overlay.id);
  const { Preview, Look } = parts;
  return (
    <section data-overlay-row={overlay.id} aria-label={`${overlay.name} overlay`} className="flex flex-col gap-3 min-w-0">
      <div data-part="place" className="flex flex-wrap items-center justify-between gap-2 min-w-0">
        <p role="status" className={`text-caption ${place.found ? 'text-ink' : 'text-attention'}`}>{place.text}</p>
        <span data-slot="keeps-out" />
      </div>
      <SourceLink link={link} />
      <Preview link={link} />
      <Collapsible id={`streamer.overlays.${overlay.id}.look`} title="Look">
        <Look />
      </Collapsible>
    </section>
  );
}
