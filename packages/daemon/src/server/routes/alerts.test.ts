import Fastify from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AlertRing, MAX_ALERTS } from '../../stream/alerts/ring.js';
import { EventBus } from '../../core/eventBus.js';
import type { AlertEvent } from '../../core/events.js';
import { installLocalControlGuard } from '../localControl.js';
import { alertsRoutes } from './alerts.js';

const HOST = '127.0.0.1:3737';
let app: ReturnType<typeof Fastify>;
let bus: EventBus;

function publish(count: number): void {
  for (let n = 1; n <= count; n++) {
    bus.publish({ type: 'alert', kind: 'raid', platform: 'kick', user: `viewer${n}`, ts: n } satisfies AlertEvent);
  }
}

async function read(query = ''): Promise<AlertEvent[]> {
  const res = await app.inject({ method: 'GET', url: `/api/alerts${query}`, headers: { host: HOST } });
  expect(res.statusCode).toBe(200);
  return (res.json() as { alerts: AlertEvent[] }).alerts;
}

beforeEach(async () => {
  bus = new EventBus();
  app = Fastify();
  installLocalControlGuard(app, { host: '127.0.0.1', port: 3737 });
  await alertsRoutes(app, { ring: new AlertRing(bus) });
});
afterEach(async () => { await app.close(); });

describe('GET /api/alerts', () => {
  it('returns the history oldest first, keeping test', async () => {
    publish(2);
    bus.publish({ type: 'alert', kind: 'follow', platform: 'twitch', user: 'tester', ts: 3, test: true });
    const alerts = await read();
    expect(alerts.map((a) => a.ts)).toEqual([1, 2, 3]);
    expect(alerts[2]?.test).toBe(true);
  });

  it('is empty before any alert, which is what a restarted daemon reads', async () => {
    expect(await read()).toEqual([]);
  });

  it('a limit returns the newest lines, oldest first', async () => {
    publish(5);
    expect((await read('?limit=2')).map((a) => a.ts)).toEqual([4, 5]);
  });

  it('caps a limit above the ring at the ring', async () => {
    publish(MAX_ALERTS + 1);
    expect(await read(`?limit=${MAX_ALERTS * 10}`)).toHaveLength(MAX_ALERTS);
  });

  it.each(['abc', '', '-3', '0', '1.5', 'Infinity', '1e9;drop'])('a bad limit (%s) falls back to the default', async (limit) => {
    publish(3);
    expect(await read(`?limit=${encodeURIComponent(limit)}`)).toHaveLength(3);
  });

  it('sits inside the local-control boundary: a foreign origin is refused', async () => {
    publish(1);
    const res = await app.inject({
      method: 'GET',
      url: '/api/alerts',
      headers: { host: HOST, origin: 'https://example.invalid' },
    });
    expect(res.statusCode).toBe(403);
    expect(res.body).not.toContain('viewer1');
  });

  it('is a read: no other method answers', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/alerts', headers: { host: HOST } });
    expect(res.statusCode).toBe(404);
  });
});
