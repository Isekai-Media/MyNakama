/** The agent's status on the Overview: three things, who it is with its level, whether it listens, Disconnect. */
import { expect, it } from 'vitest';
import { afterDisconnect, agentStatus, agentsShown, LEVEL_WORDS } from './agentStatus.ts';
import type { AgentDoorView, AgentGrant } from '../../api/plugins.ts';

const grant = (over: Partial<AgentGrant> = {}): AgentGrant => ({
  id: 'g1', name: 'Claude Code', kind: 'cli', grantedAt: 1, lastSeenAt: 2, declaredName: null, level: 'companion',
  fullWhileStreaming: false, paused: false, muted: false, suspended: false, ...over,
});

it('names the agent and its grant level in plain words', () => {
  expect(agentStatus(grant())).toMatchObject({ id: 'g1', name: 'Claude Code', level: LEVEL_WORDS.companion });
  expect(agentStatus(grant({ level: 'full' })).level).toBe(LEVEL_WORDS.full);
  expect(LEVEL_WORDS).toEqual({ companion: 'Companion level', full: 'Full access' });
});

it('says whether it is listening: on unless the user paused it or it changed since approved', () => {
  expect(agentStatus(grant())).toMatchObject({ listening: true, state: { tone: 'ok', label: 'Listening' } });
  expect(agentStatus(grant({ muted: true })).listening).toBe(true);
  expect(agentStatus(grant({ paused: true }))).toMatchObject({ listening: false, state: { tone: 'idle', label: 'Paused' } });
  expect(agentStatus(grant({ suspended: true }))).toMatchObject({ listening: false, state: { tone: 'warning', label: 'Waiting for you' } });
});

it('shows nothing when no agent has ever been paired, or before the door is read', () => {
  expect(agentsShown(null)).toEqual([]);
  expect(agentsShown({ requests: [], grants: [] })).toEqual([]);
  expect(agentsShown({ requests: [], grants: [grant()] }).map((a) => a.name)).toEqual(['Claude Code']);
});

it('after Disconnect the agent is gone from the view, and the others stay', () => {
  const view: AgentDoorView = { requests: [], grants: [grant(), grant({ id: 'g2', name: 'Codex' })] };
  expect(agentsShown(afterDisconnect(view, 'g1')).map((a) => a.name)).toEqual(['Codex']);
  expect(agentsShown(afterDisconnect(afterDisconnect(view, 'g1'), 'g2'))).toEqual([]);
  expect(afterDisconnect(null, 'g1')).toBeNull();
});
