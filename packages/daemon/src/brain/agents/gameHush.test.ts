/** "Quiet while I game": while a game is in front, the companion says nothing unprompted; it stays
 *  alive and still reacts to chat, alerts and being spoken to. */
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { GameHush, quietWhileGamingOn } from './gameHush.js';
import { PRESENCE_STALE_MS, PresenceSignal } from './presence.js';
import { ThoughtDirector } from '../../avatar/thoughtDirector.js';
import { EventBus } from '../../core/eventBus.js';
import type { AvatarCommand } from '../../avatar/types.js';

const MIN = 60_000;

describe('what the shell last saw in front', () => {
  it('the latest sample\'s kind, while fresh; unknown once the samples stop', () => {
    const p = new PresenceSignal();
    expect(p.foregroundKind(0)).toBeNull();
    p.sample(0, 1000, 'game');
    p.sample(30_000, 1000, 'game'); // within the send gap: not sent, but still seen
    expect(p.foregroundKind(30_000 + PRESENCE_STALE_MS - 1)).toBe('game');
    expect(p.foregroundKind(30_000 + PRESENCE_STALE_MS)).toBeNull();
    p.sample(MIN * 10, 1000, 'browser');
    expect(p.foregroundKind(MIN * 10)).toBe('browser');
  });
});

describe('the hush', () => {
  it('the switch: unset is on', () => {
    expect(quietWhileGamingOn(null)).toBe(true);
    expect(quietWhileGamingOn(false)).toBe(false);
  });

  it('hushed only while a game is in front and the switch is on', () => {
    const presence = new PresenceSignal();
    let on = true;
    let now = 0;
    const hush = new GameHush({ presence, enabled: () => on, now: () => now });
    expect(hush.hushed()).toBe(false);
    presence.sample(0, 1000, 'game');
    expect(hush.hushed()).toBe(true);
    on = false;
    expect(hush.hushed()).toBe(false);
    on = true;
    now = PRESENCE_STALE_MS; // the shell stopped reporting: not known to be gaming
    expect(hush.hushed()).toBe(false);
  });

  it('an unprompted line goes nowhere while hushed, and through otherwise', () => {
    const presence = new PresenceSignal();
    const hush = new GameHush({ presence, enabled: () => true, now: () => 0 });
    const say = vi.fn();
    const gated = hush.gate(say);
    gated('Good morning!');
    expect(say).toHaveBeenCalledWith('Good morning!');
    presence.sample(0, 1000, 'game');
    gated('Good night!');
    expect(say).toHaveBeenCalledTimes(1);
  });
});

describe('idle thoughts', () => {
  let bus: EventBus;
  beforeEach(() => { bus = new EventBus(); vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('no thought is shown or spoken while hushed; they come back after', () => {
    const sent: AvatarCommand[] = [];
    const hub = { get connected() { return true; }, watched: true, send: (c: AvatarCommand) => sent.push(c) };
    let hushed = true;
    const d = new ThoughtDirector({ bus, hub: hub as never, hushed: () => hushed });
    d.setEnabled(true);
    vi.advanceTimersByTime(3 * MIN);
    expect(sent.filter((c) => c.cmd === 'think' || c.cmd === 'say')).toEqual([]);
    hushed = false;
    vi.advanceTimersByTime(MIN);
    expect(sent.some((c) => (c.cmd === 'think' && c.on) || c.cmd === 'say')).toBe(true);
    d.stop();
  });
});
