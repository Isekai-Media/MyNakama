import { describe, expect, it } from 'vitest';
import { EventBus } from '../../core/eventBus.js';
import type { AlertEvent } from '../../core/events.js';
import { AlertRing, MAX_ALERTS } from './ring.js';

function alert(n: number, extra: Partial<AlertEvent> = {}): AlertEvent {
  return { type: 'alert', kind: 'follow', platform: 'twitch', user: `viewer${n}`, ts: n, ...extra };
}

function setup(cap?: number) {
  const bus = new EventBus();
  return { bus, ring: new AlertRing(bus, cap) };
}

describe('AlertRing', () => {
  it('keeps every alert on the bus, oldest first', () => {
    const { bus, ring } = setup();
    for (const n of [1, 2, 3]) bus.publish(alert(n));
    expect(ring.recent().map((a) => a.user)).toEqual(['viewer1', 'viewer2', 'viewer3']);
  });

  it('keeps the test flag, so a reader can tell a test from a real alert', () => {
    const { bus, ring } = setup();
    bus.publish(alert(1, { test: true }));
    bus.publish(alert(2));
    expect(ring.recent().map((a) => a.test)).toEqual([true, undefined]);
  });

  it('ignores everything on the bus that is not an alert', () => {
    const { bus, ring } = setup();
    bus.publish({ type: 'sb.connection', state: 'connected' });
    expect(ring.recent()).toEqual([]);
  });

  it('drops the oldest past its cap and never grows beyond it', () => {
    const { bus, ring } = setup(3);
    for (const n of [1, 2, 3, 4, 5]) bus.publish(alert(n));
    // A limit above the cap: with the default limit, recent()'s own slice would hide a ring that kept growing.
    expect(ring.recent(100).map((a) => a.ts)).toEqual([3, 4, 5]);
  });

  it('has a named default cap', () => {
    const { bus, ring } = setup();
    for (let n = 0; n < MAX_ALERTS + 5; n++) bus.publish(alert(n));
    expect(ring.recent()).toHaveLength(MAX_ALERTS);
    expect(ring.recent()[0]?.ts).toBe(5);
  });

  it('a limit returns the newest lines, still oldest first', () => {
    const { bus, ring } = setup();
    for (const n of [1, 2, 3, 4]) bus.publish(alert(n));
    expect(ring.recent(2).map((a) => a.ts)).toEqual([3, 4]);
  });

  it('a limit of zero or below returns nothing, not the whole ring', () => {
    const { bus, ring } = setup();
    bus.publish(alert(1));
    expect(ring.recent(0)).toEqual([]);
    expect(ring.recent(-1)).toEqual([]);
  });

  it("a reader can't change the ring through what it was handed", () => {
    const { bus, ring } = setup();
    bus.publish(alert(1));
    ring.recent().length = 0;
    expect(ring.recent()).toHaveLength(1);
  });

  it('stop() ends the subscription', () => {
    const { bus, ring } = setup();
    ring.stop();
    bus.publish(alert(1));
    expect(ring.recent()).toEqual([]);
  });
});
