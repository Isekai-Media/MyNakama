import { overlayById } from '@nakama/contracts/overlays';
import { daemonHttpUrl } from '../../../lib/daemon.ts';
import { ChatOverlayControls, useChatOverlayForm } from '../../chatOverlayControls.tsx';
import { CHAT_PAGE, OverlayFrame, PREVIEW_WIDTH } from './OverlayFrame.tsx';
import type { OverlayRowParts } from './rowParts.ts';

/** The chat overlay's link: the daemon's own page, never the dev server's. */
const useChatLink = (): string => daemonHttpUrl(overlayById('chat').path);

function ChatPreview({ link }: { link: string | null }) {
  return link ? <OverlayFrame src={link} title="Chat overlay preview" page={CHAT_PAGE} width={PREVIEW_WIDTH.box} /> : null;
}

/** The look, set here: the same form as the overlay settings page. A save reaches the preview and every OBS source
 *  at once, through the daemon's `chat.overlay.settings`; no relaunch. */
function ChatLook() {
  return <ChatOverlayControls form={useChatOverlayForm()} />;
}

export const CHAT_ROW: OverlayRowParts = { useLink: useChatLink, Preview: ChatPreview, Look: ChatLook };
