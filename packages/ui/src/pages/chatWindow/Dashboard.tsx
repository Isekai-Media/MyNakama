import type { AlertEvent } from '@nakama/contracts/events';
import { mouthLabel, type AiState } from '../streamer/panels/aiState.ts';
import { DeskAlertRows } from './DeskAlertRows.tsx';
import type { AlertHistory } from './dashboard.ts';
import { stripDisplayName } from './spokenStrip.ts';

/** The companion at a glance, from the AI card's own state: the mouth, each persona that is on, a pending reply. */
export function CompanionStatus({ ai, speaking, names }: {
  ai: AiState;
  speaking: boolean | null;
  names: ReadonlyMap<string, string>;
}) {
  const on = [...ai.personas].filter(([, state]) => state !== 'stopped');
  const pending = ai.working.length;
  return <p className="chat-window-status" role="status" aria-label="Your companion's status">
    <span data-speaking={speaking ?? 'unknown'}>Mouth: {mouthLabel(speaking)}</span>
    {!ai.known ? <span>Persona: unknown</span> : on.length === 0 ? <span>No persona is on</span>
      : on.map(([id, state]) => <span key={id} data-state={state}>{names.get(id) ?? stripDisplayName(id)}: {state}</span>)}
    {pending > 0 && <span data-pending>{pending} chat {pending === 1 ? 'reply' : 'replies'} pending</span>}
  </p>;
}

/** Every alert and event as it happens, in the Events panel's own rows, whether or not the companion speaks of it. */
export function EventsSection({ alerts, connected, history }: {
  alerts: readonly AlertEvent[];
  connected: boolean;
  history: AlertHistory;
}) {
  return <section className="chat-window-events" aria-label="Events and alerts">
    <p className="chat-window-events-head">
      <span>Events and alerts</span>
      {!connected && <span role="alert">Live feed disconnected; what is shown may be old.</span>}
      {history === 'unavailable' && <span role="alert">Earlier events unavailable; new ones still appear.</span>}
    </p>
    <div className="chat-window-events-body"><DeskAlertRows rows={alerts} /></div>
  </section>;
}
