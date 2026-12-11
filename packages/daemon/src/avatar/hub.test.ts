import { describe, expect, it, beforeEach, vi } from 'vitest';
import { AvatarHub } from './hub.js';
import { LatencyTracker } from './latencyTracker.js';
import { LoadTimeline } from '../diagnostics/loadTimeline.js';
import { EventBus } from '../core/eventBus.js';
import { AvatarChannel } from './avatarChannel.js';
import type { DaemonEvent } from '../core/events.js';

let bus: EventBus;
let busEvents: DaemonEvent[];

beforeEach(() => {
  bus = new EventBus();
  busEvents = [];
  bus.subscribe((e) => busEvents.push(e));
});

describe('AvatarHub', () => {
  it('silence clears active and queued speech before broadcasting the stop', () => {
    const hub = new AvatarHub({bus});
    const channel = new AvatarChannel({send:cmd=>hub.broadcast(cmd)});
    hub.attachChannel(channel);
    const sent:string[]=[];
    hub.addClient(msg=>sent.push(msg));
    hub.send({v:1,cmd:'say',text:'first'});
    hub.send({v:1,cmd:'say',text:'second'});
    expect(hub.sayBusy()).toEqual({speaking:true,queued:1});
    hub.send({v:1,cmd:'silence'});
    expect(hub.sayBusy()).toEqual({speaking:false,queued:0,lastEndedAt:expect.any(Number)});
    expect(sent.map(s=>JSON.parse(s).cmd)).toEqual(['say','silence']);
    channel.dispose();
  });
  it('a fault the daemon finds itself (a companion without its model) lands in the diagnostics ring and on the bus', () => {
    const hub = new AvatarHub({ bus });
    hub.noteFault('loadError', { code: 'NAK-LOAD-001', propId: 'd3' });
    expect(hub.diagnostics()[0]).toMatchObject({ dir: 'in', source: 'daemon', kind: 'loadError', detail: { code: 'NAK-LOAD-001', propId: 'd3' } });
    expect(busEvents.some((e) => e.type === 'avatar.diag')).toBe(true);
  });
  it('tracks connection state and records connect/disconnect', () => {
    const hub = new AvatarHub({ bus });
    expect(hub.connected).toBe(false);

    const conn = hub.addClient(() => undefined, 'overlay');
    expect(hub.connected).toBe(true);
    expect(hub.rendererCount).toBe(1);
    expect(hub.snapshot().renderers[0]).toMatchObject({ source: 'overlay' });

    hub.removeClient(conn.id);
    expect(hub.connected).toBe(false);

    const kinds = hub.diagnostics().map((d) => d.kind);
    expect(kinds).toContain('connect');
    expect(kinds).toContain('disconnect');
  });

  it('broadcasts a command to clients and records it (out) with the intent id', () => {
    const hub = new AvatarHub({ bus });
    const sent: string[] = [];
    hub.addClient((m) => sent.push(m), 'overlay');

    hub.send({ v: 1, cmd: 'intent', id: 'evt_1', kind: 'follow', user: 'Alice' });

    expect(sent).toHaveLength(1);
    expect(JSON.parse(sent[0]!)).toMatchObject({ cmd: 'intent', kind: 'follow' });
    const out = hub.diagnostics().find((d) => d.dir === 'out' && d.kind === 'intent');
    expect(out?.intentId).toBe('evt_1');
  });

  it('ingests telemetry, updates snapshot, and records it (in)', () => {
    const hub = new AvatarHub({ bus });
    const conn = hub.addClient(() => undefined, 'overlay');

    hub.onTelemetry(
      JSON.stringify({ v: 1, evt: 'ready', model: 'tovar.glb', clipsLoaded: ['idle'], clipsMissing: ['wave'] }),
      conn,
    );

    const snap = hub.snapshot();
    expect(snap.lastReady).toMatchObject({ evt: 'ready', model: 'tovar.glb' });
    const inReady = hub.diagnostics().find((d) => d.dir === 'in' && d.kind === 'ready');
    expect(inReady).toBeTruthy();
  });

  it('kick() closes the socket, drops the client, and reports unknown ids', () => {
    const hub = new AvatarHub({ bus });
    let closed = false;
    const conn = hub.addClient(() => undefined, 'overlay', () => { closed = true; });
    expect(hub.rendererCount).toBe(1);
    expect(hub.kick(conn.id)).toBe(true);
    expect(closed).toBe(true);
    expect(hub.rendererCount).toBe(0);
    expect(hub.snapshot().renderers).toHaveLength(0);
    expect(hub.kick('nope')).toBe(false);
  });

  it('does NOT store preview frames in the diagnostics ring', () => {
    const hub = new AvatarHub({ bus });
    const conn = hub.addClient(() => undefined, 'studio');
    hub.onTelemetry(JSON.stringify({ v: 1, evt: 'preview', fmt: 'jpeg', data: 'x'.repeat(5000) }), conn);
    expect(hub.diagnostics().some((d) => d.kind === 'preview')).toBe(false);
  });

  it('forwards a renderer error/log without throwing and records it', () => {
    const hub = new AvatarHub({ bus });
    const conn = hub.addClient(() => undefined, 'overlay');
    expect(() =>
      hub.onTelemetry(JSON.stringify({ v: 1, evt: 'log', level: 'warn', msg: 'clip missing' }), conn),
    ).not.toThrow();
    expect(() =>
      hub.onTelemetry(JSON.stringify({ v: 1, evt: 'error', detail: 'WebGL context lost' }), conn),
    ).not.toThrow();
    const kinds = hub.diagnostics().map((d) => d.kind);
    expect(kinds).toContain('log');
    expect(kinds).toContain('error');
  });

  it('records latency telemetry into the tracker + surfaces it in the snapshot (not the ring)', () => {
    const latency = new LatencyTracker();
    const hub = new AvatarHub({ bus, latency });
    const conn = hub.addClient(() => undefined, 'overlay');
    hub.onTelemetry(JSON.stringify({ v: 1, evt: 'latency', metric: 'say_to_audio', ms: 120 }), conn);
    hub.onTelemetry(JSON.stringify({ v: 1, evt: 'latency', metric: 'say_to_audio', ms: 80 }), conn);
    const snap = hub.snapshot();
    expect(snap.latency.say_to_audio?.count).toBe(2);
    expect(snap.latency.say_to_audio?.max).toBe(120);
    // high-frequency pings stay OUT of the diagnostics ring
    expect(hub.diagnostics().some((d) => d.kind === 'latency')).toBe(false);
  });

  it("sends a renderer's load steps to the timeline as overlay or studio only, and keeps them out of the ring", () => {
    const timeline = new LoadTimeline({ log: () => undefined });
    const hub = new AvatarHub({ bus, loadSteps: timeline });
    const conn = hub.addClient(() => undefined, 'overlay');
    const step = { v: 1, evt: 'loadStep', run: 'page-1', step: 'model.fetch', startEpochMs: 1, durationMs: 300 };
    hub.onTelemetry(JSON.stringify({ ...step, source: 'overlay' }), conn);
    hub.onTelemetry(JSON.stringify({ ...step, source: 'daemon' }), conn);
    const snap = timeline.snapshot();
    expect(snap.sources.overlay[0]?.steps.map((s) => s.step)).toEqual(['model.fetch']);
    expect(snap.sources.daemon).toEqual([]);
    expect(hub.diagnostics().some((d) => d.kind === 'loadStep')).toBe(false);
  });

  it('ignores non-JSON telemetry gracefully', () => {
    const hub = new AvatarHub({ bus });
    const conn = hub.addClient(() => undefined);
    expect(() => hub.onTelemetry('not json{', conn)).not.toThrow();
  });

  it('publishes avatar.diag events on the bus for the live Studio trace', () => {
    const hub = new AvatarHub({ bus });
    hub.send({ v: 1, cmd: 'play', clip: 'wave' });
    const diagEvents = busEvents.filter((e) => e.type === 'avatar.diag');
    expect(diagEvents.length).toBeGreaterThan(0);
  });

  it('a failing client send does not break the broadcast loop', () => {
    const hub = new AvatarHub({ bus });
    const good = vi.fn();
    hub.addClient(() => {
      throw new Error('socket dead');
    }, 'overlay');
    hub.addClient(good, 'studio');
    expect(() => hub.send({ v: 1, cmd: 'setIdle', set: 'idle' })).not.toThrow();
    expect(good).toHaveBeenCalledOnce();
  });

  it('sanitizes SPOKEN text centrally (one chokepoint for every say path); caption keeps the flavor', () => {
    const hub = new AvatarHub({ bus });
    const sent = vi.fn();
    hub.addClient((line) => sent(JSON.parse(line)), 'overlay');
    hub.send({ v: 1, cmd: 'say', text: '[Tovar] *cheers* welcome 😂', caption: '[Tovar] *cheers* welcome 😂' });
    const say = sent.mock.calls.map((c) => c[0]).find((m) => m.cmd === 'say');
    expect(say.text).toBe('cheers welcome'); // spoken text clean
    expect(say.caption).toBe('[Tovar] *cheers* welcome 😂'); // on-screen caption untouched
  });

  it('drops a say with nothing speakable left (pure emoji never occupies the mouth)', () => {
    const hub = new AvatarHub({ bus });
    const sent = vi.fn();
    hub.addClient(sent, 'overlay');
    hub.send({ v: 1, cmd: 'say', text: '😂🔥🎉' });
    expect(sent.mock.calls.some((c) => (JSON.parse(c[0] as string) as { cmd: string }).cmd === 'say')).toBe(false);
  });

  it('sayBusy() reflects the say-lane ground truth (speaking + queued) through the channel', async () => {
    const { AvatarChannel } = await import('./avatarChannel.js');
    const hub = new AvatarHub({ bus });
    const channel = new AvatarChannel({ send: (cmd) => hub.broadcast(cmd) });
    hub.attachChannel(channel);
    expect(hub.sayBusy()).toEqual({ speaking: false, queued: 0 }); // idle mouth
    hub.send({ v: 1, cmd: 'say', text: 'first line' });
    hub.send({ v: 1, cmd: 'say', text: 'second line' }); // queues behind the first
    expect(hub.sayBusy()).toEqual({ speaking: true, queued: 1 });
    // The renderer reports the first line done (id-less advance for the test) → second dispatches.
    channel.notifyDone('say');
    expect(hub.sayBusy()).toEqual({ speaking: true, queued: 0 });
    channel.notifyDone('say');
    expect(hub.sayBusy()).toEqual({ speaking: false, queued: 0, lastEndedAt: expect.any(Number) }); // mic can reopen
    channel.dispose();
  });

  describe('sayBusy().lastEndedAt (the self-speech tail on converse)', () => {
    const voiced = () => {
      const hub = new AvatarHub({ bus });
      const channel = new AvatarChannel({ send: (cmd) => hub.broadcast(cmd) });
      hub.attachChannel(channel);
      const says: Array<{ sayId: string }> = [];
      const conn = hub.addClient((m) => { const c = JSON.parse(m); if (c.cmd === 'say') says.push(c); }, 'studio');
      return { hub, channel, says, conn };
    };

    it('is absent before any say has ended, and absent while the first line still speaks', () => {
      const { hub, channel } = voiced();
      expect(hub.sayBusy().lastEndedAt).toBeUndefined();
      hub.send({ v: 1, cmd: 'say', text: 'hello there' });
      expect(hub.sayBusy()).toEqual({ speaking: true, queued: 0 });
      channel.dispose();
    });

    it('is the time the renderer said the last line was done, not a queued line\'s', () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      try {
        vi.setSystemTime(10_000);
        const { hub, channel, says, conn } = voiced();
        hub.send({ v: 1, cmd: 'say', text: 'first' });
        hub.send({ v: 1, cmd: 'say', text: 'second' });
        vi.setSystemTime(11_000);
        hub.onTelemetry(JSON.stringify({ v: 1, evt: 'sayDone', id: says[0]!.sayId }), conn);
        expect(hub.sayBusy()).toEqual({ speaking: true, queued: 0 }); // the second line speaks: no end yet
        vi.setSystemTime(13_000);
        hub.onTelemetry(JSON.stringify({ v: 1, evt: 'sayDone', id: says[1]!.sayId }), conn);
        vi.setSystemTime(14_000);
        expect(hub.sayBusy()).toEqual({ speaking: false, queued: 0, lastEndedAt: 13_000 });
        channel.dispose();
      } finally { vi.useRealTimers(); }
    });

    it('a line the channel\'s safety timeout ended is recorded at the first read that finds the mouth idle', () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      try {
        vi.setSystemTime(20_000);
        const { hub, channel } = voiced();
        hub.send({ v: 1, cmd: 'say', text: 'missed done' });
        channel.notifyDone('say'); // the timeout path: the hub never sees a sayDone
        vi.setSystemTime(20_500);
        expect(hub.sayBusy().lastEndedAt).toBe(20_500);
        vi.setSystemTime(21_000);
        expect(hub.sayBusy().lastEndedAt).toBe(20_500); // recorded once, not moved by later reads
        channel.dispose();
      } finally { vi.useRealTimers(); }
    });

    it('with voice off a say is a caption only: nothing audible, so no end is recorded', () => {
      const { hub, channel } = voiced();
      hub.setVoiceMode('off');
      hub.send({ v: 1, cmd: 'say', text: 'caption' });
      expect(hub.sayBusy().lastEndedAt).toBeUndefined();
      channel.dispose();
    });
  });
});
