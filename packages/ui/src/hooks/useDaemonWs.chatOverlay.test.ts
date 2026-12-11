import { afterEach, describe, expect, it, vi } from 'vitest';
import { chatOverlayOptions, visibleChat } from '../pages/chatOverlayOptions.ts';
import { useChatOverlay } from '../store/chatOverlay.ts';
import { useChat } from '../store/chat.ts';
import { useDaemonWs } from './useDaemonWs.ts';
import { DEFAULT_CHAT_OVERLAY } from '@nakama/contracts/settings';
import { useRuntime } from '../store/runtime.ts';
import { useReplies } from '../store/replies.ts';

const effects = vi.hoisted(() => ({ cleanups: [] as Array<() => void> }));

const effect = vi.hoisted(() => ({ cleanup: undefined as undefined | (() => void) }));
vi.mock('../lib/daemon.ts', () => ({ needsSocketTicket: () => false, fullFeedUrl: async (path = '/ws') => path, daemonWsUrl: (path: string) => 'ws://localhost' + path, daemonHttpUrl: (path: string) => path }));
vi.mock('react', async importOriginal => ({
  ...await importOriginal<typeof import('react')>(),
  useEffect: (callback: () => () => void) => {
    // Each cleanup runs once, as React's does, so the sweep below never unmounts a consumer twice.
    const cleanup = callback(); let done = false;
    effect.cleanup = () => { if (!done) { done = true; cleanup(); } };
    effects.cleanups.push(effect.cleanup);
  },
}));

class FakeSocket {
  static OPEN = 1;
  static CONNECTING = 0;
  static instances: FakeSocket[] = [];
  readyState = FakeSocket.OPEN;
  deferClose = false;
  listeners = new Map<string, Array<(event: any) => void>>();
  constructor(readonly url: string) { FakeSocket.instances.push(this); }
  addEventListener(type: string, callback: (event: any) => void) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), callback]);
  }
  emit(type: string, data?: unknown) {
    for (const callback of this.listeners.get(type) ?? []) callback({ data: JSON.stringify(data) });
  }
  close() { this.readyState = 3; if (!this.deferClose) this.emit('close'); }
}

afterEach(() => {
  effect.cleanup?.();
  for (const cleanup of effects.cleanups.splice(0)) cleanup();
  effect.cleanup = undefined;
  FakeSocket.instances = [];
  useChatOverlay.setState({ settings: undefined });
  useChat.setState(useChat.getInitialState());
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('overlay settings on the shared daemon socket', () => {
  it('delivers restoration without another socket and refreshes authoritative visibility on hello', async () => {
    vi.stubGlobal('WebSocket', FakeSocket);
    const row = { id: 'undo-live', ts: 1, platform: 'twitch' as const, username: 'v', displayName: 'V', message: 'delete system32' };
    const visibility = { session: 'hook-session', revision: 2, marks: [], events: [row] };
    const fetcher = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify(visibility)));
    useDaemonWs(); const socket = FakeSocket.instances[0]!;
    socket.emit('message', { type: 'chat.hidden', ids: [row.id] });
    socket.emit('message', { type: 'chat.restored', chats: [row], visibility });
    expect(useChat.getState().events).toEqual([row]);
    socket.emit('message', { type: 'hello', personas: [], sbState: 'disconnected' });
    await vi.waitFor(() => expect(fetcher).toHaveBeenCalledWith('/api/chat/hidden'));
    expect(FakeSocket.instances).toHaveLength(1);
  });
  it('removes a hidden line from the shared OBS/desk store on the live socket', () => {
    vi.stubGlobal('WebSocket', FakeSocket);
    useDaemonWs();
    const socket = FakeSocket.instances[0]!;
    socket.emit('message', { type: 'chat.message', chat: { id: 'hidden-live', ts: 1, platform: 'twitch', username: 'a', displayName: 'A', message: 'delete system32' } });
    expect(useChat.getState().events).toHaveLength(1);
    socket.emit('message', { type: 'chat.hidden', ids: ['hidden-live'] });
    expect(useChat.getState().events).toEqual([]);
  });
  it('keeps exactly one open socket after mount, unmount and remount with a late stale close', () => {
    vi.useFakeTimers();
    vi.stubGlobal('WebSocket', FakeSocket);
    useDaemonWs();
    const stale = FakeSocket.instances[0]!;
    stale.deferClose = true;
    effect.cleanup?.();
    useDaemonWs();
    stale.emit('close');
    vi.advanceTimersByTime(10000);
    expect(FakeSocket.instances.filter(ws => ws.readyState === FakeSocket.OPEN)).toHaveLength(1);
    expect(FakeSocket.instances).toHaveLength(2);
  });
  it('updates a mounted source without a reload and restores saved defaults on reconnect', () => {
    vi.useFakeTimers();
    vi.stubGlobal('WebSocket', FakeSocket);
    useDaemonWs();
    const socket = FakeSocket.instances[0]!;
    const hello = { type: 'hello', personas: [], sbState: 'connected', chatOverlay: DEFAULT_CHAT_OVERLAY };
    socket.emit('message', hello);
    expect(useChatOverlay.getState().settings?.mode).toBe('keep');
    const saved = { ...DEFAULT_CHAT_OVERLAY, mode: 'keep' as const, fontSize: 34, lines: 1, showPlatform: false };
    socket.emit('message', { type: 'chat.overlay.settings', settings: saved });
    const options = chatOverlayOptions(new URLSearchParams(), 700, useChatOverlay.getState().settings);
    expect(options).toMatchObject({ mode: 'keep', maxLines: 1, showPlatform: false });
    expect(options.style['--chat-size']).toBe('34px');
    expect(visibleChat([{ id: 'old', ts: 0, platform: 'kick', username: 'a', displayName: 'A', message: 'hello' }], options, 1e9)).toHaveLength(1);
    expect(chatOverlayOptions(new URLSearchParams('size=20&mode=fade'), 700, saved)).toMatchObject({ mode: 'fade', style: { '--chat-size': '20px' } });
    socket.close();
    vi.advanceTimersByTime(500);
    expect(FakeSocket.instances).toHaveLength(2);
    FakeSocket.instances[1]!.emit('message', { ...hello, chatOverlay: { ...saved, mode: 'fade' } });
    expect(useChatOverlay.getState().settings?.mode).toBe('fade');
  });
  it('preserves compatibility with an older hello and ignores malformed JSON', () => {
    vi.stubGlobal('WebSocket', FakeSocket);
    useDaemonWs();
    const socket = FakeSocket.instances[0]!;
    socket.emit('message', { type: 'hello', personas: [], sbState: 'connected' });
    expect(useChatOverlay.getState().settings).toBeUndefined();
    for (const handler of socket.listeners.get('message') ?? []) handler({ data: 'broken' });
    expect(useChatOverlay.getState().settings).toBeUndefined();
  });
});

describe('the OBS chat page hears only what it shows', () => {
  const OVERLAY = ['chat.message', 'chat.hidden', 'chat.restored', 'chat.overlay.settings'] as const;
  it('opens /ws?only= with exactly the events the page names, and the app keeps the plain /ws', () => {
    vi.stubGlobal('WebSocket', FakeSocket);
    useDaemonWs(OVERLAY);
    expect(FakeSocket.instances.map(ws => ws.url)).toEqual(['ws://localhost/ws?only=chat.hidden,chat.message,chat.overlay.settings,chat.restored']);
    effect.cleanup?.(); effect.cleanup = undefined;
    useDaemonWs();
    expect(FakeSocket.instances.at(-1)!.url).toBe('ws://localhost/ws');
  });
  it('a narrowed hello sets the saved look and leaves persona state untouched', () => {
    vi.stubGlobal('WebSocket', FakeSocket);
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ session: 's', revision: 1, marks: [], events: [] })));
    useRuntime.setState({ byId: { kept: { state: 'running' } } } as never);
    useDaemonWs(OVERLAY);
    FakeSocket.instances[0]!.emit('message', { type: 'hello', chatOverlay: { ...DEFAULT_CHAT_OVERLAY, fontSize: 30 } });
    expect(useChatOverlay.getState().settings?.fontSize).toBe(30);
    expect((useRuntime.getState() as any).byId).toEqual({ kept: { state: 'running' } });
  });
  it('a full-bus window mounted beside the page widens the one socket; unmounting it narrows it again', () => {
    vi.stubGlobal('WebSocket', FakeSocket);
    useDaemonWs(OVERLAY); const narrow = effect.cleanup!;
    useDaemonWs(); const full = effect.cleanup!;
    expect(FakeSocket.instances.map(ws => ws.url)).toEqual(['ws://localhost/ws?only=chat.hidden,chat.message,chat.overlay.settings,chat.restored', 'ws://localhost/ws']);
    expect(FakeSocket.instances.filter(ws => ws.readyState === FakeSocket.OPEN)).toHaveLength(1);
    // A reply draft the window hears does not come from a narrowed socket's late frame.
    FakeSocket.instances[0]!.emit('message', { type: 'reply.draft', personaId: 'p', chatId: 'c', text: 'stale', ts: 1 });
    expect(useReplies.getState()).toEqual(useReplies.getInitialState());
    full();
    expect(FakeSocket.instances.at(-1)!.url).toContain('/ws?only=');
    expect(FakeSocket.instances.filter(ws => ws.readyState === FakeSocket.OPEN)).toHaveLength(1);
    narrow();
    expect(FakeSocket.instances.filter(ws => ws.readyState === FakeSocket.OPEN)).toHaveLength(0);
  });
});
