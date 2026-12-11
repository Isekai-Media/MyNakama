import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Fastify from 'fastify';
import websocket from '@fastify/websocket';
import { CHAT_WINDOW_LIMITS, DEFAULT_CHAT_WINDOW, normalizeChatWindow } from './chatWindow.js';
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
  const dir = await mkdtemp(join(tmpdir(), 'nakama-chat-window-'));
  cleanups.push(() => rm(dir, { recursive: true, force: true }));
  return { dir, settings: new SettingsStore({ ...defaultSettings(), dataDir: dir }) };
}

async function server(settings: SettingsStore) {
  const bus = new EventBus();
  const published: Array<{ type: string }> = [];
  bus.subscribe(event => { published.push(event); });
  const app = Fastify();
  cleanups.push(() => app.close());
  await app.register(websocket);
  await settingsRoutes(app, { settings, bus, dispatcher: { getBotUsernames: () => ({ configured: [], learned: [] }) } as never, applySbConnection: vi.fn(), sbState: () => 'connected' });
  await wsRoutes(app, { settings, bus, manager: { snapshot: () => [] } as never, sbConnected: () => true, sbState: () => 'connected' }, 'test');
  await app.ready();
  return { app, published };
}

describe('the desk window saved block: normalize', () => {
  it('has the decided defaults', () => {
    expect(DEFAULT_CHAT_WINDOW).toEqual({ fontSize: 20, lines: 40, stripShare: 20, stripCollapsed: false, openAtStart: false });
    expect(defaultSettings().chatWindow).toEqual(DEFAULT_CHAT_WINDOW);
  });
  it('bounds every number to its limit and floors lines', () => {
    expect(normalizeChatWindow({ fontSize: 2, lines: 9999, stripShare: -5 })).toEqual({
      ...DEFAULT_CHAT_WINDOW,
      fontSize: CHAT_WINDOW_LIMITS.fontSize.min,
      lines: CHAT_WINDOW_LIMITS.lines.max,
      stripShare: CHAT_WINDOW_LIMITS.stripShare.min,
    });
    expect(normalizeChatWindow({ fontSize: 9999, stripShare: 9999 })).toMatchObject({
      fontSize: CHAT_WINDOW_LIMITS.fontSize.max, stripShare: CHAT_WINDOW_LIMITS.stripShare.max,
    });
    expect(normalizeChatWindow({ lines: 12.9 }).lines).toBe(12);
  });
  it('falls back on a wrong type, keeps the fallback for a missing field, and drops extra keys', () => {
    const fallback = { fontSize: 30, lines: 10, stripShare: 33, stripCollapsed: true, openAtStart: false };
    expect(normalizeChatWindow({ fontSize: 'big', lines: Infinity, stripShare: NaN, stripCollapsed: 'yes', extra: 1 }, fallback)).toEqual(fallback);
    expect(normalizeChatWindow({ stripCollapsed: false }, fallback)).toEqual({ ...fallback, stripCollapsed: false });
    for (const junk of [null, undefined, 7, 'x', []]) expect(normalizeChatWindow(junk, fallback)).toEqual(fallback);
  });
  it('reads a hostile body as data and pollutes nothing', () => {
    const hostile = JSON.parse('{"__proto__":{"polluted":true},"constructor":{"x":1},"fontSize":24}');
    const result = normalizeChatWindow(hostile);
    expect(result).toEqual({ ...DEFAULT_CHAT_WINDOW, fontSize: 24 });
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });
});

describe('the desk window saved block: the round trip', () => {
  it('opens at start only by explicit saved choice, surviving restart', async () => {
    const { dir, settings } = await fixture();
    expect(normalizeChatWindow({}).openAtStart).toBe(false);
    expect(normalizeChatWindow({ openAtStart: 'true' }).openAtStart).toBe(false);
    await settings.update({ chatWindow: { openAtStart: true } });
    expect((await loadSettings(dir)).chatWindow?.openAtStart).toBe(true);
    await settings.update({ chatWindow: { lines: 12 } });
    expect((await loadSettings(dir)).chatWindow?.openAtStart).toBe(true);
  });
  it('migrates a settings file without the block and persists a partial change across load', async () => {
    const { dir } = await fixture();
    await writeFile(join(dir, 'settings.json'), JSON.stringify({ port: 3737 }));
    const loaded = await loadSettings(dir);
    expect(loaded.chatWindow).toEqual(DEFAULT_CHAT_WINDOW);
    const settings = new SettingsStore(loaded);
    await settings.update({ chatWindow: { fontSize: 26 } });
    await settings.update({ chatWindow: { stripShare: 35, stripCollapsed: true } });
    expect((await loadSettings(dir)).chatWindow).toEqual({ fontSize: 26, lines: 40, stripShare: 35, stripCollapsed: true, openAtStart: false });
    expect(JSON.parse(await readFile(join(dir, 'settings.json'), 'utf8')).chatWindow.fontSize).toBe(26);
  });
  it('normalizes a hand-edited block on load and in the store', async () => {
    const { dir } = await fixture();
    await writeFile(join(dir, 'settings.json'), JSON.stringify({ chatWindow: { fontSize: 9999, extra: 'x' } }));
    expect((await loadSettings(dir)).chatWindow).toEqual({ ...DEFAULT_CHAT_WINDOW, fontSize: CHAT_WINDOW_LIMITS.fontSize.max });
    const store = new SettingsStore({ ...defaultSettings(), dataDir: dir, chatWindow: { fontSize: 1 } as never });
    expect(store.get().chatWindow).toEqual({ ...DEFAULT_CHAT_WINDOW, fontSize: CHAT_WINDOW_LIMITS.fontSize.min });
  });
  it('keeps the previous value when persistence fails', async () => {
    const { settings } = await fixture();
    vi.spyOn(atomic, 'atomicWriteFile').mockRejectedValueOnce(new Error('disk unavailable'));
    await expect(settings.update({ chatWindow: { fontSize: 30 } })).rejects.toThrow('disk unavailable');
    expect(settings.get().chatWindow?.fontSize).toBe(DEFAULT_CHAT_WINDOW.fontSize);
  });
  it('round-trips through the route, and a wrong-shaped patch changes nothing', async () => {
    const { settings } = await fixture();
    const { app } = await server(settings);
    const saved = await app.inject({ method: 'PUT', url: '/api/settings', payload: { chatWindow: { lines: 12 } } });
    expect(saved.statusCode).toBe(200);
    expect(saved.json().settings.chatWindow).toEqual({ ...DEFAULT_CHAT_WINDOW, lines: 12 });
    expect((await app.inject({ url: '/api/settings' })).json().settings.chatWindow.lines).toBe(12);
    await app.inject({ method: 'PUT', url: '/api/settings', payload: { chatWindow: 'junk' } });
    expect(settings.get().chatWindow).toEqual({ ...DEFAULT_CHAT_WINDOW, lines: 12 });
  });
});

describe('a desk save publishes nothing OBS reads', () => {
  it('publishes only its own event, and the saved OBS block stays byte for byte', async () => {
    const { settings } = await fixture();
    await settings.update({ chatOverlay: { fontSize: 44, surfaceOpacity: 0.6, lookPreset: 'custom' } });
    const before = JSON.stringify(settings.get().chatOverlay);
    const { app, published } = await server(settings);
    await app.inject({ method: 'PUT', url: '/api/settings', payload: { chatWindow: { fontSize: 30, stripCollapsed: true } } });
    expect(published.map(event => event.type)).toEqual(['chat.window.settings']);
    expect(published[0]).toEqual({ type: 'chat.window.settings', settings: settings.get().chatWindow });
    expect(published.some(event => event.type === 'chat.overlay.settings')).toBe(false);
    expect(JSON.stringify(settings.get().chatOverlay)).toBe(before);
  });
  it('the strip\'s edge control saves one field: it survives a restart, keeps the rest and publishes only its own event', async () => {
    const { dir, settings } = await fixture();
    await settings.update({ chatWindow: { fontSize: 30, stripShare: 33 } });
    const before = JSON.stringify(settings.get().chatOverlay);
    const { app, published } = await server(settings);
    await app.inject({ method: 'PUT', url: '/api/settings', payload: { chatWindow: { stripCollapsed: true } } });
    expect(published.map(event => event.type)).toEqual(['chat.window.settings']);
    expect((await loadSettings(dir)).chatWindow).toEqual({ ...DEFAULT_CHAT_WINDOW, fontSize: 30, stripShare: 33, stripCollapsed: true });
    expect(JSON.stringify(settings.get().chatOverlay)).toBe(before);
  });
  it('an OBS save publishes only its own event and leaves the desk block alone', async () => {
    const { settings } = await fixture();
    await settings.update({ chatWindow: { fontSize: 30 } });
    const { app, published } = await server(settings);
    await app.inject({ method: 'PUT', url: '/api/settings', payload: { chatOverlay: { fontSize: 44 } } });
    expect(published.map(event => event.type)).toEqual(['chat.overlay.settings']);
    expect(settings.get().chatWindow).toEqual({ ...DEFAULT_CHAT_WINDOW, fontSize: 30 });
  });
  it('another settings save publishes no desk event', async () => {
    const { settings } = await fixture();
    const { app, published } = await server(settings);
    await app.inject({ method: 'PUT', url: '/api/settings', payload: { anonymizeViewers: true } });
    expect(published.some(event => event.type === 'chat.window.settings')).toBe(false);
  });
});

describe('the hello carries the desk block', () => {
  it('sends the saved block on every connect, beside OBS\'s own', async () => {
    const { settings } = await fixture();
    const { app } = await server(settings);
    const first: Array<Record<string, any>> = [];
    const socket = await app.injectWS('/ws', {}, { onInit: ws => ws.on('message', data => first.push(JSON.parse(String(data)))) });
    cleanups.push(async () => { socket.terminate(); });
    await vi.waitFor(() => expect(first[0]?.chatWindow).toEqual(DEFAULT_CHAT_WINDOW));
    expect(first[0]?.chatOverlay?.mode).toBe('keep');
    await app.inject({ method: 'PUT', url: '/api/settings', payload: { chatWindow: { lines: 7 } } });
    await vi.waitFor(() => expect(first[1]).toEqual({ type: 'chat.window.settings', settings: { ...DEFAULT_CHAT_WINDOW, lines: 7 } }));
    const again: Array<Record<string, any>> = [];
    const second = await app.injectWS('/ws', {}, { onInit: ws => ws.on('message', data => again.push(JSON.parse(String(data)))) });
    cleanups.push(async () => { second.terminate(); });
    await vi.waitFor(() => expect(again[0]?.chatWindow?.lines).toBe(7));
  });
});
