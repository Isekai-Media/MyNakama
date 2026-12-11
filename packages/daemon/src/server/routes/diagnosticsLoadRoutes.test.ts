/** GET /api/diagnostics/load and the shell's POST /api/diagnostics/load-steps. */
import { afterEach, beforeEach, expect, it } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import { diagnosticsLoadRoutes, MAX_POSTED_STEPS } from './diagnosticsLoad.js';
import { LoadTimeline } from '../../diagnostics/loadTimeline.js';

let app: FastifyInstance, timeline: LoadTimeline, lines: string[];
const shellStep = (step: string, over: Record<string, unknown> = {}) => ({
  v: 1, evt: 'loadStep', source: 'shell', run: 'shell-1', step, startEpochMs: 1_000, durationMs: 40, ...over,
});
beforeEach(async () => {
  lines = [];
  timeline = new LoadTimeline({ log: (l) => lines.push(l) });
  app = Fastify();
  await diagnosticsLoadRoutes(app, { timeline });
});
afterEach(async () => { await app.close(); });

it('serves every source, empty ones included', async () => {
  const body = (await app.inject('/api/diagnostics/load')).json();
  expect(body).toEqual({ v: 1, sources: { overlay: [], studio: [], daemon: [], shell: [] } });
});

it("takes the shell's steps, logs each, and serves them back", async () => {
  const res = await app.inject({ method: 'POST', url: '/api/diagnostics/load-steps', payload: { steps: [shellStep('shell.setup'), shellStep('daemon.healthy', { durationMs: 812.4 })] } });
  expect(res.statusCode).toBe(200);
  expect(res.json()).toEqual({ accepted: 2, refused: 0 });
  expect(lines).toEqual(['[load] shell shell.setup 40 ms', '[load] shell daemon.healthy 812 ms']);
  const body = (await app.inject('/api/diagnostics/load')).json();
  expect(body.sources.shell[0].steps.map((s: { step: string }) => s.step)).toEqual(['shell.setup', 'daemon.healthy']);
});

it('refuses field by field: a bad step or another source is counted, the good ones kept', async () => {
  const res = await app.inject({ method: 'POST', url: '/api/diagnostics/load-steps', payload: { steps: [shellStep('shell.setup'), shellStep('x', { durationMs: -1 }), shellStep('y', { source: 'daemon' })] } });
  expect(res.json()).toEqual({ accepted: 1, refused: 2 });
});

it.each([
  ['no steps list', {}],
  ['an empty list', { steps: [] }],
  ['too many steps', { steps: Array.from({ length: MAX_POSTED_STEPS + 1 }, (_, i) => shellStep(`s.n${i}`)) }],
])('answers 400 for %s', async (_name, payload) => {
  const res = await app.inject({ method: 'POST', url: '/api/diagnostics/load-steps', payload });
  expect(res.statusCode).toBe(400);
});

it('answers 400 when every step is refused', async () => {
  const res = await app.inject({ method: 'POST', url: '/api/diagnostics/load-steps', payload: { steps: [shellStep('bad step')] } });
  expect(res.statusCode).toBe(400);
  expect(res.json()).toMatchObject({ accepted: 0, refused: 1 });
});
