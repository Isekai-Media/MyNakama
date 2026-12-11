import { Btn, Card, Icon, ListRow, RowGroup, TextField } from '@nakama/kit';
import type { AgentDoorView, AgentGrant, AgentRequest } from '../../api/plugins.ts';
import { agentsShown } from './agentStatus.ts';
import { useAgentDoor, type CopyState } from './useAgentDoor.ts';

/** The place's name: the first run's FYI line points at it by this name (`onboarding/firstRun/MeetStep.tsx`). */
export const CONNECT_AGENT_PLACE = 'Connect an agent';

/** Disconnect is offered: the plugin door's revoke route is built (`DELETE /api/plugins/:id`).
 *  Off again here, in this one line, hides the button and leaves the status. */
export const AGENT_DISCONNECT_SHOWN = true;

export interface ConnectAgentPlaceProps {
  view: AgentDoorView | null;
  open: boolean;
  copy: CopyState;
  /** The connect text, shown to select by hand only when the copy did not reach the clipboard. */
  connectText: string | null;
  /** The request or agent an Accept, Refuse or Disconnect is on its way for. */
  busy: string | null;
  said: string | null;
  /** The name of the agent just disconnected, for the one line that says so. */
  left: string | null;
  /** The agent whose Disconnect is being confirmed: its row asks once before anything is called. */
  confirming: string | null;
  onToggle: () => void;
  onCopy: () => void;
  onAccept: (req: AgentRequest) => void;
  onRefuse: (req: AgentRequest) => void;
  /** Pressed on Disconnect and again on its confirm; the hook asks first, then acts (`askOnce`). */
  onDisconnect: (grant: AgentGrant) => void;
  /** Keep: the confirm closes and nothing is called. */
  onKeep: () => void;
  /** Whether Disconnect is offered; absent = `AGENT_DISCONNECT_SHOWN`. The tests turn it on. */
  showDisconnect?: boolean;
}

/**
 * "Connect an agent", always on the Overview: the connected agents first (each named,
 * with its level, whether it is listening, and Disconnect; nothing when none was ever paired), then the place itself.
 * Open, it gives one Copy button for the connect text the plugin door writes, and shows a request when an agent asks,
 * with the four-digit code the door made for it, to compare and accept here. The code lives on screen only.
 * Draft wording.
 */
export function ConnectAgentPlace(p: ConnectAgentPlaceProps) {
  const agents = agentsShown(p.view);
  const requests = p.view?.requests ?? [];
  const grantOf = (id: string) => p.view?.grants.find((g) => g.id === id);
  const disconnect = p.showDisconnect ?? AGENT_DISCONNECT_SHOWN;
  return (
    <div data-connect-agent className="flex flex-col gap-4">
      {agents.length > 0 && (
        <div data-agent-status>
          <RowGroup title="Connected">
            {agents.map((a) => (
              <ListRow
                key={a.id}
                icon="terminal"
                title={a.name}
                detail={`${a.level} · ${a.kind}`}
                state={a.state}
                below={disconnect && p.confirming === a.id ? (
                  // Asked once, in the row, before the door is called. Draft wording.
                  <span data-disconnect-confirm={a.id} className="text-caption text-ink-muted">
                    Disconnect {a.name}? It stops talking and moving through your companion, and it has to ask and be accepted again to come back. Your conversation and memory stay yours.
                  </span>
                ) : undefined}
                action={!disconnect ? undefined : p.confirming === a.id ? (
                  <span className="flex gap-2">
                    <Btn variant="danger" loading={p.busy === a.id} onClick={() => { const g = grantOf(a.id); if (g) p.onDisconnect(g); }}>Yes, disconnect</Btn>
                    <Btn variant="quiet" disabled={p.busy === a.id} onClick={p.onKeep}>Keep</Btn>
                  </span>
                ) : (
                  <Btn variant="danger" disabled={p.busy !== null} onClick={() => { const g = grantOf(a.id); if (g) p.onDisconnect(g); }}>
                    Disconnect
                  </Btn>
                )}
              />
            ))}
          </RowGroup>
        </div>
      )}
      {p.left && <span role="status" className="text-caption text-ink-muted">{`${p.left} is disconnected.${agents.length === 0 ? ' No agent is connected.' : ''}`}</span>}
      {p.said && <span role="alert" className="text-caption text-action">{p.said}</span>}
      <span>
        <Btn variant="secondary" icon={<Icon name={p.open ? 'collapse' : 'link'} />} aria-expanded={p.open} onClick={p.onToggle}>
          {p.open ? 'Hide' : CONNECT_AGENT_PLACE}
        </Btn>
      </span>
      {p.open && (
        <div data-connect-agent-open className="flex flex-col gap-3">
          <ol className="list-decimal pl-5 text-body text-ink-muted flex flex-col gap-1">
            <li>Copy the connect text and give it to your agent.</li>
            <li>Your agent asks to connect. Its request shows here with a four-digit code.</li>
            <li>Check it is the code your agent told you, then accept.</li>
          </ol>
          <span className="flex flex-wrap items-center gap-3">
            <Btn variant="primary" icon={<Icon name="link" />} onClick={p.onCopy}>Copy connect text</Btn>
            {p.copy === 'copied' && <span role="status" className="text-caption text-ink-muted">Copied. Paste it to your agent.</span>}
          </span>
          {p.copy === 'failed' && p.connectText && (
            // The text as the door wrote it; a key typed here changes nothing (the value is the door's).
            <TextField label="Connect text" hint="The copy did not work. Select the text and copy it yourself." value={p.connectText} onChange={() => undefined} multiline mono />
          )}
          <RowGroup title="Asking to connect">
            {requests.length === 0 ? (
              <span className="text-caption text-ink-muted">No agent is asking yet.</span>
            ) : requests.map((r) => (
              <div key={r.id} data-agent-request={r.id}>
                <ListRow
                  icon="terminal"
                  title={r.name}
                  detail={r.about || r.kind}
                  below={<span className="text-caption text-ink-muted">Code <strong className="font-mono text-section text-ink">{r.code}</strong></span>}
                  action={(
                    <span className="flex gap-2">
                      <Btn variant="positive" loading={p.busy === r.id} onClick={() => p.onAccept(r)}>Accept</Btn>
                      <Btn variant="quiet" disabled={p.busy === r.id} onClick={() => p.onRefuse(r)}>Refuse</Btn>
                    </span>
                  )}
                />
              </div>
            ))}
          </RowGroup>
        </div>
      )}
    </div>
  );
}

/** The Overview's card around the place, fed by the door (`useAgentDoor`). */
export function ConnectAgentCard({ connected, className }: { connected: boolean; className: string }) {
  const door = useAgentDoor(connected);
  return (
    <Card icon="link" title={CONNECT_AGENT_PLACE} subtitle="For developers: let an AI agent you run talk and move through your companion." className={className}>
      <ConnectAgentPlace {...door} />
    </Card>
  );
}
