import { afterEach, expect, it, vi } from 'vitest';
import { refreshPanel, registerPanelReader } from './panelRecovery.ts';
import { useConnection } from './connection.ts';
import { usePersonas } from './personas.ts';
import { useReplies } from './replies.ts';
import { useSettings } from './settings.ts';
vi.mock('../lib/daemon.ts', () => ({ daemonHttpUrl: (path: string) => path }));
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); useReplies.getState().setAll([]); });
it('refetches health, personas, replies, chat and mounted CLI status exactly once', async () => {
  const health = { ok: true, version: 'fresh', personas: { total: 0, enabled: 0, running: 0 } };
  const fetcher = vi.fn(async (url: string) => ({ ok: true, json: async () =>
    url === '/api/health' ? health : url === '/api/personas' ? [] : { events: [] } }));
  vi.stubGlobal('fetch', fetcher);
  const cli = vi.fn(async () => {}); const unregister = registerPanelReader(cli);
  await refreshPanel(); unregister();
  expect(fetcher.mock.calls.map(call => call[0]).sort()).toEqual(['/api/chat?limit=200', '/api/health', '/api/personas', '/api/replies?limit=200']);
  expect(cli).toHaveBeenCalledTimes(1); expect(useConnection.getState().health).toEqual(health);
  expect(usePersonas.getState().error).toBeNull();
  await refreshPanel(); expect(cli).toHaveBeenCalledTimes(1);
});
it('a reconnect re-reads the settings once they were loaded, so a missed companion.live heals (energy display syncs)', async () => {
  const settings = { settings: { companion: { energy: 'hyper' } }, botUsernames: { configured: [], learned: [] }, sbState: 'connected', live: { energy: 'idle' } };
  const fetcher = vi.fn(async (url: string) => ({ ok: true, json: async () =>
    url === '/api/settings' ? settings : url === '/api/personas' ? [] : url === '/api/health' ? { ok: true } : { events: [] } }));
  vi.stubGlobal('fetch', fetcher);
  useSettings.setState({ snapshot: null, error: null });
  await refreshPanel();
  expect(fetcher.mock.calls.map(call => call[0])).not.toContain('/api/settings'); // never loaded: nothing to heal
  useSettings.setState({ snapshot: { ...settings, live: { energy: null } } as never });
  await refreshPanel();
  expect(fetcher.mock.calls.filter(call => call[0] === '/api/settings')).toHaveLength(1);
  expect(useSettings.getState().snapshot?.live).toEqual({ energy: 'idle' });
  useSettings.setState({ snapshot: null, error: null });
});
it('a reconnect re-reads the distance the body is at too, so a missed level heals (the distance axis)', async () => {
  const settings = { settings: { companion: {} }, botUsernames: { configured: [], learned: [] }, sbState: 'connected', live: { energy: null, distance: { level: 'far', connected: true } } };
  vi.stubGlobal('fetch', vi.fn(async (url: string) => ({ ok: true, json: async () =>
    url === '/api/settings' ? settings : url === '/api/personas' ? [] : url === '/api/health' ? { ok: true } : { events: [] } })));
  useSettings.setState({ snapshot: { ...settings, live: { energy: null, distance: { level: null, connected: true } } } as never });
  await refreshPanel();
  expect(useSettings.getState().snapshot?.live?.distance).toEqual({ level: 'far', connected: true });
  useSettings.setState({ snapshot: null, error: null });
});
it('isolates a failed reader and keeps a live sent reply over late history', async () => {
  useReplies.getState().push({ type: 'reply.sent', chatId: 'c', personaId: 'p', text: 'live', action: 'a', ts: 2 });
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url === '/api/health') throw Error('offline');
    return { ok: true, json: async () => url === '/api/personas' ? [] : { events: url.startsWith('/api/replies') ?
      [{ type: 'reply.draft', chatId: 'c', personaId: 'p', text: 'old', ts: 1 }] : [] } };
  }));
  const failed = registerPanelReader(async () => { throw Error('reader failed'); });
  const cli = vi.fn(async () => {}); const unregister = registerPanelReader(cli);
  await expect(refreshPanel()).resolves.toBeUndefined(); failed(); unregister();
  expect(cli).toHaveBeenCalledTimes(1); expect(useConnection.getState().lastError).toBe('offline');
  expect(useReplies.getState().views[0]).toMatchObject({ status: 'sent', text: 'live' });
});
