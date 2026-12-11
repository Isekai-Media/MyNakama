import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchSpokenHistory, subscribeSpoken } from './spokenFeed.ts';
import { SPOKEN_UTTERANCES_ROUTE, type SpokenUtterance } from '../api/utterance.ts';

const u = (over: Partial<SpokenUtterance> = {}): SpokenUtterance => ({
  type: 'spoken.utterance', personaId: 'tovar', replyId: 's1', phraseIndex: 0,
  text: 'Going great.', startedAt: 1_762_200_000_000, source: 'conversation', ...over,
});

describe('fetchSpokenHistory — the phrases a reloaded page missed, read as data', () => {
  const answer = (body: unknown, status = 200) => {
    const seen: { url: string; signal?: AbortSignal }[] = [];
    const deps = {
      url: (path: string) => `http://daemon${path}`,
      get: async (url: string, init: { signal?: AbortSignal }) => {
        seen.push({ url, signal: init.signal });
        return { ok: status >= 200 && status < 300, status, json: async () => body };
      },
    };
    return { seen, deps };
  };

  it('returns the rows in the daemon\'s order, every source included', async () => {
    const rows = [u({ source: 'alert' }), u({ phraseIndex: 1, source: 'thought' }), u({ replyId: 's2', source: 'manual' }), u({ replyId: 's3', source: 'chat' })];
    const { deps } = answer({ utterances: rows });
    expect(await fetchSpokenHistory({}, deps)).toEqual(rows);
  });

  it('asks the one route, with no limit unless one is given', async () => {
    const plain = answer({ utterances: [] });
    await fetchSpokenHistory({}, plain.deps);
    expect(plain.seen[0]!.url).toBe(`http://daemon${SPOKEN_UTTERANCES_ROUTE}`);
    const limited = answer({ utterances: [] });
    const signal = new AbortController().signal;
    await fetchSpokenHistory({ limit: 20, signal }, limited.deps);
    expect(limited.seen[0]).toEqual({ url: `http://daemon${SPOKEN_UTTERANCES_ROUTE}?limit=20`, signal });
  });

  it('drops a malformed row and keeps the good ones around it', async () => {
    const good = [u(), u({ phraseIndex: 1 })];
    const { deps } = answer({ utterances: [good[0], { ...u(), text: '' }, { ...u(), source: 'audition' }, { ...u(), endedAt: 1 }, 'Going great.', null, good[1]] });
    expect(await fetchSpokenHistory({}, deps)).toEqual(good);
  });

  it.each([[{}], [{ utterances: 'x' }], [null], ['x']])('a body with no list is no rows: %j', async (body) => {
    expect(await fetchSpokenHistory({}, answer(body).deps)).toEqual([]);
  });

  it('a refused read throws, so the page can tell no history from no daemon', async () => {
    await expect(fetchSpokenHistory({}, answer({ error: 'forbidden' }, 403).deps)).rejects.toThrow('403');
  });
});

/** A WebSocket double the subscriber opens. */
class FakeSocket {
  static opened: FakeSocket[] = [];
  listeners = new Map<string, ((e: { data?: unknown }) => void)[]>();
  closed = false;
  constructor(readonly url: string) { FakeSocket.opened.push(this); }
  addEventListener(type: string, fn: (e: { data?: unknown }) => void) { this.listeners.set(type, [...(this.listeners.get(type) ?? []), fn]); }
  close() { this.closed = true; }
  emit(type: string, e: { data?: unknown } = {}) { for (const fn of this.listeners.get(type) ?? []) fn(e); }
}

describe('subscribeSpoken — one subscription, the same one OBS subtitles would use', () => {
  beforeEach(() => { vi.useFakeTimers(); FakeSocket.opened = []; });
  afterEach(() => vi.useRealTimers());

  it('passes on only spoken.utterance messages, reconnects after a drop, and closes on unsubscribe', () => {
    const got: unknown[] = [];
    const stop = subscribeSpoken((e) => got.push(e), { open: (url) => new FakeSocket(url) as never, url: '/ws' });
    const ws = FakeSocket.opened[0]!;
    ws.emit('message', { data: JSON.stringify(u()) });
    ws.emit('message', { data: JSON.stringify({ type: 'chat.message' }) });
    ws.emit('message', { data: 'not json' });
    expect(got).toEqual([u()]);
    ws.emit('close');
    vi.advanceTimersByTime(10_000);
    expect(FakeSocket.opened.length).toBe(2);
    stop();
    expect(FakeSocket.opened[1]!.closed).toBe(true);
    FakeSocket.opened[1]!.emit('close');
    vi.advanceTimersByTime(60_000);
    expect(FakeSocket.opened.length).toBe(2); // no reconnect after unsubscribe
  });
});

// The window's full feed needs a fresh one-use ticket per connect.
describe('subscribeSpoken — the window\'s ticketed feed', () => {
  beforeEach(() => { vi.useFakeTimers(); FakeSocket.opened = []; });
  afterEach(() => vi.useRealTimers());

  it('asks its URL once per connect, and opens nothing for a URL that lands after unsubscribe', async () => {
    let n = 0, late: (value: string) => void = () => {};
    const url = vi.fn(() => ++n < 3 ? Promise.resolve(`/ws?ticket=${n}`) : new Promise<string>(resolve => { late = resolve; }));
    const stop = subscribeSpoken(() => {}, { open: (u) => new FakeSocket(u) as never, url });
    await vi.advanceTimersByTimeAsync(0);
    FakeSocket.opened[0]!.emit('close');
    await vi.advanceTimersByTimeAsync(500);
    expect(FakeSocket.opened.map(s => s.url)).toEqual(['/ws?ticket=1', '/ws?ticket=2']);
    FakeSocket.opened[1]!.emit('close');
    await vi.advanceTimersByTimeAsync(10_000);
    expect(url).toHaveBeenCalledTimes(3);
    stop(); late('/ws?ticket=3');
    await vi.advanceTimersByTimeAsync(0);
    expect(FakeSocket.opened.length).toBe(2);
  });
});
