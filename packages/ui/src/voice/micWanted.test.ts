import { afterEach, describe, expect, it, vi } from 'vitest';
import { followMicWanted } from './micWanted.ts';

/** A page store, a socket the test drives, and the PUTs the page makes. */
function rig(start: { micOn?: boolean; starting?: boolean } = {}) {
  let state = { micOn: false, starting: false, ...start };
  const listeners = new Set<() => void>();
  const store = { getState: () => state, subscribe: (cb: () => void) => { listeners.add(cb); return () => listeners.delete(cb); } };
  const setPage = (patch: Partial<typeof state>) => { state = { ...state, ...patch }; listeners.forEach(cb => cb()); };
  const sockets: { onmessage: ((e: { data: unknown }) => void) | null; onclose: (() => void) | null; onerror: (() => void) | null; close: ReturnType<typeof vi.fn> }[] = [];
  const open = () => { const s = { onmessage: null, onclose: null, onerror: null, close: vi.fn() }; sockets.push(s); return s; };
  const put = vi.fn(async () => undefined);
  const actions = { start: vi.fn(() => setPage({ micOn: true })), stop: vi.fn(() => setPage({ micOn: false, starting: false })) };
  const send = (value: unknown) => sockets.at(-1)!.onmessage!({ data: JSON.stringify(value) });
  const stop = followMicWanted(store, actions, { open, put, origin: 'me' });
  return { setPage, sockets, put, actions, send, stop, page: () => state };
}

afterEach(() => { vi.useRealTimers(); });

describe('followMicWanted', () => {
  it('the tray sets it off: the open mic closes, and nothing is reported back', () => {
    const r = rig({ micOn: true });
    r.send({ on: true, seq: 1, origin: 'me' });
    r.send({ on: false, seq: 2 });
    expect(r.actions.stop).toHaveBeenCalledOnce();
    expect(r.page().micOn).toBe(false);
    expect(r.put).not.toHaveBeenCalled();
  });
  it('the tray sets it on: the closed mic opens, and nothing is reported back', () => {
    const r = rig();
    r.send({ on: false, seq: 0 });
    r.send({ on: true, seq: 1 });
    expect(r.actions.start).toHaveBeenCalledOnce();
    expect(r.page().micOn).toBe(true);
    expect(r.put).not.toHaveBeenCalled();
  });
  it('a refused start (the controller could not open it) is reported off, so the tray tells the truth', () => {
    const r = rig();
    r.actions.start.mockImplementation(() => r.setPage({ starting: true }));
    r.send({ on: true, seq: 1 });
    expect(r.put).not.toHaveBeenCalled(); // still starting: nothing settled yet
    r.setPage({ starting: false, micOn: false });
    expect(r.put).toHaveBeenCalledOnce(); expect(r.put).toHaveBeenCalledWith({ on: false, origin: 'me' });
  });
  it('the page\'s own Talk press is reported once, and its echo is never obeyed', () => {
    const r = rig();
    r.send({ on: false, seq: 0 });
    r.setPage({ micOn: true });
    r.setPage({ micOn: true }); // a view update with the same mic: no second PUT
    expect(r.put).toHaveBeenCalledOnce(); expect(r.put).toHaveBeenCalledWith({ on: true, origin: 'me' });
    r.send({ on: true, seq: 1, origin: 'me' });
    r.setPage({ micOn: false }); // then the voice went off under it: its own close is reported too
    r.send({ on: false, seq: 2, origin: 'me' });
    expect(r.actions.start).not.toHaveBeenCalled();
    expect(r.actions.stop).not.toHaveBeenCalled();
    expect(r.put.mock.calls).toEqual([[{ on: true, origin: 'me' }], [{ on: false, origin: 'me' }]]);
  });
  it('a stale echo of its own report never reopens a mic the page closed since', () => {
    const r = rig();
    r.send({ on: false, seq: 0 });
    r.setPage({ micOn: true }); r.setPage({ micOn: false });
    r.send({ on: true, seq: 1, origin: 'me' }); // the late echo of the first report
    expect(r.actions.start).not.toHaveBeenCalled();
    expect(r.put.mock.calls.at(-1)).toEqual([{ on: false, origin: 'me' }]);
  });
  it('the same seq again (a reconnect) is not a command: the page reports its own instead', () => {
    vi.useFakeTimers();
    const r = rig();
    r.send({ on: true, seq: 4 });
    expect(r.actions.start).toHaveBeenCalledOnce();
    r.setPage({ micOn: false }); // closed while the socket was down
    r.sockets.at(-1)!.onclose!();
    r.put.mockClear();
    vi.advanceTimersByTime(1500);
    r.send({ on: true, seq: 4 });
    expect(r.actions.start).toHaveBeenCalledOnce();
    expect(r.put).toHaveBeenCalledOnce(); expect(r.put).toHaveBeenCalledWith({ on: false, origin: 'me' });
  });
  it('no report before the daemon has answered; a bad message drops the socket and retries', () => {
    vi.useFakeTimers();
    const r = rig();
    r.setPage({ micOn: true });
    expect(r.put).not.toHaveBeenCalled();
    r.sockets[0]!.onmessage!({ data: '{"on":"yes"}' });
    expect(r.sockets[0]!.close).toHaveBeenCalled();
    vi.advanceTimersByTime(1500);
    expect(r.sockets).toHaveLength(2);
  });
  it('a refused PUT is not retried until something changes', async () => {
    const r = rig();
    r.put.mockRejectedValue(new Error('403'));
    r.send({ on: false, seq: 0 });
    r.setPage({ micOn: true }); r.setPage({ micOn: true });
    await Promise.resolve();
    expect(r.put).toHaveBeenCalledOnce();
  });
  it('stopped: the socket closes, no retry, no report', () => {
    vi.useFakeTimers();
    const r = rig();
    r.send({ on: false, seq: 0 });
    r.stop();
    expect(r.sockets[0]!.close).toHaveBeenCalled();
    r.setPage({ micOn: true });
    vi.advanceTimersByTime(5000);
    expect(r.put).not.toHaveBeenCalled();
    expect(r.sockets).toHaveLength(1);
  });
});
