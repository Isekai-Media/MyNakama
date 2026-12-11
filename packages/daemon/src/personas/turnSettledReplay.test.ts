import { readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The self-check wedge (a live capture, Claude Code 2.1.300): after bob's
 * `🎤 End` the CLI repaints only the empty prompt row (`>` + U+00A0) and the bottom rule; the top
 * rule is already on screen, so it is never redrawn. The dispatcher checkpoints at the reply's end
 * (`markChatInput(block.endOffset)`), and a fresh slice without a whole box never read `ready`, so
 * `chatInputPending` latched and the self-check timed out "CLI did not return to a fresh empty input".
 * The checkpoint is the dispatcher's own block-end mark, not the recovery Enter: bob's paste in
 * these buffers was never swallowed. Replayed byte for byte from both live self-check transcripts.
 */
interface Session { label: string; buffer: string; replyEnds: number[] }
const live = JSON.parse(readFileSync(fileURLToPath(new URL(
  '../cli/pty/__fixtures__/claude-v2.1.300-self-check-differential-repaint.live.json', import.meta.url)), 'utf8')) as
  { cols: number; sessions: Session[] };

const pty = vi.hoisted(() => ({ emit: (_chunk: string) => {} }));
vi.mock('../cli/pty/client.js', () => ({ spawnPtyProcess: () => ({
  pid: 77, pty: { cols: 120 }, resize() {}, write() {}, kill() {},
  onData(listener: (chunk: string) => void) { pty.emit = listener; return () => {}; },
  onExit() { return () => {}; },
}) }));
vi.mock('../cli/resolve.js', () => ({ resolveSpawn: async (command: string, args: string[]) => ({ command, args, requested: command }) }));
vi.mock('../cli/providers/registry.js', async (original) => ({ ...(await original<typeof import('../cli/providers/registry.js')>()), prepareLaunch: async () => ({ locked: true }), hardenCliArgs: (_: string, args: string[]) => ({ args, notes: [] }) }));
import { PersonaModule } from './module.js';
import { defaultPersonaConfig } from './defaults.js';
import { EventBus } from '../core/eventBus.js';

let root: string;
let mod: PersonaModule;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'nakama-turn-settled-'));
  mod = new PersonaModule({ bus: new EventBus(), cwd: root, sessionsDir: join(root, 'sessions'),
    persona: defaultPersonaConfig('tovar', 'Tovar', { cooldowns: { perPersonaSeconds: 0, perChatterSeconds: 0, globalCapPerHour: 100 } }) });
  await mod.start();
});
afterEach(async () => {
  mod.stop();
  await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

/** Feed the live bytes, checkpointing at each reply end the way the dispatcher does. */
function replay(session: Session, upTo = session.buffer.length) {
  let at = 0;
  for (const end of session.replyEnds.filter((e) => e <= upTo)) {
    pty.emit(session.buffer.slice(at, end));
    mod.markChatInput(end);
    at = end;
  }
  pty.emit(session.buffer.slice(at, upTo));
}

describe.each(live.sessions.map((s) => [s.label, s] as const))('live 2.1.300 self-check (%s)', (_label, session) => {
  it('fixture sanity: two replies, and the final repaint after the last one has no top rule', () => {
    expect(session.replyEnds).toHaveLength(2);
    const tail = session.buffer.slice(session.replyEnds[1]!);
    expect(tail).toContain('> ');
    expect(tail).not.toMatch(/─{20}[\s\S]*> /); // no rule before the prompt row
  });

  it('RED before the cure: the turn settles on its own final repaint after the last reply', () => {
    replay(session);
    expect(mod.readiness.state).toBe('ready');
    expect(mod.chatInputPending).toBe(false);
  });

  it('a reply that has ended but whose CLI has not repainted the prompt is still pending', () => {
    replay(session, session.replyEnds[1]!);
    expect(mod.chatInputPending).toBe(true);
  });

  it('from the reply\'s end it settles only once the empty prompt row AND the full rule are painted', () => {
    const end = session.replyEnds[1]!;
    const prompt = session.buffer.indexOf('> ', end);
    const rule = session.buffer.indexOf('─'.repeat(live.cols), prompt);
    let first = -1;
    for (let e = end; e <= session.buffer.length && first < 0; e++) {
      if (settledSlice(session.buffer.slice(end, e))) first = e;
    }
    expect(first).toBeGreaterThanOrEqual(rule + live.cols);
  });
});

/** The module's verdict on one fresh slice: checkpoint, feed it, ask. */
function settledSlice(fresh: string): boolean {
  mod.markChatInput(mod.bytesSeen);
  pty.emit(fresh);
  return !mod.chatInputPending;
}

describe('a settled-turn tail cannot be forged or misread', () => {
  const rule = '─'.repeat(live.cols);
  it('an indented prompt and rule inside reply text do not settle', () => {
    mod.markChatInput(mod.bytesSeen);
    pty.emit(`\r\n  > \r\n  ${'─'.repeat(live.cols - 2)}\r\n`);
    expect(mod.chatInputPending).toBe(true);
  });
  it('a short rule under an empty prompt row does not settle', () => {
    mod.markChatInput(mod.bytesSeen);
    pty.emit(`\x1b[39;1H> \x1b[K\r\n${'─'.repeat(40)}\r\n`);
    expect(mod.chatInputPending).toBe(true);
  });
  it('a running footer after the tail does not settle', () => {
    mod.markChatInput(mod.bytesSeen);
    pty.emit(`\x1b[39;1H> \x1b[K\r\n${rule}\r\n  esc to interrupt\r\n`);
    expect(mod.chatInputPending).toBe(true);
  });
  it('a prompt row holding text does not settle', () => {
    mod.markChatInput(mod.bytesSeen);
    pty.emit(`\x1b[39;1H> leftover text\x1b[K\r\n${rule}\r\n`);
    expect(mod.chatInputPending).toBe(true);
  });
  it('a trust or review footer after the tail does not settle', () => {
    mod.markChatInput(mod.bytesSeen);
    pty.emit(`\x1b[39;1H> \x1b[K\r\n${rule}\r\n  review and press Enter to send\r\n`);
    expect(mod.chatInputPending).toBe(true);
  });
  it('the clean tail settles', () => {
    mod.markChatInput(mod.bytesSeen);
    pty.emit(`\x1b[36;1H✻ Cogitated for 2s\x1b[K\r\n\x1b[K\x1b[39;1H> \x1b[K\r\n${rule}\r\n  paste again to expand\r\n`);
    expect(mod.chatInputPending).toBe(false);
  });
});
