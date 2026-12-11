import { describe, expect, it, vi } from 'vitest';
import {
  DARK_WITHIN_MS, DISCONNECT_GRACE_MS, FADE_MS, OverlayPresence, PRESENCE_CANVAS_CLASS, canvasSinks,
  type PresenceSinks, type PresenceTimers,
} from './overlayPresence.ts';

/** A clock the test drives: `advance(ms)` runs every timer that falls due, in order. */
function clock(): PresenceTimers & { advance(ms: number): void; pending(): number } {
  let now = 0;
  let next = 0;
  const due = new Map<number, { at: number; fn: () => void }>();
  return {
    set: (fn, ms) => { const id = next++; due.set(id, { at: now + ms, fn }); return id; },
    clear: (id) => { due.delete(id as number); },
    pending: () => due.size,
    advance(ms) {
      const until = now + ms;
      for (;;) {
        const first = [...due.entries()].filter(([, t]) => t.at <= until).sort((a, b) => a[1].at - b[1].at)[0];
        if (!first) break;
        due.delete(first[0]);
        now = first[1].at;
        first[1].fn();
      }
      now = until;
    },
  };
}

function sinks(): PresenceSinks & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    fade: (v) => calls.push(`fade:${v}`),
    hide: (h) => calls.push(`hide:${h}`),
    rest: (r) => calls.push(`rest:${r}`),
  };
}

function setup() {
  const c = clock();
  const s = sinks();
  const p = new OverlayPresence(s, c);
  return { c, s, p };
}

describe('the overlay goes dark when its daemon is gone', () => {
  it('states its window: the grace, then the fade, under two seconds', () => {
    expect(DISCONNECT_GRACE_MS).toBe(1500);
    expect(FADE_MS).toBe(400);
    expect(DARK_WITHIN_MS).toBe(1900);
    expect(PRESENCE_CANVAS_CLASS).toContain('duration-[400ms]');
  });

  it('does nothing while the daemon is up', () => {
    const { c, s, p } = setup();
    p.update(true);
    p.update(true);
    c.advance(10_000);
    expect(s.calls).toEqual([]);
    expect(p.presence).toBe('shown');
    expect(c.pending()).toBe(0);
  });

  it('a drop shorter than the grace never flickers the stream', () => {
    const { c, s, p } = setup();
    p.update(false);
    c.advance(DISCONNECT_GRACE_MS - 1);
    p.update(true);
    c.advance(10_000);
    expect(s.calls).toEqual([]);
    expect(p.presence).toBe('shown');
  });

  it('after the grace it fades, then hides the canvas and rests the renderer', () => {
    const { c, s, p } = setup();
    p.update(false);
    c.advance(DISCONNECT_GRACE_MS);
    expect(s.calls).toEqual(['fade:false']);
    expect(p.presence).toBe('fading');
    c.advance(FADE_MS);
    expect(s.calls).toEqual(['fade:false', 'hide:true', 'rest:true']);
    expect(p.presence).toBe('dark');
    expect(c.pending()).toBe(0);
  });

  it('repeated drop reports while dark change nothing (a reconnect loop keeps failing)', () => {
    const { c, s, p } = setup();
    p.update(false);
    c.advance(DARK_WITHIN_MS);
    p.update(false);
    p.update(false);
    c.advance(10_000);
    expect(s.calls).toEqual(['fade:false', 'hide:true', 'rest:true']);
  });

  it('a repeated drop report during the grace does not restart it', () => {
    const { c, s, p } = setup();
    p.update(false);
    c.advance(1000);
    p.update(false);
    c.advance(DISCONNECT_GRACE_MS - 1000);
    expect(s.calls).toEqual(['fade:false']);
  });

  it('comes back when the daemon returns: wakes, shows, fades in', () => {
    const { c, s, p } = setup();
    p.update(false);
    c.advance(DARK_WITHIN_MS);
    s.calls.length = 0;
    p.update(true);
    expect(s.calls).toEqual(['rest:false', 'hide:false', 'fade:true']);
    expect(p.presence).toBe('shown');
  });

  it('a return during the fade fades back in without ever resting', () => {
    const { c, s, p } = setup();
    p.update(false);
    c.advance(DISCONNECT_GRACE_MS + FADE_MS / 2);
    p.update(true);
    c.advance(10_000);
    expect(s.calls).toEqual(['fade:false', 'fade:true']);
    expect(p.presence).toBe('shown');
  });

  it('a page that never reached its daemon goes dark too', () => {
    const { c, s, p } = setup();
    p.update(false); // the first render: not connected yet
    c.advance(DARK_WITHIN_MS);
    expect(p.presence).toBe('dark');
    expect(s.calls).toContain('rest:true');
  });

  it('dispose leaves no timer behind', () => {
    const { c, p } = setup();
    p.update(false);
    p.dispose();
    expect(c.pending()).toBe(0);
  });
});

describe('the canvas sinks', () => {
  function canvas() {
    const classes = new Set<string>();
    const classList = { toggle: (name: string, on: boolean) => { if (on) classes.add(name); else classes.delete(name); return on; } };
    return { classes, ref: { current: { classList } as unknown as HTMLCanvasElement } };
  }

  it('fade and hide are literal classes on the canvas; rest is the stage dormant call', () => {
    const { classes, ref } = canvas();
    const setDormant = vi.fn();
    const s = canvasSinks(ref, () => ({ connected: false, setDormant }));
    s.fade(false);
    s.hide(true);
    s.rest(true);
    expect([...classes].sort()).toEqual(['invisible', 'opacity-0']);
    expect(setDormant).toHaveBeenCalledWith(true);
    s.rest(false);
    s.hide(false);
    s.fade(true);
    expect(classes.size).toBe(0);
    expect(setDormant).toHaveBeenLastCalledWith(false);
  });

  it('a stage without the dormant call and a canvas not yet mounted are safe', () => {
    const s = canvasSinks({ current: null }, () => ({ connected: false }));
    expect(() => { s.fade(false); s.hide(true); s.rest(true); }).not.toThrow();
  });
});
