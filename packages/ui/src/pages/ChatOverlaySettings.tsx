import { Link } from 'react-router-dom';
import { ChatWindowSection } from './chatWindow/ChatWindowSection.tsx';
import { ChatOverlayControls, useChatOverlayForm } from './chatOverlayControls.tsx';

/** The overlay settings page (`/overlay/chat/settings`): the chat overlay's look, the same form the Streamer section's
 *  Overlays area shows (chatOverlayControls.tsx), and under it the desk's own section. */
export function ChatOverlaySettings() {
  const form = useChatOverlayForm();
  const { draft, error } = form;
  return <main className="min-h-full bg-canvas text-zinc-100 p-6" data-page="nakama-chat-settings">
    <div className="max-w-2xl mx-auto space-y-5">
      <h1 className="text-xl font-semibold">Chat overlay settings</h1>
      <p className="text-sm text-zinc-400">Presets apply immediately. Save individual adjustments to update connected overlays. URL options override these defaults for each source.</p>
      <Link to="/overlay/chat" target="_blank" className="text-sm text-accent underline">Open chat overlay</Link>
      <ChatOverlayControls form={form} />
      <ChatWindowSection ready={Boolean(draft || error)} />
    </div>
  </main>;
}
