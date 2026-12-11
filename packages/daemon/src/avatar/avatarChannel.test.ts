import { describe, it, expect, vi, afterEach } from 'vitest';
import { AvatarChannel, type ChannelItem } from './avatarChannel.js';
import type { AvatarCommand } from './types.js';

const sayCmd = (text: string): AvatarCommand => ({ v: 1, cmd: 'say', text });
const animCmd = (kind: string): AvatarCommand => ({ v: 1, cmd: 'intent', id: kind, kind });
const say = (text: string, durationMs = 1000): ChannelItem => ({ lane: 'say', priority: 0, cmd: sayCmd(text), durationMs });
const anim = (kind: string, priority: number, durationMs = 1000): ChannelItem => ({ lane: 'animation', priority, cmd: animCmd(kind), durationMs });

function mk() {
  const sent: AvatarCommand[] = [];
  const ch = new AvatarChannel({ send: (c) => sent.push(c) });
  return { ch, sent };
}

afterEach(() => vi.useRealTimers());

describe('AvatarChannel — say lane (one mouth, strict FIFO)', () => {
  it('dispatches the first line, queues a second while busy, advances on notifyDone', () => {
    const { ch, sent } = mk();
    expect(ch.submit(say('one'))).toBe('dispatched');
    expect(ch.submit(say('two'))).toBe('queued'); // mouth busy
    expect(sent).toEqual([sayCmd('one')]); // 'two' not spoken yet
    ch.notifyDone('say'); // prior line finished
    expect(sent).toEqual([sayCmd('one'), sayCmd('two')]); // FIFO advance
  });

  it('keeps say FIFO order across several queued lines', () => {
    const { ch, sent } = mk();
    ch.submit(say('a'));
    ch.submit(say('b'));
    ch.submit(say('c'));
    ch.notifyDone('say');
    ch.notifyDone('say');
    expect(sent.map((c) => (c as { text: string }).text)).toEqual(['a', 'b', 'c']);
  });

  it('bounds the say queue — sheds the OLDEST stale line on overflow', () => {
    const sent: AvatarCommand[] = [];
    const ch = new AvatarChannel({ send: (c) => sent.push(c), sayQueueMax: 2 });
    ch.submit(say('live')); // dispatched
    ch.submit(say('q1'));
    ch.submit(say('q2'));
    ch.submit(say('q3')); // overflow → 'q1' shed
    ch.notifyDone('say');
    ch.notifyDone('say');
    expect(sent.map((c) => (c as { text: string }).text)).toEqual(['live', 'q2', 'q3']);
    expect(ch.metrics.dropped).toBe(1);
  });
});

describe('AvatarChannel — animation lane (priority-preempt)', () => {
  it('a higher-priority beat preempts a lower one (raid stomps follow-wave)', () => {
    const { ch, sent } = mk();
    expect(ch.submit(anim('wave', 1))).toBe('dispatched');
    expect(ch.submit(anim('celebrate', 5))).toBe('preempted');
    expect(sent).toEqual([animCmd('wave'), animCmd('celebrate')]);
    expect(ch.metrics.preempted).toBe(1);
  });

  it('an equal/lower-priority beat YIELDS (dropped) while one is playing', () => {
    const { ch, sent } = mk();
    ch.submit(anim('celebrate', 5));
    expect(ch.submit(anim('wave', 1))).toBe('dropped'); // lower yields
    expect(ch.submit(anim('clap', 5))).toBe('dropped'); // equal yields too
    expect(sent).toEqual([animCmd('celebrate')]); // only the celebrate played
    expect(ch.metrics.dropped).toBe(2);
  });

  it('the lane frees on completion so the next beat can play', () => {
    const { ch, sent } = mk();
    ch.submit(anim('celebrate', 5));
    ch.notifyDone('animation');
    expect(ch.submit(anim('wave', 1))).toBe('dispatched');
    expect(sent).toEqual([animCmd('celebrate'), animCmd('wave')]);
  });
});

describe('AvatarChannel — lanes are independent + safety net', () => {
  it('a say (mouth) and an animation (body) run concurrently', () => {
    const { ch } = mk();
    expect(ch.submit(say('hi'))).toBe('dispatched');
    expect(ch.submit(anim('celebrate', 3))).toBe('dispatched'); // body free even while speaking
    expect(ch.isBusy('say')).toBe(true);
    expect(ch.isBusy('animation')).toBe(true);
  });

  it('a missed completion is covered by the per-item safety timeout', () => {
    vi.useFakeTimers();
    const { ch, sent } = mk();
    ch.submit(say('one', 500));
    ch.submit(say('two', 500)); // queued
    vi.advanceTimersByTime(500); // 'one' never got an onend → timeout releases the lane
    expect(sent).toEqual([sayCmd('one'), sayCmd('two')]);
  });

  it('passthrough writes non-arbitrated commands straight through', () => {
    const { ch, sent } = mk();
    const cam: AvatarCommand = { v: 1, cmd: 'fx', shadows: true };
    ch.passthrough(cam);
    expect(sent).toEqual([cam]);
  });
});

describe('AvatarChannel — id-matched say completion (s-voice-in-convo)', () => {
  const idSay = (text: string, id: string): ChannelItem => ({ lane: 'say', priority: 0, cmd: sayCmd(text), durationMs: 1000, id });

  it('advances on a matching sayDone id', () => {
    const { ch, sent } = mk();
    ch.submit(idSay('one', 's1'));
    ch.submit(idSay('two', 's2'));
    ch.notifyDone('say', 's1');
    expect(sent.map((c) => (c as { text: string }).text)).toEqual(['one', 'two']);
  });

  it('IGNORES a stale completion (wrong id) — a 2nd renderer echoing an old line cannot cut the next one short', () => {
    const { ch, sent } = mk();
    ch.submit(idSay('one', 's1'));
    ch.submit(idSay('two', 's2'));
    ch.submit(idSay('three', 's3'));
    ch.notifyDone('say', 's1'); // real completion → 'two' dispatches
    ch.notifyDone('say', 's1'); // STALE duplicate for 'one' (another renderer) → must NOT advance
    expect(sent.map((c) => (c as { text: string }).text)).toEqual(['one', 'two']); // 'three' still waiting
    ch.notifyDone('say', 's2'); // the REAL completion of 'two'
    expect(sent.map((c) => (c as { text: string }).text)).toEqual(['one', 'two', 'three']);
  });

  it('an id-less notify (safety timeout / old renderer) always advances', () => {
    const { ch, sent } = mk();
    ch.submit(idSay('one', 's1'));
    ch.submit(idSay('two', 's2'));
    ch.notifyDone('say'); // no id → advance
    expect(sent.map((c) => (c as { text: string }).text)).toEqual(['one', 'two']);
  });
});

describe('AvatarChannel — the shed rule (voice/sayShed.ts)', () => {
  const said = (text: string, sayId?: string): ChannelItem => ({ lane: 'say', priority: 0, cmd: { v: 1, cmd: 'say', text, ...(sayId ? { sayId } : {}) }, ...(sayId ? { id: sayId } : {}), durationMs: 1000 });
  it('a filler arriving behind a full queue of replies is the line dropped, and every reply plays', () => {
    const sent: AvatarCommand[] = [];
    const ch = new AvatarChannel({ send: (c) => sent.push(c), sayQueueMax: 2 });
    ch.submit(said('live', 'c-0'));
    expect(ch.submit(said('a', 'c-1'))).toBe('queued');
    expect(ch.submit(said('b', 'r-2'))).toBe('queued');
    expect(ch.submit(said('Hmm.'))).toBe('dropped');
    expect(ch.sayQueueIds).toEqual(['c-1', 'r-2']);
    expect(ch.submit(said('c', 'c-3'))).toBe('queued'); // a reply past the bound still waits its turn
    for (let i = 0; i < 3; i++) ch.notifyDone('say');
    expect(sent.map((c) => (c as { text: string }).text)).toEqual(['live', 'a', 'b', 'c']);
    expect(ch.metrics.dropped).toBe(1);
  });
});
