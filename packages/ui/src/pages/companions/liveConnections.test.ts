/** The one connection state (2026-11-14): which of the daemon's renderer sockets is a
 *  live connection, how many are, and what the header calls them. Every place that shows them reads this. */
import { describe, expect, it } from 'vitest';
import { LISTEN_OFF_NOTE, OWN_PREVIEW_NOTE, liveConnections } from './liveConnections.ts';

const r = (id: string, source: string) => ({ id, source, since: 0 });
const row = (state: ReturnType<typeof liveConnections>, id: string) => state.rows.find((c) => c.id === id)!;

describe('which socket is a live connection', () => {
  it('an OBS overlay is live, whatever the persona does', () => {
    for (const listening of [false, true]) {
      const state = liveConnections([r('o', 'overlay')], listening);
      expect(row(state, 'o')).toMatchObject({ live: true, name: 'Overlay', note: null });
      expect(state.count).toBe(1);
    }
  });

  it('listen is off with the persona off, though the voice player socket is open', () => {
    const state = liveConnections([r('l', 'listen')], false);
    expect(row(state, 'l')).toMatchObject({ live: false, name: 'Listen', note: LISTEN_OFF_NOTE });
    expect(state.count).toBe(0);
    expect(state.label).toBe('0 live');
  });

  it('listen is live while the persona is listening', () => {
    const state = liveConnections([r('l', 'listen')], true);
    expect(row(state, 'l')).toMatchObject({ live: true, name: 'Listen', note: null });
    expect(state.count).toBe(1);
    expect(state.label).toBe('1 live · listen');
  });

  it('a studio preview is named as the studio’s own and is never counted', () => {
    for (const listening of [false, true]) {
      const state = liveConnections([r('p', 'preview'), r('s', 'studio')], listening);
      expect(row(state, 'p')).toMatchObject({ live: false, name: 'Studio preview', note: OWN_PREVIEW_NOTE });
      expect(row(state, 's')).toMatchObject({ live: false, name: 'Humanoid Studio preview', note: OWN_PREVIEW_NOTE });
      expect(state.count).toBe(0);
      expect(state.label).toBe('0 live');
    }
  });

  it('the desktop presenter and a kind this build does not know are live, under the name they sent', () => {
    const state = liveConnections([r('d', 'presenter'), r('u', 'unity'), r('x', 'constructor')], false);
    expect(row(state, 'd')).toMatchObject({ live: true, name: 'Desktop' });
    expect(row(state, 'u')).toMatchObject({ live: true, name: 'unity' });
    expect(row(state, 'x')).toMatchObject({ live: true, name: 'constructor', note: null });
    expect(state.count).toBe(3);
  });
});

describe('the count and the label', () => {
  it('nothing connected is 0 live', () => {
    expect(liveConnections([], true)).toEqual({ rows: [], count: 0, label: '0 live' });
  });

  it('the count is the live rows, and the label names only those kinds', () => {
    const sockets = [r('o1', 'overlay'), r('p', 'preview'), r('l', 'listen'), r('o2', 'overlay'), r('d', 'presenter')];
    const off = liveConnections(sockets, false);
    expect(off.count).toBe(3);
    expect(off.label).toBe('3 live · 2 OBS, desktop');
    const on = liveConnections(sockets, true);
    expect(on.count).toBe(4);
    expect(on.label).toBe('4 live · 2 OBS, listen, desktop');
  });

  it('every socket keeps its row, in the daemon’s order, with its id and its age', () => {
    const sockets = [{ id: 'p', source: 'preview', since: 11 }, { id: 'o', source: 'overlay', since: 22 }];
    const state = liveConnections(sockets, false);
    expect(state.rows.map((c) => [c.id, c.source, c.since])).toEqual([['p', 'preview', 11], ['o', 'overlay', 22]]);
    expect(state.count).toBe(state.rows.filter((c) => c.live).length);
  });
});
