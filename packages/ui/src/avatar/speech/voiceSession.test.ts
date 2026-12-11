import { afterEach, describe, expect, it, vi } from 'vitest';
vi.mock('../../lib/daemon.ts', () => ({ daemonWsUrl: (path: string) => `ws://localhost${path}`, daemonHttpUrl: (path: string) => path }));
import { VoiceSession } from './voiceSession.ts';
class Socket {
  static OPEN = 1;
  static instances: Socket[] = [];
  readyState = 0; onopen?: () => void; onclose?: () => void; onerror?: () => void;
  onmessage?: (event: { data: string }) => void;
  sent: string[] = [];
  constructor() { Socket.instances.push(this); }
  send(value: string) { this.sent.push(value); }
  close() { this.readyState = 3; }
  open() { this.readyState = 1; this.onopen?.(); }
}
afterEach(() => { vi.unstubAllGlobals(); Socket.instances = []; });
describe('voice connection ownership', () => {
  it('notifies a remote terminal close once even after all requests have settled', async () => {
    vi.stubGlobal('WebSocket', Socket); const closed=vi.fn();
    const session=new VoiceSession(closed),warm=session.request('warm'),socket=Socket.instances[0]!;
    socket.open();await vi.waitFor(()=>expect(socket.sent).toHaveLength(1));
    socket.onmessage?.({data:JSON.stringify({id:JSON.parse(socket.sent[0]!).id,result:{ready:true}})});await warm;
    socket.onclose?.();socket.onerror?.();socket.onclose?.();
    expect(closed).toHaveBeenCalledOnce();session.close();expect(closed).toHaveBeenCalledOnce();
  });
  it('cancels a pending connection immediately, then ignores the old socket after reconnect', async () => {
    vi.stubGlobal('WebSocket', Socket);
    const session = new VoiceSession();
    const first = session.request('warm').catch(String), old = Socket.instances[0]!;
    session.close(); expect(await first).toContain('cancelled');
    const second = session.request('warm'), current = Socket.instances[1]!;
    current.open(); await vi.waitFor(() => expect(current.sent).toHaveLength(1));
    old.onclose?.(); old.onerror?.();
    expect(current.readyState).toBe(1);
    const id = JSON.parse(current.sent[0]!).id;
    old.onmessage?.({ data: JSON.stringify({ id, result: 'stale' }) });
    current.onmessage?.({ data: JSON.stringify({ id, result: 'current' }) });
    expect(await second).toBe('current'); session.close();
  });
  it('rejects all pending work when an audio callback rejects a packet', async () => {
    vi.stubGlobal('WebSocket', Socket);
    const session = new VoiceSession();
    const request = session.request('synth', {}, () => { throw new Error('bad PCM'); }).catch(String);
    const socket = Socket.instances[0]!; socket.open(); await vi.waitFor(() => expect(socket.sent).toHaveLength(1));
    const id = JSON.parse(socket.sent[0]!).id;
    socket.onmessage?.({ data: JSON.stringify({ id, event: 'audio', packet: {} }) });
    expect(await request).toContain('bad PCM'); expect(socket.readyState).toBe(3);
  });
});
