import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
vi.mock('../lib/daemon.ts', async (original) => ({ ...(await original<typeof import('../lib/daemon.ts')>()), daemonHttpUrl: (path: string) => `http://daemon.test${path}` }));
import { HEARD_ROUTE } from '@nakama/contracts/events';
import { postConverse, postHeard, wakeContext } from './avatar.ts';

let calls: { url: string; body: unknown }[] = [];
beforeEach(() => {
  calls = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
    calls.push({ url, body: JSON.parse(String(init.body)) });
    return { ok: true, json: async () => ({ ok: true, reply: 'Sure?', asked: true }) };
  }));
});
afterEach(() => vi.unstubAllGlobals());

describe('the converse call', () => {
  it('without a wake the body is exactly as before', async () => {
    await postConverse('fly up');
    await postConverse('fly up', undefined, 't-0123456789ab');
    expect(calls.map(c => c.body)).toEqual([{ text: 'fly up' }, { text: 'fly up', trace: 't-0123456789ab' }]);
  });

  it('a woken ask carries its wake; the reply carries asked', async () => {
    const wake = { id: 'w1', contextIds: ['h1'] };
    expect(await postConverse('hey Draggy which key', undefined, undefined, wake)).toMatchObject({ ok: true, asked: true });
    expect(calls[0]).toEqual({ url: 'http://daemon.test/api/avatar/converse', body: { text: 'hey Draggy which key', wake } });
  });
});

describe('the heard route', () => {
  it('posts a heard sentence to HEARD_ROUTE and nothing else', async () => {
    const body = { id: 'h1', text: 'so chat', heardAt: 5, reason: 'asleep' as const, personaId: 'p1' };
    expect(await postHeard(body)).toBe(true);
    expect(calls).toEqual([{ url: `http://daemon.test${HEARD_ROUTE}`, body }]);
  });
  it('a daemon that refuses or cannot be reached is false, never a throw', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, json: async () => ({}) })));
    expect(await postHeard({ id: 'h1', text: 'x', heardAt: 5, reason: 'asleep' })).toBe(false);
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('down'); }));
    expect(await postHeard({ id: 'h1', text: 'x', heardAt: 5, reason: 'asleep' })).toBe(false);
  });
});

describe('the wake context, built in one place', () => {
  it('RED W5: the page sends ids only: the heard rows of the 30 s before the wake, oldest first, never their text', () => {
    const rows = [
      { heardId: 'c', text: 'third', heardAt: 95_000 },
      { heardId: 'a', text: 'too old', heardAt: 60_000 },
      { heardId: 'b', text: 'second', heardAt: 71_000 },
      { heardId: 'd', text: 'after', heardAt: 101_000 },
    ];
    const ids: unknown = wakeContext(rows, 100_000);
    expect(ids).toEqual(['b', 'c']);
    expect(JSON.stringify(ids)).not.toContain('second');
  });
});
