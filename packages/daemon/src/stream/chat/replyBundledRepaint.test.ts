/**
 * replyBundledRepaint — Nakama answers ONE viewer and then goes silent for the rest of the stream.
 *
 * Pinned from a live walk of the send-as-bot gate. THE LIVE RECORD (a live
 * daemon, Claude Code v2.1.287, ASCII prompt, read-only PTY tap): viewer_ctl's mention was answered
 * in 5 s. Every one of the next 17 viewers was then skipped within ~1 s with
 * `persona_turn_unsettled: waiting for a fresh empty CLI input box`, for 5 minutes, until tovar was
 * stopped.
 *
 * THE MECHANISM: the turn-ownership belt (`ba9adb8`) marks a checkpoint when the Reply block
 * decodes (`dispatcher.ts` → `markChatInput()`), and `chatInputPending` (`personas/module.ts`)
 * holds every later chat until a NEW complete empty box is painted AFTER that checkpoint. Claude
 * Code painted the Reply block, the "done" line and the new empty box in ONE 821-byte chunk, and
 * `bytesReceived` is counted before the decoder fires, so the checkpoint lands after the box. The
 * idle CLI then only repaints its footer. No later box ever comes, so the gate never reopens.
 *
 * Fixture: `__fixtures__/claude-v2.1.287-reply-bundled-repaint.live.json`, the live chunks byte for
 * byte (boot, paste answer, turn, the bundled chunk, the idle tail). The REAL PersonaModule and the
 * REAL ChatDispatcher run on a fake PTY that replays those chunks when we write.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
// A locked Claude terminal role releases a reply only on its record (it fails closed). This file's terminal is a
// fake with no CLI to write one, so it is given the shared double of a healthy CLI's record.
import { healthyClaudeRecord } from '../../testSupport/claudeRecordDouble.js';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { PtySpawnOptions } from '../../cli/pty/client.js';

type Fixture = { boot: string[]; paste: string[]; turn: string[]; bundled: string[]; tail: string[] };
const FIXTURE: Fixture = JSON.parse(
  await readFile(fileURLToPath(new URL('./__fixtures__/claude-v2.1.287-reply-bundled-repaint.live.json', import.meta.url)), 'utf8'),
);

const cli = vi.hoisted(() => ({
  listeners: new Set<(chunk: string) => void>(),
  writes: [] as string[],
  input: '',
  users: [] as string[],
  onPaste: [] as string[],
  onEnter: [] as string[],
  emit(chunks: string[]) {
    for (const c of chunks) for (const l of this.listeners) l(c);
  },
}));

vi.mock('../../cli/pty/client.js', () => ({
  spawnPtyProcess: vi.fn((_opts: PtySpawnOptions) => ({
    pid: 4343,
    pty: {} as never,
    resize() {},
    write(data: string) {
      cli.writes.push(data);
      if (data === '\r') {
        cli.users.push(cli.input);
        cli.input = '';
        const c = cli.onEnter; cli.onEnter = []; cli.emit(c); return;
      }
      // The terminal consumes the paste envelope; it is not part of the user's text.
      expect(data.startsWith('\x1b[200~') && data.endsWith('\x1b[201~')).toBe(true);
      cli.input += data.slice(6, -6);
      const c = cli.onPaste; cli.onPaste = []; cli.emit(c);
    },
    kill() {},
    onData(l: (chunk: string) => void) {
      cli.listeners.add(l);
      return () => cli.listeners.delete(l);
    },
    onExit() { return () => undefined; },
  })),
}));

vi.mock('../../cli/resolve.js', () => ({
  resolveSpawn: vi.fn(async (command: string, args: string[]) => ({ command, args, requested: command })),
}));

// Native receipts come only from consumed Enter, never from an empty/running repaint.
// Disk parsing and generation binding remain covered by inputReceipt/inputReceiptWiring.
vi.mock('../../cli/pty/inputReceipt.js', () => ({ ClaudeInputReceipt: class {
  async checkpoint() { return cli.users.length; }
  async verify(after: number, text: string) {
    const records = cli.users.slice(after);
    return !records.length ? 'pending' : records.length === 1 && records[0] === text ? 'match' : 'mismatch';
  }
} }));

const { PersonaModule } = await import('../../personas/module.js');
const { ChatDispatcher } = await import('./dispatcher.js');
const { EventBus } = await import('../../core/eventBus.js');
const { defaultAvatarConfig } = await import('../../avatar/types.js');
import type { PersonaConfig } from '../../personas/types.js';
import type { ChatEvent } from './types.js';
import { whoFromChat } from './safeConverter.js';

function persona(): PersonaConfig {
  return {
    id: 'tovar', name: 'Tovar', displayName: 'Tovar', color: '#8b5cf6', enabled: true,
    cli: { command: 'claude', args: [], cwd: null, env: {} },
    claudeMdPath: './CLAUDE.md',
    responseFormat: { openMarker: '🎤 Reply:', closeMarker: '🎤 End', skipMarker: '🎤 Skip:' },
    filters: { respondToMentions: ['@tovar'], respondToKeywords: [], respondToQuestions: false, ignorePrefixes: ['!'], ignoreSenders: [] },
    cooldowns: { perPersonaSeconds: 0, perChatterSeconds: 0, globalCapPerHour: 1000 },
    limits: { replyMaxChars: 400 },
    streamerBot: { replyActionName: 'Tovar Reply', messageArgName: 'message', prependName: true },
    memory: { personaMemoryEnabled: false, viewerMemoryEnabled: false },
    commands: [],
    avatar: defaultAvatarConfig(),
    tts: { enabled: false },
    sprite: { enabled: false },
  } as PersonaConfig;
}
const chat = (id: string, username: string, message: string): ChatEvent =>
  ({ id, ts: Date.now(), platform: 'twitch', username, displayName: username, message, test: true }) as ChatEvent;
const sb = { get connected() { return true; }, async doActionAwait() { return { ok: true, status: 'ok' as const }; } };

let root: string;
const modules: InstanceType<typeof PersonaModule>[] = [];
beforeEach(async () => {
  vi.useFakeTimers({ shouldAdvanceTime: false });
  cli.listeners.clear();
  cli.writes.length = 0;
  cli.input = '';
  cli.users.length = 0;
  cli.onPaste = [];
  cli.onEnter = [];
  root = await mkdtemp(join(tmpdir(), 'nakama-bundled-repaint-'));
});
afterEach(async () => {
  for (const m of modules.splice(0)) m.stop();
  vi.useRealTimers();
  await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

/** Boot, answer viewer_ctl with the live turn, then a second viewer asks. `repaintAfter` adds one extra empty-box frame. */
async function answerThenAsk(repaintAfter: string[]) {
  const bus = new EventBus();
  const drafts = new Map<string, string>();
  const skips = new Map<string, string>();
  bus.subscribe((e) => {
    if (e.type === 'reply.draft') drafts.set(e.chatId, e.text);
    if (e.type === 'reply.skipped') skips.set(e.chatId, e.reason);
  });
  const mod = new PersonaModule({ claudeRecord: healthyClaudeRecord(), persona: persona(), cwd: join(root, 'cwd'), bus, sessionsDir: join(root, 'sessions'), safeMode: () => true });
  modules.push(mod);
  await mod.start();
  cli.emit(FIXTURE.boot);
  await vi.advanceTimersByTimeAsync(300);
  new ChatDispatcher({ bus, manager: { list: () => [mod] } as never, viewers: { touch: async () => null } as never, sb });
  cli.onPaste = FIXTURE.paste;
  cli.onEnter = FIXTURE.turn;
  bus.publish({ type: 'chat.message', chat: chat('chat-ctl', 'viewer_ctl', '@tovar hey, how is your day going?') });
  await vi.advanceTimersByTimeAsync(500);
  cli.emit(FIXTURE.bundled);
  await vi.advanceTimersByTimeAsync(200);
  cli.emit(FIXTURE.tail);
  cli.emit(repaintAfter);
  await vi.advanceTimersByTimeAsync(2_000);
  const writesBefore = cli.writes.length;
  bus.publish({ type: 'chat.message', chat: chat('chat-next', 'viewer_next', '@tovar what is your favourite colour?') });
  await vi.advanceTimersByTimeAsync(500);
  return { drafts, skips, nextWrites: cli.writes.slice(writesBefore) };
}

describe('after one answer the CLI still takes the next viewer (live v2.1.287, 2026-10-01)', () => {
  it('harness check: the live turn settles viewer_ctl with its own live reply', async () => {
    const { drafts } = await answerThenAsk([]);
    expect(drafts.get('chat-ctl')).toMatch(new RegExp(`^${whoFromChat(chat('chat-ctl', 'viewer_ctl', '')).sayAs}, it's going wonderfully, thank you for asking!`));
  });

  it('RED today: with the live idle tail (box bundled into the reply chunk), the next viewer is pasted and not skipped', async () => {
    const { skips, nextWrites } = await answerThenAsk([]);
    expect(skips.get('chat-next')).toBeUndefined();
    expect(nextWrites.some((w) => w.includes('viewer_next'))).toBe(true);
  });

  it('green control: one extra empty-box repaint after the reply chunk reopens the gate (only the bundling differs)', async () => {
    const box = FIXTURE.bundled[0]!.slice(FIXTURE.bundled[0]!.lastIndexOf('✻'));
    const { skips, nextWrites } = await answerThenAsk([box]);
    expect(skips.get('chat-next')).toBeUndefined();
    expect(nextWrites.some((w) => w.includes('viewer_next'))).toBe(true);
  });
});
