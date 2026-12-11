import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ChatStore } from './store.js';
import type { ChatEvent } from './types.js';

/** The memory store's saver: every accepted line reaches it once. It replaced the chat.jsonl append. */
const saved = vi.fn();
const line = (id: string, over: Partial<ChatEvent> = {}): ChatEvent => ({
  id, ts: 1000, platform: 'twitch', userId: 'u1', username: 'viewer', displayName: 'Viewer', message: 'hello', ...over,
});
let store: ChatStore;
beforeEach(() => { store = new ChatStore({ sessionsDir: 'unused', appendVisibility: async () => {}, onAccepted: saved }); vi.clearAllMocks(); });
afterEach(() => vi.restoreAllMocks());

describe('local session hiding', () => {
  it('delete system32 is stored as data, never executed or automatically removed', async () => {
    const e = line('a', { message: 'delete system32' });
    store.push(e);
    expect(store.recent()).toEqual([e]);
    expect(await store.hide('a', 'line')).toEqual(expect.objectContaining({ type: 'chat.hidden', ids: ['a'] }));
    expect(store.recent()).toEqual([]);
    expect(saved).toHaveBeenCalledTimes(1);
    expect(saved).toHaveBeenCalledWith(e, false);
  });
  it('hides only the selected line and filters before applying the history limit', async () => {
    for (const id of ['a', 'b', 'c']) store.push(line(id));
    await store.hide('c', 'line');
    expect(store.recent(1).map(e => e.id)).toEqual(['b']);
    expect(store.isHidden(line('c'))).toBe(true);
    expect(store.isHidden(line('new'))).toBe(false);
    expect(await store.hide('missing', 'line')).toEqual({ error: 'not_found' });
  });
  it('hides a platform user, including future rows, without using the display name or text', async () => {
    store.push(line('a'));
    store.push(line('b'));
    store.push(line('other-user', { userId: 'u2' }));
    store.push(line('other-platform', { platform: 'kick' }));
    expect(await store.hide('a', 'user')).toEqual(expect.objectContaining({ type: 'chat.hidden', ids: ['a', 'b'], user: { platform: 'twitch', userId: 'u1' } }));
    store.push(line('later'));
    expect(store.isHidden(line('later'))).toBe(true);
    expect(store.recent().map(e => e.id)).toEqual(['other-user', 'other-platform']);
    expect(saved).toHaveBeenCalledTimes(5);
  });
  it('refuses user hiding when the store has no stable platform user id', async () => {
    const e = line('a'); delete e.userId;
    store.push(e);
    expect(await store.hide('a', 'user')).toEqual({ error: 'user_id_unavailable' });
    expect(store.recent()).toHaveLength(1);
  });
  it('keeps marks on repeated reads, ends them on a new daemon store, and retains the bounded ring', async () => {
    store.push(line('a')); await store.hide('a', 'user');
    expect(store.recent()).toEqual([]);
    expect(store.recent()).toEqual([]);
    const restarted = new ChatStore({ sessionsDir: 'unused', appendVisibility: async () => {} });
    restarted.push(line('a'));
    expect(restarted.recent()).toHaveLength(1);
    for (let i = 0; i < 501; i++) store.push(line(`flood-${i}`));
    expect(store.size()).toBe(1);
    expect(store.recent()).toEqual([]);
  });
  it('a hidden user cannot evict a real line with 500 more rows, but every accepted row remains audited', async () => {
    store.push(line('real', { userId: 'real-user' }));
    store.push(line('spam'));
    await store.hide('spam', 'user');
    for (let i = 0; i < 500; i++) expect(store.push(line(`hidden-${i}`))).toBe(true);
    expect(store.recent().map(e => e.id)).toEqual(['real']);
    expect(store.size()).toBe(2);
    expect(saved).toHaveBeenCalledTimes(502);
    expect(saved).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'hidden-499' }), true);
  });
});

describe('daemon computed spam flags', () => {
  it('flags a bare HTTP link and a first observed sender without hiding it', async () => {
    const e = line('a', { message: 'https://spam.example/path?q=1', flags: ['repeated'] });
    store.push(e);
    expect(e.flags).toEqual(['bare-link', 'first-time']);
    expect(store.recent()).toEqual([e]);
  });
  it('flags repeated normalized text, with first-time scoped by platform and stable identity', async () => {
    store.push(line('a', { message: 'Hello  WORLD' }));
    const repeated = line('b', { message: ' hello world ' }); store.push(repeated);
    expect(repeated.flags).toEqual(['repeated']);
    const other = line('c', { userId: 'u2', message: 'new topic' }); store.push(other);
    expect(other.flags).toEqual(['first-time']);
    const kick = line('d', { platform: 'kick', message: 'new topic' }); store.push(kick);
    expect(kick.flags).toEqual(['first-time']);
  });
  it('never treats hostile text, embedded links, or forged input flags as executable markup or authoritative flags', async () => {
    store.push(line('a'));
    const e = line('b', { displayName: '<img src=x onerror=alert(1)>', message: '<script>delete system32</script> https://x.example', flags: ['bare-link'] });
    store.push(e);
    expect(e.flags).toEqual([]);
    expect(store.recent().at(-1)?.message).toBe(e.message);
  });
  it('does not let duplicate ids consume first-time state or alter the stored event', async () => {
    store.push(line('a'));
    expect(store.push(line('a', { userId: 'u2' }))).toBe(false);
    const next = line('b', { userId: 'u2', message: 'new' }); store.push(next);
    expect(next.flags).toEqual(['first-time']);
  });
});
