/** Settings → Brain's token economy: each role, its tier and model, its budget, today's calls. The roles are a fixture
 *  here, not the registry: the registry's rows are S2's (brain/agents/roles.ts), and this pins the route's own shape. */
import { expect, it } from 'vitest';
import Fastify from 'fastify';
import { agentsRoutes } from './agents.js';
import type { AgentRole } from '../../brain/agents/roles.js';
import { AgentUsage } from '../../brain/agents/usage.js';

const budget = { callsPerHour: 30, maxTokensPerCall: 800 };
const ROLES: AgentRole[] = [
  { id: 'watcher', label: 'Watcher', sentence: 'Reads the chat.', profiles: ['streamer'], tier: 'none', budget: { callsPerHour: 0, maxTokensPerCall: 0 }, module: 'chat-watcher' },
  { id: 'brain', label: 'Brain', sentence: 'Answers you.', profiles: ['streamer', 'desktop'], tier: 'default', budget, module: 'companion-brain' },
  { id: 'data', label: 'Data Scientist', sentence: 'Keeps the record.', profiles: ['streamer', 'desktop'], tier: 'small', budget, module: 'companion-brain' },
  { id: 'choreographer', label: 'Choreographer', sentence: 'Writes routines.', profiles: ['streamer'], tier: 'default', budget, module: 'choreographer' },
];

it("lists every role with its tier, the model it will use, its budget, today's calls and whether it runs", async () => {
  const usage = new AgentUsage();
  usage.record('brain');
  usage.record('brain');
  const app = Fastify();
  await agentsRoutes(app, { roles: ROLES, usage, moduleActive: (id) => id !== 'choreographer', smallModel: () => 'haiku' });
  const body = (await app.inject('/api/agents')).json();
  const by = Object.fromEntries(body.roles.map((r: { id: string }) => [r.id, r]));
  expect(Object.keys(by)).toEqual(['watcher', 'brain', 'data', 'choreographer']);
  expect(by.watcher.model).toBe('no model (rules)');
  expect(by.brain.model).toBe('your chosen model');
  expect(by.data.model).toBe('haiku');
  expect(by.brain.callsToday).toBe(2);
  expect(by.choreographer.active).toBe(false);
  await app.close();
});

it('with no small model known, a small-tier role says it uses the chosen model', async () => {
  const app = Fastify();
  await agentsRoutes(app, { roles: ROLES, usage: new AgentUsage(), moduleActive: () => true, smallModel: () => null });
  const body = (await app.inject('/api/agents')).json();
  expect(body.roles.find((r: { id: string }) => r.id === 'data').model).toBe('your chosen model');
  await app.close();
});

it('the memory analyst is gone: no analystModel switch and no analyst row', async () => {
  const app = Fastify();
  await agentsRoutes(app, { roles: ROLES, usage: new AgentUsage(), moduleActive: () => true, smallModel: () => null });
  const body = (await app.inject('/api/agents')).json();
  expect(body).not.toHaveProperty('analystModel');
  expect(body.roles.map((r: { id: string }) => r.id)).not.toContain('analyst');
  await app.close();
});
