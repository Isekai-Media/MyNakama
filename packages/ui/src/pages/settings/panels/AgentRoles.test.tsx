import { beforeEach, expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';
const h = vi.hoisted(() => ({ state: [] as any[], slot: 0, effects: [] as Array<() => unknown>, get: vi.fn() }));
vi.mock('react', async (original) => ({ ...(await original<typeof import('react')>()),
  useState: (initial: any) => { const i = h.slot++; if (!(i in h.state)) h.state[i] = initial; return [h.state[i], (v: any) => { h.state[i] = v; }]; },
  useEffect: (fn: () => unknown) => { h.effects.push(fn); },
}));
vi.mock('../../../api/agents.ts', () => ({ getAgents: h.get }));
import { AgentRoles, roleLine } from './AgentRoles.tsx';

function elements(node: any): ReactElement<any>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!node || typeof node !== 'object') return [];
  // A kit component is called, so the elements it draws are found too.
  if (typeof node.type === 'function') return [node, ...elements(node.type(node.props))];
  return [node, ...elements(node.props?.children)];
}
const text = (n: ReactElement<any>): string => [n.props?.children].flat().filter((c) => typeof c === 'string').join('');
const role = (id: string, over: object = {}) => ({ id, label: id, sentence: `The ${id} does its job.`, tier: 'default', model: 'your chosen model', budget: { callsPerHour: 30, maxTokensPerCall: 800 }, callsToday: 4, active: true, ...over });

beforeEach(async () => {
  h.state = []; h.effects = [];
  h.get.mockReset().mockResolvedValue({ roles: [role('brain'), role('watcher', { tier: 'none', model: 'no model (rules)', budget: { callsPerHour: 0, maxTokensPerCall: 0 }, callsToday: 0 }), role('choreographer', { active: false })] });
  h.slot = 0; AgentRoles(); h.effects[0]!();
  await vi.waitFor(() => expect(h.state[0]).toBeTruthy());
});

it('one plain line per role: its model, its budget and today\'s calls', () => {
  expect(roleLine(role('brain') as never)).toBe('your chosen model · up to 30 calls an hour · 4 today');
  expect(roleLine(role('watcher', { tier: 'none', model: 'no model (rules)', budget: { callsPerHour: 0, maxTokensPerCall: 0 }, callsToday: 0 }) as never)).toBe('no model (rules) · free');
});

it('lists each role with its sentence; a role off on this profile says so', () => {
  h.slot = 0;
  const nodes = elements(AgentRoles());
  expect(nodes.some((n) => text(n) === 'The brain does its job.')).toBe(true);
  expect(nodes.some((n) => text(n) === 'The watcher does its job.')).toBe(true);
  expect(nodes.some((n) => text(n) === 'Off on this profile')).toBe(true);
});

it('says nothing of a memory analyst: brain topology S3 removed it', () => {
  h.slot = 0;
  expect(elements(AgentRoles()).some((n) => /analyst|rules, no model/i.test(text(n)))).toBe(false);
});
