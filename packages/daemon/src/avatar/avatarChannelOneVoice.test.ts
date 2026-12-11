/**
 * One voice, in order, nothing waited-for shed. Every pin
 * runs through the REAL hub and the REAL say lane: the hub stamps the audio owner, the channel orders the mouth.
 */
import { describe, expect, it } from 'vitest';
import { AvatarHub } from './hub.js';
import { EventBus } from '../core/eventBus.js';
import { AvatarChannel } from './avatarChannel.js';
import type { DaemonEvent } from '../core/events.js';
import { SPOKEN_UTTERANCE_TOPIC, type SpokenUtterance } from '../voice/utterance.js';
import { SAY_KEPT_MAX } from '../voice/sayShed.js';

function fixture(output?: 'here' | 'obs' | 'both') {
  const hub = new AvatarHub({ bus: new EventBus() });
  if (output) hub.setAudioOutput(output);
  const channel = new AvatarChannel({ send: cmd => hub.broadcast(cmd) });
  hub.attachChannel(channel);
  const connect = (source: string) => {
    const messages: any[] = [];
    const conn = hub.addClient(line => messages.push(JSON.parse(line)), source);
    hub.onTelemetry(JSON.stringify({ v: 1, evt: 'ready', model: 'fixture' }), conn);
    const says = () => messages.filter(m => m.cmd === 'say');
    /** The lines this renderer was told to PLAY, in order. */
    const played = () => says().filter(m => m.audioOwner === true).map(m => m.text as string);
    /** This renderer finishes the line it is playing. */
    const finish = () => { const last = says().filter(m => m.audioOwner === true).at(-1); hub.onTelemetry(JSON.stringify({ v: 1, evt: 'sayDone', id: last.sayId }), conn); };
    return { conn, says, played, finish };
  };
  const say = (text: string, sayId?: string) => hub.send({ v: 1, cmd: 'say', text, ...(sayId ? { sayId } : {}) });
  return { hub, channel, connect, say };
}

describe('the say lane never sheds a line someone is waiting for', () => {
  it('a long streamed reply, a burst of fillers and alerts, then a mention reply: every reply line plays, in order', () => {
    const { channel, connect, say } = fixture();
    const desk = connect('listen');
    say('Hmm.'); // the filler, playing while the brain writes
    const reply = ['One.', 'Two.', 'Three.', 'Four.', 'Five.', 'Six.'];
    reply.forEach((line, i) => say(line, `c-turn-${i}`)); // the mic turn's streamed phrases, each its own id
    for (const name of ['Ann', 'Bo', 'Cy', 'Di', 'Ed']) say(`Thanks for the follow, ${name}!`); // an alert burst
    say('Let me think.'); say('One sec.'); // more fillers
    say('The mention answer.', 'r-mention-1'); // a viewer's mention, answered by the one brain
    for (let i = 0; i < 40 && desk.says().length; i++) desk.finish();
    const played = desk.played();
    expect(played.filter(line => reply.includes(line) || line === 'The mention answer.'))
      .toEqual([...reply, 'The mention answer.']);
    expect(channel.sayQueueDepth).toBe(0);
    channel.dispose();
  });

  it('what is shed is the oldest filler or stale alert, never the reply that came before it', () => {
    const { channel, connect, say } = fixture();
    const desk = connect('listen');
    say('The answer begins.', 'c-a');
    say('And it goes on.', 'c-b');
    for (const name of ['Ann', 'Bo', 'Cy', 'Di', 'Ed', 'Fay']) say(`Thanks for the follow, ${name}!`);
    for (let i = 0; i < 20; i++) desk.finish();
    expect(desk.played().slice(0, 2)).toEqual(['The answer begins.', 'And it goes on.']);
    // Four waiting lines fit, the kept reply phrase among them; the three oldest alerts were the stale ones.
    expect(desk.played().slice(2)).toEqual(['Thanks for the follow, Di!', 'Thanks for the follow, Ed!', 'Thanks for the follow, Fay!']);
    expect(channel.metrics.dropped).toBe(3);
    channel.dispose();
  });
});

describe('never two at once', () => {
  it('a mention reply that arrives while a mic-turn reply is speaking waits for it to finish', () => {
    const { channel, connect, say } = fixture();
    const desk = connect('listen');
    say('The mic answer, still speaking.', 'c-mic');
    say('The mention answer.', 'r-mention');
    expect(desk.says().map(m => m.text)).toEqual(['The mic answer, still speaking.']);
    desk.finish();
    expect(desk.played()).toEqual(['The mic answer, still speaking.', 'The mention answer.']);
    channel.dispose();
  });
});

describe('one mouth across renderers', () => {
  it.each(['here', 'obs'] as const)('with the desk and the OBS overlay both connected (%s), exactly one plays each line', output => {
    const { channel, connect, say } = fixture(output);
    const desk = connect('listen'), obs = connect('overlay');
    say('First.', 'c-1'); say('Second.', 'r-2'); say('Thanks for the follow!');
    const owner = output === 'here' ? desk : obs, other = output === 'here' ? obs : desk;
    for (let i = 0; i < 3; i++) owner.finish();
    expect(owner.played()).toEqual(['First.', 'Second.', 'Thanks for the follow!']);
    expect(other.played()).toEqual([]);
    // The other renderer may show the words, never voice them.
    for (const m of other.says()) expect(m.audioOwner).toBe(false);
    channel.dispose();
  });
  it('a receipt from the renderer that is not playing cannot advance the mouth into a second voice', () => {
    const { hub, channel, connect, say } = fixture();
    const desk = connect('listen'), obs = connect('overlay');
    say('Long answer.', 'c-1'); say('Next answer.', 'r-2');
    const visual = obs.says()[0];
    expect(visual.audioOwner).toBe(false);
    // The overlay finishes its visual copy early: ignored, the desk is still speaking the line.
    hub.onTelemetry(JSON.stringify({ v: 1, evt: 'sayDone', id: visual.sayId }), obs.conn);
    expect(desk.says().map(m => m.text)).toEqual(['Long answer.']);
    desk.finish();
    expect(desk.played()).toEqual(['Long answer.', 'Next answer.']);
    channel.dispose();
  });
});

describe("the say lane's kept bound fits the hub's speaker memory", () => {
  it('a burst at the kept bound, plus one more reply: every reply that plays publishes its spoken.utterance', () => {
    const bus = new EventBus();
    const spoken: SpokenUtterance[] = [];
    bus.subscribe((e: DaemonEvent) => { if (e.type === SPOKEN_UTTERANCE_TOPIC) spoken.push(e); });
    const hub = new AvatarHub({ bus });
    const channel = new AvatarChannel({ send: cmd => hub.broadcast(cmd) });
    hub.attachChannel(channel);
    const messages: any[] = [];
    const desk = hub.addClient(line => messages.push(JSON.parse(line)), 'listen');
    hub.onTelemetry(JSON.stringify({ v: 1, evt: 'ready', model: 'fixture' }), desk);
    const reply = (n: number, family: 'c' | 'r') =>
      hub.send({ v: 1, cmd: 'say', text: `Answer ${n}.`, sayId: `${family}-${n}` }, { personaId: 'tovar', source: family === 'c' ? 'conversation' : 'chat' });

    reply(0, 'c'); // the long mic answer, on the lane while the burst lands
    for (let n = 1; n <= SAY_KEPT_MAX; n++) reply(n, n % 2 ? 'r' : 'c'); // mention and mic replies, at the bound
    reply(SAY_KEPT_MAX + 1, 'r'); // one more: the flood guard sheds the oldest waiting reply
    expect(channel.sayQueueDepth).toBe(SAY_KEPT_MAX);

    // The desk plays each line as it is handed one: its one phrase heard, then done. The answer on the lane when
    // the burst landed reports its phrase only now, after every newer line's speaker was remembered.
    const playing = () => messages.filter(m => m.cmd === 'say' && m.audioOwner === true);
    for (let i = 0; i < SAY_KEPT_MAX + 5; i++) {
      const line = playing()[i];
      if (!line) break;
      hub.onTelemetry(JSON.stringify({ v: 1, evt: 'sayPhrase', id: line.sayId, index: 0, text: line.text, startedAt: 1000 + i }), desk);
      hub.onTelemetry(JSON.stringify({ v: 1, evt: 'sayDone', id: line.sayId }), desk);
    }
    const played = playing().map(m => m.sayId as string);
    expect(played).toHaveLength(1 + SAY_KEPT_MAX); // the answer on the lane plus every kept reply
    expect(played).not.toContain('r-1'); // the one shed, oldest waiting
    expect(spoken.map(e => e.replyId)).toEqual(played);
    for (const e of spoken) expect(e.personaId).toBe('tovar');
    channel.dispose();
  });
});
