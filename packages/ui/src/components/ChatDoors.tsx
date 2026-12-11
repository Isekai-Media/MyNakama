import { useState } from 'react';
import { Btn } from '@nakama/kit';
import { copyDeskUrl, deskUrl } from '../lib/chatWidget.ts';
import { openExternal } from '../lib/openLink.ts';
import { runOpenChat } from './OpenChatButton.tsx';

/** The same desk through the default browser or a copyable address. The installed window's door is the
 *  OpenStreamChatButton in the Chat card, so this row does not repeat it. */
export function ChatDoors() {
  const [status, setStatus] = useState('');
  const url = deskUrl();
  return <section aria-label="Nakama Chat" className="flex flex-wrap items-center gap-2 text-caption text-ink">
    <Btn variant="secondary" onClick={() => runOpenChat(() => openExternal(url), setStatus)}>Open in browser</Btn>
    <code className="text-mono font-mono text-ink-muted break-all select-all">{url}</code>
    <Btn variant="secondary" onClick={async () => setStatus(await copyDeskUrl(url))}>Copy link</Btn>
    <span role="status">{status}</span>
  </section>;
}
