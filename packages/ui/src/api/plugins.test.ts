/** The plugin door's window as the Overview reads it: the door's own routes, used as they stand. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  ACCEPT_FAILED, AGENTS_FAILED, CONNECT_TEXT_FAILED, DISCONNECT_FAILED, REQUEST_GONE,
  acceptRequest, disconnectAgent, getAgentDoor, getConnectText, refuseRequest,
} from './plugins.ts';

vi.mock('../lib/daemon.ts', () => ({ daemonHttpUrl: (path: string) => `http://d${path}` }));

const calls: Array<{ url: string; method: string; body?: unknown }> = [];
let answer: () => Response;
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

beforeEach(() => {
  calls.length = 0;
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url, method: init?.method ?? 'GET', body: init?.body ? JSON.parse(String(init.body)) : undefined });
    return answer();
  }));
});
afterEach(() => vi.unstubAllGlobals());

it('reads the connect text the door writes, and refuses an empty or failed answer', async () => {
  answer = () => new Response('# Connect to Sable, a Nakama companion\n', { status: 200 });
  expect(await getConnectText()).toContain('Connect to Sable');
  expect(calls[0]).toMatchObject({ url: 'http://d/plugin/connect', method: 'GET' });
  answer = () => new Response('  ', { status: 200 });
  await expect(getConnectText()).rejects.toThrow(CONNECT_TEXT_FAILED);
  answer = () => new Response('x', { status: 500 });
  await expect(getConnectText()).rejects.toThrow(CONNECT_TEXT_FAILED);
});

it('reads the waiting requests and the grants from GET /api/plugins, an odd body read as none', async () => {
  answer = () => json(200, { requests: [{ id: 'r1', code: '1234' }], grants: [{ id: 'g1', name: 'Claude Code' }] });
  expect(await getAgentDoor()).toMatchObject({ requests: [{ id: 'r1', code: '1234' }], grants: [{ id: 'g1' }] });
  answer = () => json(200, {});
  expect(await getAgentDoor()).toEqual({ requests: [], grants: [] });
  answer = () => json(403, { error: 'panel_only' });
  await expect(getAgentDoor()).rejects.toThrow(AGENTS_FAILED);
});

it('accepts with the code the window showed, and says plainly when the request is gone', async () => {
  answer = () => json(200, { grant: { id: 'g1', name: 'Claude Code' } });
  expect(await acceptRequest('r 1', '0420')).toMatchObject({ id: 'g1' });
  expect(calls[0]).toEqual({ url: 'http://d/api/plugins/requests/r%201/accept', method: 'POST', body: { code: '0420' } });
  for (const status of [404, 410]) {
    answer = () => json(status, { error: 'expired' });
    await expect(acceptRequest('r1', '0420')).rejects.toThrow(REQUEST_GONE);
  }
  answer = () => json(409, { error: 'wrong_code' });
  await expect(acceptRequest('r1', '0420')).rejects.toThrow(ACCEPT_FAILED);
});

it('refuses through the door, a request already gone being refused already', async () => {
  answer = () => json(200, { ok: true });
  await refuseRequest('r1');
  expect(calls[0]).toMatchObject({ url: 'http://d/api/plugins/requests/r1/refuse', method: 'POST' });
  answer = () => json(410, { error: 'expired' });
  await expect(refuseRequest('r1')).resolves.toBeUndefined();
});

it('disconnects with DELETE /api/plugins/:id; a grant the door no longer holds is already disconnected', async () => {
  answer = () => json(200, { ok: true });
  await disconnectAgent('g1');
  expect(calls[0]).toMatchObject({ url: 'http://d/api/plugins/g1', method: 'DELETE' });
  answer = () => json(404, { error: 'not_found' });
  await expect(disconnectAgent('g1')).resolves.toBeUndefined();
});

it('fails plainly when the daemon has no revoke route (the server\'s own 404) or refuses', async () => {
  answer = () => json(404, { message: 'Route DELETE:/api/plugins/g1 not found', error: 'Not Found', statusCode: 404 });
  await expect(disconnectAgent('g1')).rejects.toThrow(DISCONNECT_FAILED);
  answer = () => json(403, { error: 'panel_only' });
  await expect(disconnectAgent('g1')).rejects.toThrow(DISCONNECT_FAILED);
});
