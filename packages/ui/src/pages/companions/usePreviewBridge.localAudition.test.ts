import { afterEach, expect, it, vi } from 'vitest';
const h = vi.hoisted(() => ({ cleanup: undefined as (() => void) | undefined }));
vi.mock('react', async original => ({ ...await original<typeof import('react')>(),
  useEffect: (effect: () => (() => void) | undefined) => { h.cleanup = effect(); },
  useState: (value: unknown) => [value, vi.fn()], useRef: (value: unknown) => ({ current: value }),
  useMemo: (fn: () => unknown) => fn(), useCallback: (fn: unknown) => fn,
}));
import { PreviewAuditions, usePreviewBridge } from './usePreviewBridge.ts';
import { NOTHING, PREVIEW_CHANNEL } from '../../lib/previewBridge.ts';
import { AUDITION_SETTLEMENT_TIMEOUT_MS, AuditionUncertainError } from '../../voice/talkState.ts';

afterEach(() => { h.cleanup?.(); h.cleanup = undefined; vi.unstubAllGlobals(); vi.useRealTimers(); });
function fixture() {
  const listeners = new Set<(event: any) => void>();
  vi.stubGlobal('window', { addEventListener: (_: string, listener: any) => listeners.add(listener), removeEventListener: (_: string, listener: any) => listeners.delete(listener) });
  const bridge = usePreviewBridge('https://preview.invalid/overlay');
  const frame = { postMessage: vi.fn() }; bridge.frame.current = { contentWindow: frame } as any;
  const deliver = (data: object, origin = 'https://preview.invalid', source: unknown = frame) => listeners.forEach(listener => listener({ origin, source, data: { channel: PREVIEW_CHANNEL, ...data } }));
  const ready = (session?: string) => deliver({ op: 'ready', can: { ...NOTHING, say: true }, ...(session ? { auditionSession: session } : {}) });
  return { bridge, frame, deliver, ready, listeners };
}
it('negotiates tracked capability; old previews cannot receive playable legacy say', async () => {
  const f = fixture(); f.ready();
  await expect(f.bridge.say('sample')).rejects.toThrow('unavailable'); expect(f.frame.postMessage).not.toHaveBeenCalled();
  f.ready('frame-1'); const pending = f.bridge.say('sample', { voice: 'marius' });
  expect(f.frame.postMessage).toHaveBeenLastCalledWith({ channel: PREVIEW_CHANNEL, op: 'audition', session: 'frame-1', request: 1, text: 'sample', voice: { voice: 'marius' } }, 'https://preview.invalid');
  f.deliver({ op: 'auditionSettled', session: 'frame-1', request: 1, outcome: 'settled' }); await pending;
});
it('matches source, origin, session and issued id; stale/duplicate settlement cannot release another request', async () => {
  const f = fixture(); f.ready('frame-1'); const a = vi.fn(), b = vi.fn();
  const pa = f.bridge.say('first').then(a), pb = f.bridge.say('second').then(b);
  const message = { op: 'auditionSettled', session: 'frame-1', request: 1, outcome: 'settled' };
  f.deliver(message, 'https://evil.invalid'); f.deliver(message, undefined, {});
  f.deliver({ ...message, session: 'old-frame' }); f.deliver({ ...message, request: 999 });
  f.deliver({ ...message, request: -1 }); f.deliver({ ...message, outcome: 'guess' });
  await Promise.resolve(); expect(a).not.toHaveBeenCalled(); expect(b).not.toHaveBeenCalled();
  f.deliver(message); f.deliver(message); await pa; expect(a).toHaveBeenCalledTimes(1); expect(b).not.toHaveBeenCalled();
  f.deliver({ ...message, request: 2 }); await pb; expect(b).toHaveBeenCalledTimes(1);
});
it.each(['reload', 'unmount', 'session', 'timeout'] as const)('%s produces explicit uncertainty, never a completion', async loss => {
  vi.useFakeTimers(); const f = fixture(); f.ready('frame-1');
  const result = f.bridge.say('sample').catch(error => error);
  if (loss === 'reload') f.bridge.onLoad();
  if (loss === 'session') f.ready('frame-2');
  if (loss === 'unmount') { h.cleanup?.(); h.cleanup = undefined; }
  if (loss === 'timeout') await vi.advanceTimersByTimeAsync(AUDITION_SETTLEMENT_TIMEOUT_MS);
  expect(await result).toBeInstanceOf(AuditionUncertainError); expect(vi.getTimerCount()).toBe(0);
});
it('bounds outstanding requests and refuses no-frame dispatch without claiming settlement', async () => {
  vi.useFakeTimers(); const post = vi.fn(); const bridge = new PreviewAuditions(post); bridge.ready('frame-1');
  const pending = Array.from({ length: 8 }, () => bridge.say('sample', {}).catch(error => error));
  await expect(bridge.say('overflow', {})).rejects.toThrow('Wait'); expect(post).toHaveBeenCalledTimes(8);
  bridge.disconnect(); expect((await Promise.all(pending)).every(error => error instanceof AuditionUncertainError)).toBe(true);
  expect(vi.getTimerCount()).toBe(0);
});
