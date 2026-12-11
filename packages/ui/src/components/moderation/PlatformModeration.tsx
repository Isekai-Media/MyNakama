import { useRef, useState, type MouseEvent } from 'react';
import type { ChatEvent } from '../../api/events.ts';
import { prepareModerationBan, signModerationClick, type SignedModeration } from '../../lib/moderationSign.ts';
import { submitModeration } from '../../api/moderation.ts';
import { TIMEOUT_DURATIONS_SEC } from '@nakama/contracts/chat';
import { isModerationShell, useModerationStatus } from './ModerationStatus.tsx';
import { PLATFORM_MODERATION_LINKS, requestForRow } from './platformTarget.ts';
import { Btn, Select } from '@nakama/kit';
import { ExternalLink } from '../ExternalLink.tsx';
import './moderation.css';

const DURATIONS: Record<number, string> = { 60: '1 minute', 600: '10 minutes', 3600: '1 hour', 86400: '24 hours' };
const ACTIONS = [{ action: 'timeout', label: 'Time out' }, { action: 'ban', label: 'Ban' }, { action: 'delete-message', label: 'Delete' }] as const;
type BanConfirmation = { sign: (event: Event) => Promise<SignedModeration>; target: string; platform: string };

export function PlatformModeration({ event }: { event: ChatEvent }) {
  const { status, refresh } = useModerationStatus();
  const [duration, setDuration] = useState(600);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<BanConfirmation | null>(null);
  const pending = useRef(false);
  if (!isModerationShell() || event.platform === 'unknown') return null;
  const link = PLATFORM_MODERATION_LINKS[event.platform];
  const available = status?.enabled && status.known ? status.available[event.platform] ?? [] : [];
  const can = (action: typeof ACTIONS[number]['action']) => available.includes(action) && !!requestForRow(event, action, duration);

  const send = async (sign: () => Promise<SignedModeration>) => {
    if (pending.current) return;
    pending.current = true; setBusy(true); setResult(null);
    try { setResult(await submitModeration(await sign())); }
    catch (error) { setResult(error instanceof Error ? error.message : String(error)); }
    finally { pending.current = false; setBusy(false); setConfirm(null); void refresh(); }
  };
  const activate = (click: MouseEvent<HTMLButtonElement>, action: typeof ACTIONS[number]['action']) => {
    if (pending.current || !can(action)) return;
    const request = requestForRow(event, action, duration)!;
    if (action === 'ban') {
      try { const sign = prepareModerationBan(click.nativeEvent, request);
        setConfirm({ sign, target: request.platform === 'youtube' ? request.targetId! : request.targetName!, platform: request.platform }); setResult(null); }
      catch (error) { setResult(error instanceof Error ? error.message : String(error)); }
    } else { void send(() => signModerationClick(click.nativeEvent, request)); }
  };

  return <span className="chat-moderation platform-moderation" role="group" aria-label={`Platform controls for ${event.username}`}>
    {can('timeout') && <Select label={`Timeout duration for ${event.username}`} hideLabel value={String(duration)} disabled={busy || !!confirm}
      choices={TIMEOUT_DURATIONS_SEC.map(value => ({ id: String(value), label: DURATIONS[value] ?? `${value} seconds` }))}
      onChange={next => setDuration(Number(next))} />}
    {ACTIONS.map(({ action, label }) => can(action)
      ? <Btn key={action} variant="secondary" disabled={busy || !!confirm} onClick={click => activate(click, action)}>{label}</Btn>
      : <ExternalLink key={action} href={link} title={`${label} unavailable here; open ${event.platform}`}>{label} on {event.platform}</ExternalLink>)}
    {confirm && <>
      <span>Ban {confirm.target} on {confirm.platform}?</span>
      <Btn variant="danger" disabled={busy || !can('ban')} onClick={click => void send(() => confirm.sign(click.nativeEvent))}>Confirm in desktop</Btn>
      <Btn variant="quiet" disabled={busy} onClick={() => setConfirm(null)}>Cancel</Btn>
    </>}
    {result && <span role="status">{result}</span>}
  </span>;
}
