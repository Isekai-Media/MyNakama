import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Fastify from 'fastify';
import websocket from '@fastify/websocket';
import { defaultSettings } from './defaults.js';
import { SettingsStore } from './store.js';
import { loadSettings } from './load.js';
import { settingsRoutes } from '../server/routes/settings.js';
import { wsRoutes } from '../server/ws.js';
import { EventBus } from '../core/eventBus.js';
import * as atomic from '../core/atomicWrite.js';

const cleanups: Array<() => Promise<unknown>> = [];
afterEach(async () => { vi.restoreAllMocks(); for (const cleanup of cleanups.splice(0).reverse()) await cleanup(); });
async function fixture() {
  const dir = await mkdtemp(join(tmpdir(), 'nakama-overlay-settings-'));
  cleanups.push(() => rm(dir, { recursive: true, force: true }));
  const settings = new SettingsStore({ ...defaultSettings(), dataDir: dir });
  return { dir, settings };
}

describe('saved chat overlay settings', () => {
  it('keeps the previous in-memory value when persistence fails', async () => {
    const { settings } = await fixture();
    vi.spyOn(atomic, 'atomicWriteFile').mockRejectedValueOnce(new Error('disk unavailable'));
    await expect(settings.update({ chatOverlay: { mode: 'fade' } })).rejects.toThrow('disk unavailable');
    expect(settings.get().chatOverlay?.mode).toBe('keep');
  });
  it('migrates missing settings and persists partial changes across load', async () => {
    const { dir, settings } = await fixture();
    expect(settings.get().chatOverlay).toMatchObject({ mode: 'keep', hold: 12, fade: 4, lines: 8, fontSize: 38, showPlatform: true, surfaceOpacity: 0.2, feather: 24, fadeByAge: true });
    await settings.update({ chatOverlay: { mode: 'keep', lines: 3, fontSize: 24 } });
    await settings.update({ chatOverlay: { showPlatform: false } });
    expect((await loadSettings(dir)).chatOverlay).toEqual({ sizePreset: 'custom', lookPreset: 'glass', nameWeight: 700, haloWidth: 1, mode: 'keep', hold: 12, fade: 4, lines: 3, fontSize: 24, showPlatform: false, surfaceOpacity: 0.2, feather: 24, fadeByAge: true });
    expect(JSON.parse(await readFile(join(dir, 'settings.json'), 'utf8')).chatOverlay.mode).toBe('keep');
  });
  it('bounds numbers and ignores invalid values without persisting extra keys', async () => {
    const { settings } = await fixture();
    const result = await settings.update({ chatOverlay: { mode: 'evil', hold: -5, fade: Infinity, lines: 9999, fontSize: 2, showPlatform: 'no', extra: 'bad' } as never });
    expect(result.chatOverlay).toEqual({ sizePreset: 'custom', lookPreset: 'glass', nameWeight: 700, haloWidth: 1, mode: 'keep', hold: 0, fade: 4, lines: 500, fontSize: 10, showPlatform: true, surfaceOpacity: 0.2, feather: 24, fadeByAge: true });
  });
  it('persists all appearance controls and bounds glass and feather overrides', async () => {
    const { dir, settings } = await fixture();
    await settings.update({ chatOverlay: { mode: 'fade', hold: 20, fade: 2.5, fontSize: 28, surfaceOpacity: 0.3, feather: 40, fadeByAge: false } });
    expect((await loadSettings(dir)).chatOverlay).toMatchObject({ mode: 'fade', hold: 20, fade: 2.5, fontSize: 28, surfaceOpacity: 0.3, feather: 40, fadeByAge: false });
    expect((await settings.update({ chatOverlay: { surfaceOpacity: 9, feather: -10 } })).chatOverlay).toMatchObject({ surfaceOpacity: 1, feather: 0 });
    expect((await settings.update({ chatOverlay: null as never })).chatOverlay).toMatchObject({ mode: 'fade', surfaceOpacity: 1, feather: 0 });
  });
  it('publishes only overlay settings after save and includes current state on every WS hello', async () => {
    const { settings } = await fixture();
    const bus = new EventBus();
    const app = Fastify();
    cleanups.push(() => app.close());
    await app.register(websocket);
    const applySbConnection = vi.fn();
    await settingsRoutes(app, { settings, bus, dispatcher: { getBotUsernames: () => ({ configured: [], learned: [] }) } as never, applySbConnection, sbState: () => 'connected' });
    await wsRoutes(app, { settings, bus, manager: { snapshot: () => [] } as never, sbConnected: () => true, sbState: () => 'connected' }, 'test');
    await app.ready();
    const messages: Array<Record<string, any>> = [];
    const socket = await app.injectWS('/ws', {}, { onInit: ws => ws.on('message', data => messages.push(JSON.parse(String(data)))) });
    cleanups.push(async () => { socket.terminate(); });
    await vi.waitFor(() => expect(messages[0]?.chatOverlay?.mode).toBe('keep'));
    const response = await app.inject({ method: 'PUT', url: '/api/settings', payload: { chatOverlay: { mode: 'keep', fontSize: 30 } } });
    expect(response.statusCode).toBe(200);
    await vi.waitFor(() => expect(messages[1]).toEqual({ type: 'chat.overlay.settings', settings: settings.get().chatOverlay }));
    expect(JSON.stringify(messages)).not.toContain('password');
    expect(applySbConnection).not.toHaveBeenCalled();
    const reconnected: Array<Record<string, any>> = [];
    const second = await app.injectWS('/ws', {}, { onInit: ws => ws.on('message', data => reconnected.push(JSON.parse(String(data)))) });
    cleanups.push(async () => { second.terminate(); });
    await vi.waitFor(() => expect(reconnected[0]?.chatOverlay?.mode).toBe('keep'));
  });
});
