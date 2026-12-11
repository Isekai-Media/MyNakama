import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_CHAT_WINDOW } from '@nakama/contracts/settings';
import { DEFAULT_CHAT_OVERLAY } from '@nakama/contracts/settings';
import { SPOKEN_UTTERANCE_TOPIC } from '../../api/utterance.ts';
import { useDaemonWs } from '../../hooks/useDaemonWs.ts';
import { selectStripCollapsed, useChatWindow } from '../../store/chatWindow.ts';
import { useChatOverlay } from '../../store/chatOverlay.ts';

const effect = vi.hoisted(() => ({ cleanup: undefined as undefined | (() => void) }));
const writes = vi.hoisted(() => ({ update: vi.fn(async (_patch: unknown) => ({})) }));
vi.mock('../../api/settings.ts', () => ({ updateSettings: writes.update }));
vi.mock('../../lib/daemon.ts', () => ({ needsSocketTicket: () => false, fullFeedUrl: async (path = '/ws') => path, daemonWsUrl: (path: string) => 'ws://localhost' + path }));
vi.mock('react', async importOriginal => ({
  ...await importOriginal<typeof import('react')>(),
  useEffect: (callback: () => () => void) => { effect.cleanup = callback(); },
}));

class FakeSocket {
  static OPEN = 1;
  static CONNECTING = 0;
  static instances: FakeSocket[] = [];
  readyState = FakeSocket.OPEN;
  listeners = new Map<string, Array<(event: any) => void>>();
  constructor(readonly url: string) { FakeSocket.instances.push(this); }
  addEventListener(type: string, callback: (event: any) => void) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), callback]);
  }
  emit(type: string, data?: unknown) {
    for (const callback of this.listeners.get(type) ?? []) callback({ data: JSON.stringify(data) });
  }
  close() { this.readyState = 3; this.emit('close'); }
}

const fresh = () => useChatWindow.setState({ settings: undefined, replies: [] });
afterEach(() => {
  effect.cleanup?.();
  effect.cleanup = undefined;
  FakeSocket.instances = [];
  fresh();
  writes.update.mockClear();
  useChatOverlay.setState({ settings: undefined });
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const hello = (chatWindow?: unknown) => ({ type: 'hello', personas: [], sbState: 'connected', chatOverlay: DEFAULT_CHAT_OVERLAY, chatWindow });
const utterance = { type: SPOKEN_UTTERANCE_TOPIC, personaId: 'p', replyId: 'r', phraseIndex: 0, text: 'hi', startedAt: 1, source: 'thought' };

describe('the desk block on the shared socket', () => {
  it('reconnects after a daemon restart and takes the new saved widget preference', () => {
    vi.useFakeTimers();
    vi.stubGlobal('WebSocket', FakeSocket);
    useDaemonWs();
    const first = FakeSocket.instances[0]!;
    first.emit('message', hello({ openAtStart: true }));
    expect(useChatWindow.getState().settings?.openAtStart).toBe(true);
    first.close();
    vi.advanceTimersByTime(500);
    expect(FakeSocket.instances).toHaveLength(2);
    FakeSocket.instances[1]!.emit('message', hello({ openAtStart: false }));
    expect(useChatWindow.getState().settings?.openAtStart).toBe(false);
  });
  it('takes the hello, then a live save with no reload, normalized', () => {
    vi.stubGlobal('WebSocket', FakeSocket);
    useDaemonWs();
    const socket = FakeSocket.instances[0]!;
    socket.emit('message', hello({ fontSize: 22 }));
    expect(useChatWindow.getState().settings).toEqual({ ...DEFAULT_CHAT_WINDOW, fontSize: 22 });
    socket.emit('message', { type: 'chat.window.settings', settings: { ...DEFAULT_CHAT_WINDOW, lines: 9, fontSize: 9999 } });
    expect(useChatWindow.getState().settings).toMatchObject({ lines: 9, fontSize: 64 });
  });
  it('an older daemon\'s hello leaves the block unset, so the page uses its defaults', () => {
    vi.stubGlobal('WebSocket', FakeSocket);
    useDaemonWs();
    FakeSocket.instances[0]!.emit('message', hello());
    expect(useChatWindow.getState().settings).toBeUndefined();
  });
  it('a desk event never touches OBS\'s store, and OBS\'s event never touches the desk\'s', () => {
    vi.stubGlobal('WebSocket', FakeSocket);
    useDaemonWs();
    const socket = FakeSocket.instances[0]!;
    socket.emit('message', hello(DEFAULT_CHAT_WINDOW));
    const obs = useChatOverlay.getState().settings;
    socket.emit('message', { type: 'chat.window.settings', settings: { ...DEFAULT_CHAT_WINDOW, fontSize: 30 } });
    expect(useChatOverlay.getState().settings).toBe(obs);
    const desk = useChatWindow.getState().settings;
    socket.emit('message', { type: 'chat.overlay.settings', settings: { ...DEFAULT_CHAT_OVERLAY, fontSize: 44 } });
    expect(useChatWindow.getState().settings).toBe(desk);
  });
});

describe('the strip\'s one collapsed state', () => {
  it('follows the saved block, and uses the default before any hello', () => {
    expect(selectStripCollapsed(useChatWindow.getState())).toBe(DEFAULT_CHAT_WINDOW.stripCollapsed);
    useChatWindow.getState().setSettings({ ...DEFAULT_CHAT_WINDOW, stripCollapsed: true });
    expect(selectStripCollapsed(useChatWindow.getState())).toBe(true);
  });
  it('a click changes it at once and saves that one field to the block', async () => {
    useChatWindow.getState().setSettings({ ...DEFAULT_CHAT_WINDOW, fontSize: 30 });
    useChatWindow.getState().toggleStrip();
    expect(selectStripCollapsed(useChatWindow.getState())).toBe(true);
    expect(useChatWindow.getState().settings).toEqual({ ...DEFAULT_CHAT_WINDOW, fontSize: 30, stripCollapsed: true });
    expect(writes.update).toHaveBeenCalledTimes(1);
    expect(writes.update).toHaveBeenCalledWith({ chatWindow: { stripCollapsed: true } });
    useChatWindow.getState().toggleStrip();
    expect(selectStripCollapsed(useChatWindow.getState())).toBe(false);
    expect(writes.update).toHaveBeenLastCalledWith({ chatWindow: { stripCollapsed: false } });
  });
  it('a click before any hello flips the default and saves it', () => {
    useChatWindow.getState().toggleStrip();
    expect(useChatWindow.getState().settings).toEqual({ ...DEFAULT_CHAT_WINDOW, stripCollapsed: true });
    expect(writes.update).toHaveBeenCalledWith({ chatWindow: { stripCollapsed: true } });
  });
  it('holds through a restart: the next hello carries what the click saved', () => {
    useChatWindow.getState().setSettings(DEFAULT_CHAT_WINDOW);
    useChatWindow.getState().toggleStrip();
    useChatWindow.setState({ settings: undefined });
    useChatWindow.getState().setSettings({ ...DEFAULT_CHAT_WINDOW, stripCollapsed: true });
    expect(selectStripCollapsed(useChatWindow.getState())).toBe(true);
  });
  it('a save from the settings page moves it, with nothing holding it back', () => {
    useChatWindow.getState().setSettings(DEFAULT_CHAT_WINDOW);
    useChatWindow.getState().toggleStrip();
    useChatWindow.getState().setSettings({ ...DEFAULT_CHAT_WINDOW, stripCollapsed: false });
    expect(selectStripCollapsed(useChatWindow.getState())).toBe(false);
  });
  it('a failed save throws nothing and keeps the click, until the next hello says what is saved', async () => {
    writes.update.mockRejectedValueOnce(new Error('daemon away'));
    useChatWindow.getState().setSettings(DEFAULT_CHAT_WINDOW);
    expect(() => useChatWindow.getState().toggleStrip()).not.toThrow();
    await vi.waitFor(() => expect(writes.update).toHaveBeenCalled());
    await Promise.resolve();
    expect(selectStripCollapsed(useChatWindow.getState())).toBe(true);
    useChatWindow.getState().setSettings(DEFAULT_CHAT_WINDOW);
    expect(selectStripCollapsed(useChatWindow.getState())).toBe(false);
  });
  it('holds no second state', () => {
    expect(useChatWindow.getState()).not.toHaveProperty('stripOverride');
  });
  it('keeps its lines in the store, so a visit to the gear and back does not lose them', () => {
    useChatWindow.getState().pushUtterance(utterance);
    useChatWindow.getState().pushUtterance(utterance);
    useChatWindow.getState().pushUtterance({ type: 'junk' });
    expect(useChatWindow.getState().replies.map(r => r.replyId)).toEqual(['r']);
    expect(useChatWindow.getState().replies[0]!.phrases).toHaveLength(1);
  });
});
