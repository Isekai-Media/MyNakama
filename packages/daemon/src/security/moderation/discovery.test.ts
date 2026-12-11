import { afterEach, expect, it, vi } from 'vitest';
import { createActionDiscovery } from './discovery.js';
import { MODERATION_ACTION_NAMES } from './actions.js';

afterEach(() => vi.useRealTimers());
const all = Object.values(MODERATION_ACTION_NAMES).flatMap(Object.values).map(name => ({ name, enabled: true }));
it('only advertises unique enabled fixed names, never arbitrary actions or disabled actions', async () => {
  const read = vi.fn(async () => ({ ok: true, data: { actions: [...all, { name: 'delete system32', enabled: true }] } }));
  expect(await createActionDiscovery(read)()).toEqual({ known: true, available: {
    twitch: ['delete-message', 'timeout', 'ban'], kick: ['delete-message', 'timeout', 'ban'], youtube: ['timeout', 'ban'],
  } });
  const subset = createActionDiscovery(async () => ({ ok: true, data: { actions: [
    { name: 'Nakama Twitch Ban', enabled: true }, { name: 'Nakama Kick Timeout', enabled: false },
    { name: 'Nakama Twitch Timeout', enabled: true }, { name: 'Nakama Twitch Timeout', enabled: true },
  ] } }));
  expect(await subset()).toEqual({ known: true, available: { twitch: ['ban'], kick: [], youtube: [] } });
});
it.each([{ ok: false }, { ok: true }, { ok: true, data: { actions: null } },
  { ok: true, data: { actions: [{ name: 'Nakama Twitch Ban', enabled: 'true' }] } }])('fails closed for bad or failed reads %j', async response => {
  expect(await createActionDiscovery(async () => response)()).toEqual({ known: false, available: {} });
});
it('coalesces reads, caches briefly, and replaces previous availability on failure', async () => {
  vi.useFakeTimers();
  let resolve!: (value: { ok: boolean; data?: { actions: typeof all } }) => void;
  const read = vi.fn(() => new Promise<{ ok: boolean; data?: { actions: typeof all } }>(r => { resolve = r; }));
  const discover = createActionDiscovery(read);
  const first = discover(); const second = discover();
  await Promise.resolve();
  expect(read).toHaveBeenCalledTimes(1);
  resolve({ ok: true, data: { actions: all } });
  expect(await first).toEqual(await second);
  await discover(); expect(read).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(5_001);
  const failed = discover(); await Promise.resolve(); resolve({ ok: false });
  expect(await failed).toEqual({ known: false, available: {} });
});
it('bounds a hung reader and never accepts its late answer', async () => {
  vi.useFakeTimers();
  let resolve!: (value: { ok: boolean; data: { actions: typeof all } }) => void;
  const discover = createActionDiscovery(() => new Promise(r => { resolve = r; }));
  const pending = discover();
  await vi.advanceTimersByTimeAsync(5_001);
  expect(await pending).toEqual({ known: false, available: {} });
  resolve({ ok: true, data: { actions: all } });
  await Promise.resolve();
  expect(await discover()).toEqual({ known: false, available: {} });
});
