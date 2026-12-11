/** The shell reports the OS idle time once a minute (a count, nothing else); the nudger decides. */
import { expect, it, vi } from 'vitest';
import Fastify from 'fastify';
import { wellbeingRoutes } from './wellbeing.js';

it('takes one idle-time sample and answers whether a stretch was queued', async () => {
  const sample = vi.fn(async () => true);
  const app = Fastify();
  await wellbeingRoutes(app, { sample });
  const res = await app.inject({ method: 'POST', url: '/api/wellbeing/activity', payload: { idleMs: 4200 } });
  expect(res.statusCode).toBe(200);
  expect(res.json()).toEqual({ stretched: true });
  expect(sample).toHaveBeenCalledWith(expect.any(Number), 4200);
  await app.close();
});

it.each([{}, { idleMs: -1 }, { idleMs: 'a' }, { idleMs: Number.MAX_SAFE_INTEGER + 1 }])('refuses %j', async (payload) => {
  const sample = vi.fn();
  const app = Fastify();
  await wellbeingRoutes(app, { sample });
  const res = await app.inject({ method: 'POST', url: '/api/wellbeing/activity', payload });
  expect(res.statusCode).toBe(400);
  expect(sample).not.toHaveBeenCalled();
  await app.close();
});

it('passes the foreground kind along when the shell knows it, and ignores one it does not know', async () => {
  const sample = vi.fn(async () => false);
  const app = Fastify();
  await wellbeingRoutes(app, { sample });
  await app.inject({ method: 'POST', url: '/api/wellbeing/activity', payload: { idleMs: 10, foreground: 'game' } });
  expect(sample).toHaveBeenLastCalledWith(expect.any(Number), 10, 'game');
  const res = await app.inject({ method: 'POST', url: '/api/wellbeing/activity', payload: { idleMs: 10, foreground: 'C:/Games/thing.exe' } });
  expect(res.statusCode).toBe(200);
  expect(sample).toHaveBeenLastCalledWith(expect.any(Number), 10);
  await app.close();
});
