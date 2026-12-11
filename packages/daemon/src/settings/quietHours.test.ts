/** Quiet hours: the companion rests. No idle thoughts, no reaction to stream alerts; it still
 *  answers when spoken to. Enforced by views handed to the brain and the thought director. */
import { describe, expect, it, vi } from 'vitest';
import { isQuietAt, quietBusView, quietHubView } from './quietHours.js';
import { EventBus } from '../core/eventBus.js';
import type { DaemonEvent } from '../core/events.js';

const at = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number);
  return new Date(2026, 9, 16, h, m);
};

describe('isQuietAt', () => {
  const overnight = { enabled: true, start: '22:00', end: '08:00' };
  it('an overnight window wraps midnight', () => {
    expect(isQuietAt(overnight, at('23:30'))).toBe(true);
    expect(isQuietAt(overnight, at('03:00'))).toBe(true);
    expect(isQuietAt(overnight, at('08:00'))).toBe(false);
    expect(isQuietAt(overnight, at('12:00'))).toBe(false);
    expect(isQuietAt(overnight, at('22:00'))).toBe(true);
  });
  it('a daytime window does not wrap', () => {
    const nap = { enabled: true, start: '13:00', end: '14:30' };
    expect(isQuietAt(nap, at('13:45'))).toBe(true);
    expect(isQuietAt(nap, at('15:00'))).toBe(false);
  });
  it('off, or an empty window, is never quiet', () => {
    expect(isQuietAt({ ...overnight, enabled: false }, at('23:30'))).toBe(false);
    expect(isQuietAt({ enabled: true, start: '09:00', end: '09:00' }, at('09:00'))).toBe(false);
  });
});

describe('quietBusView', () => {
  const alert = { type: 'alert', kind: 'follow' } as unknown as DaemonEvent;
  const sb = { type: 'sb.connection', state: 'connected' } as DaemonEvent;

  it('hides alerts from its subscribers while quiet, and passes everything else', () => {
    let quiet = true;
    const bus = new EventBus();
    const view = quietBusView(bus, () => quiet);
    const seen: string[] = [];
    view.subscribe((e) => seen.push(e.type));
    bus.publish(alert);
    bus.publish(sb);
    quiet = false;
    bus.publish(alert);
    expect(seen).toEqual(['sb.connection', 'alert']);
  });

  it('publishing through the view reaches the real bus', () => {
    const bus = new EventBus();
    const seen: string[] = [];
    bus.subscribe((e) => seen.push(e.type));
    quietBusView(bus, () => true).publish(alert);
    expect(seen).toEqual(['alert']);
  });
});

describe('quietHubView', () => {
  it('drops a new thought bubble while quiet, and passes every other command', () => {
    let quiet = true;
    const hub = { connected: true, send: vi.fn(), broadcast: vi.fn() };
    const view = quietHubView(hub as never, () => quiet) as unknown as typeof hub;
    view.send({ v: 1, cmd: 'think', on: true, text: 'hmm' } as never);
    view.send({ v: 1, cmd: 'think', on: false } as never);
    view.send({ v: 1, cmd: 'express', name: 'happy' } as never);
    quiet = false;
    view.send({ v: 1, cmd: 'think', on: true, text: 'hi' } as never);
    expect(hub.send.mock.calls.map((c) => c[0].cmd + (c[0].on === undefined ? '' : `:${c[0].on}`))).toEqual([
      'think:false',
      'express',
      'think:true',
    ]);
    expect(view.connected).toBe(true);
  });
});
