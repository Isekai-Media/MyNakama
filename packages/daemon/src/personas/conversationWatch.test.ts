/**
 * What the composition root does when a persona or its conversation CLI changes state:
 *  - Off, read as the persona's own CLI going to `stopped`, ends its running conversation; an `error` does not;
 *  - a safety refusal of the conversation CLI at start puts the reason on the persona's page and turns the persona Off;
 *  - a safety stop in the middle of a conversation puts the reason on the page and leaves the persona On.
 * The real event bus; everything it drives is a recorder.
 */
import { describe, expect, it, vi } from 'vitest';
import { EventBus } from '../core/eventBus.js';
import { SAFETY_REFUSED_AT_START, SAFETY_STOPPED_TURN } from '../cli/providers/conversation/refusal.js';
import { watchConversation } from './conversationWatch.js';

function world(over: { active?: string; endFails?: boolean } = {}) {
  const bus = new EventBus();
  const calls: string[] = [];
  const endConversations = vi.fn(async (id: string) => { calls.push(`end:${id}`); if (over.endFails) throw Error('did not close'); });
  const safetyStop = vi.fn((id: string, _detail: string, kind: string) => { calls.push(`line:${id}:${kind}`); });
  const turnOff = vi.fn(async (id: string) => { calls.push(`off:${id}`); });
  const warn = vi.fn();
  const unwatch = watchConversation({ bus, activePersonaId: () => over.active ?? 'tovar', endConversations, safetyStop, turnOff, warn });
  const state = (personaId: string, s: 'stopped' | 'error' | 'running' | 'spawning', detail?: string) => bus.publish({ type: 'persona.state', personaId, state: s, detail });
  return { bus, calls, endConversations, safetyStop, turnOff, warn, unwatch, state };
}
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('Off ends the conversation (owed from A1)', () => {
  it('the persona\'s CLI going to stopped ends its conversation', () => {
    const w = world();
    w.state('tovar', 'stopped');
    expect(w.endConversations).toHaveBeenCalledTimes(1);
    expect(w.endConversations).toHaveBeenCalledWith('tovar');
  });

  it('an error does not: a chat CLI that fails leaves the conversation running', () => {
    const w = world();
    w.state('tovar', 'error', 'the chat CLI crashed');
    w.state('tovar', 'running');
    w.state('tovar', 'spawning');
    expect(w.endConversations).not.toHaveBeenCalled();
  });

  it('a conversation that will not close is a logged warning, never an unhandled failure', async () => {
    const w = world({ endFails: true });
    w.state('tovar', 'stopped');
    await flush();
    expect(w.warn).toHaveBeenCalledTimes(1);
    expect(w.warn.mock.calls[0]![0]).toMatchObject({ personaId: 'tovar' });
  });

  it('after unwatching, nothing is driven', () => {
    const w = world();
    w.unwatch();
    w.state('tovar', 'stopped');
    expect(w.calls).toEqual([]);
  });
});

describe('a safety refusal of the conversation CLI', () => {
  const START = `${SAFETY_REFUSED_AT_START} the code runner answered. Codex was closed.`;
  const TURN = `${SAFETY_STOPPED_TURN} Codex tried to use a helper agent (collaboration.spawn_agent), which Nakama does not allow.`;

  it('at start: the reason goes on the persona\'s page first, then the persona is turned Off', async () => {
    const w = world();
    w.state('tovar.conversation', 'error', START);
    await flush();
    expect(w.safetyStop).toHaveBeenCalledWith('tovar', START, 'start');
    expect(w.calls).toEqual(['line:tovar:start', 'off:tovar']);
  });

  it('in the middle of a conversation: the reason goes on the page and the persona stays On', async () => {
    const w = world();
    w.state('tovar.conversation', 'error', TURN);
    await flush();
    expect(w.calls).toEqual(['line:tovar:turn']);
    expect(w.turnOff).not.toHaveBeenCalled();
  });

  it('any other failure of the conversation CLI is not a safety matter', async () => {
    const w = world();
    w.state('tovar.conversation', 'error', 'The Codex conversation CLI exited.');
    w.state('tovar.conversation', 'error');
    w.state('tovar.conversation', 'stopped', START);
    await flush();
    expect(w.safetyStop).not.toHaveBeenCalled();
    expect(w.turnOff).not.toHaveBeenCalled();
  });

  it('only the active persona\'s conversation CLI counts: another role, another persona or the persona itself does not', async () => {
    const w = world();
    w.state('tovar.data', 'error', START);
    w.state('someone.conversation', 'error', START);
    w.state('tovar', 'error', START);
    await flush();
    expect(w.safetyStop).not.toHaveBeenCalled();
    expect(w.turnOff).not.toHaveBeenCalled();
  });

  it('a persona that will not turn Off is a logged warning; its line is already on the page', async () => {
    const w = world();
    w.turnOff.mockRejectedValueOnce(Error('persona_stop_failed'));
    w.state('tovar.conversation', 'error', START);
    await flush();
    expect(w.safetyStop).toHaveBeenCalledTimes(1);
    expect(w.warn).toHaveBeenCalledTimes(1);
  });
});
