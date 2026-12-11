/**
 * No user name on stream, part B, as wired: every reply a model writes leaves the module through `deliver` (a whole
 * reply) or the speech relay (a streamed phrase), and a reply that holds an absolute path or an email shape is held
 * there. It reaches every listener as a skip, its phrases from the first bad one on are never heard, and it gets one
 * lifecycle line with the shape kind, never the words. The module is the real one; the session and the terminal's
 * process are doubles.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EventBus } from '../core/eventBus.js';
import type { PersonaConfig } from './types.js';

const fake = vi.hoisted(() => ({
  reply: (_text: string) => {},
  phrase: (_text: string) => {},
  screen: undefined as ((chunk: string) => void) | undefined,
}));
vi.mock('../cli/resolve.js', () => ({ resolveSpawn: async (command: string, args: string[]) => ({ command, args, requested: command }) }));
vi.mock('../cli/pty/client.js', () => ({ spawnPtyProcess: () => ({
  pid: 303, pty: { cols: 120, rows: 30 },
  onData: (listener: (chunk: string) => void) => { fake.screen = listener; return () => undefined; },
  onExit: () => undefined, write: () => undefined, resize: () => undefined, kill: () => undefined,
}) }));
vi.mock('../cli/providers/claude/index.js', async (original) => {
  const real = await original<typeof import('../cli/providers/claude/index.js')>();
  const conversation = { isolation: 'Claude conversation session (a double)', createSession: (options: { onReply: (text: string) => void; onPhrase?: (text: string) => void }) => {
    fake.reply = options.onReply;
    fake.phrase = (text) => options.onPhrase?.(text);
    return { busy: false, pid: 404, start: async () => undefined, submit: async () => undefined, stop: () => undefined, stopAndWait: async () => undefined };
  } };
  return { ...real, claudeProvider: { ...real.claudeProvider, conversation } };
});
import { PersonaModule } from './module.js';

const dirs: string[] = [];
afterEach(async () => {
  fake.screen = undefined;
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true });
});

const FORMAT = { openMarker: 'Reply:', closeMarker: 'End', skipMarker: 'Skip' };

async function started(command: string, role?: string): Promise<{ mod: PersonaModule; bus: EventBus }> {
  const cwd = await mkdtemp(join(tmpdir(), 'nakama-reply-shape-')); dirs.push(cwd);
  const persona = { id: 'host', claudeMdPath: './CLAUDE.md', cli: { command, args: [], env: {} }, responseFormat: FORMAT } as unknown as PersonaConfig;
  const bus = new EventBus();
  const mod = new PersonaModule({ persona, bus, cwd, sessionsDir: cwd, safeMode: () => false, ...(role ? { role } : {}) });
  await mod.start();
  return { mod, bus };
}

/** What the listeners hear, and the lifecycle lines the hold writes. */
function listen(mod: PersonaModule, bus: EventBus): { blocks: Array<{ kind: string; text: string }>; phrases: string[]; held: Array<{ message: string; detail: unknown }> } {
  const heard = { blocks: [] as Array<{ kind: string; text: string }>, phrases: [] as string[], held: [] as Array<{ message: string; detail: unknown }> };
  mod.onDecoderBlock((block) => heard.blocks.push({ kind: block.kind, text: block.text.trim() }));
  mod.onSpeech((phrase) => heard.phrases.push(phrase));
  bus.subscribe((event) => {
    if (event.type !== 'persona.lifecycle' || event.entry.kind !== 'reply_skipped') return;
    if ((event.entry.detail as { reason?: string } | undefined)?.reason === 'private_shape') heard.held.push({ message: event.entry.message, detail: event.entry.detail });
  });
  return heard;
}

describe('a held session (the Claude conversation role)', () => {
  it('a reply with a drive path arrives as a skip, with one line that names the shape and not the words', async () => {
    const { mod, bus } = await started('claude', 'conversation');
    const heard = listen(mod, bus);
    await mod.submitPrompt!('whose computer is this?');
    fake.reply('Reply: It is in C:\\Users\\someone\\rooms. End');
    expect(heard.blocks).toEqual([{ kind: 'skip', text: '' }]);
    expect(heard.held).toHaveLength(1);
    expect(heard.held[0]!.detail).toMatchObject({ reason: 'private_shape', shape: 'drive_path' });
    expect(JSON.stringify(heard.held)).not.toMatch(/someone|rooms|Users/);
  });

  it('a reply with an email shape arrives as a skip', async () => {
    const { mod, bus } = await started('claude', 'conversation');
    const heard = listen(mod, bus);
    await mod.submitPrompt!('email?');
    fake.reply('Reply: Mail someone@example.com End');
    expect(heard.blocks).toEqual([{ kind: 'skip', text: '' }]);
    expect(heard.held[0]!.detail).toMatchObject({ shape: 'email' });
  });

  it('a clean reply with the public name, a link, a time and a ratio is delivered word for word', async () => {
    const { mod, bus } = await started('claude', 'conversation');
    const heard = listen(mod, bus);
    await mod.submitPrompt!('hi');
    fake.reply('Reply: Hi Sam! https://example.com at 10:30, 16:9. End');
    expect(heard.blocks).toEqual([{ kind: 'reply', text: 'Hi Sam! https://example.com at 10:30, 16:9.' }]);
    expect(heard.held).toEqual([]);
  });

  it('streamed phrases: the split email is held on its second phrase, nothing after is heard, the reply is a skip, one line', async () => {
    const { mod, bus } = await started('claude', 'conversation');
    const heard = listen(mod, bus);
    await mod.submitPrompt!('email?');
    fake.phrase('Sure.');
    fake.phrase('Write to someone@example.');
    fake.phrase('com today.');
    fake.phrase('Bye.');
    fake.reply('Reply: Sure. Write to someone@example. com today. Bye. End');
    expect(heard.phrases).toEqual(['Sure.', 'Write to someone@example.']);
    expect(heard.blocks).toEqual([{ kind: 'skip', text: '' }]);
    expect(heard.held).toHaveLength(1);
    expect(heard.held[0]!.detail).toMatchObject({ shape: 'email' });
  });

  it('the split path: held from the first phrase that holds it; the next turn starts clean', async () => {
    const { mod, bus } = await started('claude', 'conversation');
    const heard = listen(mod, bus);
    await mod.submitPrompt!('folder?');
    fake.phrase('It is C:\\x\\notes.');
    fake.phrase('md\\y.');
    fake.reply('Reply: It is C:\\x\\notes. md\\y. End');
    await mod.submitPrompt!('hello?');
    fake.phrase('Hello again.');
    fake.reply('Reply: Hello again. End');
    expect(heard.phrases).toEqual(['Hello again.']);
    expect(heard.blocks).toEqual([{ kind: 'skip', text: '' }, { kind: 'reply', text: 'Hello again.' }]);
    expect(heard.held).toHaveLength(1);
  });

  // Review fix (P2): the hold lasts through every block of the same turn, and ends only at the next turn.
  it('a held phrase, then a skip block, then a reply block in the same answer: the reply is held too; the next turn is clean', async () => {
    const { mod, bus } = await started('claude', 'conversation');
    const heard = listen(mod, bus);
    await mod.submitPrompt!('folder?');
    fake.phrase('It is C:\\Users\\Alex\\notes.');
    fake.reply('Skip private End Reply: The account is Alex. End');
    expect(heard.blocks.map((b) => b.kind)).toEqual(['skip', 'skip']);
    expect(heard.blocks[1]!.text).toBe('');
    await mod.submitPrompt!('hello?');
    fake.reply('Reply: Hello again. End');
    expect(heard.blocks.map((b) => b.kind)).toEqual(['skip', 'skip', 'reply']);
    expect(heard.held).toHaveLength(1);
  });

  it('a held reply, then a second reply in the same answer: the second is held too; the next turn is clean', async () => {
    const { mod, bus } = await started('claude', 'conversation');
    const heard = listen(mod, bus);
    await mod.submitPrompt!('email?');
    fake.reply('Reply: Mail someone@example.com End Reply: The account is Alex. End');
    expect(heard.blocks).toEqual([{ kind: 'skip', text: '' }, { kind: 'skip', text: '' }]);
    await mod.submitPrompt!('hello?');
    fake.reply('Reply: Hello again. End');
    expect(heard.blocks[2]).toEqual({ kind: 'reply', text: 'Hello again.' });
    expect(heard.held).toHaveLength(1);
  });

  it('a held turn that ends with no reply (an error, a stop) does not hold the next turn', async () => {
    const { mod, bus } = await started('claude', 'conversation');
    const heard = listen(mod, bus);
    await mod.submitPrompt!('folder?');
    fake.phrase('It is C:\\x.');
    await mod.submitPrompt!('hello?');
    fake.phrase('Hello again.');
    fake.reply('Reply: Hello again. End');
    expect(heard.phrases).toEqual(['Hello again.']);
    expect(heard.blocks).toEqual([{ kind: 'reply', text: 'Hello again.' }]);
  });
});

describe('a terminal role (the decoder route)', () => {
  /** The injector's confirmed submit of Nakama's next line (`cli/pty/inject.ts`): the only terminal turn boundary. */
  const confirmed = (mod: PersonaModule) => { mod.write('\x1b[200~next chat line\x1b[201~'); mod.write('\r'); mod.observeInput().confirmSubmit!(); };

  it('a reply with a home path read off the screen arrives as a skip; after a confirmed submit a clean one is delivered', async () => {
    const { mod, bus } = await started('some-unmanaged-cli', 'chat');
    const heard = listen(mod, bus);
    fake.screen!('\nReply: my notes are in /home/someone/notes End\n');
    // Changed on purpose: the boundary is the injector's confirmed submit, not a bare paste
    // (this once had a paste here; a paste with no submit must not end the hold).
    confirmed(mod);
    fake.screen!('\nReply: Hi chat, Sam here. End\n');
    expect(heard.blocks.map((b) => b.kind)).toEqual(['skip', 'reply']);
    expect(heard.blocks[1]!.text).toBe('Hi chat, Sam here.');
    expect(heard.held).toHaveLength(1);
    expect(heard.held[0]!.detail).toMatchObject({ shape: 'home_path' });
  });

  it('on the terminal, a held reply holds a second reply of the same turn; a confirmed submit ends it', async () => {
    const { mod, bus } = await started('some-unmanaged-cli', 'chat');
    const heard = listen(mod, bus);
    fake.screen!('\nReply: my notes are in /home/someone/notes End\n');
    fake.screen!('\nReply: The account is Alex. End\n');
    confirmed(mod);
    fake.screen!('\nReply: Hi chat. End\n');
    expect(heard.blocks.map((b) => b.kind)).toEqual(['skip', 'skip', 'reply']);
    expect(heard.held).toHaveLength(1);
  });

  // Second review fix (P1): only a confirmed submit ends a held terminal turn.
  it('the reviewer\'s case: a draft pasted with no Enter while the held answer still produces does not end the hold', async () => {
    const { mod, bus } = await started('some-unmanaged-cli', 'chat');
    const heard = listen(mod, bus);
    fake.screen!('\nReply: my notes are in /home/Alex/notes End\n');
    mod.write('\x1b[200~next question\x1b[201~');
    fake.screen!('\nReply: The account is Alex. End\n');
    expect(heard.blocks).toEqual([{ kind: 'skip', text: '' }, { kind: 'skip', text: '' }]);
    expect(heard.held).toHaveLength(1);
  });

  it('a held reply, then an Enter that is not confirmed: still held', async () => {
    const { mod, bus } = await started('some-unmanaged-cli', 'chat');
    const heard = listen(mod, bus);
    fake.screen!('\nReply: my notes are in /home/Alex/notes End\n');
    mod.write('\x1b[200~next question\x1b[201~');
    mod.write('\r');
    fake.screen!('\nReply: The account is Alex. End\n');
    expect(heard.blocks.map((b) => b.kind)).toEqual(['skip', 'skip']);
  });

  it('a held turn, then a confirmed submit, then a clean reply: it passes', async () => {
    const { mod, bus } = await started('some-unmanaged-cli', 'chat');
    const heard = listen(mod, bus);
    fake.screen!('\nReply: my notes are in /home/Alex/notes End\n');
    confirmed(mod);
    fake.screen!('\nReply: Hello chat. End\n');
    expect(heard.blocks).toEqual([{ kind: 'skip', text: '' }, { kind: 'reply', text: 'Hello chat.' }]);
  });

  it('a block held after the Enter and before its confirm may be the new turn\'s own: that confirm keeps the hold', async () => {
    const { mod, bus } = await started('some-unmanaged-cli', 'chat');
    const heard = listen(mod, bus);
    mod.write('\x1b[200~folder?\x1b[201~');
    mod.write('\r');
    fake.screen!('\nReply: my notes are in /home/Alex/notes End\n');
    mod.observeInput().confirmSubmit!();
    fake.screen!('\nReply: The account is Alex. End\n');
    expect(heard.blocks.map((b) => b.kind)).toEqual(['skip', 'skip']);
    confirmed(mod);
    fake.screen!('\nReply: Hello chat. End\n');
    expect(heard.blocks[2]).toEqual({ kind: 'reply', text: 'Hello chat.' });
  });
});
