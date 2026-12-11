import { EmptyState, ScaledFrame, type FramePage } from '@nakama/kit';
import type { KnownSnapshot } from '@nakama/contracts/modules';
import { useProfile } from '../../../store/profile.ts';
import { stagePreviewRuns } from '../../companions/stagePreview.ts';

/** The chat source's default browser-source pixels (`/overlay/chat`). */
export const CHAT_PAGE: FramePage = { width: 560, height: 420 };
/** How wide each preview is drawn in its row; the page keeps its own shape. */
export const PREVIEW_WIDTH = { box: 280, wide: 320 } as const;

/** The desktop-mode placeholder's words: the daemon's own page says the same (`DESKTOP_MODE_PAGE`). */
export const DESKTOP_MODE_TITLE = 'Nakama is in desktop mode';
export const DESKTOP_MODE_LINES = [
  'This OBS source shows your companion only while Nakama is set up for streaming.',
  'To stream again, choose Streamer in Settings, under How you use Nakama.',
] as const;

/** The overlay pages are served as the plain desktop-mode page: the daemon said its profile, and the OBS overlay
 *  module is not running. Not known yet (no snapshot) is not desktop mode: the live page is shown as before. */
export function previewInDesktopMode(snapshot: KnownSnapshot): boolean {
  return !!snapshot && !stagePreviewRuns(snapshot);
}

/**
 * What the preview shows in desktop mode: the kit's empty-state box in the app's theme (the
 * accent icon, the title, the note inside it), as wide as the preview, in place of the daemon's plain page in a frame.
 * No page is loaded.
 */
export function DesktopModePreview() {
  return (
    <div data-part="desktop-mode-preview" role="status" className="flex w-full max-w-xs min-w-0">
      <EmptyState icon="monitor" title={DESKTOP_MODE_TITLE} body={DESKTOP_MODE_LINES.join(' ')} />
    </div>
  );
}

/**
 * An overlay's live preview: its own page from the daemon, the very page OBS shows, laid out at the browser source's
 * own pixels (`page`: the chat box, or the companion's saved stage) and scaled to the row by the kit's ScaledFrame.
 * It is read only, so it follows only what reaches the page itself: a saved look, a new chat line. In desktop mode it
 * is the themed placeholder instead (`DesktopModePreview`).
 */
export function OverlayFrame({ src, title, page, width }: { src: string; title: string; page: FramePage; width: number }) {
  const desktop = previewInDesktopMode(useProfile((s) => s.snapshot));
  return (
    <figure data-part="overlay-preview" className="flex flex-col gap-1 min-w-0">
      {desktop ? <DesktopModePreview /> : <ScaledFrame src={src} title={title} page={page} width={width} />}
      <figcaption className="type-hint">{desktop
        ? `What OBS shows here while you stream, at ${page.width} × ${page.height}.`
        : `Preview, as OBS shows it at ${page.width} × ${page.height}, transparent.`}</figcaption>
    </figure>
  );
}
