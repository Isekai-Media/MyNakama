/** The distance the body is at (the distance axis, 2026-11-20): one live holder, told by the body, read by every page. */
import { describe, expect, it, vi } from 'vitest';
import type { CompanionDistance } from '@nakama/contracts/settings';
import { SessionDistance } from './sessionDistance.js';

const make = (connected = true) => {
  const body = { connected };
  const holder = new SessionDistance({ connected: () => body.connected });
  const told: CompanionDistance[] = [];
  holder.onChange((d) => told.push(d));
  return { body, holder, told };
};

describe('the session distance', () => {
  it('building the holder reads no dep: `connected` is not called until a page or the body asks (the boot TDZ, 132ed29)', () => {
    const connected = vi.fn(() => true);
    const holder = new SessionDistance({ connected });
    expect(connected).toHaveBeenCalledTimes(0);
    const told: CompanionDistance[] = [];
    holder.onChange((d) => told.push(d));
    holder.bodyChanged(); // the body connected: the first check corrects the no-body start
    expect(told).toEqual([{ level: null, connected: true }]);
  });

  it('a fresh start lights no level until the body reports one; nothing is saved', () => {
    const { holder } = make();
    expect(holder.current()).toEqual({ level: null, connected: true });
  });

  it('a level the body reports is told once; a repeat tells no one', () => {
    const { holder, told } = make();
    holder.follow('close_up');
    holder.follow('close_up');
    expect(told).toEqual([{ level: 'close_up', connected: true }]);
    expect(holder.current()).toEqual({ level: 'close_up', connected: true });
  });

  it('between stops (null) no level is lit, never the last one', () => {
    const { holder, told } = make();
    holder.follow('far');
    holder.follow(null);
    expect(told.at(-1)).toEqual({ level: null, connected: true });
  });

  it('a name that is not a level reads as between stops', () => {
    const { holder } = make();
    holder.follow('default');
    holder.follow('nearest');
    expect(holder.current().level).toBeNull();
  });

  it('no body: the row is told so and lights nothing; a connect is told too', () => {
    const { body, holder, told } = make(false);
    expect(holder.current()).toEqual({ level: null, connected: false });
    body.connected = true;
    holder.bodyChanged();
    expect(told).toEqual([{ level: null, connected: true }]);
    holder.follow('default');
    body.connected = false;
    holder.bodyChanged();
    expect(told.at(-1)).toEqual({ level: null, connected: false });
  });

  it('the unsubscribe stops the telling', () => {
    const holder = new SessionDistance({ connected: () => true });
    const told: CompanionDistance[] = [];
    holder.onChange((d) => told.push(d))();
    holder.follow('far');
    expect(told).toEqual([]);
  });
});
