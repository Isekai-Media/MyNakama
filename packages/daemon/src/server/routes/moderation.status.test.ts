import Fastify from 'fastify';
import { expect, it, vi } from 'vitest';
import { moderationRoutes } from './moderation.js';
import { createModerationGate } from '../../security/moderation/gate.js';
import { createModerationLogSink } from '../../security/moderation/logSink.js';

it('reads the actual sink count, fixed action subset and boot audit health without executing', async () => {
  const execute = vi.fn(async () => ({ ok: true }));
  const sink = createModerationLogSink({ logger: { info: vi.fn() }, bus: { publish: vi.fn() }, audit: { write: () => { throw Error('fixture'); } } });
  const gate = createModerationGate({ secret: new Uint8Array(32).fill(7), log: sink.write, auditDown: sink.auditDown, execute });
  const readActions = vi.fn(async () => ({ ok: true, data: { actions: [{ name: 'Nakama Kick Timeout', enabled: true }, { name: 'private-fixture-action', enabled: true }] } }));
  const app = Fastify();
  await moderationRoutes(app, { gate, readActions, unprovenAttempts: sink.unprovenAttempts });
  try {
    await app.inject({ method: 'POST', url: '/api/moderation/action', payload: { request: { targetName: '<img src=x>' } } });
    const response = await app.inject('/api/moderation/status');
    expect(response.json()).toEqual({ enabled: true, auditDown: true, unprovenAttempts: 1, known: true,
      available: { twitch: [], kick: ['timeout'], youtube: [] } });
    expect(response.body).not.toContain('private-fixture-action');
    expect(response.body).not.toContain('<img');
    expect(execute).not.toHaveBeenCalled();
    await app.inject('/api/moderation/status');
    expect(readActions).toHaveBeenCalledTimes(1);
  } finally { await app.close(); }
});
