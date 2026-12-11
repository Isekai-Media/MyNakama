/**
 * The wake's body cue, the brain's half (§F item 7). Answer 8: a body cue on wake,
 * yes; sleep after inactivity, hold off.
 *
 * A woken ask beginning (`wake.turn`, published by the converse route as the turn starts) plays the mention's silent
 * cut-in under its own `wake` kind: one `intent` (`speak: false`) per `wakeId`, with its own cooldown. Nothing else a
 * mic sentence does plays it: not a heard row, not the woken ask's own `mic.sentence` when the reply lands, not a
 * follow-up or a plain ask. It never sleeps the dragon.
 *
 * RED FIRST: on 9e7bdbeb the brain sends nothing for a wake.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AvatarBrain, WAKE_CUE } from './brain.js';
import { EventBus } from '../core/eventBus.js';
import { defaultAvatarConfig, type AvatarCommand, type AvatarConfig } from './types.js';
import type { PersonaConfig } from '../personas/types.js';
import type { MicSentenceEvent } from '../core/events.js';

function setup(o: { connected?: boolean; avatar?: Partial<AvatarConfig> } = {}) {
  const bus = new EventBus();
  const sent: AvatarCommand[] = [];
  const hub = { get connected() { return o.connected ?? true; }, send: (c: AvatarCommand) => sent.push(c) };
  const persona = { id: 'yuna', avatar: { ...defaultAvatarConfig(), enabled: true, ...o.avatar } } as unknown as PersonaConfig;
  new AvatarBrain({ bus, hub: hub as never, manager: { list: () => [{ persona }] } as never });
  const intents = () => sent.filter((c): c is Extract<AvatarCommand, { cmd: 'intent' }> => c.cmd === 'intent');
  const wake = (wakeId: string, personaId = 'yuna') => bus.publish({ type: 'wake.turn', wakeId, personaId, at: Date.now() });
  const sentence = (over: Partial<MicSentenceEvent>) =>
    bus.publish({ type: 'mic.sentence', id: 'm1', personaId: 'yuna', text: 'what do you think', heardAt: 1, at: 2, fate: 'answered', ...over } as MicSentenceEvent);
  return { bus, sent, intents, wake, sentence };
}

afterEach(() => { vi.useRealTimers(); });

describe('the wake body cue', () => {
  it('RED: a woken ask beginning plays the silent cut-in under its own wake kind', () => {
    const s = setup();
    s.wake('wake-0001');
    expect(s.intents()).toHaveLength(1);
    expect(s.intents()[0]).toMatchObject({ v: 1, cmd: 'intent', kind: 'wake', speak: false });
  });

  it('RED: one cue per wakeId: a repeated event plays it once, even past its cooldown', () => {
    vi.useFakeTimers();
    const s = setup();
    s.wake('wake-0001');
    s.wake('wake-0001');
    vi.advanceTimersByTime(WAKE_CUE.cooldownMs * 10);
    s.wake('wake-0001');
    expect(s.intents()).toHaveLength(1);
  });

  it('a new wake past the cooldown plays again; one inside it does not', () => {
    vi.useFakeTimers();
    const s = setup();
    s.wake('wake-0001');
    s.wake('wake-0002'); // inside the cooldown
    expect(s.intents()).toHaveLength(1);
    vi.advanceTimersByTime(WAKE_CUE.cooldownMs + 1);
    s.wake('wake-0003');
    expect(s.intents()).toHaveLength(2);
  });

  it('its cooldown is its own: a mention just before never blocks it', () => {
    const s = setup();
    s.bus.publish({ type: 'reply.working', personaId: 'yuna', chatId: 'c1', trigger: 'mention', ts: 0 });
    s.wake('wake-0001');
    expect(s.intents().map((c) => c.kind)).toEqual(['mention', 'wake']);
  });

  it('RED: no cue for a heard row, a plain ask, a follow-up, or the woken ask\'s own sentence when the reply lands', () => {
    const s = setup();
    s.sentence({ fate: 'heard', reason: 'asleep' });
    s.sentence({ fate: 'answered' }); // a plain ask, or a follow-up in the asked window: no wakeId
    s.sentence({ fate: 'answered', wakeId: 'wake-0001' }); // the reply landed: the cue already played at the start
    s.sentence({ fate: 'held', wakeId: 'wake-0002' });
    s.sentence({ fate: 'dropped', wakeId: 'wake-0003' });
    expect(s.intents()).toHaveLength(0);
  });

  it('never sleeps the dragon, and never anything but the one intent', () => {
    const s = setup();
    s.wake('wake-0001');
    expect(s.sent).toHaveLength(1);
    expect(JSON.stringify(s.sent)).not.toMatch(/sleep/);
  });

  it('nothing when no renderer is watching, and the wake is not spent on it', () => {
    const s = setup({ connected: false });
    s.wake('wake-0001');
    expect(s.sent).toHaveLength(0);
  });

  it('nothing for a stopped persona', () => {
    const s = setup();
    s.bus.publish({ type: 'persona.state', personaId: 'yuna', state: 'stopped' });
    s.wake('wake-0001');
    expect(s.intents()).toHaveLength(0);
  });

  it('a persona never renames the cue: its kind stays wake, whatever `reactions.wake.intent` reads', () => {
    const s = setup({ avatar: { reactions: { wake: { intent: 'sleep' } } } as never });
    s.wake('wake-0001');
    expect(s.intents().map((c) => c.kind)).toEqual(['wake']);
  });

  it('a persona that switches the wake reaction off gets none', () => {
    const s = setup({ avatar: { reactions: { wake: { intent: 'wake', enabled: false } } } as never });
    s.wake('wake-0001');
    expect(s.intents()).toHaveLength(0);
  });
});
