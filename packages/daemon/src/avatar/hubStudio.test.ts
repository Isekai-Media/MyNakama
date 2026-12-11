/** One dragon source (one live dragon, a frozen contract): the hub knows each renderer's kind, relays a studio
 *  op to the OBS source(s) only, tells them while a studio watches, and keeps their last state for the studio. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
vi.mock('../core/logger.js', () => {
  const log = { info: vi.fn(), debug: vi.fn(), warn: vi.fn(), error: vi.fn() };
  return { logger: { ...log, child: () => log } };
});
import { AvatarHub, rendererKind } from './hub.js';
import { EventBus } from '../core/eventBus.js';
import { STUDIO_OP_NAMES } from './types.js';

let hub: AvatarHub;
const lines = new Map<string, unknown[]>();
function join(source: string) {
  const got: unknown[] = [];
  const conn = hub.addClient((m) => got.push(JSON.parse(m)), source);
  lines.set(conn.id, got);
  return { conn, got };
}
const tel = (conn: ReturnType<typeof join>['conn'], msg: Record<string, unknown>) => hub.onTelemetry(JSON.stringify({ v: 1, ...msg }), conn);

beforeEach(() => { hub = new AvatarHub({ bus: new EventBus() }); lines.clear(); });

describe('renderer kinds', () => {
  it('a socket names its kind; anything unknown reads as such', () => {
    expect(['preview', 'overlay', 'presenter', 'studio', 'unity'].map(rendererKind)).toEqual(['preview', 'overlay', 'presenter', 'studio', 'unity']);
    expect(rendererKind('obs<script>')).toBe('unknown');
    expect(rendererKind(undefined)).toBe('unknown');
  });

  it('the renderer list reports each kind', () => {
    join('preview');
    join('overlay');
    expect(hub.snapshot().renderers.map((r) => r.source)).toEqual(['preview', 'overlay']);
  });
});

describe('the studio relay', () => {
  it('a studio op reaches the overlay renderers only, as one studio command', () => {
    const preview = join('preview');
    const obs = join('overlay');
    const presenter = join('presenter');
    expect(hub.relayStudio({ op: 'play', clip: 'stand_idle' })).toBe(1);
    expect(obs.got.filter((m) => (m as { cmd: string }).cmd === 'studio')).toEqual([{ v: 1, cmd: 'studio', op: { op: 'play', clip: 'stand_idle' } }]);
    expect(preview.got.some((m) => (m as { cmd: string }).cmd === 'studio')).toBe(false);
    expect(presenter.got.some((m) => (m as { cmd: string }).cmd === 'studio')).toBe(false);
  });

  it('with no OBS source the relay reaches nobody', () => {
    join('preview');
    expect(hub.relayStudio({ op: 'shadow', on: false })).toBe(0);
  });

  it('the op names are the frozen contract’s: the preview ops less hello, say and dormant, plus world', () => {
    expect([...STUDIO_OP_NAMES].sort()).toEqual(['camera', 'cameraReset', 'facecamRect', 'fly', 'hour', 'play', 'shadow', 'showcase', 'spot', 'world']);
  });
});

describe('the studio watch', () => {
  const watches = (got: unknown[]) => got.filter((m) => (m as { cmd: string }).cmd === 'studioWatch').map((m) => (m as { on: boolean }).on);

  it('on while a studio (its preview) and an OBS source are both connected; off when either goes', () => {
    const obs = join('overlay');
    expect(watches(obs.got)).toEqual([]);
    const preview = join('preview');
    expect(watches(obs.got)).toEqual([true]);
    expect(watches(preview.got)).toEqual([]);
    hub.removeClient(preview.conn.id);
    expect(watches(obs.got)).toEqual([true, false]);
    expect(hub.studioSnapshot().watching).toBe(false);
  });

  it('an OBS source joining a watching studio is told at once; the last OBS source leaving clears the watch', () => {
    join('preview');
    const first = join('overlay');
    const second = join('overlay');
    expect(watches(first.got)).toEqual([true]);
    expect(watches(second.got)).toEqual([true]);
    hub.kick(first.conn.id);
    expect(hub.studioSnapshot()).toMatchObject({ live: true, watching: true });
    hub.removeClient(second.conn.id);
    expect(hub.studioSnapshot()).toMatchObject({ live: false, watching: false });
  });
});

describe('the OBS dragon’s state, kept for the studio', () => {
  it('keeps the last state, each reaction numbered, and the latest load per stage, from OBS sources only', () => {
    join('preview');
    const obs = join('overlay');
    const preview2 = join('preview');
    tel(obs.conn, { evt: 'studioState', energy: 'calm', clip: 'stand_idle' });
    tel(obs.conn, { evt: 'studioState', energy: 'lively', clip: 'walk' });
    tel(obs.conn, { evt: 'studioReaction', event: 'follow', variant: 'event_follow_peek' });
    tel(obs.conn, { evt: 'studioReaction', event: 'raid', variant: 'event_raid_hype' });
    tel(obs.conn, { evt: 'studioLoad', stage: 'model', state: 'done' });
    tel(obs.conn, { evt: 'studioLoad', stage: 'model', state: 'loading', loaded: 1, total: 2 });
    tel(obs.conn, { evt: 'studioLoad', stage: 'stage', state: 'done' });
    tel(preview2.conn, { evt: 'studioState', energy: 'hyper' });
    const s = hub.studioSnapshot();
    expect(s.state).toEqual({ energy: 'lively', clip: 'walk' });
    expect(s.reaction).toEqual({ event: 'raid', variant: 'event_raid_hype', seq: 2 });
    expect(s.loads).toEqual({ model: { stage: 'model', state: 'loading', loaded: 1, total: 2 }, stage: { stage: 'stage', state: 'done' } });
  });

  it('an oversized report or an unknown load stage is dropped; the watch going off clears what was kept', () => {
    const preview = join('preview');
    const obs = join('overlay');
    tel(obs.conn, { evt: 'studioState', energy: 'x'.repeat(20_000) });
    tel(obs.conn, { evt: 'studioLoad', stage: '__proto__', state: 'done' });
    expect(hub.studioSnapshot()).toMatchObject({ state: null, loads: {} });
    tel(obs.conn, { evt: 'studioState', energy: 'calm' });
    hub.removeClient(preview.conn.id);
    expect(hub.studioSnapshot()).toMatchObject({ state: null, reaction: null, loads: {} });
  });
});
