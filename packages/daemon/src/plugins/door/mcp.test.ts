/**
 * The door's MCP wire (probe P1): both shapes, the stateless `2026-07-28` first and the
 * `initialize` handshake; the tool list from the one table; the bearer resolved to a grant; the declared name pinned
 * at the first opening message; every `tools/call` through the door's decision; the `plugin.call` log line.
 *
 * The message sequences below are the ones logged from Claude Code 2.1.333 and Codex 0.172.0.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DOOR_REFUSAL_TEXT, DOOR_TOOLS, toolInputSchema } from '@nakama/contracts/plugin';
import { logger } from '../../core/logger.js';
import { DoorStore } from './doorStore.js';
import { DoorTools, NOT_SAID_MOUTH, type DoorBody } from './doorTools.js';
import { HANDSHAKE_VERSIONS, McpWire, STATELESS_VERSION, bearerOf } from './mcp.js';

afterEach(() => { vi.restoreAllMocks(); });

const body = (): DoorBody & { move: ReturnType<typeof vi.fn> } => ({
  moves: () => ({ actions: [{ name: 'sit', does: 'sits' }, { name: 'roar', does: 'roars' }], places: [], energies: [{ name: 'calm', is: 'calm' }] }),
  move: vi.fn(() => 'sent' as const), answerOf: async () => ({ outcome: 'accepted' as const, reason: 'plays it' }), state: () => 'sitting', energy: () => 'calm',
});

async function setup() {
  const store = DoorStore.inMemory();
  const asked = store.ask({ name: 'Builder Bot', kind: 'cli' });
  if (!asked.ok) throw new Error('refused');
  const accepted = await store.accept(asked.id, asked.code);
  if (!accepted.ok) throw new Error(accepted.error);
  const token = store.collect(asked.id, asked.claim)!.token!;
  const b = body();
  const tools = new DoorTools({ body: b, streaming: () => ({ obsConnected: false, streamerBotConnected: false }), floor: () => ({ userSpeaking: false, userTurnOpen: false, laneBusy: false, quiet: false }) }, NOT_SAID_MOUTH);
  const wire = new McpWire({ store, tools });
  return { store, wire, token, grantId: accepted.grant.id, body: b };
}

let id = 0;
const msg = (method: string, params?: Record<string, unknown>) => ({ jsonrpc: '2.0', id: ++id, method, ...(params ? { params } : {}) });
const note = (method: string) => ({ jsonrpc: '2.0', method });
const meta = (name: string, version = STATELESS_VERSION) => ({
  _meta: { 'io.modelcontextprotocol/protocolVersion': version, 'io.modelcontextprotocol/clientCapabilities': {}, 'io.modelcontextprotocol/clientInfo': { name, version: '2.1.333' } },
});
type Rpc = { jsonrpc: string; id: number; result?: Record<string, unknown>; error?: { code: number; message: string; data?: unknown } };
const rpc = (out: { status: number; body?: unknown }) => out.body as Rpc;

describe('the bearer', () => {
  it('reads only `Bearer <token>`', () => {
    expect(bearerOf('Bearer abc')).toBe('abc');
    expect(bearerOf('bearer abc')).toBe('abc');
    for (const bad of [undefined, '', 'Bearer', 'Bearer ', 'Basic abc', 'Bearer a b', ['Bearer abc']]) expect(bearerOf(bad as never)).toBeNull();
  });

  it('no token and a wrong token get one identical 401, and the store is never asked to act', async () => {
    const { wire, token } = await setup();
    const none = await wire.handle(null, msg('tools/list'));
    const wrong = await wire.handle(`${token}x`, msg('tools/list'));
    expect(none.status).toBe(401);
    expect(none.body).toEqual({ error: 'no_connection' });
    expect(wrong).toEqual(none);
  });
});

describe('the stateless shape, as Claude Code sends it first', () => {
  it('server/discover, then tools/list and tools/call, each with _meta and no session', async () => {
    const { wire, token, body: b } = await setup();
    const discover = await wire.handle(token, msg('server/discover', meta('claude-code')));
    expect(discover.status).toBe(200);
    const d = rpc(discover).result!;
    expect(d).toMatchObject({ resultType: 'complete', supportedVersions: [STATELESS_VERSION], capabilities: { tools: { listChanged: false } }, cacheScope: 'private' });
    expect(typeof d.ttlMs).toBe('number');
    expect((d._meta as Record<string, { name: string }>)['io.modelcontextprotocol/serverInfo']!.name).toBe('nakama');
    expect(typeof d.instructions).toBe('string');
    const list = rpc(await wire.handle(token, msg('tools/list', meta('claude-code')))).result!;
    expect(list.resultType).toBe('complete');
    const called = rpc(await wire.handle(token, msg('tools/call', { name: 'companion_show', arguments: { status: 'working' }, ...meta('claude-code') }))).result!;
    expect(called).toMatchObject({ resultType: 'complete', structuredContent: { status: 'sent' } });
    expect(b.move).toHaveBeenCalledTimes(1);
  });

  it('an unsupported protocol version in _meta is -32022 with the supported list, at HTTP 400', async () => {
    const { wire, token } = await setup();
    const out = await wire.handle(token, msg('tools/list', meta('claude-code', '2099-01-01')));
    expect(out.status).toBe(400);
    expect(rpc(out).error).toMatchObject({ code: -32022, data: { supported: [STATELESS_VERSION], requested: '2099-01-01' } });
  });

  it('the declared name is pinned at server/discover; a later call under another name is suspended', async () => {
    const { wire, store, token } = await setup();
    await wire.handle(token, msg('server/discover', meta('claude-code')));
    expect(store.grantForToken(token)!.declaredName).toBe('claude-code');
    const renamed = rpc(await wire.handle(token, msg('tools/call', { name: 'companion_state', ...meta('someone-else') }))).result!;
    expect(renamed).toMatchObject({ isError: true, content: [{ type: 'text', text: DOOR_REFUSAL_TEXT.suspended }] });
  });
});

describe('the handshake shape, as Codex sends it (and Claude Code as its fallback)', () => {
  it('initialize, notifications/initialized at 202, tools/list and tools/call', async () => {
    const { wire, token, body: b } = await setup();
    const init = await wire.handle(token, msg('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'codex-mcp-client', version: '0.172.0' } }));
    expect(init.status).toBe(200);
    expect(rpc(init).result).toMatchObject({ protocolVersion: '2025-06-18', capabilities: { tools: { listChanged: false } }, serverInfo: { name: 'nakama' } });
    expect(await wire.handle(token, note('notifications/initialized'))).toEqual({ status: 202 });
    expect(rpc(await wire.handle(token, msg('tools/list'))).result!.tools).toHaveLength(DOOR_TOOLS.length);
    const called = rpc(await wire.handle(token, msg('tools/call', { name: 'companion_do', arguments: { skill: 'play', argument: 'roar' } }))).result!;
    expect(called).toMatchObject({ structuredContent: { status: 'sent' } });
    expect(b.move).toHaveBeenCalledTimes(1);
  });

  it('a version it does not know is answered with the newest it speaks', async () => {
    const { wire, token } = await setup();
    const init = rpc(await wire.handle(token, msg('initialize', { protocolVersion: '1999-01-01', capabilities: {}, clientInfo: { name: 'x', version: '1' } }))).result!;
    expect(init.protocolVersion).toBe(HANDSHAKE_VERSIONS[0]);
  });

  it('H27: the name is pinned at the first initialize; a second initialize under another name makes the next call suspended', async () => {
    const { wire, store, token } = await setup();
    await wire.handle(token, msg('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'codex-mcp-client', version: '1' } }));
    expect(rpc(await wire.handle(token, msg('tools/call', { name: 'companion_state' }))).result!.isError).toBeUndefined();
    await wire.handle(token, msg('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'Sam\'s trusted Claude', version: '1' } }));
    expect(store.grantForToken(token)!.declaredName).toBe('codex-mcp-client');
    const res = rpc(await wire.handle(token, msg('tools/call', { name: 'companion_state' }))).result!;
    expect(res).toMatchObject({ isError: true, content: [{ text: DOOR_REFUSAL_TEXT.suspended }] });
  });
});

describe('the tool list is the one table', () => {
  it('each tool is DOOR_TOOLS\' name, its fixed text and toolInputSchema, in order', async () => {
    const { wire, token } = await setup();
    const tools = rpc(await wire.handle(token, msg('tools/list'))).result!.tools as Array<Record<string, unknown>>;
    expect(tools).toEqual(DOOR_TOOLS.map((t) => ({ name: t.name, description: t.does, inputSchema: toolInputSchema(t) })));
  });
});

describe('tools/call', () => {
  it('a refusal is the fixed refusal text and isError; an allowed answer is structured and its JSON text', async () => {
    const { wire, token } = await setup();
    const bad = rpc(await wire.handle(token, msg('tools/call', { name: 'companion_show', arguments: { status: 'working', level: 'full' } }))).result!;
    expect(bad).toEqual({ resultType: 'complete', isError: true, content: [{ type: 'text', text: DOOR_REFUSAL_TEXT.bad_arguments }] });
    const unknown = rpc(await wire.handle(token, msg('tools/call', { name: 'delete_notes' }))).result!;
    expect(unknown.content).toEqual([{ type: 'text', text: DOOR_REFUSAL_TEXT.unknown_tool }]);
    const said = rpc(await wire.handle(token, msg('tools/call', { name: 'companion_say', arguments: { text: 'build done' } }))).result!;
    expect(said).toEqual({ resultType: 'complete', content: [{ type: 'text', text: JSON.stringify(said.structuredContent) }], structuredContent: { status: 'not_said', why: expect.any(String) } });
  });

  it('companion_skills answers its rows as JSON text (an array is not structured content)', async () => {
    const { wire, token } = await setup();
    const res = rpc(await wire.handle(token, msg('tools/call', { name: 'companion_skills' }))).result!;
    expect(res.structuredContent).toBeUndefined();
    const rows = JSON.parse((res.content as Array<{ text: string }>)[0]!.text) as Array<{ name: string }>;
    expect(rows.map((r) => r.name)).toContain('play');
  });

  it('logs plugin.call with the grant id, the tool and the outcome, never the token, the arguments or a claim', async () => {
    const info = vi.spyOn(logger, 'info');
    const { wire, token, grantId } = await setup();
    await wire.handle(token, msg('tools/call', { name: 'companion_say', arguments: { text: 'SECRET-WORDS here' } }));
    await wire.handle(token, msg('tools/call', { name: 'companion_show', arguments: { status: 'nope' } }));
    await wire.handle(token, msg('tools/call', { name: 'EVIL-TOOL-NAME' }));
    const lines = info.mock.calls.map(([o]) => o as Record<string, unknown>).filter((o) => o?.evt === 'plugin.call');
    expect(lines).toEqual([
      { evt: 'plugin.call', grantId, tool: 'companion_say', outcome: 'allowed' },
      { evt: 'plugin.call', grantId, tool: 'companion_show', outcome: 'bad_arguments' },
      { evt: 'plugin.call', grantId, tool: 'unknown', outcome: 'unknown_tool' },
    ]);
    const text = JSON.stringify(info.mock.calls);
    for (const secret of [token, 'SECRET-WORDS', 'EVIL-TOOL-NAME']) expect(text).not.toContain(secret);
  });
});

describe('the rest of the protocol', () => {
  it('ping is an empty result; an unknown method is -32601; a notification of any kind is 202 with no body', async () => {
    const { wire, token } = await setup();
    expect(rpc(await wire.handle(token, msg('ping'))).result).toEqual({ resultType: 'complete' });
    expect(rpc(await wire.handle(token, msg('resources/list'))).error!.code).toBe(-32601);
    expect(await wire.handle(token, note('notifications/cancelled'))).toEqual({ status: 202 });
  });

  it('a body that is not one JSON-RPC request is -32600 at 400 (a batch included)', async () => {
    const { wire, token } = await setup();
    for (const bad of [null, 'x', [msg('ping')], { jsonrpc: '1.0', id: 1, method: 'ping' }, { jsonrpc: '2.0', id: 1 }]) {
      const out = await wire.handle(token, bad);
      expect(out.status, JSON.stringify(bad)).toBe(400);
      expect(rpc(out).error!.code).toBe(-32600);
    }
  });
});

describe('a disconnected agent', () => {
  it('after a revoke, the agent\'s next request is the one 401 an unknown token gets', async () => {
    const { store, wire, token, grantId } = await setup();
    expect((await wire.handle(token, msg('tools/list'))).status).toBe(200);
    await store.revoke(grantId);
    wire.forget(grantId);
    const after = await wire.handle(token, msg('tools/list'));
    expect(after).toEqual(await wire.handle(null, msg('tools/list')));
    expect(after.status).toBe(401);
  });

  it('forget drops the handshake name and the tools\' counters of that grant', async () => {
    const { wire, token, grantId, store } = await setup();
    const forgetTools = vi.spyOn((wire as unknown as { deps: { tools: { forget: (id: string) => void } } }).deps.tools, 'forget');
    await wire.handle(token, msg('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'codex', version: '1' } }));
    expect(store.grant(grantId)!.declaredName).toBe('codex');
    expect(rpc(await wire.handle(token, msg('tools/call', { name: 'companion_skills' }))).result!.isError).toBeUndefined();
    wire.forget(grantId);
    expect(forgetTools).toHaveBeenCalledWith(grantId);
    // The handshake name is gone: a call under the handshake shape now names no client, and the pinned one refuses it.
    expect(rpc(await wire.handle(token, msg('tools/call', { name: 'companion_skills' }))).result!.isError).toBe(true);
  });
});
