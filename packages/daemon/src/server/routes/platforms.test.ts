/**
 * The GetBroadcaster frames here carry placeholders in the shape this install answered on 2026-11-05
 * (Streamer.bot 1.0.7, read-only): `{ id, platforms, connected, disconnected, status }`. The docs page
 * for the request is empty, so that read is the source.
 */
import Fastify from 'fastify';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DoActionResult } from '../../stream/streamerBot/client.js';
import { installLocalControlGuard } from '../localControl.js';
import { PLATFORMS_CACHE_MS, PLATFORMS_READ_TIMEOUT_MS, platformsRoutes, type PlatformsView } from './platforms.js';

const HOST = '127.0.0.1:3737';
const ALL_UNKNOWN = { twitch: 'unknown', youtube: 'unknown', kick: 'unknown' };

let app: ReturnType<typeof Fastify>;
let clock: number;
let readBroadcaster: ReturnType<typeof vi.fn<(timeoutMs: number) => Promise<DoActionResult>>>;
let subscriptionWarning: string | undefined;

function answered(data: Record<string, unknown>): DoActionResult {
  return { ok: true, status: 'ok', data };
}

async function read(): Promise<PlatformsView> {
  const res = await app.inject({ method: 'GET', url: '/api/platforms', headers: { host: HOST } });
  expect(res.statusCode).toBe(200);
  return res.json() as PlatformsView;
}

beforeEach(async () => {
  clock = 1_000_000;
  subscriptionWarning = undefined;
  readBroadcaster = vi.fn<(timeoutMs: number) => Promise<DoActionResult>>();
  app = Fastify();
  installLocalControlGuard(app, { host: '127.0.0.1', port: 3737 });
  await platformsRoutes(app, { sb: { readBroadcaster, get subscriptionWarning() { return subscriptionWarning; } }, now: () => clock });
});
afterEach(async () => { await app.close(); });

describe('GET /api/platforms - the states', () => {
  it('serves the connector warning even when platform session discovery fails, then clears on refresh', async () => {
    subscriptionWarning = 'Streamer.bot is connected without these events: Kick.KicksGifted.';
    readBroadcaster.mockResolvedValue({ ok: false });
    expect((await read()).subscriptionWarning).toBe(subscriptionWarning);
    subscriptionWarning = undefined;
    clock += PLATFORMS_CACHE_MS;
    expect((await read()).subscriptionWarning).toBeUndefined();
  });
  it('names each platform from what Streamer.bot answered', async () => {
    readBroadcaster.mockResolvedValue(answered({ connected: ['twitch', 'kick'], disconnected: ['youtube'] }));
    const view = await read();
    expect(view.platforms).toEqual({ twitch: 'connected', youtube: 'disconnected', kick: 'connected' });
    expect(view.answered).toBe(true);
    expect(view.readAt).toBe(clock);
  });

  it('a platform in neither list is unknown, never assumed', async () => {
    readBroadcaster.mockResolvedValue(answered({ connected: ['twitch'], disconnected: [] }));
    expect((await read()).platforms).toEqual({ twitch: 'connected', youtube: 'unknown', kick: 'unknown' });
  });

  it.each([
    ['not connected', { ok: false, error: 'not_connected' }],
    ['timed out', { ok: false, error: 'no_response_timeout' }],
    ['refused', { ok: false, status: 'error', error: 'sb_error' }],
  ] as Array<[string, DoActionResult]>)('every platform is unknown when Streamer.bot is %s', async (_name, result) => {
    readBroadcaster.mockResolvedValue(result);
    expect(await read()).toMatchObject({ platforms: ALL_UNKNOWN, answered: false });
  });

  it('every platform is unknown when the read itself throws', async () => {
    readBroadcaster.mockRejectedValue(new Error('placeholder failure'));
    expect(await read()).toMatchObject({ platforms: ALL_UNKNOWN, answered: false });
  });

  it.each([
    ['no lists', {}],
    ['a string for a list', { connected: 'twitch', disconnected: 'kick' }],
    ['a number in a list', { connected: [1], disconnected: [null] }],
  ])('a malformed answer reads unknown: %s', async (_name, data) => {
    readBroadcaster.mockResolvedValue(answered(data));
    expect((await read()).platforms).toEqual(ALL_UNKNOWN);
  });

  it('a platform in both lists is unknown, not whichever came first', async () => {
    readBroadcaster.mockResolvedValue(answered({ connected: ['kick'], disconnected: ['kick'] }));
    expect((await read()).platforms.kick).toBe('unknown');
  });

  it('never carries an identity or an unexpected name to the page', async () => {
    readBroadcaster.mockResolvedValue(answered({
      connected: ['twitch', 'placeholder-injected-platform'],
      disconnected: [],
      platforms: { twitch: { broadcastUserName: 'placeholder-name', broadcastUserId: 'placeholder-id' } },
    }));
    const body = JSON.stringify(await read());
    expect(body).not.toContain('placeholder-name');
    expect(body).not.toContain('placeholder-id');
    expect(body).not.toContain('placeholder-injected-platform');
  });
});

describe('GET /api/platforms - a refresh must not hammer Streamer.bot', () => {
  beforeEach(() => {
    readBroadcaster.mockResolvedValue(answered({ connected: ['twitch'], disconnected: [] }));
  });

  it('asks with the named timeout', async () => {
    await read();
    expect(readBroadcaster).toHaveBeenCalledWith(PLATFORMS_READ_TIMEOUT_MS);
  });

  it('serves from the cache inside the window', async () => {
    await read();
    clock += PLATFORMS_CACHE_MS - 1;
    await read();
    expect(readBroadcaster).toHaveBeenCalledTimes(1);
  });

  it('asks again once the window has passed', async () => {
    await read();
    clock += PLATFORMS_CACHE_MS;
    await read();
    expect(readBroadcaster).toHaveBeenCalledTimes(2);
  });

  it('an unknown answer is cached too, so a silent Streamer.bot is not asked in a loop', async () => {
    readBroadcaster.mockResolvedValue({ ok: false, error: 'no_response_timeout' });
    await read();
    await read();
    expect(readBroadcaster).toHaveBeenCalledTimes(1);
  });

  it('requests that arrive together share one read', async () => {
    let finish: (r: DoActionResult) => void = () => {};
    readBroadcaster.mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
    const pending = [read(), read(), read()];
    await vi.waitFor(() => expect(readBroadcaster).toHaveBeenCalled());
    finish(answered({ connected: ['kick'], disconnected: [] }));
    const views = await Promise.all(pending);
    expect(readBroadcaster).toHaveBeenCalledTimes(1);
    expect(views.map((v) => v.platforms.kick)).toEqual(['connected', 'connected', 'connected']);
  });
});

describe('GET /api/platforms - the boundary', () => {
  it('a foreign origin is refused, and Streamer.bot is not asked', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/platforms',
      headers: { host: HOST, origin: 'https://example.invalid' },
    });
    expect(res.statusCode).toBe(403);
    expect(readBroadcaster).not.toHaveBeenCalled();
  });

  it('is a read: no other method answers', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/platforms', headers: { host: HOST } });
    expect(res.statusCode).toBe(404);
  });
});
