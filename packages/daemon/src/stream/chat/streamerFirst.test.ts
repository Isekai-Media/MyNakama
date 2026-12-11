/**
 * `streamer-first`: the streamer's own answer is never spoken after the chat replies
 * queued behind it. The turn gate already gives his sentence the next turn; the say of a chat reply whose turn ended
 * while his sentence waited is held until his turn is done, so every line of his answer is on the say FIFO first.
 * Also (a)'s source of the streamer's names: the payload's role and `GetBroadcaster`, never text.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { STREAMER } from '@nakama/contracts/brain';
import { TurnGate } from '../../brain/bus.js';
import { AvatarBrain } from '../../avatar/brain.js';
import { EventBus } from '../../core/eventBus.js';
import { defaultAvatarConfig, type AvatarCommand } from '../../avatar/types.js';
import type { PersonaConfig } from '../../personas/types.js';
import { STREAMER_FIRST_MAX_WAIT_MS, StreamerFirstGate } from './streamerFirst.js';

function rig() {
  const spoken: string[] = [];
  const hub = { connected: true, send: (cmd: AvatarCommand) => { if (cmd.cmd === 'say') spoken.push((cmd as { text: string }).text); } };
  const persona = { id: 'tovar', avatar: { ...defaultAvatarConfig(), enabled: true, tts: { enabled: true, alerts: true, commands: true, thoughts: false, mentions: false } } } as unknown as PersonaConfig;
  const gate = new StreamerFirstGate(new TurnGate());
  const brain = new AvatarBrain({ bus: new EventBus(), hub: hub as never, manager: { list: () => [{ persona, state: 'running' }] } as never, streamerFirst: gate });
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
  /** A viewer's Brain turn through the gate (the refused link's turn), its reply said after the turn leaves the gate. */
  const viewerTurn = async (reply: string, ms: number) => {
    const r = await gate.run('chat', async () => { await wait(ms); return reply; });
    brain.sayBrainReply(r, { personaId: 'tovar', turn: 'chat', recordId: reply });
  };
  /** The streamer's spoken turn: his answer is handed to the say path inside his turn, as `spokenTurnWith` does. */
  const streamerTurn = (answer: string, ms: number) => gate.run(STREAMER, async () => { await wait(ms); hub.send({ cmd: 'say', text: answer } as AvatarCommand); });
  return { gate, brain, spoken, viewerTurn, streamerTurn };
}

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe('streamer first: his answer is said before the chat replies queued behind it', () => {
  it('a burst of two mentions, then his sentence: his answer is said first, then both bursts in order', async () => {
    const r = rig();
    const one = r.viewerTurn('Burst One, hi!', 4_000);   // in flight when he speaks
    await vi.advanceTimersByTimeAsync(500);
    const two = r.viewerTurn('Burst Two, hello!', 4_000); // waits at the gate
    await vi.advanceTimersByTimeAsync(500);
    const his = r.streamerTurn('It feels warm and welcoming so far.', 3_000); // his sentence waits too
    await vi.advanceTimersByTimeAsync(20_000);
    await Promise.all([one, two, his]);
    expect(r.spoken).toEqual(['It feels warm and welcoming so far.', 'Burst One, hi!', 'Burst Two, hello!']);
  });

  it('with no streamer turn waiting, a chat reply is said at once', async () => {
    const r = rig();
    const one = r.viewerTurn('Burst One, hi!', 1_000);
    await vi.advanceTimersByTimeAsync(1_000);
    await one;
    expect(r.spoken).toEqual(['Burst One, hi!']);
  });

  it('a hung streamer turn never holds a chat reply past the bound', async () => {
    const r = rig();
    const one = r.viewerTurn('Burst One, hi!', 1_000);
    await vi.advanceTimersByTimeAsync(100);
    void r.streamerTurn('never', 10 * STREAMER_FIRST_MAX_WAIT_MS);
    await vi.advanceTimersByTimeAsync(1_000);
    await one;
    expect(r.spoken).toEqual([]);
    await vi.advanceTimersByTimeAsync(STREAMER_FIRST_MAX_WAIT_MS);
    expect(r.spoken).toEqual(['Burst One, hi!']);
  });
});
