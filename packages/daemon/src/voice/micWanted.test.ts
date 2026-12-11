import { describe, expect, it, vi } from 'vitest';
import { MicWanted, parseMicWantedBody } from './micWanted.js';
import { isMicWantedSnapshot } from '@nakama/contracts/voice';

describe('MicWanted', () => {
  it('starts off, never set, so no mic opens by itself at launch', () => {
    expect(new MicWanted().snapshot()).toEqual({ on: false, seq: 0 });
  });
  it('a change counts, names its page and tells every listener once; the tray names none', () => {
    const wanted = new MicWanted(), seen = vi.fn();
    wanted.subscribe(seen);
    expect(wanted.set({ on: true, origin: 'page-1' })).toEqual({ state: { on: true, seq: 1, origin: 'page-1' }, changed: true });
    expect(wanted.set({ on: false })).toEqual({ state: { on: false, seq: 2 }, changed: true });
    expect(seen.mock.calls.map(([s]) => s)).toEqual([{ on: true, seq: 1, origin: 'page-1' }, { on: false, seq: 2 }]);
  });
  it('a set equal to the state is no change: no count, no listener call (a page confirming what it obeyed)', () => {
    const wanted = new MicWanted(), seen = vi.fn();
    wanted.subscribe(seen);
    expect(wanted.set({ on: false, origin: 'page-1' })).toEqual({ state: { on: false, seq: 0 }, changed: false });
    expect(seen).not.toHaveBeenCalled();
  });
  it('an unsubscribed listener hears nothing; a throwing one never stops the others', () => {
    const wanted = new MicWanted(), gone = vi.fn(), after = vi.fn();
    wanted.subscribe(() => { throw new Error('broken'); });
    wanted.subscribe(gone)();
    wanted.subscribe(after);
    wanted.set({ on: true });
    expect(gone).not.toHaveBeenCalled();
    expect(after).toHaveBeenCalledOnce();
  });
  it('the snapshot is a copy', () => {
    const wanted = new MicWanted();
    (wanted.snapshot() as { on: boolean }).on = true;
    expect(wanted.snapshot().on).toBe(false);
  });
});

describe('the mic-wanted body and snapshot (contract)', () => {
  it('only a boolean `on` and a short plain origin pass; nothing else is kept', () => {
    expect(parseMicWantedBody({ on: true })).toEqual({ on: true });
    expect(parseMicWantedBody({ on: false, origin: 'a1-b2', extra: 'x' })).toEqual({ on: false, origin: 'a1-b2' });
    for (const bad of [null, 'on', {}, { on: 'true' }, { on: 1 }, { on: true, origin: '' }, { on: true, origin: 'a b' }, { on: true, origin: 'x'.repeat(65) }, { on: true, origin: 7 }]) {
      expect(parseMicWantedBody(bad), JSON.stringify(bad)).toBeNull();
    }
  });
  it('a snapshot needs on, a whole seq, and a plain origin when present', () => {
    expect(isMicWantedSnapshot({ on: true, seq: 3, origin: 'p' })).toBe(true);
    expect(isMicWantedSnapshot({ on: false, seq: 0 })).toBe(true);
    for (const bad of [null, { on: true }, { on: 'x', seq: 1 }, { on: true, seq: -1 }, { on: true, seq: 1.5 }, { on: true, seq: 1, origin: '<b>' }]) {
      expect(isMicWantedSnapshot(bad), JSON.stringify(bad)).toBe(false);
    }
  });
});
