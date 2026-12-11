/** The read-only OBS check on screen: what Nakama sees, a check every few seconds until it finds the
 *  overlay (then the step ticks itself), and OBS's port and password. */
import { beforeEach, expect, it, vi } from 'vitest';
const h = vi.hoisted(() => ({
  check: null as any,
  effects: [] as Array<() => unknown>,
  get: vi.fn(),
  save: vi.fn(),
  reload: vi.fn(),
}));
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  useState: (v: unknown) => [h.check ?? v, vi.fn()],
  useEffect: (fn: () => unknown) => { h.effects.push(fn); },
}));
vi.mock('../../api/streamerSetup.ts', () => ({ getObsCheck: h.get, saveObsConnection: h.save }));
vi.mock('../../store/streamerSetup.ts', () => ({ useStreamerSetup: Object.assign(() => undefined, { getState: () => ({ load: h.reload }) }) }));
import { OBS_CHECK_EVERY_MS, ObsCheck } from './ObsCheck.tsx';

function texts(node: any): string[] {
  if (Array.isArray(node)) return node.flatMap(texts);
  if (typeof node === 'string') return [node];
  if (!node || typeof node !== 'object') return [];
  return texts(node.props?.children);
}

beforeEach(() => {
  h.effects = [];
  h.check = null;
  h.get.mockReset().mockResolvedValue({ port: 4455, passwordSet: false, state: 'missing' });
  h.reload.mockReset();
});

it('says what it sees, in one plain line', () => {
  h.check = { port: 4455, passwordSet: false, state: 'unreachable' };
  expect(texts(ObsCheck()).join(' ')).toMatch(/Tools → WebSocket Server Settings/);
});

it('looks again every few seconds until it finds the overlay, then the setup hears it', async () => {
  vi.useFakeTimers();
  try {
    ObsCheck();
    const stop = h.effects[0]!() as () => void;
    await vi.advanceTimersByTimeAsync(0);
    expect(h.get).toHaveBeenCalledTimes(1);
    h.get.mockResolvedValue({ port: 4455, passwordSet: false, state: 'found', sources: ['Nakama'] });
    await vi.advanceTimersByTimeAsync(OBS_CHECK_EVERY_MS);
    expect(h.get).toHaveBeenCalledTimes(2);
    expect(h.reload).toHaveBeenCalled(); // the step ticked itself in the daemon: refresh the setup
    await vi.advanceTimersByTimeAsync(OBS_CHECK_EVERY_MS * 3);
    expect(h.get).toHaveBeenCalledTimes(2); // found: no more looking
    stop();
  } finally {
    vi.useRealTimers();
  }
});
