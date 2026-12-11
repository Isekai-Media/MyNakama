import { afterEach, expect, it, vi } from 'vitest';
vi.mock('../lib/daemon.ts', () => ({ daemonHttpUrl: (p: string) => p, daemonWsUrl: (p: string) => p }));
import { readObsSnapshot, saveObsSceneEnergies, watchObsScenes, unknownObsScene } from './obsScenes.ts';

class Socket extends EventTarget {
  static all: Socket[] = [];
  constructor(readonly url: string) { super(); Socket.all.push(this); }
  message(data: unknown) { this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(data) })); }
  close() { this.dispatchEvent(new Event('close')); }
}
const snap = (revision: number, scene: string) => ({ ...unknownObsScene(), revision, state: 'connected', scene });
afterEach(() => { Socket.all = []; vi.unstubAllGlobals(); vi.useRealTimers(); });

it('subscribes before snapshot; a newer event wins; disposal ignores a late HTTP result', async () => {
  vi.stubGlobal('WebSocket', Socket);
  let resolve!: (v: unknown) => void;
  vi.stubGlobal('fetch', vi.fn(() => new Promise(r => { resolve = r; })));
  const seen = vi.fn(), stop = watchObsScenes(seen), ws = Socket.all[0]!;
  expect(fetch).not.toHaveBeenCalled();
  expect(ws.url).toBe('/ws?only=obs.scene');
  ws.message({ type: 'hello' }); ws.message({ type: 'obs.scene', snapshot: snap(3, 'Gaming') });
  resolve({ ok: true, json: async () => snap(1, 'BRB') });
  await vi.waitFor(() => expect(seen.mock.lastCall?.[0].scene).toBe('Gaming'));
  stop(); ws.message({ type: 'obs.scene', snapshot: snap(4, 'Late') });
  expect(seen.mock.lastCall?.[0].scene).toBe('Gaming');
});
it('disconnect immediately restores defaults and reconnect accepts the new daemon revision', async () => {
  vi.useFakeTimers(); vi.stubGlobal('WebSocket', Socket); vi.stubGlobal('fetch', vi.fn());
  const seen = vi.fn(), stop = watchObsScenes(seen), ws = Socket.all[0]!;
  ws.message({ type: 'obs.scene', snapshot: snap(12, 'Gaming') }); ws.close();
  expect(seen.mock.lastCall?.[0]).toEqual(unknownObsScene());
  await vi.advanceTimersByTimeAsync(1500);
  Socket.all[1]!.message({ type: 'obs.scene', snapshot: snap(1, 'BRB') });
  expect(seen.mock.lastCall?.[0].scene).toBe('BRB'); stop();
  await vi.advanceTimersByTimeAsync(3000); expect(Socket.all).toHaveLength(2);
});
it('rejects malformed external state instead of applying an arbitrary behaviour', () => {
  expect(readObsSnapshot({ ...snap(1, '<script>'), behaviour: 'execute' })).toBeNull();
  expect(readObsSnapshot({ ...snap(1, 'BRB'), state: 'unknown', behaviour: 'idle-away' })).toBeNull();
  expect(readObsSnapshot({ ...snap(1, 'BRB'), mapping: [] })).toBeNull();
  expect(readObsSnapshot({ ...unknownObsScene(), problem: 'raw-error' })).toBeNull();
  expect(readObsSnapshot({ ...snap(1, 'BRB'), problem: 'password-wrong' })).toBeNull();
  expect(readObsSnapshot({ ...unknownObsScene(), problem: 'password-needed' })?.problem).toBe('password-needed');
});
it('a missing browser transport leaves an isolated renderer usable and disposes its retry', async () => {
  vi.useFakeTimers(); vi.stubGlobal('WebSocket', undefined);
  const seen = vi.fn();
  const stop = watchObsScenes(seen);
  expect(seen).toHaveBeenCalledWith(unknownObsScene());
  stop(); await vi.advanceTimersByTimeAsync(3000);
  expect(vi.getTimerCount()).toBe(0);
});

it('reads live, recording and the energy column, and refuses a snapshot that holds them in another shape', () => {
  expect(unknownObsScene()).toMatchObject({ live: false, recording: false, energies: {} });
  const seen = readObsSnapshot({ ...snap(2, 'BRB'), live: true, recording: true, energies: { BRB: 'idle', '<script>': 'calm' } });
  expect(seen).toMatchObject({ live: true, recording: true, energies: { BRB: 'idle', '<script>': 'calm' } });
  expect(readObsSnapshot({ ...snap(2, 'BRB'), live: 'yes' })).toBeNull();
  expect(readObsSnapshot({ ...snap(2, 'BRB'), recording: 1 })).toBeNull();
  expect(readObsSnapshot({ ...snap(2, 'BRB'), energies: { BRB: 'MOVE energy hyper' } })).toBeNull();
  expect(readObsSnapshot({ ...snap(2, 'BRB'), energies: [] })).toBeNull();
  // Not connected is never live or recording.
  expect(readObsSnapshot({ ...unknownObsScene(), live: true })).toBeNull();
  expect(readObsSnapshot({ ...unknownObsScene(), recording: true })).toBeNull();
});
it('saves the energy column to its own route and reads the snapshot that comes back', async () => {
  const answer = { ...snap(5, 'BRB'), energies: { BRB: 'idle' } };
  const fetched = vi.fn(async () => ({ ok: true, json: async () => answer }));
  vi.stubGlobal('fetch', fetched);
  expect((await saveObsSceneEnergies({ BRB: 'idle' })).energies).toEqual({ BRB: 'idle' });
  expect(fetched).toHaveBeenCalledWith('/api/obs/scene-energies', expect.objectContaining({ method: 'PUT', body: JSON.stringify({ BRB: 'idle' }) }));
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, json: async () => ({}) })));
  await expect(saveObsSceneEnergies({ BRB: 'idle' })).rejects.toThrow();
});
