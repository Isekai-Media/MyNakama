/** The brain on demand: the watcher's rule pass sits in front of the brain path; commands and the
 *  self-check never wait on it; spam is dropped before anything. */
import { afterEach, expect, it, vi } from 'vitest';
import { ChatDispatcher } from './dispatcher.js';
import { EventBus } from '../../core/eventBus.js';
import { defaultAvatarConfig } from '../../avatar/types.js';
import type { ChatEvent } from './types.js';
import type { PersonaConfig } from '../../personas/types.js';

const persona: PersonaConfig = {
  id: 'p', name: 'Nova', displayName: 'Nova', color: '#8b5cf6', enabled: true,
  cli: { command: 'mock', args: [], cwd: null, env: {} }, claudeMdPath: './CLAUDE.md',
  responseFormat: { openMarker: 'R:', closeMarker: 'E', skipMarker: 'S:' },
  filters: { respondToMentions: [], respondToKeywords: [], respondToQuestions: true, ignorePrefixes: ['!'], ignoreSenders: [] },
  cooldowns: { perPersonaSeconds: 0, perChatterSeconds: 0, globalCapPerHour: 1000 },
  limits: { replyMaxChars: 400 },
  streamerBot: { replyActionName: 'Nova Reply', messageArgName: 'message', prependName: true },
  memory: { personaMemoryEnabled: false, viewerMemoryEnabled: false },
  commands: [{ trigger: '!hug', enabled: true } as never],
  avatar: defaultAvatarConfig(), tts: { enabled: false }, sprite: { enabled: false },
};
const chat = (id: string, message: string): ChatEvent => ({ id, ts: Date.now(), platform: 'twitch', username: 'sam', displayName: 'Sam', message });
const tick = () => new Promise((r) => setTimeout(r, 20));

function setup(action: 'wake' | 'ignore' | 'drop', admit = true) {
  const bus = new EventBus();
  const mod = { persona, state: 'running', write: vi.fn(), recordChatLifecycle: vi.fn(), onDecoderBlock: () => () => undefined };
  const manager = { list: () => [mod], get: () => mod } as never;
  const watch = { assess: vi.fn(() => ({ action, rule: null, context: [] })), admit: vi.fn(() => admit) };
  const command = vi.spyOn(ChatDispatcher.prototype as never as { handleCommand: () => Promise<void> }, 'handleCommand').mockResolvedValue(undefined);
  const dispatcher = new ChatDispatcher({ bus, manager, viewers: { touch: vi.fn(async () => null) } as never, sb: { doAction: vi.fn(), doActionAwait: vi.fn(), sendBotReply: vi.fn() } as never, watch });
  return { bus, mod, watch, command, dispatcher };
}
afterEach(() => vi.restoreAllMocks());

it('a chat the watcher does not wake never reaches the brain (no call, no budget spent)', async () => {
  const { bus, mod, watch } = setup('ignore');
  bus.publish({ type: 'chat.message', chat: chat('a', 'is anyone there?') });
  await tick();
  expect(watch.assess).toHaveBeenCalledTimes(1);
  expect(watch.admit).not.toHaveBeenCalled();
  expect(mod.write).not.toHaveBeenCalled();
});

it('a command still runs while the watcher is quiet (commands never wait on it)', async () => {
  const { bus, command } = setup('ignore');
  bus.publish({ type: 'chat.message', chat: chat('c', '!hug') });
  await tick();
  expect(command).toHaveBeenCalledTimes(1);
});

it('spam is dropped before anything, commands included', async () => {
  const { bus, command, mod } = setup('drop');
  bus.publish({ type: 'chat.message', chat: chat('s', '!hug') });
  await tick();
  expect(command).not.toHaveBeenCalled();
  expect(mod.write).not.toHaveBeenCalled();
});

it('a wake spends one budget unit on the way to the brain; over budget, the brain is not called', async () => {
  const over = setup('wake', false);
  over.bus.publish({ type: 'chat.message', chat: chat('w', 'how are you?') });
  await tick();
  expect(over.watch.admit).toHaveBeenCalledTimes(1);
  expect(over.mod.write).not.toHaveBeenCalled();
});

it('a test chat (the Studio\'s) skips the watcher', async () => {
  const { bus, watch } = setup('ignore');
  bus.publish({ type: 'chat.message', chat: { ...chat('t', 'hello?'), test: true } });
  await tick();
  expect(watch.assess).not.toHaveBeenCalled();
});
