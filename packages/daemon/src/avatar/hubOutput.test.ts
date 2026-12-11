import { describe, expect, it } from 'vitest';
import { AvatarHub } from './hub.js';
import { AvatarChannel } from './avatarChannel.js';
import { EventBus } from '../core/eventBus.js';

function setup() {
  const hub = new AvatarHub({ bus: new EventBus() });
  const channel = new AvatarChannel({ send: cmd => hub.broadcast(cmd) });
  hub.attachChannel(channel);
  const connect = (source: string, ready = true) => {
    const messages: any[] = [];
    const conn = hub.addClient(line => messages.push(JSON.parse(line)), source);
    if (ready) hub.onTelemetry(JSON.stringify({ v: 1, evt: 'ready', model: 'fixture' }), conn);
    return { conn, messages, says: () => messages.filter(m => m.cmd === 'say') };
  };
  return { hub, channel, connect };
}

describe('saved audio surface election', () => {
  it('uses the desk until OBS is ready, publishes readiness, and never replays the in-flight line', () => {
    const { hub, channel, connect } = setup();
    try {
      hub.setAudioOutput('obs');
      const obs = connect('overlay', false), desk = connect('listen');
      const states: unknown[] = [];
      const off = hub.subscribeOutput(s => states.push(s));
      expect(hub.outputSnapshot()).toMatchObject({ fallback: true, owner: { id: desk.conn.id } });
      hub.send({ v: 1, cmd: 'say', text: 'While loading.' });
      expect(obs.says()[0].audioOwner).toBe(false);
      hub.onTelemetry(JSON.stringify({ v: 1, evt: 'ready', model: 'companion' }), obs.conn);
      expect(states).toHaveLength(3);
      expect(hub.outputSnapshot().owner?.id).toBe(desk.conn.id);
      expect(obs.says()).toHaveLength(1);
      hub.send({ v: 1, cmd: 'say', text: 'After ready.' });
      hub.onTelemetry(JSON.stringify({ v: 1, evt: 'sayDone', id: desk.says()[0].sayId }), desk.conn);
      expect(obs.says()[1]).toMatchObject({ text: 'After ready.', audioOwner: true });
      expect(hub.outputSnapshot()).toMatchObject({ fallback: false, owner: { id: obs.conn.id } });
      off();
    } finally { channel.dispose(); }
  });
  it('readiness belongs to the current connection, while a lone legacy overlay remains the last resort', () => {
    const { hub, channel, connect } = setup();
    try {
      const old = connect('overlay');
      hub.removeClient(old.conn.id);
      const next = connect('overlay', false);
      const desk = connect('listen');
      hub.onTelemetry(JSON.stringify({ v: 1, evt: 'ready', model: 'late' }), old.conn);
      hub.setAudioOutput('obs');
      expect(hub.outputSnapshot().recipients).toEqual([{ id: desk.conn.id, source: 'listen' }]);
      hub.onTelemetry(JSON.stringify({ v: 1, evt: 'ready', model: 'new' }), next.conn);
      expect(hub.outputSnapshot().recipients).toEqual([{ id: next.conn.id, source: 'overlay' }]);
      hub.kick(next.conn.id);
      hub.removeClient(desk.conn.id);
      expect(hub.outputSnapshot().recipients).toEqual([]);
    } finally { channel.dispose(); }
  });
  it.each(['here', 'obs', 'both'] as const)('%s delivers to a lone overlay without ready and its receipt drains the queue', choice => {
    const { hub, channel, connect } = setup();
    try {
      hub.setAudioOutput(choice);
      const obs = connect('overlay', false);
      hub.send({ v: 1, cmd: 'say', text: 'First.' });
      hub.send({ v: 1, cmd: 'say', text: 'Next.' });
      expect(obs.says()[0].audioOwner).toBe(true);
      hub.onTelemetry(JSON.stringify({ v: 1, evt: 'sayDone', id: obs.says()[0].sayId }), obs.conn);
      expect(obs.says()[1]).toMatchObject({ text: 'Next.', audioOwner: true });
      hub.onTelemetry(JSON.stringify({ v: 1, evt: 'sayDone', id: obs.says()[1].sayId }), obs.conn);
      expect(channel.isBusy('say')).toBe(false);
      expect(channel.sayQueueDepth).toBe(0);
    } finally { channel.dispose(); }
  });
  it('prefers a ready preview to an earlier overlay without ready', () => {
    const { hub, channel, connect } = setup();
    try {
      connect('overlay', false);
      const preview = connect('preview');
      expect(hub.outputSnapshot().owner?.id).toBe(preview.conn.id);
    } finally { channel.dispose(); }
  });
  it('switching output cuts only the current line and sends queued replies on the new surface', () => {
    const { hub, channel, connect } = setup();
    try {
      const desk = connect('listen'), obs = connect('overlay');
      for (const text of ['Cut.', 'Keep.', 'Also keep.']) hub.send({ v: 1, cmd: 'say', text });
      const cutId = desk.says()[0].sayId;
      hub.setAudioOutput('obs');
      expect(obs.messages.slice(-2).map(m => m.cmd)).toEqual(['silence', 'say']);
      expect(obs.says()[1]).toMatchObject({ text: 'Keep.', audioOwner: true });
      expect(channel.sayQueueDepth).toBe(1);
      hub.onTelemetry(JSON.stringify({ v: 1, evt: 'sayDone', id: cutId }), desk.conn);
      expect(obs.says()).toHaveLength(2);
      hub.onTelemetry(JSON.stringify({ v: 1, evt: 'sayDone', id: obs.says()[1].sayId }), obs.conn);
      expect(obs.says()[2]).toMatchObject({ text: 'Also keep.', audioOwner: true });
    } finally { channel.dispose(); }
  });
  it('defaults to Here even with OBS connected; duplicate listen and OBS pages are visual-only', () => {
    const { hub, channel, connect } = setup();
    try {
      const obs = connect('overlay'), desk = connect('listen'), duplicate = connect('listen');
      hub.send({ v: 1, cmd: 'say', text: 'Desk by default.' });
      expect([obs, desk, duplicate].map(c => c.says()[0].audioOwner)).toEqual([false, true, false]);
      expect(hub.outputSnapshot()).toMatchObject({ choice: 'here', fallback: false, recipients: [{ id: desk.conn.id, source: 'listen' }] });
    } finally { channel.dispose(); }
  });
  it.each(['here', 'obs', 'both'] as const)('%s falls back to available renderers and nowhere when all leave', choice => {
    const { hub, channel, connect } = setup();
    try {
      hub.setAudioOutput(choice);
      const preview = connect('preview');
      expect(hub.outputSnapshot()).toMatchObject({ fallback: true, recipients: [{ source: 'preview' }] });
      const obs = connect('overlay');
      expect(hub.outputSnapshot().recipients).toEqual([{ id: obs.conn.id, source: 'overlay' }]);
      expect(hub.outputSnapshot().fallback).toBe(choice !== 'obs');
      hub.removeClient(obs.conn.id); hub.removeClient(preview.conn.id);
      expect(hub.outputSnapshot().recipients).toEqual([]);
    } finally { channel.dispose(); }
  });
  it('Both plays on both surfaces with one desk recipient and one receipt authority', () => {
    const { hub, channel, connect } = setup();
    try {
      hub.setAudioOutput('both');
      const obs = connect('overlay'), desk = connect('listen'), duplicate = connect('listen'), scene = connect('overlay');
      hub.send({ v: 1, cmd: 'say', text: 'First.' });
      hub.send({ v: 1, cmd: 'say', text: 'Next.' });
      expect([obs, desk, duplicate, scene].map(c => c.says()[0].audioOwner)).toEqual([true, true, false, true]);
      hub.onTelemetry(JSON.stringify({ v: 1, evt: 'sayDone', id: desk.says()[0].sayId }), obs.conn);
      expect(desk.says()).toHaveLength(1);
      hub.onTelemetry(JSON.stringify({ v: 1, evt: 'sayDone', id: desk.says()[0].sayId }), desk.conn);
      expect(desk.says()).toHaveLength(2);
    } finally { channel.dispose(); }
  });
  it('publishes initial/current snapshots, cancels on a changed choice, and never replays a cut line', () => {
    const { hub, channel, connect } = setup();
    try {
      const states: unknown[] = [];
      const dispose = hub.subscribeOutput(s => states.push(s));
      const desk = connect('listen'), obs = connect('overlay');
      hub.send({ v: 1, cmd: 'say', text: 'Cut.' });
      hub.setAudioOutput('obs');
      expect(channel.isBusy('say')).toBe(false);
      expect(desk.messages.at(-1).cmd).toBe('silence');
      expect(obs.says()).toHaveLength(1);
      expect(states.at(-1)).toMatchObject({ choice: 'obs', fallback: false, owner: { id: obs.conn.id } });
      dispose(); const count = states.length;
      hub.removeClient(obs.conn.id);
      expect(states).toHaveLength(count);
    } finally { channel.dispose(); }
  });
});
