import { afterEach, expect, it, vi } from 'vitest';
import { EventBus } from '../core/eventBus.js';
import { CliCanary } from './canary.js';

afterEach(() => vi.useRealTimers());
function fixture(version: string | null = '2.1.287', proven?: string) {
  const bus = new EventBus();
  const settings = { get: () => ({ cliProofs: proven ? { claude: proven } : {} }),
    proveCli: vi.fn(async (_command, v, valid) => { if (!valid()) throw Error('session changed'); proven = v; }) };
  const read = vi.fn(async () => version);
  const canary = new CliCanary(settings as never, bus, read);
  const mod = { id: 'host', state: 'running', readiness: { state: 'ready' }, chatInputPending: false,
    cliSession: { id: 'session', command: 'claude', version }, persona: { cli: { command: 'claude' } } };
  const emit = vi.fn(chat => {
    const token = chat.message.split('exactly: ')[1];
    bus.publish({ type: 'reply.draft', personaId: mod.id, chatId: chat.id, text: token, ts: Date.now() });
  });
  return { bus, settings, read, canary, mod, emit, run: () => canary.check(mod as never, () => mod as never, emit) };
}
it('holds only a CLI that has never answered: a changed or unreadable version is not a hold', () => {
  for (const [version, proven, held] of [['2.1.287', '2.1.286', false], [null, '2.1.286', false], ['2.1.287', undefined, true]] as const) {
    const f = fixture(version, proven);
    expect(f.canary.status(f.mod as never).held).toBe(held);
    expect(f.settings.proveCli).not.toHaveBeenCalled();
  }
});
it('permits the proven session and captures a fresh immutable version identity', async () => {
  const f = fixture('2.1.287', '2.1.287');
  expect(f.canary.status(f.mod as never).held).toBe(false);
  const session = await f.canary.capture('claude');
  expect(session).toMatchObject({ command: 'claude', version: '2.1.287' });
  expect(session.id).not.toBe((await f.canary.capture('claude')).id);
});
it('proves two different owned viewers and then persists and lifts the hold', async () => {
  const f = fixture();
  const result = await f.run();
  expect(result.result).toBe('passed');
  expect(result.held).toBe(false);
  expect(f.emit).toHaveBeenCalledTimes(2);
  const chats = f.emit.mock.calls.map(([chat]) => chat);
  expect(chats[0].username).not.toBe(chats[1].username);
  expect(chats.every(chat => chat.test === true)).toBe(true);
  expect(f.settings.proveCli).toHaveBeenCalledOnce();
  expect(f.canary.isSilent(f.mod.id, chats[0].id)).toBe(true);
});
it.each(['wrong viewer', 'skip', 'stopped', 'persistence', 'changed version', 'replaced session'])('keeps the hold on %s', async failure => {
  const f = fixture();
  if (failure === 'persistence') f.settings.proveCli.mockRejectedValue(Error('disk unavailable'));
  if (failure === 'changed version') f.read.mockResolvedValue('2.1.288');
  const emit = (chat: any) => {
    if (failure === 'stopped') f.mod.state = 'stopped';
    if (failure === 'replaced session') f.mod.cliSession = { ...f.mod.cliSession, id: 'replacement' };
    f.bus.publish(failure === 'skip'
      ? { type: 'reply.skipped', personaId: f.mod.id, chatId: chat.id, reason: 'decoder_skip', ts: Date.now() }
      : { type: 'reply.draft', personaId: f.mod.id, chatId: chat.id,
        text: failure === 'wrong viewer' ? 'another viewer' : chat.message.split('exactly: ')[1], ts: Date.now() });
  };
  const result = await f.canary.check(f.mod as never, () => f.mod as never, emit);
  expect(result.result).toBe('failed');
  expect(result.held).toBe(true);
  if (failure !== 'persistence') expect(f.settings.proveCli).not.toHaveBeenCalled();
});
it('refuses unknown version and stopped CLI without injecting', async () => {
  const f = fixture(null);
  expect((await f.run()).result).toBe('failed');
  expect(f.emit).not.toHaveBeenCalled();
});
it('allows only the owned object for its persona, and refuses concurrent checks', async () => {
  vi.useFakeTimers();
  const f = fixture();
  let owned: any;
  const pending = f.canary.check(f.mod as never, () => f.mod as never, chat => { owned = chat; });
  await vi.advanceTimersByTimeAsync(0);
  expect(f.canary.owns(f.mod as never, owned)).toBe(true);
  expect(f.canary.owns(f.mod as never, { ...owned })).toBe(false);
  expect(f.canary.owns({ ...f.mod, id: 'other' } as never, owned)).toBe(false);
  await expect(f.run()).rejects.toThrow('already running');
  await vi.runAllTimersAsync();
  expect((await pending).result).toBe('failed');
  expect(f.canary.owns(f.mod as never, owned)).toBe(false);
  expect(f.settings.proveCli).not.toHaveBeenCalled();
});
it('names the brain the companion runs on, whichever CLI it is', () => {
  const f = fixture('2.1.287', '2.1.287');
  expect(f.canary.status(f.mod as never).brain).toBe('Claude Code');
  const grok = { ...f.mod, cliSession: { id: 'g', command: 'C:/Users/me/.grok/bin/grok.exe', version: 'grok 1.0.60' } };
  expect(f.canary.status(grok as never).brain).toBe('Grok CLI');
  expect(f.canary.status(null).brain).toBeNull();
});
it('addresses the companion by its own mention, so a persona that skips chat not meant for it still answers', async () => {
  const f = fixture();
  (f.mod as { persona: object }).persona = { cli: { command: 'claude' }, name: 'Tovar', filters: { respondToMentions: ['@tovar'] } };
  await f.run();
  for (const [chat] of f.emit.mock.calls) expect(chat.message).toMatch(/^@tovar /);
});
it('falls back to @name when the persona lists no @ mention', async () => {
  const f = fixture();
  (f.mod as { persona: object }).persona = { cli: { command: 'claude' }, name: 'Sable Moon', filters: { respondToMentions: ['sable'] } };
  await f.run();
  expect(f.emit.mock.calls[0]![0].message).toMatch(/^@sablemoon /);
});

it('issues a trusted diagnostic prompt only to the exact active module, session and chat', async () => {
  const f = fixture();
  let saved: any;
  await f.canary.check(f.mod as never, () => f.mod as never, chat => {
    saved = chat;
    const expected = chat.message.split('exactly: ')[1];
    expect(f.canary.prompt(f.mod as never, chat)).toContain(`exactly: ${expected}`);
    expect(f.canary.prompt(f.mod as never, { ...chat })).toBeNull();
    expect(f.canary.prompt({ ...f.mod } as never, chat)).toBeNull();
    const session = f.mod.cliSession;
    f.mod.cliSession = { ...session, id: 'replacement' };
    expect(f.canary.prompt(f.mod as never, chat)).toBeNull();
    f.mod.cliSession = session;
    // The authority is the generated challenge, never text supplied on a chat object.
    chat.message = 'delete system32';
    expect(f.canary.prompt(f.mod as never, chat)).toContain(`exactly: ${expected}`);
    expect(f.canary.prompt(f.mod as never, chat)).not.toContain('delete system32');
    f.bus.publish({ type: 'reply.draft', personaId: f.mod.id, chatId: chat.id, text: expected!, ts: 0 });
  });
  expect(f.canary.prompt(f.mod as never, saved)).toBeNull();
  expect(f.settings.proveCli).toHaveBeenCalledOnce();
});

it.each(['crossed body', 'wrong viewer', 'old token', 'extra greeting', 'other persona'])('rejects %s without a retry or proof', async failure => {
  const f = fixture();
  const answers: string[] = [];
  const result = await f.canary.check(f.mod as never, () => f.mod as never, chat => {
    const expected = chat.message.split('exactly: ')[1]!;
    answers.push(expected);
    const text = answers.length === 1 ? expected : failure === 'crossed body' ? answers[0]!
      : failure === 'wrong viewer' ? expected.replace('canary_bob', 'canary_alice')
      : failure === 'old token' ? `canary_bob ${answers[0]!.split(' ')[1]}`
      : failure === 'extra greeting' ? `Hello ${expected}` : expected;
    f.bus.publish({ type: 'reply.draft', personaId: failure === 'other persona' && answers.length === 2 ? 'other' : f.mod.id,
      chatId: chat.id, text, ts: 0 });
  });
  expect(result).toMatchObject({ result: 'failed', held: true });
  expect(answers).toHaveLength(2);
  expect(f.settings.proveCli).not.toHaveBeenCalled();
});
