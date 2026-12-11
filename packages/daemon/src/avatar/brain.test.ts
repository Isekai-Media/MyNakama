import { describe, expect, it, beforeEach, vi } from 'vitest';
import { AvatarBrain } from './brain.js';
import { EventBus } from '../core/eventBus.js';
import { defaultAvatarConfig, type AvatarConfig } from './types.js';
import type { PersonaConfig } from '../personas/types.js';
import type { AvatarCommand } from './types.js';
import { Entitlement } from '../entitlement/entitlement.js';
import { LatencyTracker } from './latencyTracker.js';
import { PersonaModule } from '../personas/module.js';
import { AlertRing } from '../stream/alerts/ring.js';
import { parseAlertEvent } from '../stream/streamerBot/alertParser.js';
import type { SbEventMessage } from '../stream/streamerBot/types.js';

function fakeHub(connected = true) {
  const sent: AvatarCommand[] = [];
  return {
    sent,
    get connected() {
      return connected;
    },
    send: (c: AvatarCommand) => sent.push(c),
  };
}

function persona(avatar: Partial<AvatarConfig> = {}): PersonaConfig {
  return {
    id: 'tovar',
    // TTS on by default in tests so the alert-speak assertions exercise the say path.
    avatar: {
      ...defaultAvatarConfig(),
      enabled: true,
      tts: { enabled: true, alerts: true, commands: true, thoughts: false, mentions: false },
      ...avatar,
    },
  } as unknown as PersonaConfig;
}

function fakeManager(personas: PersonaConfig[]) {
  return { list: () => personas.map((p) => ({ persona: p })) } as never;
}

function alert(kind: string, extra: Record<string, unknown> = {}) {
  return { type: 'alert' as const, kind, platform: 'twitch' as const, user: 'Alice', ts: Date.now(), ...extra };
}

describe('AvatarBrain', () => {
  it('silences a non-active persona that spoke a draft when it exits', () => {
    const bus = new EventBus(), hub = fakeHub(true);
    const other = { ...persona(), id: 'second' };
    new AvatarBrain({ bus, hub: hub as never, manager: fakeManager([persona(), other]) });
    bus.publish({ type: 'reply.working', personaId: other.id, chatId: 'c', trigger: 'command', ts: 0 });
    bus.publish({ type: 'reply.draft', personaId: other.id, chatId: 'c', text: 'Speaking now', ts: 1 });
    expect(hub.sent.at(-1)).toMatchObject({ cmd: 'say' });
    bus.publish({ type: 'persona.state', personaId: other.id, state: 'stopped' });
    expect(hub.sent.at(-1)).toMatchObject({ cmd: 'silence' });
  });
  it('silences on the real module stop request before a hung kill returns', () => {
    const bus = new EventBus(), hub = fakeHub(true), cfg = persona();
    const mod = new PersonaModule({ persona: cfg, bus, cwd: '.', sessionsDir: '.' });
    const state = mod as unknown as { _state: string; handle: unknown };
    state._state = 'running';
    state.handle = { pid: 1, kill: vi.fn(() => {
      expect(hub.sent.at(-1)).toMatchObject({ cmd: 'silence' });
      expect(mod.state).toBe('running');
    }) };
    new AvatarBrain({ bus, hub: hub as never, manager: { list: () => [mod] } as never });
    bus.publish(alert('follow'));
    mod.stop();
    const says = hub.sent.filter(c => c.cmd === 'say').length;
    bus.publish(alert('raid'));
    expect(hub.sent.filter(c => c.cmd === 'say')).toHaveLength(says);
  });
  it('limits follow speech even when the reaction cooldown is disabled', () => {
    vi.useFakeTimers();
    try {
      const bus = new EventBus(), hub = fakeHub(true);
      new AvatarBrain({bus,hub:hub as never,manager:fakeManager([persona({reactions:{follow:{intent:'follow',cooldownMs:0}}})])});
      bus.publish(alert('follow'));
      vi.advanceTimersByTime(2000);
      bus.publish(alert('follow'));
      expect(hub.sent.filter(c=>c.cmd==='say')).toHaveLength(1);
      vi.advanceTimersByTime(13000);
      bus.publish(alert('follow'));
      expect(hub.sent.filter(c=>c.cmd==='say')).toHaveLength(2);
    } finally { vi.useRealTimers(); }
  });

  it('Stop silences the renderer and blocks subsequent follow speech', () => {
    const bus = new EventBus(), hub = fakeHub(true);
    const p = persona(), mod = {persona:p,state:'running'};
    new AvatarBrain({bus,hub:hub as never,manager:{list:()=>[mod]} as never});
    bus.publish(alert('follow'));
    mod.state='stopped';
    bus.publish({type:'persona.state',personaId:p.id,state:'stopped'});
    expect(hub.sent.at(-1)).toMatchObject({cmd:'silence'});
    bus.publish(alert('raid'));
    expect(hub.sent.filter(c=>c.cmd==='say')).toHaveLength(1);
  });
  let bus: EventBus;
  beforeEach(() => {
    bus = new EventBus();
  });

  it('maps a follow alert to a follow intent on the connected renderer', () => {
    const hub = fakeHub(true);
    new AvatarBrain({ bus, hub: hub as never, manager: fakeManager([persona()]) });
    bus.publish(alert('follow'));
    const intents = hub.sent.filter((c) => c.cmd === 'intent');
    expect(intents).toHaveLength(1);
    expect(intents[0]).toMatchObject({ cmd: 'intent', kind: 'follow', user: 'Alice' });
  });

  it('speaks the templated alert line after the intent', () => {
    const hub = fakeHub(true);
    new AvatarBrain({ bus, hub: hub as never, manager: fakeManager([persona()]) });
    bus.publish(alert('follow'));
    const says = hub.sent.filter((c) => c.cmd === 'say');
    expect(says).toHaveLength(1);
    expect(says[0]).toMatchObject({ cmd: 'say', text: 'Thanks for the follow, Alice!' });
  });

  it('uses a per-persona alertVoice override and fills {count}', () => {
    const hub = fakeHub(true);
    const p = persona({ alertVoice: { raid: '{count} raiders incoming, led by {user}!' } });
    new AvatarBrain({ bus, hub: hub as never, manager: fakeManager([p]) });
    bus.publish(alert('raid', { params: { viewers: 42 } }));
    const say = hub.sent.find((c) => c.cmd === 'say') as { text: string } | undefined;
    expect(say?.text).toBe('42 raiders incoming, led by Alice!');
  });

  it('scales reaction intensity with the alert (calm follow → hyped raid)', () => {
    const hub = fakeHub(true);
    new AvatarBrain({ bus, hub: hub as never, manager: fakeManager([persona()]) });
    bus.publish(alert('follow'));
    bus.publish(alert('raid', { params: { viewers: 80 } }));
    const intents = hub.sent.filter((c) => c.cmd === 'intent') as Array<{ kind: string; intensity?: number }>;
    expect(intents.find((i) => i.kind === 'follow')?.intensity).toBe(1);
    expect(intents.find((i) => i.kind === 'raid')?.intensity).toBe(5);
  });

  it('stays silent when voice is disabled', () => {
    const hub = fakeHub(true);
    const p = persona({ voice: { enabled: false, provider: 'web-speech' } });
    new AvatarBrain({ bus, hub: hub as never, manager: fakeManager([p]) });
    bus.publish(alert('follow'));
    expect(hub.sent.filter((c) => c.cmd === 'say')).toHaveLength(0);
    expect(hub.sent.filter((c) => c.cmd === 'intent')).toHaveLength(1); // still reacts
  });

  it('does nothing when no renderer is connected', () => {
    const hub = fakeHub(false);
    new AvatarBrain({ bus, hub: hub as never, manager: fakeManager([persona()]) });
    bus.publish(alert('follow'));
    expect(hub.sent).toHaveLength(0);
  });

  it('enforces a per-kind cooldown', () => {
    const hub = fakeHub(true);
    new AvatarBrain({ bus, hub: hub as never, manager: fakeManager([persona()]) });
    bus.publish(alert('follow'));
    bus.publish(alert('follow')); // immediate repeat → cooled down
    expect(hub.sent.filter((c) => c.cmd === 'intent')).toHaveLength(1);
  });

  it('maps sub/resub/giftsub all to the sub intent', () => {
    const hub = fakeHub(true);
    new AvatarBrain({ bus, hub: hub as never, manager: fakeManager([persona()]) });
    bus.publish(alert('sub'));
    bus.publish(alert('raid')); // different kind → own cooldown bucket
    expect(hub.sent.filter((c) => c.cmd === 'intent').map((c) => (c as { kind: string }).kind)).toEqual(['sub', 'raid']);
  });

  it('honours a per-persona reaction override', () => {
    const hub = fakeHub(true);
    const p = persona({ reactions: { follow: { intent: 'wave', cooldownMs: 0 } } });
    new AvatarBrain({ bus, hub: hub as never, manager: fakeManager([p]) });
    bus.publish(alert('follow'));
    expect(hub.sent[0]).toMatchObject({ kind: 'wave' });
  });

  it('skips a reaction disabled for the persona', () => {
    const hub = fakeHub(true);
    const p = persona({ reactions: { follow: { intent: 'follow', enabled: false } } });
    new AvatarBrain({ bus, hub: hub as never, manager: fakeManager([p]) });
    bus.publish(alert('follow'));
    expect(hub.sent).toHaveLength(0);
  });

  it('ignores an alert kind with no mapping', () => {
    const hub = fakeHub(true);
    new AvatarBrain({ bus, hub: hub as never, manager: fakeManager([persona()]) });
    bus.publish(alert('mystery_kind'));
    expect(hub.sent).toHaveLength(0);
  });

  it('gates a pro cloud voice down to web-speech for a free install', () => {
    const hub = fakeHub(true);
    const p = persona({ voice: { enabled: true, provider: 'cloud', tier: 'pro' } });
    const free = new Entitlement({ tier: 'free' });
    new AvatarBrain({ bus, hub: hub as never, manager: fakeManager([p]), entitlement: () => free });
    bus.publish(alert('follow'));
    const say = hub.sent.find((c) => c.cmd === 'say') as { provider: string } | undefined;
    expect(say?.provider).toBe('web-speech'); // downgraded (not entitled)
  });

  it('honors a pro cloud voice for an entitled (pro) install', () => {
    const hub = fakeHub(true);
    const p = persona({ voice: { enabled: true, provider: 'cloud', tier: 'pro' } });
    const pro = new Entitlement({ tier: 'pro' });
    new AvatarBrain({ bus, hub: hub as never, manager: fakeManager([p]), entitlement: () => pro });
    bus.publish(alert('follow'));
    const say = hub.sent.find((c) => c.cmd === 'say') as { provider: string } | undefined;
    expect(say?.provider).toBe('cloud'); // entitled → honored
  });

  it('keeps the lite provider untouched (no entitlement dep) — free/default path', () => {
    const hub = fakeHub(true);
    const p = persona({ voice: { enabled: true, provider: 'web-speech', tier: 'lite' } });
    new AvatarBrain({ bus, hub: hub as never, manager: fakeManager([p]) }); // no entitlement
    bus.publish(alert('follow'));
    const say = hub.sent.find((c) => c.cmd === 'say') as { provider: string } | undefined;
    expect(say?.provider).toBe('web-speech');
  });

  it('a CONVERSATION reply honors the auditioned-voice override UN-GATED (Pocket/Chatterbox picker → live)', () => {
    const hub = fakeHub(true);
    const free = new Entitlement({ tier: 'free' });
    const brain = new AvatarBrain({ bus, hub: hub as never, manager: fakeManager([persona()]), entitlement: () => free });
    brain.sayConversationReply('sure, that boss is rough', { provider: 'cloud', voiceId: 'anime_sakura', fx: 'radio' });
    const say = hub.sent.find((c) => c.cmd === 'say') as { provider: string; voice?: string; fx?: string; caption?: string } | undefined;
    expect(say?.provider).toBe('cloud'); // NOT downgraded despite the free tier (audition preview)
    expect(say?.voice).toBe('anime_sakura');
    expect(say?.fx).toBe('radio');
    expect(say?.caption).toBe('sure, that boss is rough'); // caption revealed with the audio
  });

  it('a CONVERSATION reply with NO override uses the persona saved voice, gated', () => {
    const hub = fakeHub(true);
    const p = persona({ voice: { enabled: true, provider: 'cloud', tier: 'pro' } });
    const free = new Entitlement({ tier: 'free' });
    const brain = new AvatarBrain({ bus, hub: hub as never, manager: fakeManager([p]), entitlement: () => free });
    brain.sayConversationReply('hello there');
    const say = hub.sent.find((c) => c.cmd === 'say') as { provider: string } | undefined;
    expect(say?.provider).toBe('web-speech'); // saved pro voice downgraded for a free install
  });

  it('a Studio preview voice override speaks the alert in that voice, UN-GATED (by voiceId)', () => {
    const hub = fakeHub(true);
    const free = new Entitlement({ tier: 'free' });
    // persona saved a plain web-speech voice; the override is a pro cloud voice the user is auditioning.
    new AvatarBrain({ bus, hub: hub as never, manager: fakeManager([persona()]), entitlement: () => free });
    bus.publish(alert('follow', { voice: { provider: 'cloud', voiceId: 'anime_sakura' } }));
    const say = hub.sent.find((c) => c.cmd === 'say') as { provider: string; voice?: string } | undefined;
    expect(say?.provider).toBe('cloud'); // NOT downgraded to web-speech despite the free tier
    expect(say?.voice).toBe('anime_sakura'); // carries the voice id (not the legacy name)
  });

  it('does NOT speak an alert when TTS is disabled (opt-in gate)', () => {
    const hub = fakeHub(true);
    const p = persona({ tts: { enabled: false, alerts: true, commands: true, thoughts: false, mentions: false } });
    new AvatarBrain({ bus, hub: hub as never, manager: fakeManager([p]) });
    bus.publish(alert('follow'));
    expect(hub.sent.some((c) => c.cmd === 'say')).toBe(false); // intent still fires, but no voice
    expect(hub.sent.some((c) => c.cmd === 'intent')).toBe(true);
  });

  it('speaks a COMMAND reply when tts.commands is on, but stays silent on a MENTION', () => {
    const hub = fakeHub(true);
    new AvatarBrain({ bus, hub: hub as never, manager: fakeManager([persona()]) }); // tts on, mentions off
    // command reply → spoken
    bus.publish({ type: 'reply.working', personaId: 'tovar', chatId: 'c1', trigger: 'command', ts: Date.now() } as never);
    bus.publish({ type: 'reply.draft', personaId: 'tovar', chatId: 'c1', text: 'Here is the answer.', ts: Date.now() } as never);
    expect(hub.sent.some((c) => c.cmd === 'say' && (c as { text: string }).text === 'Here is the answer.')).toBe(true);
    // mention reply → NOT spoken (default mentions:false)
    bus.publish({ type: 'reply.working', personaId: 'tovar', chatId: 'c2', trigger: 'mention', ts: Date.now() } as never);
    bus.publish({ type: 'reply.draft', personaId: 'tovar', chatId: 'c2', text: 'A chatty mention reply.', ts: Date.now() } as never);
    expect(hub.sent.some((c) => c.cmd === 'say' && (c as { text: string }).text === 'A chatty mention reply.')).toBe(false);
  });

  it('forwards a chat MENTION as a silent `mention` intent (the companion cut-in), never for a command', () => {
    const hub = fakeHub(true);
    new AvatarBrain({ bus, hub: hub as never, manager: fakeManager([persona()]) });
    bus.publish({ type: 'reply.working', personaId: 'tovar', chatId: 'c1', trigger: 'command', ts: Date.now() } as never);
    expect(hub.sent.filter((c) => c.cmd === 'intent')).toHaveLength(0);
    bus.publish({ type: 'reply.working', personaId: 'tovar', chatId: 'c2', trigger: 'mention', ts: Date.now() } as never);
    const intents = hub.sent.filter((c) => c.cmd === 'intent');
    expect(intents).toHaveLength(1);
    expect(intents[0]).toMatchObject({ cmd: 'intent', kind: 'mention', speak: false });
  });

  it('sanitizes a spoken CLI reply — the "[Name] " tag + markdown/emoji never reach TTS', () => {
    const hub = fakeHub(true);
    new AvatarBrain({ bus, hub: hub as never, manager: fakeManager([persona()]) }); // tts.commands on
    bus.publish({ type: 'reply.working', personaId: 'tovar', chatId: 'c9', trigger: 'command', ts: Date.now() } as never);
    bus.publish({ type: 'reply.draft', personaId: 'tovar', chatId: 'c9', text: '[Tovar] *laughs* welcome in 😂', ts: Date.now() } as never);
    const say = hub.sent.find((c) => c.cmd === 'say') as { text: string; caption?: string } | undefined;
    expect(say?.text).toBe('laughs welcome in'); // no name tag, no asterisks, no emoji
  });

  it('records the event_to_reaction latency leg when a tracker is provided', () => {
    const hub = fakeHub(true);
    const latency = new LatencyTracker();
    new AvatarBrain({ bus, hub: hub as never, manager: fakeManager([persona()]), latency });
    bus.publish(alert('follow')); // alert() stamps ts = Date.now()
    expect(latency.stats('event_to_reaction')?.count).toBe(1);
  });

  it('does NOT flash the atmosphere by default', () => {
    const hub = fakeHub(true);
    new AvatarBrain({ bus, hub: hub as never, manager: fakeManager([persona()]) });
    bus.publish(alert('sub'));
    expect(hub.sent.filter((c) => c.cmd === 'atmosphere')).toHaveLength(0);
    expect(hub.sent.filter((c) => c.cmd === 'intent')).toHaveLength(1);
  });

  it('flashes the atmosphere on a big alert when enabled', () => {
    const hub = fakeHub(true);
    new AvatarBrain({
      bus,
      hub: hub as never,
      manager: fakeManager([persona()]),
      flashAtmosphere: true,
    });
    bus.publish(alert('raid'));
    const flashes = hub.sent.filter((c) => c.cmd === 'atmosphere');
    expect(flashes).toHaveLength(1);
    expect(flashes[0]).toMatchObject({ cmd: 'atmosphere', flashMs: 1400 });
    // a frequent follow stays calm (no flash) even when enabled
    bus.publish(alert('follow'));
    expect(hub.sent.filter((c) => c.cmd === 'atmosphere')).toHaveLength(1);
  });

  it('S1: a test alert with speak false plays the body and speaks no line', () => {
    const hub = fakeHub(true);
    new AvatarBrain({ bus, hub: hub as never, manager: fakeManager([persona()]) });
    bus.publish(alert('follow', { test: true, speak: false }));
    expect(hub.sent.filter((c) => c.cmd === 'intent')).toEqual([expect.objectContaining({ kind: 'follow', speak: false })]);
    expect(hub.sent.filter((c) => c.cmd === 'say')).toHaveLength(0);
  });

  it('S1: speak true or absent is unchanged: the line is spoken', () => {
    const hub = fakeHub(true);
    new AvatarBrain({ bus, hub: hub as never, manager: fakeManager([persona()]) });
    bus.publish(alert('raid', { speak: true }));
    bus.publish(alert('cheer'));
    expect(hub.sent.filter((c) => c.cmd === 'say')).toHaveLength(2);
  });

  it("S1: a silent test alert does not spend the follow line's cooldown", () => {
    const hub = fakeHub(true);
    new AvatarBrain({ bus, hub: hub as never, manager: fakeManager([persona({ reactions: { follow: { enabled: true, cooldownMs: 0 } } as never })]) });
    bus.publish(alert('follow', { speak: false }));
    bus.publish(alert('follow'));
    expect(hub.sent.filter((c) => c.cmd === 'say')).toHaveLength(1);
  });

  it("a test mention alert is the companion's silent mention cut-in", () => {
    const hub = fakeHub(true);
    new AvatarBrain({ bus, hub: hub as never, manager: fakeManager([persona()]) });
    bus.publish(alert('mention', { test: true }));
    expect(hub.sent.filter((c) => c.cmd === 'intent')).toEqual([expect.objectContaining({ kind: 'mention', speak: false })]);
    expect(hub.sent.filter((c) => c.cmd === 'say' || c.cmd === 'atmosphere')).toHaveLength(0);
  });
});

describe('a Kick gift is never thanked for bits', () => {
  function rig() {
    const bus = new EventBus();
    const hub = fakeHub(true);
    new AvatarBrain({ bus, hub: hub as never, manager: fakeManager([persona()]) });
    const intents = () => hub.sent.filter((c) => c.cmd === 'intent') as Array<{ kind: string; intensity?: number }>;
    const lines = () => (hub.sent.filter((c) => c.cmd === 'say') as Array<{ text: string; caption?: string }>);
    return { bus, intents, lines };
  }

  function kicksFrame(data: Record<string, unknown>): SbEventMessage {
    return { event: { source: 'Kick', type: 'KicksGifted' }, data: { user: { name: 'PlaceholderViewer' }, ...data } };
  }

  it('a real KicksGifted frame speaks the Kicks line, with no bits in it', () => {
    const { bus, lines } = rig();
    bus.publish(parseAlertEvent(kicksFrame({ amount: 100 }))!);
    expect(lines()).toHaveLength(1);
    expect(lines()[0]?.text).toBe('Thanks for the Kicks, PlaceholderViewer!');
    expect(lines()[0]?.text.toLowerCase()).not.toContain('bits');
    expect(lines()[0]?.caption?.toLowerCase()).not.toContain('bits');
  });

  it.each([1, 300, 1000, 1_000_000])('an amount of %i does not scale the reaction', (amount) => {
    const { bus, intents } = rig();
    const { bus: plainBus, intents: plain } = rig();
    bus.publish(parseAlertEvent(kicksFrame({ amount }))!);
    plainBus.publish(parseAlertEvent(kicksFrame({}))!);
    expect(intents()[0]?.intensity).toBe(plain()[0]?.intensity);
  });

  it('cheer on Twitch is unchanged: the bits line, sized by its amount', () => {
    const { bus, intents, lines } = rig();
    bus.publish(parseAlertEvent({ event: { source: 'Twitch', type: 'Cheer' }, data: { user: { name: 'PlaceholderViewer' }, bits: 1000 } })!);
    expect(lines()[0]?.text).toBe('Thanks for the bits, PlaceholderViewer!');
    expect(intents()[0]).toMatchObject({ kind: 'cheer', intensity: 5 });
  });

  it('a small cheer on Twitch is still sized smaller', () => {
    const { bus, intents } = rig();
    bus.publish(parseAlertEvent({ event: { source: 'Twitch', type: 'Cheer' }, data: { user: { name: 'PlaceholderViewer' }, bits: 10 } })!);
    expect(intents()[0]?.intensity).toBe(2);
  });

  it('plays the reaction a follow gets: intent kind follow at intensity 1, with its own line', () => {
    const { bus, intents, lines } = rig();
    bus.publish(parseAlertEvent(kicksFrame({ amount: 100_000 }))!);
    expect(intents()[0]).toMatchObject({ kind: 'follow', intensity: 1 });
    expect(lines()[0]?.text).toBe('Thanks for the Kicks, PlaceholderViewer!');
  });

  it('the bus event and the alert ring keep kicks, so the Streamer panel can tell it from a follow', () => {
    const { bus } = rig();
    const ring = new AlertRing(bus);
    bus.publish(parseAlertEvent(kicksFrame({}))!);
    expect(ring.recent().map((a) => a.kind)).toEqual(['kicks']);
  });

  it("a persona's own intent for kicks still wins over the alias", () => {
    const bus = new EventBus();
    const hub = fakeHub(true);
    const reactions = { kicks: { enabled: true, intent: 'raid', cooldownMs: 0 } };
    new AvatarBrain({ bus, hub: hub as never, manager: fakeManager([persona({ reactions } as never)]) });
    bus.publish(parseAlertEvent(kicksFrame({}))!);
    expect(hub.sent.find((c) => c.cmd === 'intent')).toMatchObject({ kind: 'raid' });
  });

  it('a Kick gift neither spends nor waits on the line cooldown a real follow has', () => {
    const spent = rig();
    spent.bus.publish(parseAlertEvent(kicksFrame({}))!);
    spent.bus.publish(alert('follow'));
    expect(spent.lines()).toHaveLength(2);

    const waiting = rig();
    waiting.bus.publish(alert('follow'));
    waiting.bus.publish(parseAlertEvent(kicksFrame({}))!);
    expect(waiting.lines()).toHaveLength(2);
  });

  it.each([
    ['follow', 1],
    ['sub', 3],
    ['resub', 3],
    ['giftsub', 3],
    ['raid', 3],
    ['cheer', 2],
    ['member', 3],
    ['superchat', 2],
    ['host', 3],
  ])('%s keeps its own kind and its intensity', (kind, intensity) => {
    const { bus, intents } = rig();
    bus.publish(alert(kind));
    expect(intents()[0]).toMatchObject({ kind, intensity });
  });
});

/**
 * ONE VOICE: with no persona On, the companion still speaks in the default persona's selected
 * voice (read from the persona store through `defaultPersona`), never the engine's stock voice. The stock voice is
 * heard only when no persona has a voice set: the say then names no voice and the page speaks its stock one.
 */
describe('one voice: the default persona speaks while no persona is On', () => {
  const settle = () => new Promise<void>((resolve) => setImmediate(resolve));
  const voiced = (id: string, voiceId?: string) => ({ ...persona(voiceId ? { voice: { enabled: true, provider: 'local', voiceId } } : {}), id });
  const saidVoice = (hub: ReturnType<typeof fakeHub>) => (hub.sent.filter((c) => c.cmd === 'say').at(-1) as { voice?: string } | undefined)?.voice;

  it('persona off, a default persona with voice X: the spoken line is in X', async () => {
    const bus = new EventBus(), hub = fakeHub(true);
    const brain = new AvatarBrain({ bus, hub: hub as never, manager: fakeManager([]), defaultPersona: async () => voiced('tovar', 'voice-x') });
    await settle();
    brain.sayConversationReply("I'm not switched on right now.");
    expect(saidVoice(hub)).toBe('voice-x');
  });

  it('persona off and no persona has a voice set: the say names none, so the stock voice speaks', async () => {
    const bus = new EventBus(), hub = fakeHub(true);
    const brain = new AvatarBrain({ bus, hub: hub as never, manager: fakeManager([]), defaultPersona: async () => voiced('tovar') });
    await settle();
    brain.sayConversationReply('hello');
    expect(hub.sent.some((c) => c.cmd === 'say')).toBe(true);
    expect(saidVoice(hub)).toBeUndefined();
  });

  it('persona off with no persona at all: the say names no voice', async () => {
    const bus = new EventBus(), hub = fakeHub(true);
    const brain = new AvatarBrain({ bus, hub: hub as never, manager: fakeManager([]), defaultPersona: async () => undefined });
    await settle();
    brain.sayConversationReply('hello');
    expect(saidVoice(hub)).toBeUndefined();
  });

  it('a persona retained Off speaks in the default persona voice, not its own module copy', async () => {
    const bus = new EventBus(), hub = fakeHub(true);
    const stale = voiced('tovar', 'old-voice');
    const manager = { list: () => [{ persona: stale, state: 'stopped' }] } as never;
    const brain = new AvatarBrain({ bus, hub: hub as never, manager, defaultPersona: async () => voiced('tovar', 'voice-x') });
    await settle();
    brain.sayConversationReply('hello');
    expect(saidVoice(hub)).toBe('voice-x');
  });

  it('a persona that is On speaks in its own voice, whatever the default', async () => {
    const bus = new EventBus(), hub = fakeHub(true);
    const manager = { list: () => [{ persona: voiced('second', 'own-voice'), state: 'running' }] } as never;
    const brain = new AvatarBrain({ bus, hub: hub as never, manager, defaultPersona: async () => voiced('tovar', 'voice-x') });
    await settle();
    brain.sayConversationReply('hello');
    expect(saidVoice(hub)).toBe('own-voice');
  });

  it('a voice saved on the default persona is spoken from the next line (persona.config re-reads it)', async () => {
    const bus = new EventBus(), hub = fakeHub(true);
    let current = voiced('tovar', 'voice-x');
    const brain = new AvatarBrain({ bus, hub: hub as never, manager: fakeManager([]), defaultPersona: async () => current });
    await settle();
    current = voiced('tovar', 'voice-y');
    bus.publish({ type: 'persona.config', personaId: 'tovar', reason: 'updated' });
    await settle();
    brain.sayConversationReply('hello');
    expect(saidVoice(hub)).toBe('voice-y');
  });

  it('a new default persona (a Settings choice, no bus event) is spoken from the line after the one that read it', async () => {
    const bus = new EventBus(), hub = fakeHub(true);
    let current = voiced('tovar', 'voice-x');
    const brain = new AvatarBrain({ bus, hub: hub as never, manager: fakeManager([]), defaultPersona: async () => current });
    await settle();
    current = voiced('brindle', 'voice-z');
    brain.sayConversationReply('one');
    expect(saidVoice(hub)).toBe('voice-x');
    await settle();
    brain.sayConversationReply('two');
    expect(saidVoice(hub)).toBe('voice-z');
  });

  it('a failed store read keeps the voice it had', async () => {
    const bus = new EventBus(), hub = fakeHub(true);
    let fail = false;
    const brain = new AvatarBrain({ bus, hub: hub as never, manager: fakeManager([]), defaultPersona: async () => { if (fail) throw new Error('unreadable'); return voiced('tovar', 'voice-x'); } });
    await settle();
    fail = true;
    bus.publish({ type: 'persona.config', personaId: 'tovar', reason: 'updated' });
    await settle();
    brain.sayConversationReply('hello');
    expect(saidVoice(hub)).toBe('voice-x');
  });

  it('the chat helper line and a retained persona alert line take the default voice too', async () => {
    const bus = new EventBus(), hub = fakeHub(true);
    const manager = { list: () => [{ persona: voiced('tovar', 'old-voice'), state: undefined }] } as never;
    const brain = new AvatarBrain({ bus, hub: hub as never, manager, defaultPersona: async () => voiced('tovar', 'voice-x') });
    await settle();
    brain.sayChatLine('nice one');
    expect(saidVoice(hub)).toBe('voice-x');
    bus.publish(alert('follow'));
    expect(saidVoice(hub)).toBe('voice-x');
  });
});

/** The wiring's own composition (`index.ts`, the `defaultPersona` entry): the real store on disk, `defaultPersonaId`,
 *  then the brain. The same three calls as that entry, so the persona the streamer chose is the voice heard. */
describe('one voice: the default persona read from the real store', () => {
  async function rig(files: Record<string, Partial<PersonaConfig>>, stored: string | null) {
    const { mkdtemp, mkdir, writeFile } = await import('node:fs/promises');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const { PersonaStore } = await import('../personas/store.js');
    const { defaultPersonaId } = await import('../personas/activePersona.js');
    const personasDir = await mkdtemp(join(tmpdir(), 'nakama-voice-default-'));
    for (const [id, config] of Object.entries(files)) {
      await mkdir(join(personasDir, id), { recursive: true });
      await writeFile(join(personasDir, id, 'config.json'), JSON.stringify({ ...persona(config.avatar ?? {}), name: id, ...config, id }));
    }
    const personaStore = new PersonaStore({ personasDir, defaults: () => ({}) as never });
    const bus = new EventBus(), hub = fakeHub(true);
    const reads: Promise<PersonaConfig | undefined>[] = [];
    const brain = new AvatarBrain({ bus, hub: hub as never, manager: fakeManager([]), defaultPersona: () => {
      const read = (async () => {
        const personas = await personaStore.list();
        const id = await defaultPersonaId({ stored, personas, personasDir, active: null });
        return personas.find((p) => p.id === id);
      })();
      reads.push(read);
      return read;
    } });
    await reads[0]; // the brain's boot read of the store has landed
    await new Promise<void>((resolve) => setImmediate(resolve));
    return { brain, hub, cleanup: () => import('node:fs/promises').then(({ rm }) => rm(personasDir, { recursive: true, force: true })) };
  }
  const said = (hub: ReturnType<typeof fakeHub>) => (hub.sent.filter((c) => c.cmd === 'say').at(-1) as { voice?: string } | undefined)?.voice;

  it('persona off: the stored default persona voice is the one spoken, not another persona and not stock', async () => {
    const { brain, hub, cleanup } = await rig({
      tovar: { avatar: { ...defaultAvatarConfig(), voice: { enabled: true, provider: 'local', voiceId: 'voice-x' } } },
      brindle: { avatar: { ...defaultAvatarConfig(), voice: { enabled: true, provider: 'local', voiceId: 'voice-y' } } },
    }, 'brindle');
    try {
      brain.sayConversationReply("I'm not switched on right now.");
      expect(said(hub)).toBe('voice-y');
    } finally { await cleanup(); }
  });

  it('persona off and no persona has a voice set: the say names none, so the stock voice speaks', async () => {
    const { brain, hub, cleanup } = await rig({ tovar: {} }, null);
    try {
      brain.sayConversationReply('hello');
      expect(hub.sent.some((c) => c.cmd === 'say')).toBe(true);
      expect(said(hub)).toBeUndefined();
    } finally { await cleanup(); }
  });
});
