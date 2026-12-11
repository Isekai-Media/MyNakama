import { afterEach, expect, it, vi } from 'vitest';
import { prepareAudio } from './audioReadiness.ts';
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

it('closes the silent readiness context after verifying it is actually running', async () => {
  const context = { state: 'running', resume: vi.fn(async () => {}), close: vi.fn(async () => {}) };
  vi.stubGlobal('AudioContext', vi.fn(function () { return context; }));
  await prepareAudio(new AbortController().signal);
  expect(context.resume).toHaveBeenCalledOnce(); expect(context.close).toHaveBeenCalledOnce();
});
it('a suspended context times out without a renderer or a leaked timer', async () => {
  vi.useFakeTimers();
  const context = { state: 'suspended', resume: () => new Promise(() => {}), close: vi.fn(async () => {}) };
  vi.stubGlobal('AudioContext', vi.fn(function () { return context; }));
  const result = expect(prepareAudio(new AbortController().signal)).rejects.toThrow('suspended');
  await vi.advanceTimersByTimeAsync(2500); await result;
  expect(context.close).toHaveBeenCalledOnce(); expect(vi.getTimerCount()).toBe(0);
});
it('unmount aborts a pending readiness probe immediately', async () => {
  vi.useFakeTimers();
  const context = { state: 'suspended', resume: () => new Promise(() => {}), close: vi.fn(async () => {}) };
  vi.stubGlobal('AudioContext', vi.fn(function () { return context; }));
  const abort = new AbortController(); const result = expect(prepareAudio(abort.signal)).rejects.toThrow('cancelled');
  abort.abort(); await result;
  expect(context.close).toHaveBeenCalledOnce(); expect(vi.getTimerCount()).toBe(0);
});
