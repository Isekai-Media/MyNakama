import { useEffect, useRef, useState } from 'react';
import { getChatStatus, testChat } from '../../api/streamerSetup.ts';
import { useSettings } from '../../store/settings.ts';
import { STREAMER_BOT_SITE, chatStatusLine, heardLine, type ChatStatus } from '../../lib/streamerSetup.ts';
import { StepFooter, type StepProps } from './StepFooter.tsx';
import { ExternalLink } from '../../components/ExternalLink.tsx';

/** How often the live "Connected" check asks the daemon. */
const CHAT_POLL_MS = 2000;
const INPUT = 'px-3 py-1.5 rounded-md bg-canvas border border-line text-sm focus:outline-none focus:border-accent';
const TEST_SEEN = 'Your companion heard it.';
const TEST_UNSEEN = 'Nothing is showing the overlay yet, so there is nobody to react.';

/**
 * Step 3: Streamer.bot, with a live "Connected" or a plain reason it isn't, the two connection fields in
 * plain words, a test chat, and where to get Streamer.bot (never installed from here). Once connected it
 * waits for the first real chat line ("Got it: <name> said …"), the proof chat is delivered (no brain
 * call). The step counts as done only once chat is really connected.
 */
export function ChatStep({ onNext, last }: StepProps) {
  const snapshot = useSettings((s) => s.snapshot);
  const save = useSettings((s) => s.save);
  const [status, setStatus] = useState<ChatStatus | null>(null);
  const [address, setAddress] = useState<string | null>(null);
  const [password, setPassword] = useState('');
  const [tested, setTested] = useState<string | null>(null);
  // Only a chat line received after this counts as the proof (reset by Connect).
  const since = useRef(Date.now());

  useEffect(() => {
    let alive = true;
    const check = () =>
      void getChatStatus(since.current).then((s) => {
        if (alive) setStatus(s);
      }, () => undefined);
    check();
    const timer = setInterval(check, CHAT_POLL_MS);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, []);

  const line = status ? chatStatusLine(status) : { ok: false, text: 'Looking for Streamer.bot…' };
  const shownAddress = address ?? snapshot?.settings.streamerBot.url ?? '';
  const passwordSet = snapshot?.settings.streamerBot.passwordSet ?? false;
  const connect = () => {
    since.current = Date.now();
    void save({ streamerBot: { url: shownAddress.trim(), ...(password ? { password } : {}) } });
    setPassword('');
  };
  const sendTest = () => void testChat().then(({ watching }) => setTested(watching ? TEST_SEEN : TEST_UNSEEN), () => undefined);

  return (
    <>
      <p role="status" className="flex items-center gap-2 text-sm">
        <span className={`inline-block w-2.5 h-2.5 rounded-full ${line.ok ? 'bg-ok' : 'bg-attention'}`} aria-hidden="true" />
        <span>{line.text}</span>
      </p>
      {line.ok && (
        <p role="status" className={`text-sm text-center ${status?.heard ? 'text-ink' : 'text-ink-muted'}`}>
          {heardLine(status?.heard)}
        </p>
      )}
      {status?.problem === 'unreachable' && (
        <p className="text-xs text-ink-muted text-center">
          {"Don't have Streamer.bot yet? It's free at "}
          <ExternalLink href={STREAMER_BOT_SITE}>streamer.bot</ExternalLink>
          {'.'}
        </p>
      )}
      <div className="w-full rounded-xl bg-surface border border-line px-5 py-4 flex flex-col gap-3">
        <label className="flex items-center justify-between gap-4 text-sm">
          <span>Streamer.bot's address</span>
          <input aria-label="Streamer.bot's address" value={shownAddress} onChange={(e) => setAddress(e.target.value)} className={`${INPUT} font-mono w-64`} placeholder="ws://127.0.0.1:8080/" />
        </label>
        <label className="flex items-center justify-between gap-4 text-sm">
          <span>{passwordSet ? 'Password (one is saved; type to replace it)' : 'Password, only if you set one in Streamer.bot'}</span>
          <input aria-label="Password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} className={`${INPUT} w-64`} autoComplete="new-password" />
        </label>
        <button type="button" onClick={connect} className="self-end px-4 py-1.5 rounded-md border border-line text-sm hover:bg-surface-raised">
          Connect
        </button>
      </div>
      <button type="button" onClick={sendTest} className="px-6 py-2 rounded-full border border-line text-sm hover:bg-surface-raised">
        Send a test chat
      </button>
      {tested && <p className="text-sm text-ink-muted text-center">{tested}</p>}
      <StepFooter onNext={onNext} last={last} done={line.ok} />
    </>
  );
}
