/** The controller in wake mode: it reads the wake config for the persona it talks to, names that persona on
 *  every heard row, and sends a woken ask through the same readiness check as any spoken turn. Mic and daemon faked. */
import { afterEach, expect, it, vi } from 'vitest';
import { TalkController, type TalkGate } from './talkController.ts';
import type { SttCallbacks } from '../avatar/speech/stt.ts';
import type { WakeConfig } from './wakeConfig.ts';

afterEach(() => vi.useRealTimers());
const DRAGGY: WakeConfig = { names: ['Draggy'] };
function fixture(config: WakeConfig | null) {
  let gate: TalkGate = { personaId: 'p1', known: true, running: true, held: false };
  const captures: SttCallbacks[] = [];
  const stt = { id: 'fake', isAvailable: () => true, start: vi.fn(cb => captures.push(cb)), stop: vi.fn(), dispose: vi.fn() };
  const converse = vi.fn(async () => ({ ok: true, reply: 'hello' }));
  const wakeConfig = vi.fn(async () => config), heard = vi.fn(async () => true);
  const converseWoken = vi.fn(async () => ({ ok: true, reply: 'On it.' }));
  const controller = new TalkController({ stt, converse, warm: () => {}, speaking: async () => ({ speaking: false, queued: 0 }), silenceMs: async () => 10,
    readGate: async () => gate, onChange: () => {}, wakeConfig, heard, converseWoken });
  controller.updateGate(gate); controller.activityConnection(true);
  controller.updateVoice({ mode: 'on', changing: false, error: null, replies: [], library: true });
  return { controller, captures, converse, wakeConfig, heard, converseWoken, gate: (patch: Partial<TalkGate>) => { gate = { ...gate, ...patch }; } };
}

it('wake off: the config is read for the persona, and the turn goes the old way', async () => {
  vi.useFakeTimers(); const f = fixture(null);
  await f.controller.start();
  expect(f.wakeConfig).toHaveBeenCalledWith('p1');
  f.captures[0]!.onFinal?.('fly up');
  await vi.advanceTimersByTimeAsync(10);
  expect(f.converse).toHaveBeenCalledWith('fly up'); expect(f.heard).not.toHaveBeenCalled(); expect(f.converseWoken).not.toHaveBeenCalled();
  expect(f.controller.current.view.wake).toBeUndefined();
  f.controller.dispose();
});

it('wake on: a heard row names the persona; a woken ask is sent with its wake; the mark is waiting', async () => {
  vi.useFakeTimers(); const f = fixture(DRAGGY);
  await f.controller.start();
  expect(f.controller.current.view.wake).toBe('waiting');
  f.captures[0]!.onFinal?.('so chat');
  await vi.advanceTimersByTimeAsync(0);
  expect(f.heard).toHaveBeenCalledWith(expect.objectContaining({ text: 'so chat', reason: 'asleep', personaId: 'p1' }));
  f.captures[0]!.onFinal?.('hey Draggy fly up');
  await vi.advanceTimersByTimeAsync(10);
  expect(f.converseWoken).toHaveBeenCalledWith('hey Draggy fly up', expect.objectContaining({ id: expect.any(String), contextIds: [expect.any(String)] }));
  expect(f.converse).not.toHaveBeenCalled();
  f.controller.dispose();
});

it('a woken ask meets the same readiness check: a persona that stopped meanwhile gets nothing', async () => {
  vi.useFakeTimers(); const f = fixture(DRAGGY);
  await f.controller.start();
  f.gate({ running: false });
  f.captures[0]!.onFinal?.('hey Draggy fly up');
  await vi.advanceTimersByTimeAsync(10);
  expect(f.converseWoken).not.toHaveBeenCalled();
  f.controller.dispose();
});

it('an unreadable wake config is wake off, never a refused start', async () => {
  vi.useFakeTimers(); const f = fixture(null);
  f.wakeConfig.mockRejectedValueOnce(new Error('down'));
  await f.controller.start();
  expect(f.controller.current.micOn).toBe(true);
  expect(f.controller.current.view.wake).toBeUndefined();
  f.controller.dispose();
});

it('PIN (design D1): a rename of the active persona reaches the open mic on refreshWake', async () => {
  vi.useFakeTimers(); const f = fixture(DRAGGY);
  await f.controller.start();
  f.wakeConfig.mockResolvedValue({ names: ['Tovar'] });
  await f.controller.refreshWake();
  f.captures[0]!.onFinal?.('Draggy fly up');
  await vi.advanceTimersByTimeAsync(10);
  expect(f.converseWoken).not.toHaveBeenCalled();
  f.captures[0]!.onFinal?.('so Tovar fly up');
  await vi.advanceTimersByTimeAsync(10);
  expect(f.converseWoken).toHaveBeenCalledWith('so Tovar fly up', expect.anything());
  f.controller.dispose();
});

it('a persona switch turns the mic off; the next start reads the new persona\'s name', async () => {
  vi.useFakeTimers(); const f = fixture(DRAGGY);
  await f.controller.start();
  f.gate({ personaId: 'p2' }); f.controller.updateGate({ personaId: 'p2', known: true, running: true, held: false });
  expect(f.controller.current.micOn).toBe(false);
  await f.controller.start();
  expect(f.wakeConfig).toHaveBeenLastCalledWith('p2');
  f.controller.dispose();
});
