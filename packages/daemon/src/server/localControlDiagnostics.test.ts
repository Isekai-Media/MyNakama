import Fastify from 'fastify';
import { afterEach, expect, it, vi } from 'vitest';
import { installLocalControlGuard } from './localControl.js';

afterEach(() => vi.restoreAllMocks());

async function fixture() {
  const app = Fastify();
  const warn = vi.spyOn(app.log, 'warn');
  installLocalControlGuard(app, { host: '127.0.0.1', port: 3737 });
  app.get('/probe', () => ({ ok: true }));
  return { app, warn };
}

it('names refused origins and hosts without including payloads or other headers', async () => {
  const { app, warn } = await fixture();
  try {
    expect((await app.inject({ url: '/probe?secret=hidden', headers: { host: 'localhost', origin: 'https://evil.example', authorization: 'secret' } })).statusCode).toBe(403);
    expect(warn).toHaveBeenCalledWith({ origin: 'https://evil.example', host: 'localhost', reason: 'origin_not_allowed' }, 'Local control request refused');
    expect((await app.inject({ url: '/probe', headers: { host: 'evil.example' } })).statusCode).toBe(403);
    expect(warn).toHaveBeenLastCalledWith({ origin: undefined, host: 'evil.example', reason: 'host_not_loopback' }, 'Local control request refused');
    expect(JSON.stringify(warn.mock.calls)).not.toContain('secret');
  } finally { await app.close(); }
});

it('caps repeat warnings for an origin across hosts and reasons, then permits a new window', async () => {
  const { app, warn } = await fixture();
  const now = vi.spyOn(Date, 'now').mockReturnValue(1000);
  try {
    for (let i = 0; i < 10; i++) await app.inject({ url: '/probe', headers: { host: i % 2 ? 'evil.example' : 'localhost', origin: 'https://evil.example' } });
    expect(warn).toHaveBeenCalledTimes(1);
    await app.inject({ url: '/probe', headers: { host: 'localhost', origin: 'https://other.example' } });
    expect(warn).toHaveBeenCalledTimes(2);
    now.mockReturnValue(61000);
    await app.inject({ url: '/probe', headers: { host: 'localhost', origin: 'https://evil.example' } });
    expect(warn).toHaveBeenCalledTimes(3);
  } finally { await app.close(); }
});

it('bounds warnings from rotating hostile origins without evicting repeat suppression', async () => {
  const { app, warn } = await fixture();
  vi.spyOn(Date, 'now').mockReturnValue(1000);
  try {
    for (let i = 0; i < 270; i++) await app.inject({ url: '/probe', headers: { host: 'localhost', origin: `https://host-${i}.example` } });
    expect(warn).toHaveBeenCalledTimes(256);
    await app.inject({ url: '/probe', headers: { host: 'localhost', origin: 'https://host-0.example' } });
    expect(warn).toHaveBeenCalledTimes(256);
  } finally { await app.close(); }
});

it('names a rejected preflight and leaves successful requests silent', async () => {
  const { app, warn } = await fixture();
  try {
    expect((await app.inject({ method: 'OPTIONS', url: '/probe', headers: { host: 'localhost', origin: 'http://localhost:1421', 'access-control-request-method': 'PATCH' } })).statusCode).toBe(403);
    expect(warn).toHaveBeenCalledWith({ origin: 'http://localhost:1421', host: 'localhost', reason: 'preflight_not_allowed' }, 'Local control request refused');
    expect((await app.inject({ url: '/probe', headers: { host: 'localhost' } })).statusCode).toBe(200);
    expect(warn).toHaveBeenCalledTimes(1);
  } finally { await app.close(); }
});
