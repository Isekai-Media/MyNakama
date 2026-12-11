import { describe, expect, it } from 'vitest';
import { AvatarHub } from './hub.js';
import { EventBus } from '../core/eventBus.js';
import { AvatarChannel } from './avatarChannel.js';

function fixture() {
  const bus = new EventBus();
  const hub = new AvatarHub({ bus });
  hub.setAudioOutput('obs'); // Pin V1 behavior under the explicit Through OBS choice.
  const channel = new AvatarChannel({ send: cmd => hub.broadcast(cmd) });
  hub.attachChannel(channel);
  const connect = (source: string) => {
    const messages: any[] = [];
    const conn = hub.addClient(line => messages.push(JSON.parse(line)), source);
    hub.onTelemetry(JSON.stringify({ v: 1, evt: 'ready', model: 'fixture' }), conn);
    return { conn, messages, says: () => messages.filter(m => m.cmd === 'say') };
  };
  return { hub, channel, connect, bus };
}

describe('one audio owner', () => {
  it('elects OBS, then listen, then another renderer; every other recipient keeps a visual say', () => {
    const { hub, channel, connect } = fixture();
    const preview = connect('preview'), listen = connect('listen'), obs = connect('overlay'), duplicate = connect('overlay');
    hub.send({ v: 1, cmd: 'say', text: 'Welcome.' });
    expect([preview, listen, obs, duplicate].map(c => c.says()[0].audioOwner)).toEqual([false, false, true, true]);
    hub.send({ v: 1, cmd: 'silence' });
    hub.removeClient(obs.conn.id); hub.removeClient(duplicate.conn.id);
    hub.send({ v: 1, cmd: 'say', text: 'At home.' });
    expect(listen.says()[1].audioOwner).toBe(true);
    expect(preview.says()[1].audioOwner).toBe(false);
    channel.dispose();
  });
  it('pins a dispatched line to its owner across joins, rejects other receipts, then elects the next owner', () => {
    const { hub, channel, connect } = fixture();
    const listen = connect('listen');
    hub.send({ v: 1, cmd: 'say', text: 'First.' });
    const obs = connect('overlay');
    hub.send({ v: 1, cmd: 'say', text: 'Second.' });
    expect(hub.snapshot().audioOwner?.id).toBe(listen.conn.id);
    hub.onTelemetry(JSON.stringify({ v: 1, evt: 'sayDone', id: listen.says()[0].sayId }), obs.conn);
    expect(obs.says()).toHaveLength(0);
    hub.onTelemetry(JSON.stringify({ v: 1, evt: 'sayDone', id: listen.says()[0].sayId }), listen.conn);
    expect(obs.says()[0]).toMatchObject({ text: 'Second.', audioOwner: true });
    channel.dispose();
  });
  it('an owner disconnect advances queued work without replaying the cut line', () => {
    const { hub, channel, connect } = fixture();
    const listen = connect('listen');
    hub.send({ v: 1, cmd: 'say', text: 'Cut.' });
    const other = connect('listen');
    hub.send({ v: 1, cmd: 'say', text: 'Next.' });
    hub.removeClient(listen.conn.id);
    expect(other.says()).toEqual([expect.objectContaining({ text: 'Next.', audioOwner: true })]);
    channel.dispose();
  });
  it('a listen socket can hear but is never an OBS source or studio relay target', () => {
    const { hub, channel, connect } = fixture();
    expect(hub.connected).toBe(false);
    expect(hub.watched).toBe(false);
    const listen = connect('listen');
    expect(hub.connected).toBe(true); expect(hub.rendererCount).toBe(1);
    expect(hub.watched).toBe(false);
    expect(hub.snapshot().renderers).toHaveLength(1);
    expect(hub.studioSnapshot().live).toBe(false);
    expect(hub.relayStudio({ op: 'shadow', on: true } as never)).toBe(0);
    expect(listen.messages).toHaveLength(0);
    expect(hub.snapshot().audioOwner).toMatchObject({ source: 'listen' });
    channel.dispose();
  });
  it('both OBS surfaces play, but only the elected one can report phrases or advance the queue', () => {
    const { hub, channel, connect, bus } = fixture();
    const spoken: unknown[] = [];
    const unsubscribe = bus.subscribe(e => { if (e.type === 'spoken.utterance') spoken.push(e); });
    const first = connect('overlay'), second = connect('overlay'), listen = connect('listen');
    try {
      expect(hub.watched).toBe(true);
      hub.send({ v: 1, cmd: 'say', text: 'First.' }, { personaId: 'voice-proof', source: 'alert' });
      hub.send({ v: 1, cmd: 'say', text: 'Second.' });
      expect([first, second, listen].map(c => c.says()[0].audioOwner)).toEqual([true, true, false]);
      const id = first.says()[0].sayId;
      const phrase = JSON.stringify({ v: 1, evt: 'sayPhrase', id, index: 0, text: 'First.', startedAt: 10 });
      const done = JSON.stringify({ v: 1, evt: 'sayDone', id });
      hub.onTelemetry(phrase, second.conn); hub.onTelemetry(done, second.conn);
      expect(spoken).toHaveLength(0); expect(first.says()).toHaveLength(1);
      hub.onTelemetry(phrase, first.conn); hub.onTelemetry(phrase, second.conn);
      expect(spoken).toHaveLength(1);
      hub.onTelemetry(done, first.conn);
      expect(first.says()).toHaveLength(2);
      expect([first, second, listen].map(c => c.says()[1].audioOwner)).toEqual([true, true, false]);
    } finally { unsubscribe(); channel.dispose(); }
  });
});
