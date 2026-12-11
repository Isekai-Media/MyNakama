import type { ChatEventFlag } from '@nakama/contracts/chat';

const LABELS: Record<ChatEventFlag, string> = { 'bare-link': 'Bare link', repeated: 'Repeated', 'first-time': 'First time' };
export function SpamFlags({ flags }: { flags?: readonly ChatEventFlag[] | undefined }) {
  return <span className="chat-spam-flags" aria-label="Chat flags">
    {Object.entries(LABELS).filter(([flag]) => flags?.includes(flag as ChatEventFlag)).map(([flag, label]) =>
      <span key={flag} title={flag === 'first-time' ? 'First seen this daemon session' : 'Advisory flag; nothing is hidden automatically'}>{label}</span>)}
  </span>;
}
