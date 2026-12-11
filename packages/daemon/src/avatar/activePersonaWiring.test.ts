import { afterEach, expect, it, vi } from 'vitest';
import { AvatarBrain } from './brain.js';
import { ThoughtDirector } from './thoughtDirector.js';
import { EventBus } from '../core/eventBus.js';
import { defaultAvatarConfig, type AvatarCommand, type SaySpoken } from './types.js';
import type { PersonaConfig } from '../personas/types.js';
afterEach(() => vi.useRealTimers());
function fixture() {
  const persona = (id: string, enabled: boolean) => ({ id, avatar: { ...defaultAvatarConfig(), enabled,
    tts: { enabled: true, alerts: true, commands: true, thoughts: true, mentions: false } } }) as PersonaConfig;
  const modules = [{ state: 'stopped', persona: persona('old', true) }, { state: 'running', persona: persona('current', false) }];
  const says: SaySpoken[] = [];
  const hub = { connected: true, watched: true, send(command: AvatarCommand, spoken?: SaySpoken) { if (command.cmd === 'say' && spoken) says.push(spoken); } };
  return { says, hub, manager: { list: () => modules }, bus: new EventBus() };
}
it('conversation speech and alert reactions belong to the running persona after a swap', () => {
  const f = fixture();
  const brain = new AvatarBrain({ bus: f.bus, hub: f.hub as never, manager: f.manager as never });
  brain.sayConversationReply('Hello');
  f.bus.publish({ type: 'alert', kind: 'follow', platform: 'twitch', user: 'Alice', ts: Date.now() } as never);
  expect(f.says).toEqual([{ personaId: 'current', source: 'conversation' }, { personaId: 'current', source: 'alert' }]);
});
it('idle thought speech belongs to the running persona after a swap', () => {
  vi.useFakeTimers();
  const f = fixture();
  const director = new ThoughtDirector({ bus: f.bus, hub: f.hub as never, manager: f.manager as never });
  try {
    director.setEnabled(true);
    vi.advanceTimersByTime(60_000);
    expect(f.says).toEqual([{ personaId: 'current', source: 'thought' }]);
  } finally { director.stop(); }
});
