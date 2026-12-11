/**
 * Nothing is dropped silently on the brain bus (chat never drops, ruling 4): the cap, the cut and the stale drop each
 * write one line through the logger the bus was handed; with none handed, nothing is written and nothing breaks.
 */
import { describe, expect, it, vi } from 'vitest';
import { INBOX_LINE_MAX_CHARS, INBOX_MAX_AGE_MS, INBOX_PER_SEAT_MAX } from '@nakama/contracts/brain';
import { BrainBus, type Seat } from './bus.js';

function rig() {
  let now = 1_000_000;
  const log = vi.fn();
  const bus = new BrainBus(() => now, log);
  const j = bus.join({ id: 'chat', source: 'chat' });
  if (!j.ok) throw new Error(j.why);
  const of = (evt: string) => log.mock.calls.filter(([f]) => f.evt === evt).map(([f]) => f);
  return { bus, seat: j.seat as Seat, log, of, tick: (ms: number) => { now += ms; } };
}

describe('the bus logs each drop', () => {
  it('the cap: one line per report that falls off, with the seat and its count', () => {
    const r = rig();
    for (let i = 0; i < INBOX_PER_SEAT_MAX + 3; i++) r.seat.post({ kind: 'line', text: `line ${i}` });
    expect(r.of('bus.report-dropped').map((f) => [f.why, f.seat, f.lost])).toEqual([['cap', 'chat', 1], ['cap', 'chat', 2], ['cap', 'chat', 3]]);
  });

  it('the cut: one line for a report over the line cap, with its length', () => {
    const r = rig();
    r.seat.post({ kind: 'line', text: 'x'.repeat(INBOX_LINE_MAX_CHARS + 10) });
    r.seat.post({ kind: 'line', text: 'short' });
    expect(r.of('bus.report-cut')).toEqual([expect.objectContaining({ seat: 'chat', kind: 'line', chars: INBOX_LINE_MAX_CHARS + 10 })]);
  });

  it('the stale drop: one line per report too old to ride a turn', () => {
    const r = rig();
    r.seat.post({ kind: 'line', text: 'old' });
    r.tick(INBOX_MAX_AGE_MS + 1);
    r.seat.post({ kind: 'line', text: 'new' });
    expect(r.bus.take('public').lines).toEqual(['chat chat line: "new"']);
    expect(r.of('bus.report-dropped')).toEqual([expect.objectContaining({ why: 'stale', seat: 'chat', kind: 'line' })]);
  });

  it('with no logger handed, the bus writes nothing and still drops as before', () => {
    const bus = new BrainBus();
    const j = bus.join({ id: 'chat', source: 'chat' });
    if (!j.ok) throw new Error(j.why);
    for (let i = 0; i < INBOX_PER_SEAT_MAX + 2; i++) j.seat.post({ kind: 'line', text: `line ${i}` });
    expect(bus.size).toBe(INBOX_PER_SEAT_MAX);
  });
});

describe('a keyed report outlasts the plain lines over the cap', () => {
  it('over the cap the oldest unkeyed report falls off first; a keyed one stays and is still pending', () => {
    const r = rig();
    r.seat.post({ kind: 'cycle', key: 'cycle', text: 'summary' });
    for (let i = 0; i < INBOX_PER_SEAT_MAX + 5; i++) r.seat.post({ kind: 'line', text: `line ${i}` });
    expect(r.bus.pending('chat', 'cycle')).toBe(true);
    expect(r.seat.waiting('cycle')).toBe(true);
    expect(r.bus.size).toBe(INBOX_PER_SEAT_MAX);
    const turn = r.bus.take('public');
    expect(turn.lines[0]).toBe('chat chat cycle: "summary"');
    turn.commit();
    expect(r.bus.pending('chat', 'cycle')).toBe(false);
  });

  it('a stale keyed report is not pending', () => {
    const r = rig();
    r.seat.post({ kind: 'question', key: 'question c-1', text: 'maple asked: why' });
    r.tick(INBOX_MAX_AGE_MS + 1);
    expect(r.bus.pending('chat', 'question c-1')).toBe(false);
  });
});
