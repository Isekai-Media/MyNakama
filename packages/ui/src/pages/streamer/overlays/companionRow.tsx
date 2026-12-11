import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Btn, ListRow } from '@nakama/kit';
import { overlayUrl } from '../../../lib/overlayLink.ts';
import { previewLink } from '../../../lib/companionStudio.ts';
import { useSettings } from '../../../store/settings.ts';
import { useStreamerSetup } from '../../../store/streamerSetup.ts';
import { useStageLink } from '../../companions/useStageLink.ts';
import { streamerTopicPath } from '../../settings/streamerSetupPlace.ts';
import { OverlayFrame, PREVIEW_WIDTH } from './OverlayFrame.tsx';
import { useLiveInObs } from './useLiveInObs.ts';
import type { OverlayRowParts } from './rowParts.ts';

/** The companion overlay's link, made the way Settings → Streamer → Overlay makes it: the companion's persona and
 *  the SAVED stage (the first offered one when none is saved), so both places copy the same address. */
function useCompanionLink(): string | null {
  const stage = useStageLink();
  const saved = useStreamerSetup((s) => s.view?.overlayWorld ?? null);
  const settings = useSettings((s) => s.snapshot);
  return settings ? overlayUrl(settings.settings, { persona: stage.persona?.id ?? null, world: saved ?? stage.world }) : null;
}

/** What the row says in place of the preview while OBS holds the companion. */
export const LIVE_IN_OBS_LINE = 'The companion is live in OBS, so there is no preview here: your OBS scene shows it.';

/** The preview at the saved stage's own pixels (`useStageLink().stage`: a fixed size, or the main screen for Full
 *  screen), scaled to the row. */
function CompanionFrame({ link }: { link: string }) {
  const { stage } = useStageLink();
  return <OverlayFrame src={previewLink(link)} title="Companion overlay preview" page={stage} width={PREVIEW_WIDTH.wide} />;
}

/** The preview's body, controlled: live in OBS, no engine is mounted here at all (one engine, the OBS one). */
export function CompanionPreviewBody({ link, live, shown, onToggle }: { link: string; live: boolean; shown: boolean; onToggle: () => void }) {
  if (live) return <p data-part="companion-live-in-obs" className="text-body text-ink-muted">{LIVE_IN_OBS_LINE}</p>;
  return (
    <div className="flex flex-col gap-2 min-w-0">
      <span><Btn variant="secondary" onClick={onToggle}>{shown ? 'Hide preview' : 'Show preview'}</Btn></span>
      {shown && <CompanionFrame link={link} />}
    </div>
  );
}

/** The companion's stage is a 3D page, so its preview loads only when asked (the studio's muted preview mode). */
function CompanionPreview({ link }: { link: string | null }) {
  const [shown, setShown] = useState(false);
  const live = useLiveInObs();
  if (!link) return null;
  return <CompanionPreviewBody link={link} live={live} shown={shown} onToggle={() => setShown((s) => !s)} />;
}

/** Master's ruling 1: the companion's look stays in Settings → Streamer → Overlay; the row links there, with the
 *  Overlay topic open. */
function CompanionLook() {
  const navigate = useNavigate();
  return (
    <ListRow icon="settings" title="Its look is in Settings" detail="The stage, the frame rate and the size: Settings → Streamer → Overlay." wrap
      onOpen={() => navigate(streamerTopicPath('overlay'))} />
  );
}

export const COMPANION_ROW: OverlayRowParts = { useLink: useCompanionLink, Preview: CompanionPreview, Look: CompanionLook };
