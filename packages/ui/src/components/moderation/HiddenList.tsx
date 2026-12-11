import { createContext, useContext, useEffect, useState } from 'react';
import type { ChatRestoredEvent, ChatVisibilityControl, ChatVisibilityDetail } from '@nakama/contracts/events';
import { Btn, Icon, RouteTag } from '@nakama/kit';
import { ROUTE_REASON } from '../../adapters/chatRoute.ts';
import { daemonHttpUrl } from '../../lib/daemon.ts';
import { useChat } from '../../store/chat.ts';
import './HiddenList.css';

export const VisibilityControl = createContext<ChatVisibilityControl>('local-api');

export function HiddenList() {
  const visibility = useChat(state => state.visibility);
  const loadError = useChat(state => state.visibilityError);
  const unkept = useChat(state => state.unkept);
  const control = useContext(VisibilityControl);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [detail, setDetail] = useState<ChatVisibilityDetail | null>(null);
  useEffect(() => {
    if (!visibility) return;
    const controller = new AbortController();
    // Only this desk/panel component opts in. Never put hidden text in useChat.
    void fetch(daemonHttpUrl('/api/chat/hidden?detail=1'), { signal: controller.signal }).then(async response => {
      if (!response.ok) throw Error('hidden detail unavailable');
      const next = await response.json() as ChatVisibilityDetail;
      const current = useChat.getState().visibility;
      if (!controller.signal.aborted && current?.session === next.session && current.revision === next.revision) {
        setDetail(next); setError(null);
      }
    }).catch(() => {
      if (!controller.signal.aborted) setError('Hidden chat detail could not be loaded. Refresh and try again.');
    });
    return () => controller.abort();
  }, [visibility]);
  const details = detail?.session === visibility?.session && detail?.revision === visibility?.revision ? detail : null;
  async function unhide(markId: string) {
    setBusy(true); setError(null);
    try {
      const response = await fetch(daemonHttpUrl('/api/chat/unhide'), {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ markId, control }),
      });
      if (!response.ok) throw Error('unhide failed');
      useChat.getState().restore(await response.json() as ChatRestoredEvent);
    } catch { setError('Could not unhide. The local record must be writable. Refresh and try again.'); }
    finally { setBusy(false); }
  }
  return <>{unkept && <p role="alert" className="hidden-chat-unkept">{unkept}</p>}<details className="hidden-chat">
    <summary>Hidden this session ({visibility?.marks.length ?? '?'})</summary>
    <p>Restarting the daemon clears these hides. Only buffered lines can return; older lines may be unavailable.</p>
    <p>Controls are reported by the caller, not verified clicks. The local record contains times and IDs, not message text.</p>
    <Btn variant="secondary" icon={<Icon name="refresh" />} onClick={() => void useChat.getState().refreshVisibility()}>Refresh hidden chat</Btn>
    {(error || loadError) && <p role="alert">{error || loadError}</p>}
    {visibility?.marks.length === 0 && <p>Nothing hidden.</p>}
    <ul aria-label="Hidden chat">
      {visibility?.marks.map(mark => {
        const row = details?.marks.find(item => item.id === mark.id);
        return <li key={mark.id}>
        <RouteTag route="hidden" reason={ROUTE_REASON.hidden} /> <strong>{mark.scope === 'user' ? 'User' : 'Line'}: {row?.displayName ?? (mark.scope === 'user' ? mark.userId : mark.chatEventId)}</strong>
        <span>{mark.platform} · <time dateTime={new Date(mark.at).toISOString()}>{new Date(mark.at).toLocaleString()}</time> · reported control: {mark.reportedControl}</span>
        <span>{mark.buffered ? row?.preview : 'Line no longer buffered'}</span>
        <Btn variant="secondary" disabled={busy} onClick={() => void unhide(mark.id)}>Unhide {mark.scope}</Btn>
      </li>; })}
    </ul>
  </details></>;
}
