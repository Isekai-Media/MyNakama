/**
 * A Claude persona's conversation role runs on one held session; its chat, data and analyst roles stay in a
 * terminal (Claude conversation mode). The module is the real one; the session and the terminal's process
 * are doubles. What a session hands over is one finished answer from the CLI's record, so the same words twice are
 * two answers: nothing of it is a screen repaint.
 */
import { afterEach, expect, it, vi } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EventBus } from '../core/eventBus.js';
import type { PersonaConfig } from './types.js';
import { CONVERSATION_ENDED_LINE } from '../cli/providers/conversation/refusal.js';

const fake = vi.hoisted(() => ({ sessions: 0, started: 0, stopped: 0, submitted: [] as string[], ptys: [] as Array<{ command: string; args: string[] }>,
  options: undefined as { cwd: string; instructionFile: string; args: readonly string[]; onQuestion?: (q: { kind: string; words: string } | undefined) => void } | undefined,
  reply: (_text: string) => {}, gate: undefined as Promise<void> | undefined,
  question: undefined as { kind: string; words: string } | undefined, pressed: [] as string[] }));
vi.mock('../cli/resolve.js', () => ({ resolveSpawn: async (command: string, args: string[]) => ({ command, args, requested: command }) }));
vi.mock('../cli/pty/client.js', () => ({ spawnPtyProcess: (options: { command: string; args: string[] }) => {
  fake.ptys.push({ command: options.command, args: options.args });
  return { pid: 303, pty: { cols: 120, rows: 30 }, onData: () => undefined, onExit: () => undefined, write: () => undefined, resize: () => undefined, kill: () => undefined };
} }));
vi.mock('../cli/providers/claude/index.js', async (original) => {
  const real = await original<typeof import('../cli/providers/claude/index.js')>();
  const conversation = { isolation: 'Claude conversation session (a double)', createSession: (options: { cwd: string; instructionFile: string; args: readonly string[]; onReply: (text: string) => void }) => {
    fake.sessions++; fake.options = options; fake.reply = options.onReply;
    return { busy: false, pid: 404, start: async () => { fake.started++; await fake.gate; }, submit: async (text: string) => { fake.submitted.push(text); },
      stop: () => undefined, stopAndWait: async () => { fake.stopped++; },
      get question() { return fake.question; }, pressQuestionKey: (data: string) => { fake.pressed.push(data); return true; } };
  } };
  return { ...real, claudeProvider: { ...real.claudeProvider, conversation } };
});
import { PersonaModule } from './module.js';

const dirs: string[] = [];
afterEach(async () => {
  Object.assign(fake, { sessions: 0, started: 0, stopped: 0, submitted: [], ptys: [], options: undefined, gate: undefined, question: undefined, pressed: [] });
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true });
});

async function started(role?: string): Promise<{ mod: PersonaModule; cwd: string }> {
  const cwd = await mkdtemp(join(tmpdir(), 'nakama-claude-session-module-')); dirs.push(cwd);
  const persona = { id: 'host', claudeMdPath: './CLAUDE.md', cli: { command: 'claude', args: ['--model', 'sonnet'], env: {} },
    responseFormat: { openMarker: 'Reply:', closeMarker: 'End', skipMarker: 'Skip' } } as unknown as PersonaConfig;
  const mod = new PersonaModule({ persona, bus: new EventBus(), cwd, sessionsDir: cwd, ...(role ? { role } : {}) });
  await mod.start();
  return { mod, cwd };
}

it('the conversation role of a Claude persona is one held session: no terminal is spawned for it', async () => {
  const { mod, cwd } = await started('conversation');
  expect(mod.state).toBe('running');
  expect([fake.sessions, fake.started]).toEqual([1, 1]);
  expect(fake.ptys).toEqual([]);
  expect(mod.holdsSession).toBe(true);
  expect(mod.conversationSession).toBe(true);
  expect(mod.pid).toBe(404);
  // The session is handed the persona's own folder, notes and args; the lock is its own.
  expect(fake.options).toMatchObject({ cwd, instructionFile: './CLAUDE.md', args: ['--model', 'sonnet'] });
});

it('a question the Brain\'s CLI asks at start is the runtime detail "blocked: <kind>." while the start waits, and is cleared when it goes', async () => {
  let open!: () => void;
  fake.gate = new Promise<void>((resolve) => { open = resolve; });
  const cwd = await mkdtemp(join(tmpdir(), 'nakama-claude-session-module-')); dirs.push(cwd);
  const persona = { id: 'host', claudeMdPath: './CLAUDE.md', cli: { command: 'claude', args: ['--model', 'sonnet'], env: {} },
    responseFormat: { openMarker: 'Reply:', closeMarker: 'End', skipMarker: 'Skip' } } as unknown as PersonaConfig;
  const mod = new PersonaModule({ persona, bus: new EventBus(), cwd, sessionsDir: cwd, role: 'conversation' });
  const starting = mod.start();
  await vi.waitFor(() => expect(fake.started).toBe(1));
  fake.options!.onQuestion!({ kind: 'folder', words: 'Claude is asking whether to trust a folder: C:\\notes.' });
  expect(mod.state).toBe('spawning');
  expect(mod.detail).toBe('blocked: folder. Claude is asking whether to trust a folder: C:\\notes.');
  fake.options!.onQuestion!(undefined);
  expect(mod.detail).toBeUndefined();
  open();
  await starting;
  expect(mod.state).toBe('running');
});

it('RED: a key reaches the Brain\'s session only while the module is starting and the session asks; never once it runs', async () => {
  let open!: () => void;
  fake.gate = new Promise<void>((resolve) => { open = resolve; });
  const cwd = await mkdtemp(join(tmpdir(), 'nakama-claude-session-module-')); dirs.push(cwd);
  const persona = { id: 'host', claudeMdPath: './CLAUDE.md', cli: { command: 'claude', args: ['--model', 'sonnet'], env: {} },
    responseFormat: { openMarker: 'Reply:', closeMarker: 'End', skipMarker: 'Skip' } } as unknown as PersonaConfig;
  const mod = new PersonaModule({ persona, bus: new EventBus(), cwd, sessionsDir: cwd, role: 'conversation' });
  const starting = mod.start();
  await vi.waitFor(() => expect(fake.started).toBe(1));
  expect(mod.question).toBeUndefined();
  expect(mod.answerQuestion('\r')).toBe(false); // starting, but no question
  fake.question = { kind: 'folder', words: 'Claude is asking whether to trust a folder: C:\\notes.' };
  expect(mod.question).toEqual(fake.question);
  expect(mod.answerQuestion('\x1b[B')).toBe(true);
  open();
  await starting;
  expect(mod.state).toBe('running');
  expect(mod.question).toBeUndefined(); // running: whatever the session says, the gate is shut
  expect(mod.answerQuestion('\r')).toBe(false);
  expect(fake.pressed).toEqual(['\x1b[B']);
});

it('the chat, data and analyst roles of a Claude persona stay in a terminal, as before', async () => {
  for (const role of [undefined, 'chat', 'data', 'analyst']) {
    fake.ptys = [];
    const { mod } = await started(role);
    expect(mod.state, String(role)).toBe('running');
    expect(fake.sessions, String(role)).toBe(0);
    expect(fake.ptys, String(role)).toHaveLength(1);
    expect(fake.ptys[0]!.args, String(role)).toContain('--tools=');
    expect(mod.holdsSession, String(role)).toBe(false);
    expect(mod.conversationSession, String(role)).toBe(false);
    expect(mod.submitPrompt, String(role)).toBeUndefined();
  }
});

it('RED: the same answer twice is delivered twice: a session\'s answer is from the record, never a repaint', async () => {
  const { mod } = await started('conversation');
  const blocks: string[] = [];
  mod.onDecoderBlock((block) => { if (block.kind === 'reply') blocks.push(block.text.trim()); });
  await mod.submitPrompt!('Is water wet?');
  fake.reply('Reply: Yes. End');
  await mod.submitPrompt!('Is fire hot?');
  fake.reply('Reply: Yes. End');
  expect(fake.submitted).toEqual(['Is water wet?', 'Is fire hot?']);
  expect(blocks).toEqual(['Yes.', 'Yes.']);
});

it('Off closes the session and waits for it; On after it is a new session', async () => {
  const { mod } = await started('conversation');
  await mod.stopAndWait();
  expect(mod.state).toBe('stopped');
  expect(fake.stopped).toBe(1);
  expect(mod.holdsSession).toBe(false);
  await mod.start();
  expect([fake.sessions, fake.started]).toEqual([2, 2]);
  expect(fake.ptys).toEqual([]);
});

it('the Brain ended the conversation (EndConversation): the persona says so in plain words, the record names the turn, and a fresh session is up for the next line, never an error or an Off', async () => {
  const { mod } = await started('conversation');
  const bus = (mod as unknown as { deps: { bus: EventBus } }).deps.bus;
  const states: string[] = [], records: string[] = [];
  bus.subscribe((e) => {
    if (e.type === 'persona.state') states.push(e.state);
    if (e.type === 'persona.lifecycle') records.push(e.entry.message);
  });
  const blocks: Array<{ kind: string; text: string }> = [];
  mod.onDecoderBlock((block) => blocks.push({ kind: block.kind, text: block.text.trim() }));
  await mod.submitPrompt!('go away');
  (fake.options as unknown as { onEnded: (end: { turn: number }) => void }).onEnded({ turn: 3 });
  expect(blocks).toEqual([{ kind: 'reply', text: CONVERSATION_ENDED_LINE }]);
  expect(records.some((m) => /ended the conversation on turn 3/.test(m))).toBe(true);
  await vi.waitFor(() => expect([fake.sessions, fake.started]).toEqual([2, 2]));
  await vi.waitFor(() => expect(mod.state).toBe('running'));
  expect(states).not.toContain('error');
  expect(states).not.toContain('stopped');
  await mod.submitPrompt!('hello again');
  expect(fake.submitted).toEqual(['go away', 'hello again']);
});
