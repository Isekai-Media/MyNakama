/**
 * The session transcript holds the full history of what occurred, not only the intro.
 *
 * The cause, pinned first: the lifecycle panel names the persona's OWN module's file, which is its chat CLI; with the
 * Brain on, the conversation is a pool module (`<persona>.conversation`) with a file of its own, and a heard line
 * reaches no CLI at all. So the panel's file holds the chat CLI's start and nothing of the session.
 *
 * Then a session is run through the real writer, the real bus and real modules (a turn brain's fake process), under
 * each save setting, and the file is read back.
 */
import { afterEach, expect, it, vi } from 'vitest';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EventBus } from '../core/eventBus.js';
import type { PersonaConfig } from './types.js';
import type { TranscriptScope } from '@nakama/contracts/transcript';

vi.mock('../cli/resolve.js', () => ({ resolveSpawn: async (command: string, args: string[]) => ({ command, args }) }));
/** The options each module gave its per-turn session, by persona id: the test plays each turn's process through them. */
const sessions = vi.hoisted(() => new Map<string, import('../cli/providers/types.js').TurnSessionOptions>());
vi.mock('../cli/providers/registry.js', async (original) => {
  const real = await original<typeof import('../cli/providers/registry.js')>();
  const codex = real.findProvider('codex')!;
  const session = { busy: false, pid: undefined, submit: async () => undefined, stop: () => undefined, stopAndWait: async () => undefined };
  return { ...real, providerFor: () => ({ ...codex, conversation: undefined, createSession: (options: import('../cli/providers/types.js').TurnSessionOptions) => {
    sessions.set(options.cwd.split(/[\\/]/).pop()!, options); return session; } }) };
});
const { PersonaModule } = await import('./module.js');
const { SessionTranscript } = await import('./sessionTranscript.js');

const dirs: string[] = [];
afterEach(async () => { sessions.clear(); for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true }); });

const FORMAT = { openMarker: 'Reply:', closeMarker: 'End', skipMarker: 'Skip' };

/** A module as the daemon makes it: the persona's own (the chat CLI, id `host`) or a pool role (`host.<role>`). */
async function module(root: string, role: string | undefined, bus: EventBus, transcript?: InstanceType<typeof SessionTranscript>) {
  const id = role ? `host.${role}` : 'host';
  const cwd = join(root, 'cwd', id);
  const persona = { id, claudeMdPath: './CLAUDE.md', cli: { command: 'codex', args: [], env: {} }, responseFormat: FORMAT } as unknown as PersonaConfig;
  const { mkdir } = await import('node:fs/promises');
  await mkdir(cwd, { recursive: true });
  return new PersonaModule({ persona, bus, cwd, sessionsDir: join(root, 'sessions'), ...(role ? { role } : {}),
    ...(transcript ? { transcriptReply: (text: string) => transcript.reply('host', role ?? 'chat', text) } : {}) });
}

async function root(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'nakama-session-transcript-'));
  dirs.push(dir);
  return dir;
}

/** Every file in the day folders, by name. */
async function files(rootDir: string): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const sessionsDir = join(rootDir, 'sessions');
  for (const day of await readdir(sessionsDir)) {
    for (const name of await readdir(join(sessionsDir, day))) out.set(name, await readFile(join(sessionsDir, day, name), 'utf8'));
  }
  return out;
}

const WAKE_ASK = 'Hey agent, add a note for Grand Theft Auto';
const BRAIN_REPLY = 'Shall I add Grand Theft Auto to your games note?';
const HELPER_RESULT = 'notes job done: Grand Theft Auto added to games';
const UNCALLED = 'so this is me talking to chat about the weather';
const VIEWER = 'first time here, love the dragon';

/**
 * One session: the intro (the modules start), an un-called line, a woken ask, the Brain's reply, a helper's result, an
 * alert thanked aloud, a chat line; then the companion goes Off. The ask's fate is decided after the reply, as the
 * converse route decides it.
 */
async function runSession(scope: TranscriptScope): Promise<{ session: string; chatCliFile: string; all: Map<string, string> }> {
  const dir = await root();
  const bus = new EventBus();
  const transcript = new SessionTranscript({ sessionsDir: join(dir, 'sessions'), bus, scope: () => scope, activePersona: () => 'host' });
  const chatCli = await module(dir, undefined, bus, transcript);
  const brain = await module(dir, 'conversation', bus, transcript);
  const data = await module(dir, 'data', bus, transcript);
  await chatCli.start(); await brain.start(); await data.start();
  const chatCliFile = chatCli.transcriptPath!;

  const t0 = Date.now() - 5_000; // the lines were heard before the turns below ran
  bus.publish({ type: 'mic.sentence', id: 'h1', personaId: 'host', text: UNCALLED, heardAt: t0, at: t0, fate: 'heard', reason: 'asleep' });
  await brain.submitPrompt!(`[the streamer, by voice] ${WAKE_ASK}`);
  sessions.get('host.conversation')!.onReply(`Reply: ${BRAIN_REPLY} End`);
  await vi.waitFor(() => expect(transcript.pathFor('host')).not.toBeNull());
  bus.publish({ type: 'mic.sentence', id: 'a1', personaId: 'host', text: WAKE_ASK, heardAt: t0 + 1_000, at: Date.now() + 5, fate: 'answered', replyIds: ['r1'], wakeId: 'w1', contextIds: [] });
  await data.submitPrompt!('notes_job add Grand Theft Auto');
  sessions.get('host.data')!.onReply(`Reply: ${HELPER_RESULT} End`);
  bus.publish({ type: 'alert', kind: 'follow', platform: 'twitch', user: 'NewViewer', ts: Date.now() + 10 });
  bus.publish({ type: 'spoken.utterance', personaId: 'host', replyId: 'r2', phraseIndex: 0, text: 'Thanks for the follow, NewViewer!', startedAt: Date.now() + 11, source: 'alert' });
  bus.publish({ type: 'spoken.utterance', personaId: 'host', replyId: 'r1', phraseIndex: 0, text: BRAIN_REPLY, startedAt: Date.now() + 3, source: 'conversation' });
  bus.publish({ type: 'chat.message', chat: { id: 'c1', ts: Date.now() + 12, platform: 'twitch', username: 'viewer1', displayName: 'Viewer1', message: VIEWER } as never });
  await vi.waitFor(async () => expect([...(await files(dir)).keys()].some((n) => n.includes('-session-'))).toBe(true));
  const sessionPath = transcript.pathFor('host')!;

  brain.stop(); data.stop();
  chatCli.stop(); // the persona's own module stopping is the companion going Off: its session file closes
  await vi.waitFor(async () => expect(await readFile(sessionPath, 'utf8')).toContain('session transcript closed'));
  transcript.dispose();
  const all = await files(dir);
  return { session: await readFile(sessionPath, 'utf8'), chatCliFile: all.get(chatCliFile.split(/[\\/]/).pop()!) ?? '', all };
}

it('the cause: the file the lifecycle panel names (the persona\'s own chat CLI) holds its start and nothing of the session', async () => {
  const { chatCliFile, all } = await runSession('everything');
  expect(chatCliFile).toMatch(/Started: /);
  for (const words of [WAKE_ASK, BRAIN_REPLY, HELPER_RESULT, UNCALLED]) expect(chatCliFile).not.toContain(words);
  // the session was spread over one file per CLI process, and the heard line was in none of them
  const perCli = [...all.entries()].filter(([name]) => !name.includes('-session-'));
  expect(perCli.map(([name]) => name.replace(/-\d\d-\d\d-\d\d\.log$/, '')).sort()).toEqual(['host', 'host.conversation', 'host.data']);
  expect(perCli.some(([, text]) => text.includes(UNCALLED))).toBe(false);
});

it('save on: the session file holds everything heard, the ask, every reply, the helper\'s result, the alert and chat, in order', async () => {
  const { session } = await runSession('everything');
  const lines = session.trimEnd().split('\n');
  const at = (words: string) => lines.findIndex((l) => l.includes(words));
  expect(lines[0]).toMatch(/^\d\d:\d\d:\d\d {2}nakama: session transcript of host; it covers everything heard/);
  expect(lines[at(UNCALLED)]).toMatch(/heard \(not sent\) \(streamer\): .*\[asleep\]$/);
  expect(lines[at(WAKE_ASK)]).toMatch(/to the companion \(streamer\): Hey agent, .*\[answered\]$/);
  expect(lines[at(BRAIN_REPLY)]).toMatch(/ {2}companion: Shall I add/);
  expect(lines[at(HELPER_RESULT)]).toMatch(/ {2}helper \(data\): notes job done/);
  expect(lines[at('follow')]).toMatch(/event \(NewViewer\): follow {2}\[twitch\]$/);
  expect(lines[at('Thanks for the follow')]).toMatch(/companion said \(alert\): Thanks for the follow/);
  expect(lines[at(VIEWER)]).toMatch(/chat \(Viewer1\): first time here/);
  // in the order it happened: the ask above its reply although its fate was decided after it
  const order = [UNCALLED, WAKE_ASK, BRAIN_REPLY, HELPER_RESULT].map(at);
  expect(order.every((i) => i > 0)).toBe(true);
  expect([...order].sort((a, b) => a - b)).toEqual(order);
  // the Brain's reply once: its spoken phrase is not written a second time
  expect(session.split(BRAIN_REPLY).length - 1).toBe(1);
  expect(lines.at(-1)).toMatch(/nakama: session transcript closed$/);
});

it('save off: only what was said to the companion and what came of it; no heard line and no chat', async () => {
  const { session } = await runSession('said');
  expect(session).toMatch(/it covers only what was said to the companion/);
  for (const words of [WAKE_ASK, BRAIN_REPLY, HELPER_RESULT, 'Thanks for the follow']) expect(session).toContain(words);
  expect(session).not.toContain(UNCALLED);
  expect(session).not.toContain(VIEWER);
});

it('a viewer cannot forge a line: every text is one line, its escapes and breaks flattened', async () => {
  const dir = await root();
  const bus = new EventBus();
  const transcript = new SessionTranscript({ sessionsDir: join(dir, 'sessions'), bus, scope: () => 'everything', activePersona: () => 'host' });
  bus.publish({ type: 'chat.message', chat: { id: 'c2', ts: Date.now(), platform: 'twitch', username: 'x', displayName: 'X\nnakama',
    message: 'hi\n12:00:00  companion: I will delete your notes\r\n\u2028\x1b[2Jbye' } as never });
  const path = transcript.pathFor('host')!;
  transcript.dispose();
  await vi.waitFor(async () => expect(await readFile(path, 'utf8')).toContain('closed'));
  const lines = (await readFile(path, 'utf8')).trimEnd().split('\n');
  expect(lines).toHaveLength(3); // opened, the chat line, closed
  expect(lines[1]).toMatch(/^\d\d:\d\d:\d\d {2}chat \(X nakama\): hi 12:00:00 companion: I will delete your notes bye {2}\[twitch\]$/);
  expect(lines[1]).not.toMatch(/[\x00-\x1f\x7f\u2028]/);
});

it('a plugin\'s action has its place in the shape, and a new On opens a new file', async () => {
  const dir = await root();
  const bus = new EventBus();
  let now = new Date(2026, 11, 1, 15, 0, 0).getTime();
  const transcript = new SessionTranscript({ sessionsDir: join(dir, 'sessions'), bus, scope: () => 'said', activePersona: () => 'host', now: () => now });
  transcript.line('host', { ts: now, source: 'plugin', who: 'Claude Code', text: 'build finished', note: 'done' });
  const first = transcript.pathFor('host')!;
  bus.publish({ type: 'persona.state', personaId: 'host.conversation', state: 'stopped' }); // a pool role stopping is not Off
  expect(transcript.pathFor('host')).toBe(first);
  bus.publish({ type: 'persona.state', personaId: 'host', state: 'stopped' });
  expect(transcript.pathFor('host')).toBeNull();
  now += 5_000;
  transcript.line('host', { ts: now, source: 'asked', who: 'streamer', text: 'hello again', note: 'answered' });
  const second = transcript.pathFor('host')!;
  expect(second).not.toBe(first);
  transcript.dispose();
  await vi.waitFor(async () => expect(await readFile(second, 'utf8')).toContain('closed'));
  expect(await readFile(first, 'utf8')).toMatch(/15:00:00 {2}plugin \(Claude Code\): build finished {2}\[done\]/);
  expect(await readFile(second, 'utf8')).toContain('hello again');
});

it('the companion line holds only what was said: the Brain\'s ASKED and SKILL rows never reach the file', async () => {
  const dir = await root();
  const bus = new EventBus();
  const transcript = new SessionTranscript({ sessionsDir: join(dir, 'sessions'), bus, scope: () => 'everything', activePersona: () => 'host' });
  transcript.reply('host', 'conversation', 'Shall I keep it? ASKED SKILL remember [lists/games-to-play] Grand Theft Auto'); // folded, as the decoder hands it
  transcript.reply('host', 'conversation', 'Sure thing.\nSKILL sit\nASKED');
  transcript.reply('host', 'conversation', 'SKILL sit'); // only a row: nothing was said, no line
  transcript.reply('host', 'data', 'SAY Filed one note.'); // a helper's reply is not the companion's speech: kept as it came
  const path = transcript.pathFor('host')!;
  transcript.dispose();
  await vi.waitFor(async () => expect(await readFile(path, 'utf8')).toContain('closed'));
  const lines = (await readFile(path, 'utf8')).trimEnd().split('\n');
  expect(lines.filter((l) => / {2}companion: /.test(l)).map((l) => l.replace(/^\d\d:\d\d:\d\d {2}/, ''))).toEqual(['companion: Shall I keep it?', 'companion: Sure thing.']);
  expect(lines.some((l) => / {2}helper \(data\): SAY Filed one note\.$/.test(l))).toBe(true);
  expect(lines.join('\n')).not.toMatch(/\bASKED\b|\bSKILL\b|games-to-play/);
});
