/**
 * THE CONNECTOR HEALTH FLAGS. Red first, from the walk:
 * with OBS off, the brain fired `look` and the seat ran it. Each connector has ONE flag, read from the connection the
 * daemon already holds (OBS: the one scene reader; Streamer.bot: its client); a call on a locked seat answers only
 * "<connector> is not connected" and never reaches the handler; the flag publishes once per change, so the book and
 * the tab follow it live.
 */
import { describe, expect, it, vi } from 'vitest';
import { CHAT_SEAT, MODERATION_SEAT, NOTEBOOK_SEAT, OBS_SEAT } from '@nakama/contracts/skillBook';
import { CONNECTOR_HEALTH_EVENT, notConnected, seatConnector } from '@nakama/contracts/connectorHealth';
import { BrainBus } from '../../brain/bus.js';
import { EventBus } from '../../core/eventBus.js';
import type { DaemonEvent } from '../../core/events.js';
import { ConnectorHealthFlags, watchConnectorHealth, whenUp } from './health.js';

function rig(obs = false, sb = false) {
  const up = { obs, sb };
  const published: DaemonEvent[] = [];
  const flags = new ConnectorHealthFlags({ obs: () => up.obs, streamerbot: () => up.sb }, (e) => published.push(e));
  return { up, flags, published };
}

describe('red first, from the walk: OBS off, `look` was offered and run', () => {
  it('a look on the OBS seat, OBS down, answers exactly "OBS is not connected" and never runs the look', async () => {
    const { flags } = rig(false, true);
    const look = vi.fn(() => ['a scene']);
    const bus = new BrainBus(Date.now, () => undefined);
    bus.join({ id: OBS_SEAT, source: 'data', calls: whenUp(flags, OBS_SEAT, { look }) });
    expect(await bus.call(OBS_SEAT, 'look', { words: '' }, 'streamer-voice')).toEqual(['OBS is not connected']);
    expect(look).not.toHaveBeenCalled();
  });

  it('the same look with OBS up runs the handler as before', async () => {
    const { flags } = rig(true, false);
    const look = vi.fn(() => ['a scene']);
    const bus = new BrainBus(Date.now, () => undefined);
    bus.join({ id: OBS_SEAT, source: 'data', calls: whenUp(flags, OBS_SEAT, { look }) });
    expect(await bus.call(OBS_SEAT, 'look', { words: '' }, 'streamer-voice')).toEqual(['a scene']);
    expect(look).toHaveBeenCalledOnce();
  });

  it('chat comes through Streamer.bot: `ask_chat` with Streamer.bot down answers only "Streamer.bot is not connected"', async () => {
    const { flags } = rig(true, false);
    const recent = vi.fn((_call: unknown) => ['viewer: hi']);
    const calls = whenUp(flags, CHAT_SEAT, { recent });
    expect(await calls.recent!({ words: '' })).toEqual(['Streamer.bot is not connected']);
    expect(recent).not.toHaveBeenCalled();
  });

  it('a seat that is no connector is never wrapped into a lock', async () => {
    const { flags } = rig(false, false);
    const read = vi.fn((_call: unknown) => ['a note']);
    expect(await whenUp(flags, NOTEBOOK_SEAT, { read })!.read!({ words: '' })).toEqual(['a note']);
  });
});

describe('one flag per connector, and what (b) reads', () => {
  it('the reason has the connector\'s name and no troubleshooting text', () => {
    expect(notConnected('obs')).toBe('OBS is not connected');
    expect(notConnected('streamerbot')).toBe('Streamer.bot is not connected');
  });

  it('the seats map to their connector: obs to OBS, chat and moderation to Streamer.bot; others to none', () => {
    expect(seatConnector(OBS_SEAT)).toBe('obs');
    expect(seatConnector(CHAT_SEAT)).toBe('streamerbot');
    expect(seatConnector(MODERATION_SEAT)).toBe('streamerbot');
    expect(seatConnector(NOTEBOOK_SEAT)).toBeNull();
  });

  it('locks() names each locked seat with its reason, read live from the readers (one call for the live table)', () => {
    const { up, flags } = rig(false, true);
    expect(flags.locks()).toEqual({ [OBS_SEAT]: 'OBS is not connected' });
    up.obs = true; up.sb = false;
    expect(flags.locks()).toEqual({ [CHAT_SEAT]: 'Streamer.bot is not connected', [MODERATION_SEAT]: 'Streamer.bot is not connected' });
    expect(flags.lockOf(OBS_SEAT)).toBeNull();
    expect(flags.lockOf(CHAT_SEAT)).toBe('Streamer.bot is not connected');
  });

  it('a reader that throws reads as not connected', () => {
    const flags = new ConnectorHealthFlags({ obs: () => { throw new Error('gone'); }, streamerbot: () => true }, () => undefined);
    expect(flags.health()).toEqual({ obs: false, streamerbot: true });
  });
});

describe('live: the flag publishes once per change', () => {
  it('unlocks when the connection comes up and locks when it drops, one event each, none for no change', () => {
    const { up, flags, published } = rig(false, false);
    flags.check();
    flags.check();
    up.obs = true; flags.check();
    up.obs = false; flags.check();
    expect(published).toEqual([
      { type: CONNECTOR_HEALTH_EVENT, health: { obs: false, streamerbot: false } },
      { type: CONNECTOR_HEALTH_EVENT, health: { obs: true, streamerbot: false } },
      { type: CONNECTOR_HEALTH_EVENT, health: { obs: false, streamerbot: false } },
    ]);
  });

  it('watches the bus: an OBS scene snapshot or a Streamer.bot state change re-reads the flags', () => {
    const bus = new EventBus();
    const up = { obs: false, sb: false };
    const seen: DaemonEvent[] = [];
    bus.subscribe((e) => { if (e.type === CONNECTOR_HEALTH_EVENT) seen.push(e); });
    const flags = new ConnectorHealthFlags({ obs: () => up.obs, streamerbot: () => up.sb }, (e) => bus.publish(e));
    const off = watchConnectorHealth(bus, flags);
    expect(seen).toHaveLength(1);
    up.sb = true;
    bus.publish({ type: 'sb.connection', state: 'connected' });
    expect(seen.at(-1)).toEqual({ type: CONNECTOR_HEALTH_EVENT, health: { obs: false, streamerbot: true } });
    up.obs = true;
    bus.publish({ type: 'obs.scene', snapshot: { state: 'connected' } as never });
    expect(seen.at(-1)).toEqual({ type: CONNECTOR_HEALTH_EVENT, health: { obs: true, streamerbot: true } });
    off();
    up.obs = false;
    bus.publish({ type: 'obs.scene', snapshot: { state: 'unknown' } as never });
    expect(seen).toHaveLength(3);
  });
});
