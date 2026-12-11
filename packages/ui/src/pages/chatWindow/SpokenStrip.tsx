import { useEffect, useRef, type CSSProperties } from 'react';
import { Btn } from '@nakama/kit';
import { SpokenReplyRow } from './SpokenReplyRow.tsx';
import { splitStrip, STRIP_NAME_FALLBACK, type StripReply } from './spokenStrip.ts';
import { VoiceControlRow } from './VoiceControlRow.tsx';
import { isChatWidget } from '../../lib/chatWidget.ts';
import { useVoiceControl } from '../../api/voiceControl.ts';
import { withSilentReplies } from './SpokenStripReplies.ts';

export const STRIP_EMPTY_LINE = 'Your companion’s replies appear here, including while voice is muted or off.';

/** The companion's own strip along the bottom: the latest reply, a short history under it. Never inline with chat. */
export function SpokenStrip({ replies, names, collapsed, onToggle, share }: {
  replies: readonly StripReply[];
  names: ReadonlyMap<string, string>;
  collapsed: boolean;
  onToggle: () => void;
  /** Percent of the window's height, from the saved block. */
  share: number;
}) {
  const control = useVoiceControl();
  const { latest, history } = splitStrip(withSilentReplies(replies, control?.replies ?? []));
  const lastPhrase = useRef<HTMLLIElement>(null);
  const heard = latest?.phrases.length;
  // A long reply outgrows the strip: keep the phrase being spoken in view.
  useEffect(() => { lastPhrase.current?.scrollIntoView?.({ block: 'nearest' }); }, [latest?.replyId, heard, collapsed]);
  const nameOf = (reply: StripReply) => names.get(reply.personaId) ?? STRIP_NAME_FALLBACK;
  const style = collapsed ? undefined : { '--chat-window-strip-share': `${share}%` } as CSSProperties;
  return <section className="chat-window-strip" data-collapsed={collapsed} aria-label="What your companion says" style={style}>
    <Btn variant="quiet" className="chat-window-strip-edge" aria-expanded={!collapsed} onClick={onToggle}>
      <span>Your companion</span>
      <span>{collapsed ? 'Show' : 'Hide'}</span>
    </Btn>
    <VoiceControlRow readOnly={!isChatWidget()} />
    {!collapsed && <div className="chat-window-strip-body">
      {!latest && <p className="chat-window-strip-empty">{STRIP_EMPTY_LINE}</p>}
      {latest && <SpokenReplyRow reply={latest} name={nameOf(latest)} latest lastPhrase={lastPhrase} />}
      {history.map(reply => <SpokenReplyRow key={reply.replyId} reply={reply} name={nameOf(reply)} latest={false} />)}
    </div>}
  </section>;
}
