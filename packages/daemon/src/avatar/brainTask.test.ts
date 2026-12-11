import { describe, expect, it } from 'vitest';
import { AvatarBrain } from './brain.js';
import { EventBus } from '../core/eventBus.js';
import { defaultAvatarConfig, type AvatarCommand } from './types.js';
import type { PersonaConfig } from '../personas/types.js';

function fakeHub() {
  const sent: AvatarCommand[] = [];
  return { sent, connected: true, send: (c: AvatarCommand) => sent.push(c) };
}

function persona(): PersonaConfig {
  return {
    id: 'tovar',
    avatar: { ...defaultAvatarConfig(), enabled: true, tts: { enabled: true, alerts: true, commands: true, thoughts: false, mentions: false } },
  } as unknown as PersonaConfig;
}

const taskStates = (sent: AvatarCommand[]) => sent.flatMap((c) => (c.cmd === 'task' ? [c.state] : []));

function brain() {
  const bus = new EventBus();
  const hub = fakeHub();
  new AvatarBrain({ bus, hub: hub as never, manager: { list: () => [{ persona: persona() }] } as never });
  return { bus, hub };
}

describe('working and presenting on the task layer', () => {
  it.each(['reply.draft', 'reply.sent', 'reply.skipped', 'reply.failed'] as const)('reply.working sends working, and %s sends null', (type) => {
    const { bus, hub } = brain();
    bus.publish({ type: 'reply.working', personaId: 'tovar', chatId: 'c', trigger: 'command', ts: 1 } as never);
    bus.publish({ type, personaId: 'tovar', chatId: 'c', text: 'Here is the answer.', ts: 2 } as never);
    const states = taskStates(hub.sent);
    expect(states[0]).toBe('working');
    expect(states).toContain(null);
    // A spoken draft goes on to presenting. The other three ends only clear.
    if (type === 'reply.draft') {
      expect(states).toEqual(['working', null, 'presenting']);
      const presenting = hub.sent.findIndex((c) => c.cmd === 'task' && c.state === 'presenting');
      const say = hub.sent.findIndex((c) => c.cmd === 'say');
      expect(say).toBe(presenting + 1);
    } else expect(states).toEqual(['working', null]);
    const thinks = hub.sent.filter((c) => c.cmd === 'think');
    expect(thinks[0]).toMatchObject({ cmd: 'think', on: true });
    expect(thinks.at(-1)).toMatchObject({ cmd: 'think', on: false });
  });

  it('a draft that is not spoken sends null and does not present', () => {
    const { bus, hub } = brain();
    bus.publish({ type: 'reply.working', personaId: 'tovar', chatId: 'c', trigger: 'mention', ts: 1 } as never);
    bus.publish({ type: 'reply.draft', personaId: 'tovar', chatId: 'c', text: 'A chatty mention reply.', ts: 2 } as never);
    expect(taskStates(hub.sent)).toEqual(['working', null]);
    expect(hub.sent.some((c) => c.cmd === 'say')).toBe(false);
  });

  it('a chat-helper line, the mouth a stream event uses, says the line and does not present', () => {
    const bus = new EventBus();
    const hub = fakeHub();
    const avatar = new AvatarBrain({ bus, hub: hub as never, manager: { list: () => [{ persona: persona() }] } as never });
    expect(avatar.sayChatLine('Hello there')).toBe(true);
    expect(hub.sent.map((c) => c.cmd)).toEqual(['say']);
  });
});
