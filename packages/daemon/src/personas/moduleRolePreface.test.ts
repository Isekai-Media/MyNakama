/**
 * A pool role on a Claude terminal is launched with a daemon-written role notes file: the persona's notes and then
 * the role's trusted preface (cli/providers/rolePreface), handed over by the instruction flag, never in the message
 * slot. The chat CLI keeps the persona's notes alone.
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { EventEmitter } from 'node:events';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EventBus } from '../core/eventBus.js';
import { PERSONA_INSTRUCTIONS_FLAG } from '../cli/providers/claude/guard.js';
import { rolePreface } from '../cli/providers/rolePreface.js';
import { markerRules, PRIVACY_NOTE } from '../cli/providers/turnPrompt.js';
import { defaultPersonaConfig } from './defaults.js';

const term = vi.hoisted(() => ({ args: [] as string[] }));
vi.mock('../cli/pty/client.js', () => ({ spawnPtyProcess: (o: { args: string[] }) => {
  term.args = o.args;
  const events = new EventEmitter();
  return { pid: 4243, pty: { cols: 120 }, resize() {}, write() {}, kill: () => { events.emit('exit', { exitCode: 0 }); },
    onData: () => () => {}, onExit: (listener: (...a: unknown[]) => void) => { events.on('exit', listener); return () => events.off('exit', listener); } };
} }));
vi.mock('../cli/resolve.js', () => ({ resolveSpawn: async (command: string, args: string[]) => ({ command, args, requested: command }) }));
import { PersonaModule } from './module.js';

let root: string;
let mod: PersonaModule | undefined;
beforeEach(async () => { root = await mkdtemp(join(tmpdir(), 'nakama-role-preface-')); term.args = []; });
afterEach(async () => { await mod?.stopAndWait().catch(() => undefined); mod = undefined; await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 25 }); });

async function launched(role: string | undefined, safeMode = true, args: string[] = ['--model', 'sonnet'], format?: { openMarker: string; closeMarker: string; skipMarker: string }): Promise<{ file: string | undefined; text: string }> {
  const cwd = join(root, 'host');
  await mkdir(cwd, { recursive: true });
  await writeFile(join(cwd, 'CLAUDE.md'), 'You are Tovar, the co-host.\n', 'utf8');
  const persona = defaultPersonaConfig('host', 'Host', { cooldowns: { perPersonaSeconds: 0, perChatterSeconds: 0, globalCapPerHour: 100 } });
  persona.claudeMdPath = './CLAUDE.md';
  if (format) persona.responseFormat = format;
  persona.cli = { ...persona.cli, command: 'claude', args, env: { CLAUDE_CONFIG_DIR: join(root, 'config') } };
  mod = new PersonaModule({ persona, bus: new EventBus(), cwd, sessionsDir: join(root, 'logs'), safeMode: () => safeMode, ...(role ? { role } : {}) });
  await mod.start();
  const at = term.args.indexOf(PERSONA_INSTRUCTIONS_FLAG);
  const file = at < 0 ? undefined : term.args[at + 1];
  return { file, text: file ? await readFile(file, 'utf8') : '' };
}

it('the data seat on a Claude terminal: its notes file holds the persona\'s notes, then its own seat\'s preface', async () => {
  const { file, text } = await launched('data');
  expect(file).toBeDefined();
  expect(text.indexOf('You are Tovar, the co-host.')).toBe(0);
  expect(text).toContain(rolePreface('data')!);
  expect(text.indexOf(rolePreface('data')!)).toBeGreaterThan(0);
  expect(term.args.filter((a) => a === PERSONA_INSTRUCTIONS_FLAG)).toHaveLength(1);
});


it('with safe mode off the role still gets its preface by the flag', async () => {
  const { text } = await launched('data', false);
  expect(text).toContain(rolePreface('data')!);
});

// With safe mode off a literal `--` ends the options; the flag must come before it.
it('with safe mode off and a literal -- in the args, the role flag and its file come before the delimiter', async () => {
  const { file } = await launched('data', false, ['--model', 'sonnet', '--', 'hello']);
  const flag = term.args.indexOf(PERSONA_INSTRUCTIONS_FLAG);
  const cut = term.args.indexOf('--');
  expect(flag).toBeGreaterThan(-1);
  expect(cut).toBeGreaterThan(flag + 1);
  expect(term.args[flag + 1]).toBe(file);
  expect(term.args.slice(cut)).toEqual(['--', 'hello']);
  expect(term.args).toContain('sonnet');
});

it("the chat CLI is a helper (brain topology S3): its notes carry the chat seat's preface, never the data seat's", async () => {
  const { text } = await launched(undefined);
  expect(text).not.toContain('you are the data seat');
  expect(text).toContain(rolePreface('chat')!);
});

// No user name on stream (the Claude terminal route): every Claude terminal seat is told, in its trusted
// notes file, that what its CLI knows about the machine is private. The words come from their one source.
it.each([['chat CLI (no role)', undefined], ['chat', 'chat'], ['data', 'data']])(
  'the %s seat on a Claude terminal carries the privacy note once, after the persona\'s notes', async (_name, role) => {
    const { file, text } = await launched(role);
    expect(file).toBeDefined();
    expect(text.indexOf('You are Tovar, the co-host.')).toBe(0);
    expect(text.split(PRIVACY_NOTE)).toHaveLength(2);
    expect(term.args.filter((a) => a === PERSONA_INSTRUCTIONS_FLAG)).toHaveLength(1);
  });

it('the data seat\'s privacy note comes after its own seat\'s preface', async () => {
  const { text } = await launched('data');
  expect(text.indexOf(PRIVACY_NOTE)).toBeGreaterThan(text.indexOf(rolePreface('data')!));
});

it('with safe mode off the chat CLI still gets the privacy note by the flag, and its persona notes are not copied in', async () => {
  const { text } = await launched(undefined, false);
  expect(text).toContain(PRIVACY_NOTE);
  expect(text).not.toContain('You are Tovar, the co-host.');
});

// "Nakama ships no starter persona", B1 ask 1: the daemon gives the reply format, and it is the persona's own.
// A persona whose format differs from the default gets ITS markers in the role's notes, so the decoder finds its reply.
it.each([['chat CLI (no role)', undefined], ['data', 'data']])(
  "the %s seat's notes carry the persona's own reply format, not the default", async (_name, role) => {
    const own = { openMarker: '>> Say:', closeMarker: '>> Done', skipMarker: '>> Pass' };
    const { text } = await launched(role, true, ['--model', 'sonnet'], own);
    expect(text).toContain(markerRules(own));
    expect(text).not.toContain('🎤 Reply:');
  });
