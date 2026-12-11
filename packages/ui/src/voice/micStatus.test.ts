import { afterEach, expect, it, vi } from 'vitest';
import { watchMicStatus, publishMicStatus, MIC_STALE_MS } from './micStatus.ts';
import { EMPTY_TALK, type TalkSnapshot } from './talkController.ts';
import { wakeMarkOf } from './talkState.ts';
afterEach(() => vi.useRealTimers());
function channels() {
  const clients: any[] = [];
  return () => {
    const client: any = { onmessage: null, postMessage(data: unknown) { for (const other of clients) if (other !== client) other.onmessage?.({ data }); }, close() { clients.splice(clients.indexOf(client), 1); } };
    clients.push(client); return client;
  };
}
it('a late widget reads the live status, accepts no start command, and treats an expired owner as unknown', () => {
  vi.useFakeTimers(); const channel = channels();
  let current: TalkSnapshot = { ...EMPTY_TALK, micOn: true, view: { ...EMPTY_TALK.view, state: 'listening' } };
  let listener: (() => void) | undefined;
  const stop = publishMicStatus({ getState: () => current, subscribe: (cb: () => void) => { listener = cb; return () => {}; } } as any, channel);
  const change = vi.fn(), unwatch = watchMicStatus(change, channel);
  expect(change).toHaveBeenLastCalledWith(expect.objectContaining({ known: true, micOn: true }));
  const intruder = channel(); intruder.postMessage({ type: 'start', micOn: false });
  expect(current.micOn).toBe(true);
  current = { ...EMPTY_TALK }; listener?.();
  expect(change).toHaveBeenLastCalledWith(expect.objectContaining({ known: true, micOn: false }));
  stop(); vi.advanceTimersByTime(MIC_STALE_MS + 1000);
  expect(change).toHaveBeenLastCalledWith(expect.objectContaining({ known: false, micOn: false }));
  unwatch(); expect(vi.getTimerCount()).toBe(0);
});

const legacyStatus = { type: 'status', owner: 'owner', sequence: 1, micOn: false, starting: false, canStart: false, ack: null };
it('accepts legacy status without recovery and carries only the bounded recovery code until it clears or expires', () => {
  vi.useFakeTimers(); const channel = channels(), sender = channel(), change = vi.fn();
  const unwatch = watchMicStatus(change, channel);
  sender.postMessage(legacyStatus);
  expect(change).toHaveBeenLastCalledWith(expect.objectContaining({ known: true, micOn: false, canStart: false }));
  expect(change.mock.calls.at(-1)![0].recovery).toBeUndefined();
  sender.postMessage({ ...legacyStatus, sequence: 2, recovery: 'restart-required' });
  expect(change).toHaveBeenLastCalledWith(expect.objectContaining({ recovery: 'restart-required', micOn: false, canStart: false }));
  sender.postMessage({ ...legacyStatus, sequence: 3 });
  expect(change.mock.calls.at(-1)![0].recovery).toBeUndefined();
  sender.postMessage({ ...legacyStatus, sequence: 4, recovery: 'restart-required' });
  vi.advanceTimersByTime(MIC_STALE_MS);
  expect(change.mock.calls.at(-1)![0]).toMatchObject({ known: false, canStart: false });
  expect(change.mock.calls.at(-1)![0].recovery).toBeUndefined();
  unwatch(); sender.close(); expect(vi.getTimerCount()).toBe(0);
});
it.each([null, '', 'retry', 'delete system32', 'x'.repeat(1000), true, 1, {}, ['restart-required']].map(recovery => ({ recovery })))('rejects invalid recovery case %# without advancing the owner sequence', ({ recovery }) => {
  vi.useFakeTimers(); const channel = channels(), sender = channel(), change = vi.fn();
  const unwatch = watchMicStatus(change, channel);
  sender.postMessage({ ...legacyStatus, sequence: 2, recovery });
  expect(change).toHaveBeenLastCalledWith(expect.objectContaining({ known: false }));
  sender.postMessage(legacyStatus);
  expect(change).toHaveBeenLastCalledWith(expect.objectContaining({ known: true }));
  expect(change.mock.calls.at(-1)![0].recovery).toBeUndefined();
  unwatch(); sender.close(); expect(vi.getTimerCount()).toBe(0);
});
it('publishes uncertainty as a fixed code, never arbitrary local error or transcript text', () => {
  vi.useFakeTimers(); const channel = channels(), observer = channel(), messages: any[] = [];
  observer.onmessage = (event: MessageEvent) => messages.push(event.data);
  let current: TalkSnapshot = { ...EMPTY_TALK, voice: { mode: 'on', changing: false, error: null, replies: [], library: true },
    activityReady: true, gate: { known: true, running: true, held: false, personaId: 'p' },
    localAudition: { busy: true, error: 'private playback details' }, view: { ...EMPTY_TALK.view, heard: 'private transcript' } };
  let notify = () => {};
  const stop = publishMicStatus({ getState: () => current, subscribe: cb => { notify = cb; return () => {}; } }, channel, { start: vi.fn(), stop: vi.fn() });
  const change = vi.fn(), unwatch = watchMicStatus(change, channel);
  expect(change).toHaveBeenLastCalledWith(expect.objectContaining({ known: true, micOn: false, canStart: false, recovery: 'restart-required' }));
  const status = messages.filter(m => m.type === 'status').at(-1);
  expect(Object.keys(status).sort()).toEqual(['ack', 'canStart', 'micOn', 'owner', 'recovery', 'sequence', 'starting', 'type']);
  expect(JSON.stringify(messages)).not.toContain('private');
  current = { ...current, localAudition: { busy: false, error: null } }; notify();
  expect(change.mock.calls.at(-1)![0].recovery).toBeUndefined();
  expect(change).toHaveBeenLastCalledWith(expect.objectContaining({ micOn: false, canStart: true }));
  unwatch(); stop(); observer.close(); expect(vi.getTimerCount()).toBe(0);
});

it('the wake mark rides the status for the chat window to draw: waiting, heard you, listening; absent with wake off', () => {
  vi.useFakeTimers(); const channel = channels();
  let current: TalkSnapshot = { ...EMPTY_TALK, micOn: true, view: { ...EMPTY_TALK.view, state: 'listening', wake: 'waiting' } };
  let listener: (() => void) | undefined;
  const stop = publishMicStatus({ getState: () => current, subscribe: (cb: () => void) => { listener = cb; return () => {}; } } as any, channel);
  const change = vi.fn(), unwatch = watchMicStatus(change, channel);
  expect(change).toHaveBeenLastCalledWith(expect.objectContaining({ micOn: true, wake: 'waiting' }));
  for (const wake of ['heard', 'listening'] as const) {
    current = { ...current, view: { ...current.view, wake } }; listener?.();
    expect(change).toHaveBeenLastCalledWith(expect.objectContaining({ wake }));
  }
  current = { ...current, view: { ...EMPTY_TALK.view, state: 'listening' } }; listener?.();
  expect(change.mock.calls.at(-1)![0].wake).toBeUndefined();
  // A forged mark is not a status.
  const forger = channel(); forger.postMessage({ ...legacyStatus, owner: 'forger', wake: 'asleep-and-everything' });
  expect(change.mock.calls.at(-1)![0].wake).toBeUndefined();
  stop(); unwatch();
});

it('talkState gives the mark only while the mic is on', () => {
  const on = { ...EMPTY_TALK, micOn: true, view: { ...EMPTY_TALK.view, state: 'listening' as const, wake: 'listening' as const } };
  expect(wakeMarkOf(on)).toBe('listening');
  expect(wakeMarkOf({ ...on, micOn: false })).toBeNull();
  expect(wakeMarkOf({ ...on, view: { ...on.view, wake: undefined } })).toBeNull();
});
