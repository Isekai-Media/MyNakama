import { useContext, useRef, useState } from 'react';
import { VisibilityControl } from './HiddenList.tsx';
import type { ChatEvent } from '../../api/events.ts';
import type { ChatHiddenEvent } from '@nakama/contracts/events';
import { daemonHttpUrl } from '../../lib/daemon.ts';
import { useChat } from '../../store/chat.ts';
import { Btn } from '@nakama/kit';
import './moderation.css';

export function ChatModeration({ event }: { event: ChatEvent }) {
  const control = useContext(VisibilityControl);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pending = useRef(false);
  const hide = async (scope: 'line' | 'user') => {
    if (pending.current) return;
    pending.current = true; setBusy(true); setError(null);
    try {
      const response = await fetch(daemonHttpUrl('/api/chat/hide'), {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ chatEventId: event.id, scope, control }),
      });
      if (!response.ok) throw new Error('hide failed');
      useChat.getState().hide(await response.json() as ChatHiddenEvent);
    } catch { setError('Could not hide this chat. The local record must be writable. Try again.'); }
    finally { pending.current = false; setBusy(false); }
  };
  return <span className="chat-moderation" role="group" aria-label={`Hide controls for ${event.displayName}`}>
    <Btn variant="secondary" disabled={busy} onClick={() => hide('line')} title="Hide this line from Nakama and the stream picture">Hide line</Btn>
    <Btn variant="secondary" disabled={busy || !event.userId} onClick={() => hide('user')}
      title={event.userId ? 'Hide this user’s lines until the daemon restarts' : 'Platform user ID unavailable; hide individual lines instead'}>Hide user</Btn>
    {error && <span role="alert">{error}</span>}
  </span>;
}
