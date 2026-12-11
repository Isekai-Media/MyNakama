/**
 * A per-turn seat's window is never blank: the chat seat of a turn brain gets no turn at
 * On (only the data seat is briefed, brain/spoolUp), and a per-turn seat once wrote nothing to its
 * window until its first turn, so Open CLI on "Chat & alerts" was a black screen. From the moment it starts, the seat
 * says what it is, both to a page that is already watching and to one that attaches later.
 */
import { afterEach, expect, it, vi } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EventBus } from '../core/eventBus.js';
import type { PersonaConfig } from './types.js';

vi.mock('../cli/resolve.js', () => ({ resolveSpawn: async (command: string, args: string[]) => ({ command, args }) }));
/** The options the module gave its last per-turn session: the test plays the turn's process through them. */
const last = vi.hoisted(() => ({ options: undefined as undefined | import('../cli/providers/types.js').TurnSessionOptions }));
vi.mock('../cli/providers/registry.js', async (original) => {
  const real = await original<typeof import('../cli/providers/registry.js')>();
  const codex = real.findProvider('codex')!;
  const session = { busy: false, pid: undefined, submit: async () => undefined, stop: () => undefined, stopAndWait: async () => undefined };
  return { ...real, providerFor: () => ({ ...codex, conversation: undefined, createSession: (options: NonNullable<typeof last.options>) => { last.options = options; return session; } }) };
});
import { PersonaModule } from './module.js';
import { findProvider } from '../cli/providers/registry.js';

const dirs: string[] = [];
afterEach(async () => { for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true }); });

async function seat(role?: string, args: string[] = []): Promise<PersonaModule> {
  const cwd = await mkdtemp(join(tmpdir(), 'nakama-turn-seat-view-')); dirs.push(cwd);
  const persona = { id: 'host', claudeMdPath: './CLAUDE.md', cli: { command: 'codex', args, env: {} },
    responseFormat: { openMarker: 'Reply:', closeMarker: 'End', skipMarker: 'Skip' } } as unknown as PersonaConfig;
  return new PersonaModule({ persona, bus: new EventBus(), cwd, sessionsDir: cwd, ...(role ? { role } : {}) });
}

const isolation = (): string => (findProvider('codex') as unknown as { isolation: string }).isolation;

it('the chat seat of a turn brain shows what it is from the moment it starts, before any turn', async () => {
  const mod = await seat();
  const seen: string[] = [];
  mod.onData((chunk) => seen.push(chunk));
  await mod.start();
  expect(mod.state).toBe('running');
  expect(seen.join('')).toContain(isolation());
  expect(mod.snapshot).toContain(isolation());
  mod.stop();
});

it('every per-turn role seat says so too, and a page that attaches later is given it', async () => {
  for (const role of ['data', 'analyst']) {
    const mod = await seat(role);
    await mod.start();
    expect(mod.snapshot, role).toContain(isolation());
    mod.stop();
  }
});

it('a restart starts the window clean: the line is there once, not once per start', async () => {
  const mod = await seat();
  await mod.start();
  await mod.start();
  expect(mod.snapshot.split(isolation()).length - 1).toBe(1);
  mod.stop();
});

// ── part 2 (ruling b2): each turn's own events drawn live, in the conversation mic's family ──────────────────

const ESC = '\x1b';
const plain = (s: string): string => s.replace(/\x1b\[[0-9;]*m/g, '');
/** Any escape or control in the window beside the renderer's own colours and line breaks. */
const foreign = (s: string): string[] => [...s.replace(/\x1b\[[0-9;]*m/g, '').matchAll(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g)].map((m) => m[0]);

it('the window opens on the session card: the CLI, its model and effort, the isolation line, and no folder', async () => {
  const mod = await seat('data', ['-m', 'gpt-6-astra', '-c', 'model_reasoning_effort=high']);
  await mod.start();
  const shown = plain(mod.snapshot);
  expect(shown).toContain('>_ OpenAI Codex');
  expect(shown).toMatch(/model:\s+gpt-6-astra high/);
  expect(shown).toContain(isolation());
  expect(shown).not.toMatch(/[A-Za-z]:[\\/]|\/(?:Users|home)\//);
  expect(shown).not.toContain(tmpdir());
  mod.stop();
});

it("a turn is drawn as it streams: the input, the turn's session, its thinking, then the released answer", async () => {
  const mod = await seat('data');
  await mod.start();
  const seen: string[] = [];
  mod.onData((chunk) => seen.push(chunk));
  await mod.submitPrompt!('ROLE BRIEF: count the chat');
  last.options!.onEvent!({ type: 'thread.started', thread_id: '019a-thread' });
  last.options!.onEvent!({ type: 'item.completed', item: { type: 'reasoning', text: '**Counting** the lines' } });
  last.options!.onEvent!({ type: 'item.completed', item: { type: 'agent_message', text: 'Reply: forty End' } });
  last.options!.onReply('Reply: forty End');
  const live = plain(seen.join(''));
  const order = ['› ROLE BRIEF: count the chat', 'session 019a-thread', 'Counting the lines', '• Reply: forty End'].map((s) => live.indexOf(s));
  expect(order.every((at) => at >= 0), live).toBe(true);
  expect([...order].sort((a, b) => a - b)).toEqual(order);
  // the streamed answer item is not drawn: only the released answer is, once
  expect(live.split('forty').length - 1).toBe(1);
  mod.stop();
});

it('a chat line carrying an escape sequence reaches the window as text, never as a terminal command', async () => {
  const mod = await seat();
  await mod.start();
  const seen: string[] = [];
  mod.onData((chunk) => seen.push(chunk));
  await mod.submitPrompt!(`viewer: hi ${ESC}[2J${ESC}[H${ESC}]0;owned\x07${ESC}[?1049h\x9b2J bye`);
  last.options!.onReply(`Reply: ${ESC}[31mhello${ESC}]8;;https://x.test${ESC}\\ End`);
  const window = seen.join('');
  expect(foreign(window)).toEqual([]);
  expect(foreign(mod.snapshot)).toEqual([]);
  expect(plain(window)).toContain('viewer: hi');
  expect(plain(window)).toContain('bye');
  expect(plain(window)).not.toContain('owned');
  mod.stop();
});

it('a line or an answer that holds a private shape is not drawn', async () => {
  const mod = await seat();
  await mod.start();
  await mod.submitPrompt!('viewer: my file is C:\\Users\\someone\\a.txt');
  last.options!.onReply('Reply: write to someone@example.com End');
  expect(plain(mod.snapshot)).not.toContain('someone');
  expect(plain(mod.snapshot)).toMatch(/not drawn/);
  mod.stop();
});

it("a stopped or failed turn says so in the window, in Nakama's own words", async () => {
  const mod = await seat();
  await mod.start();
  last.options!.onDropped!({ reason: 'a tool call was found.', what: 'a call' });
  expect(plain(mod.snapshot)).toContain('■ Reply not used: a tool call was found.');
  mod.stop();
});
