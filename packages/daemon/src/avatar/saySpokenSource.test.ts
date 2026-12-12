import { afterEach, describe, expect, it, vi } from 'vitest';
import { AvatarBrain } from './brain.js';
import { ThoughtDirector } from './thoughtDirector.js';
import { EventBus } from '../core/eventBus.js';
import { defaultAvatarConfig, type AvatarCommand, type SaySpoken } from './types.js';
import type { PersonaConfig } from '../personas/types.js';

/** A hub that records each command with the birthplace it was sent with. */
function fakeHub() {
  const says: { text: string; spoken?: SaySpoken }[] = [];
  return {
    says,
    connected: true,
    watched: true,
    send: (c: AvatarCommand, spoken?: SaySpoken) => { if (c.cmd === 'say') says.push({ text: c.text, spoken }); },
  };
}

const persona = (id: string, tts: Record<string, boolean> = {}) => ({
  id,
  avatar: { ...defaultAvatarConfig(), enabled: true, tts: { enabled: true, alerts: true, commands: true, thoughts: true, mentions: false, ...tts } },
}) as unknown as PersonaConfig;
const manager = (personas: PersonaConfig[]) => ({ list: () => personas.map((p) => ({ persona: p, state: 'running' })) }) as never;

describe('each say carries its birthplace: personaId and source', () => {
  afterEach(() => vi.useRealTimers());

  it('the voice CLI reply is conversation, from the active persona (also with the studio voice override)', () => {
    const hub = fakeHub();
    const brain = new AvatarBrain({ bus: new EventBus(), hub: hub as never, manager: manager([persona('tovar')]) });
    brain.sayConversationReply('sure, that boss is rough');
    brain.sayConversationReply('in the auditioned voice', { provider: 'local', voiceId: 'azelma' });
    expect(hub.says.map((s) => s.spoken)).toEqual([
      { personaId: 'tovar', source: 'conversation' },
      { personaId: 'tovar', source: 'conversation' },
    ]);
  });

  it('a spoken chat command reply is chat, from the persona that wrote it', () => {
    const hub = fakeHub(), bus = new EventBus();
    new AvatarBrain({ bus, hub: hub as never, manager: manager([persona('tovar'), persona('sable')]) });
    bus.publish({ type: 'reply.working', personaId: 'sable', chatId: 'c1', trigger: 'command', ts: 0 } as never);
    bus.publish({ type: 'reply.draft', personaId: 'sable', chatId: 'c1', text: 'Here is the answer.', ts: 1 } as never);
    expect(hub.says).toEqual([{ text: 'Here is the answer.', spoken: { personaId: 'sable', source: 'chat' } }]);
  });

  it('a connected agent\'s line is plugin, word for word, from the active persona; no page open is said with why', () => {
    const hub = fakeHub();
    const brain = new AvatarBrain({ bus: new EventBus(), hub: hub as never, manager: manager([persona('tovar')]) });
    expect(brain.sayPluginLine('The build is done.')).toEqual({ said: true });
    expect(hub.says).toEqual([{ text: 'The build is done.', spoken: { personaId: 'tovar', source: 'plugin' } }]);
    hub.connected = false;
    expect(brain.sayPluginLine('again')).toEqual({ said: false, why: expect.stringContaining('no companion page') });
    expect(brain.sayPluginLine('   ')).toEqual({ said: false, why: expect.any(String) });
  });

    it('a stream-event line is alert, from the active persona', () => {
    const hub = fakeHub(), bus = new EventBus();
    new AvatarBrain({ bus, hub: hub as never, manager: manager([persona('tovar')]) });
    bus.publish({ type: 'alert', kind: 'follow', platform: 'twitch', user: 'Alice', ts: Date.now() } as never);
    expect(hub.says.length).toBe(1);
    expect(hub.says[0]!.spoken).toEqual({ personaId: 'tovar', source: 'alert' });
  });

  it('a spoken idle thought is thought, from the active persona', () => {
    vi.useFakeTimers();
    const hub = fakeHub();
    const d = new ThoughtDirector({ bus: new EventBus(), hub: hub as never, manager: manager([persona('tovar')]) });
    d.setEnabled(true);
    vi.advanceTimersByTime(60_000);
    expect(hub.says.length).toBe(1);
    expect(hub.says[0]!.spoken).toEqual({ personaId: 'tovar', source: 'thought' });
    d.stop();
  });
});
