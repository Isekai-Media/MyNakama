import { afterEach, expect, it, vi } from 'vitest';
import { connectMicControl, publishMicStatus, MIC_STALE_MS } from './micStatus.ts';
import { EMPTY_TALK, type TalkSnapshot } from './talkController.ts';

afterEach(() => vi.useRealTimers());
const voice = { mode: 'on' as const, changing: false, error: null, replies: [], library: true };
const press = { nativeWidget: true, readOnly: false, voice };
function fixture(queueRequests = false) {
  vi.useFakeTimers();
  const clients: any[] = [], sent: any[] = [], queued: (() => void)[] = [];
  const channel = () => {
    const client: any = { onmessage: null, postMessage(data: any) {
      sent.push(data);
      const deliver = () => { for (const other of [...clients]) if (other !== client) other.onmessage?.({ data }); };
      if (queueRequests && data.type === 'request') queued.push(deliver); else deliver();
    },
      close() { clients.splice(clients.indexOf(client), 1); } };
    clients.push(client); return client;
  };
  let state: TalkSnapshot = { ...EMPTY_TALK, voice, activityReady: true, gate: { known: true, running: true, held: false, personaId: 'p' } };
  let notify = () => {};
  const start = vi.fn(async () => { state = { ...state, micOn: true }; notify(); });
  const stop = vi.fn(() => { state = { ...state, micOn: false }; notify(); });
  const owner = publishMicStatus({ getState: () => state, subscribe: cb => { notify = cb; return () => {}; } }, channel, { start, stop });
  const receive = vi.fn(), remote = connectMicControl(receive, channel);
  return { remote, owner, receive, sent, channel, start, stop, deliver: () => queued.splice(0).forEach(deliver => deliver()),
    update: (patch: Partial<typeof state>) => { state = { ...state, ...patch }; notify(); } };
}
it('a late widget starts the one owner once, acknowledges real state, and never carries words', async () => {
  const f = fixture(); expect(f.receive).toHaveBeenLastCalledWith(expect.objectContaining({ known: true, micOn: false, canStart: true }));
  expect(f.remote.request('start', press)).toBe(true); await Promise.resolve(); await Promise.resolve();
  expect(f.start).toHaveBeenCalledTimes(1);
  expect(f.receive).toHaveBeenLastCalledWith(expect.objectContaining({ micOn: true, pending: false }));
  const request = f.sent.find(m => m.type === 'request');
  expect(Object.keys(request).sort()).toEqual(['action', 'owner', 'requestId', 'sequence', 'type']);
  const intruder = f.channel(); intruder.postMessage(request); intruder.postMessage({ ...request, action: 'stop' });
  expect(f.start).toHaveBeenCalledTimes(1); expect(f.stop).not.toHaveBeenCalled();
  f.remote.close(); f.owner();
});
it.each([{ ...press, readOnly: true }, { ...press, nativeWidget: false }, { ...press, voice: null },
  { ...press, voice: { ...voice, mode: 'off' as const } }, { ...press, voice: { ...voice, changing: true } }])('refuses inadmissible sender %j without a request', options => {
  const f = fixture(); expect(f.remote.request('start', options)).toBe(false);
  expect(f.sent.filter(m => m.type === 'request')).toHaveLength(0); expect(f.start).not.toHaveBeenCalled(); f.remote.close(); f.owner();
});
it('owner revalidates a held persona even if a sender uses its previously admissible status', async () => {
  const f = fixture(); const old = f.sent.filter(m => m.type === 'status').at(-1);
  f.update({ gate: { known: true, running: true, held: true, personaId: 'p' } });
  f.channel().postMessage({ type: 'request', owner: old.owner, sequence: old.sequence, requestId: `${old.owner}:${old.sequence}`, action: 'start' });
  await Promise.resolve(); expect(f.start).not.toHaveBeenCalled(); f.remote.close(); f.owner();
});
it('stale owner or owner generation replacement cannot receive a delayed request or re-arm', async () => {
  const f = fixture(); const old = f.sent.filter(m => m.type === 'status').at(-1);
  f.owner(); vi.advanceTimersByTime(MIC_STALE_MS + 1);
  expect(f.remote.request('start', press)).toBe(false);
  expect(f.receive).toHaveBeenLastCalledWith(expect.objectContaining({ known: false }));
  const other = publishMicStatus({ getState: () => ({ ...EMPTY_TALK, voice }), subscribe: () => () => {} }, f.channel, { start: f.start, stop: f.stop });
  f.channel().postMessage({ type: 'request', owner: old.owner, sequence: old.sequence, requestId: `${old.owner}:${old.sequence}`, action: 'start' });
  await Promise.resolve(); expect(f.start).not.toHaveBeenCalled(); other(); f.remote.close(); expect(vi.getTimerCount()).toBe(0);
});
it('a changing state still permits explicit Stop of an armed owner, without a new Start', async () => {
  const f = fixture(); f.update({ micOn: true, voice: { ...voice, changing: true } });
  const options = { ...press, voice: { ...voice, changing: true } };
  expect(f.remote.request('start', options)).toBe(false); expect(f.remote.request('stop', options)).toBe(true);
  await Promise.resolve(); expect(f.stop).toHaveBeenCalledTimes(1); expect(f.start).not.toHaveBeenCalled(); f.remote.close(); f.owner();
});
it('Stop cancels a pending owner start without waiting for that request or retrying it', async () => {
  const f = fixture(); let finish!: () => void;
  f.start.mockImplementationOnce(() => { f.update({ starting: true }); return new Promise<void>(resolve => { finish = resolve; }); });
  expect(f.remote.request('start', press)).toBe(true);
  expect(f.remote.request('stop', press)).toBe(true);
  expect(f.stop).toHaveBeenCalledTimes(1);
  finish(); await Promise.resolve(); await Promise.resolve();
  expect(f.start).toHaveBeenCalledTimes(1); f.remote.close(); f.owner();
});
it('an unhandled request cannot survive an Off/On cycle within the freshness window', async () => {
  const f = fixture(); const old = f.sent.filter(m => m.type === 'status').at(-1);
  f.update({ voice: { ...voice, changing: true } }); f.update({ voice: { ...voice, mode: 'off' } }); f.update({ voice });
  f.channel().postMessage({ type: 'request', owner: old.owner, sequence: old.sequence, requestId: `${old.owner}:${old.sequence}`, action: 'start' });
  await Promise.resolve(); expect(f.start).not.toHaveBeenCalled();
  expect(f.remote.request('start', press)).toBe(true); await Promise.resolve(); expect(f.start).toHaveBeenCalledTimes(1);
  f.remote.close(); f.owner();
});

const auditionBlocks = [
  { busy: true, error: null },
  { busy: false, error: 'Playback authority lost' },
  { busy: true, error: 'Playback authority lost' },
];
it.each(auditionBlocks)('a queued admissible Start cannot cross local audition %j within freshness', async localAudition => {
  const f = fixture(true), issuedAt = Date.now();
  expect(f.remote.request('start', press)).toBe(true);
  expect(f.start).not.toHaveBeenCalled();
  f.update({ localAudition }); vi.advanceTimersByTime(100);
  f.update({ localAudition: { busy: false, error: null } });
  expect(Date.now() - issuedAt).toBeLessThan(MIC_STALE_MS);
  f.deliver(); await Promise.resolve();
  expect(f.start).not.toHaveBeenCalled();
  // A fresh widget has no pending old click; only its new explicit request may start.
  f.remote.close(); const fresh = connectMicControl(vi.fn(), f.channel);
  expect(fresh.request('start', press)).toBe(true); f.deliver(); await Promise.resolve();
  expect(f.start).toHaveBeenCalledTimes(1);
  const request = f.sent.filter(m => m.type === 'request').at(-1);
  f.channel().postMessage(request); f.deliver(); await Promise.resolve();
  expect(f.start).toHaveBeenCalledTimes(1);
  fresh.close(); f.owner(); expect(vi.getTimerCount()).toBe(0);
});
it.each(auditionBlocks)('a sequence issued during local audition %j cannot start after recovery', async localAudition => {
  const f = fixture(true);
  f.update({ localAudition });
  expect(f.remote.request('start', press)).toBe(false);
  const blocked = f.sent.filter(m => m.type === 'status').at(-1);
  f.channel().postMessage({ type: 'request', owner: blocked.owner, sequence: blocked.sequence,
    requestId: `${blocked.owner}:${blocked.sequence}`, action: 'start' });
  vi.advanceTimersByTime(100); f.update({ localAudition: { busy: false, error: null } });
  f.deliver(); await Promise.resolve(); expect(f.start).not.toHaveBeenCalled();
  expect(f.remote.request('start', press)).toBe(true); f.deliver(); await Promise.resolve();
  expect(f.start).toHaveBeenCalledTimes(1);
  f.remote.close(); f.owner(); expect(vi.getTimerCount()).toBe(0);
});
