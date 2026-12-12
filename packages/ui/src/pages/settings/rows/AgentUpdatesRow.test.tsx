/**
 * General → Voice → Agent updates: the saved choice, the default when none is saved, and a pick
 * written as `conversation.agentUpdates`.
 */
import { beforeEach, expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';
import { AGENT_UPDATES_DEFAULT } from '@nakama/contracts/plugin';
const h = vi.hoisted(() => ({ agentUpdates: undefined as unknown, save: vi.fn() }));
vi.mock('../../../store/settings.ts', () => ({
  useSettings: (pick: (s: any) => unknown) => pick({ snapshot: { settings: { conversation: { agentUpdates: h.agentUpdates } } }, save: h.save }),
}));
import { Segmented } from '@nakama/kit';
import { AgentUpdatesRow } from './AgentUpdatesRow.tsx';

function elements(node: any): ReactElement<any>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!node || typeof node !== 'object') return [];
  if (typeof node.type === 'function' && node.type !== Segmented) return elements(node.type(node.props));
  return [node, ...elements(node.props?.children), ...(node.props?.control ? elements(node.props.control) : [])];
}

beforeEach(() => { h.agentUpdates = undefined; h.save.mockReset().mockResolvedValue(undefined); });

it('an unset choice shows three beats, and a pick saves that one value', () => {
  const row = elements(AgentUpdatesRow()).find((n) => n.type === Segmented)!;
  expect(row.props.label).toBe('Agent updates');
  expect(row.props.value).toBe(AGENT_UPDATES_DEFAULT);
  expect(row.props.isDefault).toBe(true);
  expect(row.props.choices.map((c: { id: string }) => c.id)).toEqual(['start, middle and end', 'end only']);
  row.props.onPick('end only');
  expect(h.save).toHaveBeenCalledWith({ conversation: { agentUpdates: 'end only' } });
});

it('a stored end-only choice is shown, and it is not the default', () => {
  h.agentUpdates = 'end only';
  const row = elements(AgentUpdatesRow()).find((n) => n.type === Segmented)!;
  expect(row.props.value).toBe('end only');
  expect(row.props.isDefault).toBe(false);
});
