import { afterEach, expect, it, vi } from 'vitest';
import { AUDITION_SETTLEMENT_TIMEOUT_MS, AUDITION_UNCERTAIN, LocalAuditionGate, MAX_LOCAL_AUDITIONS } from './talkState.ts';

afterEach(() => vi.useRealTimers());
it('independent leases replay busy on subscription and release only after the last definite settlement', () => {
  vi.useFakeTimers(); const gate = new LocalAuditionGate(); const a = gate.begin(), b = gate.begin();
  const receive = vi.fn(); const stop = gate.subscribe(receive);
  expect(receive).toHaveBeenLastCalledWith({ busy: true, error: null });
  a.settle(); a.settle(); expect(gate.current.busy).toBe(true);
  b.settle(); expect(gate.current).toEqual({ busy: false, error: null, settledAt: Date.now() });
  stop(); expect(vi.getTimerCount()).toBe(0);
});
it('timeout stops admission with explicit recovery instructions and never releases the lease', async () => {
  vi.useFakeTimers(); const gate = new LocalAuditionGate(); const lease = gate.begin();
  await vi.advanceTimersByTimeAsync(AUDITION_SETTLEMENT_TIMEOUT_MS);
  expect(gate.current).toEqual({ busy: true, error: AUDITION_UNCERTAIN });
  expect(() => gate.begin()).toThrow('Restart Nakama');
  lease.settle(); expect(gate.current).toEqual({ busy: false, error: null, settledAt: Date.now() });
  expect(vi.getTimerCount()).toBe(0);
});
it('bounds outstanding work and uncertainty is idempotent until definite settlement', () => {
  vi.useFakeTimers(); const gate = new LocalAuditionGate();
  const leases = Array.from({ length: MAX_LOCAL_AUDITIONS }, () => gate.begin());
  expect(() => gate.begin()).toThrow('Wait');
  leases[0]!.uncertain(); leases[0]!.uncertain();
  leases.slice(1).forEach(lease => lease.settle()); expect(gate.current.error).toBe(AUDITION_UNCERTAIN);
  leases[0]!.settle(); expect(gate.current.busy).toBe(false); expect(vi.getTimerCount()).toBe(0);
});
