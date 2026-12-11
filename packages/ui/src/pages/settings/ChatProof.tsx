import { useEffect, useRef, useState } from 'react';
import { getChatStatus } from '../../api/streamerSetup.ts';
import { heardLine, type ChatStatus } from '../../lib/streamerSetup.ts';

export const CHAT_CHECK_INVITE = 'Say hi in your chat to check.';
/** How often the open tab asks whether a real chat line arrived. */
const CHAT_PROOF_POLL_MS = 3000;

/**
 * Settings → Streamer, beside the Streamer.bot status: the last real chat line since the tab opened
 * ("Got it: Mo said …"), the proof chat is coming through. The daemon holds the line in memory only;
 * no brain call. It asks only while the tab is open.
 */
export function ChatProof() {
  const [status, setStatus] = useState<ChatStatus | null>(null);
  const since = useRef(Date.now());
  useEffect(() => {
    let alive = true;
    const check = () =>
      void getChatStatus(since.current).then((s) => {
        if (alive) setStatus(s);
      }, () => undefined);
    check();
    const timer = setInterval(check, CHAT_PROOF_POLL_MS);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, []);
  return (
    <p role="status" className="text-caption text-ink-muted">
      {heardLine(status?.heard, CHAT_CHECK_INVITE)}
    </p>
  );
}
