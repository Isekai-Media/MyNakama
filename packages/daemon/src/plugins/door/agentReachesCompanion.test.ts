/**
 * The plugin path end to end, as a connected agent drives it: request, the window's accept, the token, MCP
 * `initialize`, then `companion_do` and `companion_say` through `/plugin/mcp`, onto a real `CompanionBody` and the
 * door's `PluginMouth`. The companion page is a fake that answers each move the way the engine does.
 * Pinned here: `sent` means a companion page took the move; a refusal and no page answering come back
 * `refused` with the reason; a free floor speaks the line on the companion's mouth (`spoken`); a `not_said` always says why.
 */
import Fastify, { type FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';

const log = vi.hoisted(() => ({ info: vi.fn(), debug: vi.fn(), warn: vi.fn(), error: vi.fn() }));
vi.mock('../../core/logger.js', () => ({ logger: { ...log, child: () => log } }));

import { CompanionBody } from '../../avatar/body.js';
import { DoorStore } from './doorStore.js';
import { PluginMouth } from './doorMouth.js';
import { pluginRoutes } from '../../server/routes/plugins.js';

const REGISTRY = {
  v: 1,
  actions: [{ name: 'paw_wave', does: 'waves a paw' }, { name: 'dance', does: 'dances' }, { name: 'roll', does: 'a barrel roll' }],
  places: [{ name: 'left', is: 'the left third of the floor' }],
};

type Page = 'answers' | 'refuses' | 'silent';
let app: FastifyInstance | null = null;
afterEach(async () => { await app?.close(); app = null; vi.useRealTimers(); });

async function stack(page: Page, floorFree = true) {
  const spoken: string[] = [];
  const body: CompanionBody = new CompanionBody({
    send: (cmd) => {
      const action = (cmd as { cmd?: string; action?: string }).cmd === 'move' ? (cmd as { action?: string }).action : undefined;
      if (!action || page === 'silent') return;
      // The engine answers on its socket, after the send returns.
      setTimeout(() => body.ingest(page === 'answers'
        ? { kind: 'moveAnswer', field: 'action', name: action, outcome: 'accepted', reason: `plays ${action}`, state: `centre, doing ${action}` }
        : { kind: 'moveAnswer', field: 'action', name: action, outcome: 'refused', reason: 'an alert is playing', state: 'centre, stand' }), 5);
    },
  });
  body.ingest({ kind: 'moveRegistry', registry: REGISTRY }, true);
  const mouth = new PluginMouth({
    speak: (text) => { spoken.push(text); return { said: true }; },
    floor: () => ({ userSpeaking: false, userTurnOpen: false, laneBusy: !floorFree, quiet: false }),
  });
  app = Fastify();
  const store = DoorStore.inMemory();
  await pluginRoutes(app, {
    door: { store, mouth, readings: { body, streaming: () => ({ obsConnected: false, streamerBotConnected: false }) } },
    personas: { list: async () => [] }, manager: { list: () => [] as never }, port: 3749,
  });
  const a = app;
  const asked = (await a.inject({ method: 'POST', url: '/plugin/requests', payload: { name: 'Probe', kind: 'codex', about: 'tests' } })).json();
  expect((await a.inject({ method: 'POST', url: `/api/plugins/requests/${asked.id}/accept`, payload: { code: asked.code } })).statusCode).toBe(200);
  const token = (await a.inject({ method: 'GET', url: `/plugin/requests/${asked.id}`, headers: { 'x-claim': asked.claim } })).json().token as string;
  let id = 0;
  const mcp = async (method: string, params?: object) => (await a.inject({
    method: 'POST', url: '/plugin/mcp', headers: { authorization: `Bearer ${token}` }, payload: { jsonrpc: '2.0', id: ++id, method, ...(params ? { params } : {}) },
  })).json();
  await mcp('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'probe', version: '0' } });
  const tool = async (name: string, args: object) => (await mcp('tools/call', { name, arguments: args })).result?.structuredContent;
  return { tool, body, spoken };
}

describe('an outside agent reaches the companion through /plugin/mcp', () => {
  it('companion_do is sent only once the companion page took it, and the body then says so', async () => {
    const { tool, body } = await stack('answers');
    for (const move of ['paw_wave', 'dance', 'roll']) {
      expect(await tool('companion_do', { skill: 'play', argument: move })).toEqual({ status: 'sent' });
      expect(body.state()).toContain(`doing ${move}`);
    }
  });

  it('a move the companion refuses comes back refused, with the engine\'s reason', async () => {
    const { tool } = await stack('refuses');
    expect(await tool('companion_do', { skill: 'play', argument: 'dance' })).toMatchObject({ status: 'refused', why: 'an alert is playing' });
  });

  it('with no companion page answering, it is refused and says to open Nakama', async () => {
    const { tool } = await stack('silent');
    expect(await tool('companion_do', { skill: 'play', argument: 'dance' })).toMatchObject({ status: 'refused', why: expect.stringContaining('no companion on screen answered') });
  });

  it('companion_say speaks the line, word for word, on the companion\'s mouth, and state hands it back', async () => {
    const { tool, spoken } = await stack('answers');
    const line = 'This is Codex speaking through Drago. The build is done.';
    expect(await tool('companion_say', { kind: 'done', text: line })).toEqual({ status: 'spoken' });
    expect(spoken).toEqual([line]);
    const state = await tool('companion_state', {});
    expect(state.lines).toEqual([expect.objectContaining({ tool: 'companion_say', kind: 'done', status: 'spoken', text: line })]);
  });

  it('a busy floor is not_said with the reason, and nothing is spoken', async () => {
    const { tool, spoken } = await stack('answers', false);
    expect(await tool('companion_say', { kind: 'update', text: 'hello' })).toEqual({ status: 'not_said', why: expect.stringContaining('speaking') });
    expect(spoken).toEqual([]);
  });
});
