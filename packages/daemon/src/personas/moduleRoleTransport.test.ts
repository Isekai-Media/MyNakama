/**
 * The module starts its CLI on the transport chosen for its brain AND its role. With a turn brain that offers a
 * running session, the chat role still gets the per-turn route; the conversation role is started on the session
 * (before it the start was refused), and never quietly on the per-turn route.
 */
import { afterEach, expect, it, vi } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EventBus } from '../core/eventBus.js';
import { logger } from '../core/logger.js';
import type { PersonaConfig } from './types.js';

const fake = vi.hoisted(() => ({ view: false, screen: '', viewers: new Set<(chunk: string) => void>(), created: 0, offersSession: true, sessions: 0, started: 0, stopped: 0, submitted: [] as string[], startError: '',
  reply: (_text: string) => {}, fail: (_message: string) => {}, phrase: undefined as ((phrase: string) => void) | undefined,
  options: undefined as { preface?: string } | undefined }));
vi.mock('../cli/resolve.js', () => ({ resolveSpawn: async (command: string, args: string[]) => ({ command, args }) }));
vi.mock('../cli/providers/registry.js', async (original) => {
  const real = await original<typeof import('../cli/providers/registry.js')>();
  const codex = real.findProvider('codex')!;
  const session = { busy: false, pid: undefined, submit: async () => undefined, stop: () => undefined, stopAndWait: async () => undefined };
  const conversation = { isolation: 'one locked-down session', createSession: (options: { onReply: (text: string) => void; onError: (message: string) => void; onPhrase?: (phrase: string) => void }) => {
    fake.sessions++; fake.reply = options.onReply; fake.fail = options.onError; fake.phrase = options.onPhrase;
    return { ...session, start: async () => { fake.started++; if (fake.startError) throw Error(fake.startError); },
      // The session's own terminal, as Open CLI may look at it; absent on a session that has none.
      ...(fake.view ? { view: { cols: 120, rows: 24, get snapshot() { return fake.screen; },
        onData: (listener: (chunk: string) => void) => { fake.viewers.add(listener); return () => { fake.viewers.delete(listener); }; } } } : {}),
      submit: async (text: string) => { fake.submitted.push(text); }, stopAndWait: async () => { fake.stopped++; } };
  } };
  // The real Codex provider offers a session now, so "no session" has to take it away.
  return { ...real, providerFor: () => ({ ...codex, conversation: fake.offersSession ? conversation : undefined,
    createSession: (options: { preface?: string }) => { fake.created++; fake.options = options; return session; } }) };
});
import { PersonaModule } from './module.js';

const dirs: string[] = [];
afterEach(async () => { fake.viewers.clear(); Object.assign(fake, { view: false, screen: '', created: 0, offersSession: true, sessions: 0, started: 0, stopped: 0, submitted: [], startError: '' }); for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true }); });

async function started(role?: string): Promise<PersonaModule> {
  const cwd = await mkdtemp(join(tmpdir(), 'nakama-role-transport-')); dirs.push(cwd);
  const persona = { id: 'host', claudeMdPath: './CLAUDE.md', cli: { command: 'codex', args: [], env: {} },
    responseFormat: { openMarker: 'Reply:', closeMarker: 'End', skipMarker: 'Skip' } } as unknown as PersonaConfig;
  const mod = new PersonaModule({ persona, bus: new EventBus(), cwd, sessionsDir: cwd, ...(role ? { role } : {}) });
  await mod.start();
  return mod;
}

it('the chat role of a session-capable turn brain still runs per turn', async () => {
  for (const role of [undefined, 'chat', 'data']) {
    fake.created = 0;
    const mod = await started(role);
    expect(mod.state, String(role)).toBe('running');
    expect(mod.submitPrompt, String(role)).toBeTypeOf('function');
    expect(fake.created, String(role)).toBe(1);
    mod.stop();
  }
});

it('the conversation role is started on the session, once, and never on the per-turn route', async () => {
  // Changed on purpose when the conversation role got its held session (was: the start is refused with SESSION_NOT_BUILT).
  const mod = await started('conversation');
  expect(mod.state).toBe('running');
  expect(fake.created).toBe(0);
  expect([fake.sessions, fake.started]).toEqual([1, 1]);
  expect(mod.holdsSession).toBe(true);
  expect(mod.readiness).toEqual({ state: 'ready' });
});

// The trusted preface: a turn brain's role seat is told which seat it is in frameTurn's trusted section.
// Changed on purpose by brain topology S3 (was: "the chat role is handed none"): Chat is a helper now, so it is told its seat too.
it('a per-turn role session is handed its own seat\'s preface, the chat role included', async () => {
  for (const [role, seat] of [['data', 'you are the data seat'], ['chat', 'you are the chat seat']] as const) {
    const mod = await started(role);
    expect(fake.options?.preface, role).toContain(seat);
    mod.stop();
  }
});

it('a per-turn role holds no session', async () => {
  const mod = await started('data');
  expect(mod.holdsSession).toBe(false);
  mod.stop();
});

it('a turn goes to the session and its answer comes back through the decoder, the second identical answer too', async () => {
  const mod = await started('conversation');
  const blocks: string[] = [];
  mod.onDecoderBlock((block) => { if (block.kind === 'reply') blocks.push(block.text.trim()); });
  await mod.submitPrompt!('Is water wet?');
  fake.reply('Reply: Yes. End');
  await mod.submitPrompt!('Is fire hot?');
  fake.reply('Reply: Yes. End');
  expect(fake.submitted).toEqual(['Is water wet?', 'Is fire hot?']);
  expect(blocks).toEqual(['Yes.', 'Yes.']);
});

it('a session that cannot start leaves the module in error with the words the session gave, and is closed', async () => {
  fake.startError = 'Codex did not show an empty composer.';
  const mod = await started('conversation');
  expect(mod.state).toBe('error');
  expect(mod.detail).toContain('Codex did not show an empty composer.');
  expect(fake.stopped).toBe(1);
  expect(mod.submitPrompt).toBeUndefined();
  expect(mod.holdsSession).toBe(false);
});

it('a session that fails later puts the module in error; the next start is a new session', async () => {
  const mod = await started('conversation');
  fake.fail('The Codex conversation CLI exited.');
  expect(mod.state).toBe('error');
  await mod.start();
  expect(mod.state).toBe('running');
  expect([fake.sessions, fake.started]).toEqual([2, 2]);
  expect(fake.stopped).toBeGreaterThanOrEqual(1); // the old one was closed and awaited first
});

it('Off closes the session and waits for it; On after it is a new session', async () => {
  const mod = await started('conversation');
  await mod.stopAndWait();
  expect(mod.state).toBe('stopped');
  expect(fake.stopped).toBe(1);
  expect(mod.holdsSession).toBe(false);
  await mod.start();
  expect([fake.sessions, fake.started]).toEqual([2, 2]);
});

it('the conversation role of a turn brain with no session falls back to the per-turn route', async () => {
  fake.offersSession = false;
  const mod = await started('conversation');
  expect(mod.state).toBe('running');
  expect(fake.created).toBe(1);
  mod.stop();
});

it('a phrase the session releases reaches whoever listens to this CLI\'s speech, and nobody after Off', async () => {
  const mod = await started('conversation');
  const heard: string[] = [];
  const unhear = mod.onSpeech((phrase) => heard.push(phrase));
  fake.phrase!('A small fox found a friend.');
  expect(heard).toEqual(['A small fox found a friend.']);
  unhear();
  fake.phrase!('Nobody hears this.');
  mod.onSpeech((phrase) => heard.push(phrase));
  await mod.stopAndWait();
  fake.phrase!('A phrase of a session that was stopped.');
  expect(heard).toEqual(['A small fox found a friend.']);
});

it('a listener that throws does not stop the others or the session', async () => {
  // The throw is provoked: its warn is asserted here, silenced, never printed as a stack.
  const warn = vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
  try {
    const mod = await started('conversation');
    const heard: string[] = [];
    mod.onSpeech(() => { throw Error('a listener broke'); });
    mod.onSpeech((phrase) => heard.push(phrase));
    expect(() => fake.phrase!('Still heard.')).not.toThrow();
    expect(heard).toEqual(['Still heard.']);
    const threw = warn.mock.calls.filter((call) => call[1] === 'speech listener threw');
    expect(threw).toHaveLength(1);
    expect((threw[0]![0] as { err: Error }).err.message).toBe('a listener broke');
    mod.stop();
  } finally {
    warn.mockRestore();
  }
});

// ── Open CLI shows the real terminal of a held session ──────────────────────────────────────────────
const paints = (chunk: string) => { fake.screen += chunk; for (const viewer of [...fake.viewers]) viewer(chunk); };

it('RED: Open CLI on the conversation role is the session\'s own terminal: its screen so far and its raw output, not Nakama\'s Input / Answer text', async () => {
  fake.view = true;
  const mod = await started('conversation');
  paints('\x1b[2J› Ask Codex to do anything');
  expect(mod.snapshot).toBe('\x1b[2J› Ask Codex to do anything');
  const seen: string[] = [];
  mod.onData((chunk) => seen.push(chunk));
  await mod.submitPrompt!('Is water wet?');
  paints('\r\n• Reply: Yes. End');
  fake.reply('Reply: Yes. End');
  expect(seen).toEqual(['\r\n• Reply: Yes. End']); // the terminal's bytes only: no "Input:" or "Answer:" line of Nakama's
  expect(mod.snapshot).toBe('\x1b[2J› Ask Codex to do anything\r\n• Reply: Yes. End');
});

it('the answer still reaches the decoder when the page shows the real terminal', async () => {
  fake.view = true;
  const mod = await started('conversation');
  const blocks: string[] = [];
  mod.onDecoderBlock((block) => { if (block.kind === 'reply') blocks.push(block.text.trim()); });
  await mod.submitPrompt!('Is water wet?');
  paints('• Reply: No. End'); // what the screen shows is never an answer
  fake.reply('Reply: Yes. End');
  expect(blocks).toEqual(['Yes.']);
});

it('RED: the module looks once, and nothing typed or resized at it reaches a held session: its only input is a submitted turn', async () => {
  fake.view = true;
  const mod = await started('conversation');
  mod.write('/exit\r');
  mod.resize(80, 20);
  expect(fake.submitted).toEqual([]);
  expect(fake.viewers.size).toBe(1); // the module looks, once
});

it('after Off the module passes nothing on and stops looking', async () => {
  fake.view = true;
  const mod = await started('conversation');
  const seen: string[] = [];
  mod.onData((chunk) => seen.push(chunk));
  await mod.stopAndWait();
  paints('late');
  expect(seen).toEqual([]);
  expect(fake.viewers.size).toBe(0);
});

// CLI windows live (b2): the window draws the turn (personas/turnView), `› ` before the input; the file keeps `Input:`.
it('a role with no terminal of its own keeps Nakama\'s drawn input and answer (the per-turn route, and a session without a view)', async () => {
  const sgr = /\x1b\[[0-9;]*m/g;
  for (const role of ['chat', 'conversation']) {
    const mod = await started(role);
    const seen: string[] = [];
    mod.onData((chunk) => seen.push(chunk));
    await mod.submitPrompt!('Is water wet?');
    expect(seen.join('').replace(sgr, ''), role).toContain('› Is water wet?');
    expect(mod.snapshot.replace(sgr, ''), role).toContain('› Is water wet?');
    mod.stop();
  }
});
