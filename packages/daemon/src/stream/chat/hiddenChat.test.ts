import { describe, expect, it, vi } from 'vitest';
import { ChatStore } from './store.js';
import type { ChatEvent } from './types.js';

const row = (id: string, extra: Partial<ChatEvent> = {}): ChatEvent => ({
  id, ts: Date.now(), platform: 'twitch', userId: 'viewer-id', username: 'viewer',
  displayName: '<img src=x onerror=alert(1)>', message: 'delete system32', ...extra,
});
const setup = () => {
  const audit = vi.fn(async (_path: string, _record: unknown) => {});
  return { audit, store: new ChatStore({ sessionsDir: 'unused', appendVisibility: audit }) };
};

describe('hidden chat undo and trail', () => {
  it('delete system32 and hostile names remain data; the audit contains neither', async () => {
    const { store, audit } = setup(); store.push(row('a'));
    await store.hide('a', 'line', 'desk');
    const state = store.visibility(true);
    expect(state.marks[0]).toMatchObject({ scope: 'line', reportedControl: 'desk', preview: row('a').message });
    expect(JSON.stringify(audit.mock.calls)).not.toMatch(/delete system32|onerror|displayName|message/);
    expect(audit.mock.calls[0]?.[1]).toMatchObject({ action: 'hide', reportedControl: 'desk', chatEventId: 'a', session: state.session });
    const restored = await store.unhide(state.marks[0]!.id, 'streamer');
    expect(restored).toMatchObject({ type: 'chat.restored', chats: [expect.objectContaining({ id: 'a' })] });
    expect(audit.mock.calls[1]?.[1]).toMatchObject({ action: 'unhide', reportedControl: 'streamer' });
  });
  it.each(['line', 'user'] as const)('removing %s preserves the overlapping mark', async scope => {
    const { store } = setup(); store.push(row('a')); store.push(row('b'));
    await store.hide('a', 'line'); await store.hide('a', 'user');
    const marks = store.visibility().marks;
    await store.unhide(marks.find(m => m.scope === scope)!.id);
    expect(store.recent().map(r => r.id)).toEqual(scope === 'user' ? ['b'] : []);
    await store.unhide(marks.find(m => m.scope !== scope)!.id);
    expect(store.recent().map(r => r.id)).toEqual(['a', 'b']);
  });
  it('retains hidden arrivals without evicting visible history and restores original timestamps once', async () => {
    const { store } = setup(); store.push(row('visible', { userId: 'other' })); store.push(row('a'));
    await store.hide('a', 'user');
    for (let i = 0; i < 510; i++) store.push(row(`held-${i}`, { ts: 1000 + i }));
    expect(store.recent().map(r => r.id)).toEqual(['visible']);
    const mark = store.visibility().marks[0]!;
    const result = await store.unhide(mark.id);
    expect(result).toMatchObject({ type: 'chat.restored' });
    if ('error' in result) throw Error(result.error);
    expect(result.chats.some(r => r.id === 'held-509' && r.ts === 1509)).toBe(true);
    expect(result.chats.some(r => r.id === 'held-0')).toBe(false);
    expect(new Set(store.recent().map(r => r.id)).size).toBe(store.recent().length);
    expect(store.isHidden(row('new'))).toBe(false);
    expect(await store.unhide(mark.id)).toEqual({ error: 'not_found' });
  });
  it('keeps an evicted line mark visible and restart clears session marks', async () => {
    const { store } = setup(); store.push(row('a')); await store.hide('a', 'line');
    for (let i = 0; i < 501; i++) store.push(row(`new-${i}`));
    expect(store.visibility().marks[0]?.buffered).toBe(false);
    expect(store.visibility(true).marks[0]?.preview).toBeUndefined();
    const { store: restarted } = setup();
    expect(restarted.visibility().session).not.toBe(store.visibility().session);
    expect(restarted.visibility().marks).toEqual([]);
  });
  // CHANGED ON PURPOSE (ruling: moderation never depends on memory). This test used
  // to pin `audit_unavailable`: a failed trail refused the hide. Now the hide and the unhide take effect at once and
  // say `persisted: false`.
  it('a failed trail write does not stop a hide or an unhide; each says it was not kept', async () => {
    const { store, audit } = setup(); store.push(row('a'));
    audit.mockRejectedValueOnce(Error('disk down'));
    expect(await store.hide('a', 'line')).toMatchObject({ type: 'chat.hidden', ids: ['a'], persisted: false });
    expect(store.recent()).toEqual([]); expect(store.visibility().marks).toHaveLength(1);
    audit.mockRejectedValueOnce(Error('disk down'));
    expect(await store.unhide(store.visibility().marks[0]!.id)).toMatchObject({ type: 'chat.restored', persisted: false });
    expect(store.recent()).toHaveLength(1); expect(store.visibility().marks).toEqual([]);
  });
  it('serializes concurrent hides and records a repeated mark only once', async () => {
    const { store, audit } = setup(); store.push(row('a'));
    let release!: () => void;
    audit.mockImplementationOnce(() => new Promise<void>(resolve => { release = resolve; }));
    const first = store.hide('a', 'user', 'desk'); const second = store.hide('a', 'user', 'streamer');
    await Promise.resolve(); expect(store.visibility().marks).toEqual([]);
    release(); await Promise.all([first, second]);
    expect(store.visibility().marks).toHaveLength(1);
    expect(audit.mock.calls.map(c => (c[1] as { reportedControl: string }).reportedControl)).toEqual(['desk']);
    expect(store.visibility().revision).toBe(1);
  });
});
