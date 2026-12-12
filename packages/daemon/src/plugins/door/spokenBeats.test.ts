/**
 * A connecting agent is told the companion can speak, and it can read both beat modes.
 * This is the scratch MCP client: the wire's own initialize and tools/call, no live daemon.
 */
import { describe, expect, it } from 'vitest';
import { AGENT_SPEECH, AGENT_UPDATES, DOOR_TOOLS, readAgentUpdates } from '@nakama/contracts/plugin';
import { DoorStore } from './doorStore.js';
import { DoorTools, NOT_SAID_MOUTH, type DoorBody } from './doorTools.js';
import { connectText, doorFacts } from './connectText.js';
import { McpWire } from './mcp.js';

const body = (): DoorBody => ({
  moves: () => ({ actions: [], places: [], energies: [] }),
  move: () => 'sent',
  answerOf: async () => ({ outcome: 'accepted', reason: 'plays it' }),
  state: () => 'sitting',
  energy: () => 'calm',
});

async function client(updates: () => unknown) {
  const store = DoorStore.inMemory();
  const asked = store.ask({ name: 'Codex', kind: 'cli' });
  if (!asked.ok) throw new Error('refused');
  const accepted = await store.accept(asked.id, asked.code);
  if (!accepted.ok) throw new Error(accepted.error);
  const token = store.collect(asked.id, asked.claim)!.token!;
  const tools = new DoorTools({
    body: body(),
    streaming: () => ({ obsConnected: false, streamerBotConnected: false }),
    floor: () => ({ userSpeaking: false, userTurnOpen: false, laneBusy: false, quiet: false }),
    updates,
  }, NOT_SAID_MOUTH);
  return { token, wire: new McpWire({ store, tools }) };
}

const rpc = (out: { status: number; body?: unknown }) => (out.body as { result?: Record<string, unknown> }).result!;

describe('what a connecting agent is told', () => {
  it('the instructions, the tool descriptions and connect.md say the companion can speak and how', () => {
    const told = [
      AGENT_SPEECH,
      ...DOOR_TOOLS.map((tool) => tool.does),
      connectText(doorFacts({ companion: 'Drago', baseUrl: 'http://127.0.0.1:3749' })),
    ].join('\n');
    expect(AGENT_SPEECH).toContain('can speak and act');
    expect(AGENT_SPEECH).toContain('three short spoken beats');
    expect(AGENT_SPEECH).toContain('companion_say');
    expect(AGENT_SPEECH).toContain('middle update');
    expect(AGENT_SPEECH).toContain('final answer');
    expect(AGENT_SPEECH).toContain('reply less');
    expect(AGENT_SPEECH).toContain('end only');
    expect(AGENT_SPEECH).toContain('success');
    expect(AGENT_SPEECH).toContain('needs-your-attention');
    expect(AGENT_SPEECH).toContain('Never stream a transcript');
    expect(told).toContain(AGENT_SPEECH);
    for (const phrase of ['can speak and act', 'three short beats', 'end only', 'needs-your-attention', 'never stream a transcript']) {
      expect(DOOR_TOOLS.map((tool) => tool.does).join('\n')).toContain(phrase);
    }
    for (const tool of DOOR_TOOLS) expect(tool.does.length).toBeLessThan(600);
  });

  it('the default is three beats', () => {
    expect(readAgentUpdates(undefined)).toBe('start, middle and end');
    expect([...AGENT_UPDATES]).toEqual(['start, middle and end', 'end only']);
  });
});

describe('an MCP client sees both modes', () => {
  it('initialize carries the speech guide, and companion_state returns the mode in force', async () => {
    for (const mode of AGENT_UPDATES) {
      const { token, wire } = await client(() => mode);
      const init = rpc(await wire.handle(token, {
        jsonrpc: '2.0', id: 1, method: 'initialize',
        params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'codex-mcp-client', version: '1' } },
      }));
      expect(init.instructions).toContain(AGENT_SPEECH);
      const state = rpc(await wire.handle(token, {
        jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'companion_state', arguments: {} },
      }));
      expect(state.structuredContent).toMatchObject({ updates: mode });
      expect(JSON.stringify(state.structuredContent)).not.toMatch(/transcript|heard|secret/i);
    }
  });
});
