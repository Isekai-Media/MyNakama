import { afterEach, expect, it, vi } from 'vitest';
const h = vi.hoisted(() => ({ refs: [] as { current: any }[] }));
vi.mock('react', async original => ({ ...await original<typeof import('react')>(),
  useEffect: () => {}, useState: (value: any) => [typeof value === 'function' ? value() : value, vi.fn()],
  useRef: (value: any) => { const ref = { current: value }; h.refs.push(ref); return ref; }, useCallback: (fn: any) => fn,
}));
import { useAvatarStage } from './useAvatarStage.ts';
afterEach(() => { vi.unstubAllGlobals(); h.refs = []; });
it('forwards the real renderer lifetime, including after its ref is removed, and refuses a missing renderer', async () => {
  vi.stubGlobal('window', { location: { search: '' } });
  const stage = useAvatarStage({ canvasRef: { current: null }, personaId: undefined, source: 'studio', framing: 'full', helpers: false });
  await expect(stage.previewSay('missing')).rejects.toThrow('unavailable');
  let finish!: () => void; const lifetime = new Promise<void>(resolve => { finish = resolve; });
  const renderer = { previewSay: vi.fn(() => lifetime) }; h.refs[0]!.current = renderer;
  const result = stage.previewSay('sample', { voice: 'marius' });
  expect(result).toBe(lifetime); expect(renderer.previewSay).toHaveBeenCalledWith('sample', { voice: 'marius' });
  h.refs[0]!.current = null; const done = vi.fn(); void result.then(done);
  await Promise.resolve(); expect(done).not.toHaveBeenCalled(); finish(); await result; expect(done).toHaveBeenCalledOnce();
});
