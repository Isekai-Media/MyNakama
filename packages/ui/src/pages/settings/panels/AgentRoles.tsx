import { useEffect, useState } from 'react';
import { Card, StatusPill } from '@nakama/kit';
import { getAgents, type AgentRoleView, type AgentsSnapshot } from '../../../api/agents.ts';

const OFF_HERE = 'Off on this profile';

/** "your chosen model · up to 30 calls an hour · 4 today", or "no model (rules) · free". */
export function roleLine(role: AgentRoleView): string {
  if (role.budget.callsPerHour === 0) return `${role.model} · free`;
  return `${role.model} · up to ${role.budget.callsPerHour} calls an hour · ${role.callsToday} today`;
}

/** Settings → More → Brain: the token economy, one plain sentence per role (read-only). */
export function AgentRoles() {
  const [snapshot, setSnapshot] = useState<AgentsSnapshot | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    getAgents(controller.signal).then(setSnapshot, () => setSnapshot(null));
    return () => controller.abort();
  }, []);

  if (!snapshot) return null;
  return (
    <Card icon="zap" title="What thinks, and what it costs">
      <ul className="flex flex-col gap-3">
        {snapshot.roles.map((r) => (
          <li key={r.id} className="flex flex-col gap-1">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className={r.active ? 'text-body font-medium text-ink' : 'text-body font-medium text-ink-muted'}>{r.label}</span>
              {r.active ? <span className="text-caption text-ink-muted">{roleLine(r)}</span> : <StatusPill tone="idle" label={OFF_HERE} />}
            </div>
            <p className="text-caption text-ink-muted">{r.sentence}</p>
          </li>
        ))}
      </ul>
    </Card>
  );
}
