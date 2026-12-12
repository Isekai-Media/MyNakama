/**
 * The plugin door's routes (acceptance 3 to 6), on a bare Fastify: the panel proof's
 * part is pinned by `server/panelProof.test.ts` and the hostile cases by `plugins/hostile/doorRoutes.test.ts`.
 */
import Fastify, { type FastifyInstance } from 'fastify';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { PersonaConfig } from '../../personas/types.js';
import { PAIRING_CODE, PLUGIN_REQUEST_TTL_MS } from '@nakama/contracts/plugin';
import { DoorStore } from '../../plugins/door/doorStore.js';
import { connectText, doorFacts } from '../../plugins/door/connectText.js';
import { pluginRoutes } from './plugins.js';

const PORT = 3749;
const persona = (name: string, displayName?: string) => ({ id: 'p1', name, ...(displayName ? { displayName } : {}) }) as unknown as PersonaConfig;
let app: FastifyInstance | null = null;
let dir = '';

afterEach(async () => {
  await app?.close();
  app = null;
  if (dir) await rm(dir, { recursive: true, force: true });
  dir = '';
});

async function serve(opts: { personas?: PersonaConfig[]; running?: PersonaConfig; connectFile?: string; store?: DoorStore } = {}) {
  app = Fastify();
  const store = opts.store ?? DoorStore.inMemory();
  await pluginRoutes(app, {
    door: { store, ...(opts.connectFile ? { connectFile: opts.connectFile } : {}) },
    personas: { list: async () => opts.personas ?? [] },
    manager: { list: () => (opts.running ? [{ state: 'running', persona: opts.running }] : []) as never },
    port: PORT,
  });
  return { app, store };
}

const ask = (a: FastifyInstance, payload: unknown) => a.inject({ method: 'POST', url: '/plugin/requests', payload: payload as object });

describe('D1 and D2', () => {
  it('connect is the markdown text, door the same facts as JSON, both naming the active companion', async () => {
    const { app: a } = await serve({ personas: [persona('stored')], running: persona('ember', 'Ember') });
    const connect = await a.inject({ method: 'GET', url: '/plugin/connect' });
    expect(connect.statusCode).toBe(200);
    expect(connect.headers['content-type']).toContain('text/markdown');
    const facts = doorFacts({ companion: 'Ember', baseUrl: `http://127.0.0.1:${PORT}` });
    expect(connect.body).toBe(connectText(facts));
    const door = await a.inject({ method: 'GET', url: '/plugin/door' });
    expect(door.json()).toEqual(JSON.parse(JSON.stringify(facts)));
  });
  it('with no running persona the stored one names the companion', async () => {
    const { app: a } = await serve({ personas: [persona('Kai')] });
    expect((await a.inject({ method: 'GET', url: '/plugin/door' })).json().companion).toBe('Kai');
  });
  it('connect.md on disk is D1\'s text, written at start', async () => {
    dir = await mkdtemp(join(tmpdir(), 'nakama-plugins-'));
    const file = join(dir, 'connect.md');
    const { app: a } = await serve({ personas: [persona('Kai')], connectFile: file });
    const body = (await a.inject({ method: 'GET', url: '/plugin/connect' })).body;
    for (let i = 0; i < 50 && (await readFile(file, 'utf8').catch(() => '')) !== body; i++) await new Promise((r) => setTimeout(r, 10));
    expect(await readFile(file, 'utf8')).toBe(body);
  });
});

describe('D3: ask', () => {
  it('takes { name, kind, about } and answers 201 { id, claim, code }', async () => {
    const { app: a } = await serve();
    const res = await ask(a, { name: 'Bot', kind: 'cli', about: 'helps' });
    expect(res.statusCode).toBe(201);
    const body = res.json() as Record<string, string>;
    expect(Object.keys(body).sort()).toEqual(['claim', 'code', 'id']);
    expect(body.code).toMatch(PAIRING_CODE);
  });
  it('refuses any other field, a non-string field, a non-object body and an empty name (H5)', async () => {
    const { app: a } = await serve();
    for (const payload of [
      { name: 'Bot', level: 'full' }, { name: 'Bot', scope: 'notes' }, { name: 'Bot', source: 'streamer-voice' }, { name: 'Bot', token: 'x' },
      { name: 'Bot', kind: 3 }, { name: ['Bot'] }, ['Bot'], { name: '<>' }, {},
    ]) expect((await ask(a, payload)).statusCode, JSON.stringify(payload)).toBe(400);
  });
  it('answers 429 once the waiting list is full', async () => {
    const { app: a } = await serve();
    const codes: number[] = [];
    for (let i = 0; i < 5; i++) codes.push((await ask(a, { name: `Bot ${i}` })).statusCode);
    expect(codes).toEqual([201, 201, 201, 429, 429]);
  });
});

describe('D4 and W1 to W3', () => {
  it('the whole flow: waiting, the window lists it with its code, accept with the code, the token once', async () => {
    const { app: a } = await serve();
    const { id, claim, code } = (await ask(a, { name: 'Bot', kind: 'cli', about: 'helps' })).json() as Record<string, string>;
    const poll = () => a.inject({ method: 'GET', url: `/plugin/requests/${id}`, headers: { 'x-claim': claim } });
    expect((await poll()).json()).toEqual({ status: 'waiting' });
    const listed = (await a.inject({ method: 'GET', url: '/api/plugins' })).json() as { requests: Array<Record<string, unknown>>; grants: unknown[] };
    expect(listed.requests).toEqual([expect.objectContaining({ id, name: 'Bot', kind: 'cli', about: 'helps', code })]);
    expect(listed.grants).toEqual([]);

    const accepted = await a.inject({ method: 'POST', url: `/api/plugins/requests/${id}/accept`, payload: { code } });
    expect(accepted.statusCode).toBe(200);
    expect(accepted.json().grant).toMatchObject({ name: 'Bot', level: 'companion' });
    const first = (await poll()).json() as { status: string; token?: string };
    expect(first.status).toBe('accepted');
    expect(first.token).toMatch(/^[A-Za-z0-9_-]{40,}$/);
    expect((await poll()).json()).toEqual({ status: 'accepted' });

    const after = (await a.inject({ method: 'GET', url: '/api/plugins' })).body;
    expect(after).not.toContain('tokenHash');
    expect(after).not.toContain(first.token);
  });
  it('a wrong claim and an unknown id are the same 404', async () => {
    const { app: a } = await serve();
    const { id } = (await ask(a, { name: 'Bot' })).json() as Record<string, string>;
    const wrong = await a.inject({ method: 'GET', url: `/plugin/requests/${id}`, headers: { 'x-claim': 'nope' } });
    const none = await a.inject({ method: 'GET', url: `/plugin/requests/${id}` });
    const unknown = await a.inject({ method: 'GET', url: '/plugin/requests/zzz', headers: { 'x-claim': 'nope' } });
    for (const r of [wrong, none, unknown]) { expect(r.statusCode).toBe(404); expect(r.json()).toEqual({ error: 'not_found' }); }
  });
  it('accept without the right code is refused and mints nothing (Q9); refuse drops the request', async () => {
    const { app: a } = await serve();
    const { id, claim, code } = (await ask(a, { name: 'Bot' })).json() as Record<string, string>;
    const wrong = code === '0000' ? '0001' : '0000';
    expect((await a.inject({ method: 'POST', url: `/api/plugins/requests/${id}/accept`, payload: { code: wrong } })).statusCode).toBe(409);
    expect((await a.inject({ method: 'POST', url: `/api/plugins/requests/${id}/accept`, payload: {} })).statusCode).toBe(409);
    expect((await a.inject({ method: 'POST', url: '/api/plugins/requests/zzz/accept', payload: { code } })).statusCode).toBe(404);
    expect((await a.inject({ method: 'POST', url: `/api/plugins/requests/${id}/refuse` })).statusCode).toBe(200);
    expect((await a.inject({ method: 'GET', url: '/api/plugins' })).json()).toEqual({ requests: [], grants: [] });
    expect((await a.inject({ method: 'GET', url: `/plugin/requests/${id}`, headers: { 'x-claim': claim } })).json()).toEqual({ status: 'refused' });
    expect((await a.inject({ method: 'POST', url: `/api/plugins/requests/${id}/accept`, payload: { code } })).statusCode).toBe(409);
    expect((await a.inject({ method: 'POST', url: `/api/plugins/requests/${id}/refuse` })).statusCode).toBe(409);
  });
  it('an expired request answers expired to the poll and 410 to accept', async () => {
    let clock = 0;
    const { app: a } = await serve({ store: DoorStore.inMemory(() => clock) });
    const { id, claim, code } = (await ask(a, { name: 'Bot' })).json() as Record<string, string>;
    clock += PLUGIN_REQUEST_TTL_MS;
    expect((await a.inject({ method: 'GET', url: `/plugin/requests/${id}`, headers: { 'x-claim': claim } })).json()).toEqual({ status: 'expired' });
    expect((await a.inject({ method: 'POST', url: `/api/plugins/requests/${id}/accept`, payload: { code } })).statusCode).toBe(410);
  });
});

describe('D5: the MCP wire (R3)', () => {
  async function paired(a: FastifyInstance) {
    const { id, claim, code } = (await ask(a, { name: 'Bot' })).json() as Record<string, string>;
    expect((await a.inject({ method: 'POST', url: `/api/plugins/requests/${id}/accept`, payload: { code } })).statusCode).toBe(200);
    return (await a.inject({ method: 'GET', url: `/plugin/requests/${id}`, headers: { 'x-claim': claim } })).json().token as string;
  }
  const rpc = (a: FastifyInstance, payload: object, token?: string) =>
    a.inject({ method: 'POST', url: '/plugin/mcp', payload, headers: token ? { authorization: `Bearer ${token}` } : {} });

  it('answers a bearer\'s initialize and tools/list; a notification is 202 with no body; GET is 405', async () => {
    const { app: a } = await serve();
    const token = await paired(a);
    const init = await rpc(a, { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'codex-mcp-client', version: '1' } } }, token);
    expect(init.statusCode).toBe(200);
    expect(init.json().result.serverInfo.name).toBe('nakama');
    const note = await rpc(a, { jsonrpc: '2.0', method: 'notifications/initialized' }, token);
    expect(note.statusCode).toBe(202);
    expect(note.body).toBe('');
    expect((await rpc(a, { jsonrpc: '2.0', id: 2, method: 'tools/list' }, token)).json().result.tools).toHaveLength(6);
    const get = await a.inject({ method: 'GET', url: '/plugin/mcp' });
    expect(get.statusCode).toBe(405);
  });

  it('no token, a wrong token and a non-bearer header are one identical 401', async () => {
    const { app: a } = await serve();
    const token = await paired(a);
    const body = { jsonrpc: '2.0', id: 1, method: 'tools/list' };
    const replies = [
      await rpc(a, body),
      await rpc(a, body, `${token.slice(0, -1)}x`),
      await a.inject({ method: 'POST', url: '/plugin/mcp', payload: body, headers: { authorization: `Basic ${token}` } }),
    ];
    for (const r of replies) {
      expect(r.statusCode).toBe(401);
      expect(r.body).toBe(replies[0]!.body);
      expect(r.headers['www-authenticate']).toBeUndefined();
    }
  });
});

describe('W: revoke, DELETE /api/plugins/:id', () => {
  async function pairedWith(a: FastifyInstance) {
    const { id, claim, code } = (await ask(a, { name: 'Bot' })).json() as Record<string, string>;
    expect((await a.inject({ method: 'POST', url: `/api/plugins/requests/${id}/accept`, payload: { code } })).statusCode).toBe(200);
    const token = (await a.inject({ method: 'GET', url: `/plugin/requests/${id}`, headers: { 'x-claim': claim } })).json().token as string;
    const grantId = ((await a.inject({ method: 'GET', url: '/api/plugins' })).json() as { grants: Array<{ id: string }> }).grants[0]!.id;
    return { id, claim, token, grantId };
  }
  const list = (a: FastifyInstance, token: string) =>
    a.inject({ method: 'POST', url: '/plugin/mcp', payload: { jsonrpc: '2.0', id: 1, method: 'tools/list' }, headers: { authorization: `Bearer ${token}` } });

  it('removes the grant: 200, the list is empty, and the agent\'s next MCP call is 401; a second revoke is 404', async () => {
    const { app: a } = await serve();
    const { token, grantId } = await pairedWith(a);
    expect((await list(a, token)).statusCode).toBe(200);
    const revoked = await a.inject({ method: 'DELETE', url: `/api/plugins/${grantId}` });
    expect(revoked.statusCode).toBe(200);
    expect(revoked.json()).toEqual({ ok: true });
    expect((await a.inject({ method: 'GET', url: '/api/plugins' })).json()).toEqual({ requests: [], grants: [] });
    const after = await list(a, token);
    expect(after.statusCode).toBe(401);
    expect(after.json()).toEqual({ error: 'no_connection' });
    const again = await a.inject({ method: 'DELETE', url: `/api/plugins/${grantId}` });
    expect(again.statusCode).toBe(404);
    expect(again.json()).toEqual({ error: 'not_found' });
    expect((await a.inject({ method: 'DELETE', url: '/api/plugins/..%2F..%2Fsettings' })).statusCode).toBe(404);
  });

  it('a connection never disconnected persists across a restart (a new day); after a revoke, adding it again starts at the first request', async () => {
    dir = await mkdtemp(join(tmpdir(), 'nakama-plugins-'));
    const file = join(dir, 'plugin-grants.json');
    const first = await serve({ store: await DoorStore.open({ file }) });
    const { id, claim, token, grantId } = await pairedWith(first.app);
    await first.app.close();
    // Nakama closed and started again: a new store over the same file, a new server.
    const { app: a } = await serve({ store: await DoorStore.open({ file }) });
    expect((await list(a, token)).statusCode).toBe(200);
    expect((await a.inject({ method: 'DELETE', url: `/api/plugins/${grantId}` })).statusCode).toBe(200);
    expect((await list(a, token)).statusCode).toBe(401);
    // Gone from the file too: one more restart still refuses the old token.
    await a.close();
    const { app: b } = await serve({ store: await DoorStore.open({ file }) });
    expect((await list(b, token)).statusCode).toBe(401);
    // The old request is unknown; adding the agent again is a new request with a new code, waiting for the user.
    expect((await b.inject({ method: 'GET', url: `/plugin/requests/${id}`, headers: { 'x-claim': claim } })).statusCode).toBe(404);
    const again = (await ask(b, { name: 'Bot' })).json() as Record<string, string>;
    expect(again.id).not.toBe(id);
    expect((await b.inject({ method: 'GET', url: '/api/plugins' })).json()).toEqual({ requests: [expect.objectContaining({ id: again.id, code: again.code })], grants: [] });
  });
});
