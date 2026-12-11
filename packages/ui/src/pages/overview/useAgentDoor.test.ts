/** The place's one flow that talks to the door twice: Disconnect, then the list read again. */
import { expect, it, vi } from 'vitest';
import { disconnectAndRead } from './useAgentDoor.ts';
import type { AgentDoorView } from '../../api/plugins.ts';

const grant = { id: 'g1', name: 'Claude Code', kind: 'cli', grantedAt: 1, lastSeenAt: 2, declaredName: null, level: 'companion' as const, fullWhileStreaming: false, paused: false, muted: false, suspended: false };

it('disconnects through the door and answers the list as the door now holds it', async () => {
  const held: AgentDoorView = { requests: [], grants: [grant] };
  const api = { disconnect: vi.fn(async () => { held.grants = []; }), read: vi.fn(async () => held) };
  expect(await disconnectAndRead('g1', api)).toEqual({ requests: [], grants: [] });
  expect(api.disconnect).toHaveBeenCalledWith('g1');
});

it('a refused Disconnect never reads the agent as gone', async () => {
  const api = { disconnect: vi.fn(async () => { throw new Error('The agent could not be disconnected.'); }), read: vi.fn() };
  await expect(disconnectAndRead('g1', api)).rejects.toThrow('could not be disconnected');
  expect(api.read).not.toHaveBeenCalled();
});

it('Disconnect asks once: the first press on an agent asks, the press on its confirm acts, another agent asks again', async () => {
  const { askOnce } = await import('./useAgentDoor.ts');
  expect(askOnce(null, 'g1')).toBe('ask');
  expect(askOnce('g1', 'g1')).toBe('act');
  expect(askOnce('g2', 'g1')).toBe('ask');
});
