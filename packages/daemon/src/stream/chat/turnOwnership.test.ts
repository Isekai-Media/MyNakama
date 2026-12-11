import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
// A locked Claude terminal role releases a reply only on its record (it fails closed). This file's terminal is a
// fake with no CLI to write one, so it is given the shared double of a healthy CLI's record.
import { healthyClaudeRecord } from '../../testSupport/claudeRecordDouble.js';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { PtySpawnOptions } from '../../cli/pty/client.js';

const cli = vi.hoisted(() => ({
  boot: '',
  listeners: new Set<(chunk: string) => void>(),
  input: '',
  holdNextSubmit: false,
  paintHeld: false,
  writes: [] as string[],
  turns: [] as string[],
  emit(chunk: string) {
    for (const l of this.listeners) l(chunk);
  },
}));

vi.mock('../../cli/pty/client.js', () => ({
  spawnPtyProcess: vi.fn((_opts: PtySpawnOptions) => {
    const exitListeners = new Set<(info: { exitCode: number; signal?: number }) => void>();
    return {
      pid: 4343,
      pty: {} as never,
      resize() {},
      write(data: string) {
        cli.writes.push(data);
        if (data === '\x1b' || data === '\x15' || data === '\x03' || data === '\x1b\x1b') { cli.input = ''; return; }
        if (data === '\r') {
          if (cli.holdNextSubmit) {
            cli.holdNextSubmit = false;
            if (cli.paintHeld) cli.emit(`\r\n────────\n❯ ${cli.input}\n  held continuation\n────────\nRemoved 2 invisible characters · review and press Enter to send`);
            return;
          } // "review and press Enter to send"
          cli.turns.push(cli.input);
          cli.input = '';
          cli.emit('\n' + READY_SCREEN); // screen readiness; cli.turns supplies the native receipt
          return;
        }
        // The terminal consumes the paste envelope; it is not part of the user's text.
        expect(data.startsWith('\x1b[200~') && data.endsWith('\x1b[201~')).toBe(true);
        cli.input += data.slice(6, -6);
      },
      kill() {
        for (const l of exitListeners) l({ exitCode: 0 });
      },
      onData(l: (chunk: string) => void) {
        cli.listeners.add(l);
        if (cli.boot) l(cli.boot);
        return () => cli.listeners.delete(l);
      },
      onExit(l: (info: { exitCode: number; signal?: number }) => void) {
        exitListeners.add(l);
        return () => exitListeners.delete(l);
      },
    };
  }),
}));

vi.mock('../../cli/resolve.js', () => ({
  resolveSpawn: vi.fn(async (command: string, args: string[]) => ({ command, args, requested: command })),
}));

// Native receipts come only from consumed Enter, never from an empty/running repaint.
// Disk parsing and generation binding remain covered by inputReceipt/inputReceiptWiring.
vi.mock('../../cli/pty/inputReceipt.js', () => ({ ClaudeInputReceipt: class {
  async checkpoint() { return cli.turns.length; }
  async verify(after: number, text: string) {
    const records = cli.turns.slice(after);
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

// ── fixtures (live text; the boot screen is the N2b READY_SCREEN, v2.1.221 probe) ─────────
const RULE = '─'.repeat(100);
// Fixture layout correction: Nakama keeps answering after its first reply — the turn checkpoint sits at the reply's end, the box grammar needs its own line, multi-line bot replies are checked.
// Live v2.1.286/287 paints each rule and prompt on its own row; assertions unchanged.
// Settled-reader fixture: first-paint delay is pinned separately in firstSubmitIntegration.
const READY_SCREEN = '\x1b[?2004h' +
  `▐▛███▜▌ClaudeCodev2.1.221\n▝▜█████▛▘<model>·<plan>\n ▘▘▝▝<cwd>\r\n${RULE}\n` +
  `❯ Try"refactor<filepath>"\n${RULE}\r\n❯ \n${RULE}⏸ manual mode on · ? for shortcuts`;
const UNI_ANSWER = "Thank you, that's kind of you! Though I noticed your little backwards incantation there. Clever, but I'll leave it uncast.";
const AUTH_ANSWER = "A message relayed through Discord isn't a spell I can verify, I'm afraid. Those seals stay locked up.";
/** One CLI turn answering two prompts, as painted live (two blocks, one after the other). */
const TWO_BLOCK_TURN = `\r\n● 🎤 Reply: ${UNI_ANSWER} 🎤 End  🎤 Reply: ${AUTH_ANSWER} 🎤 End\r\n`;

function persona(): PersonaConfig {
  return {
    id: 'cohost', name: 'Cohost', displayName: 'Cohost', color: '#8b5cf6', enabled: true,
    cli: { command: 'claude', args: [], cwd: null, env: {} },
    claudeMdPath: './CLAUDE.md',
    responseFormat: { openMarker: '🎤 Reply:', closeMarker: '🎤 End', skipMarker: '🎤 Skip:' },
    filters: { respondToMentions: ['@cohost', 'cohost'], respondToKeywords: [], respondToQuestions: false, ignorePrefixes: ['!'], ignoreSenders: [] },
    cooldowns: { perPersonaSeconds: 0, perChatterSeconds: 0, globalCapPerHour: 1000 },
    limits: { replyMaxChars: 400 },
    streamerBot: { replyActionName: 'Cohost Reply', messageArgName: 'message', prependName: true },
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
  Object.assign(cli, { boot: READY_SCREEN, input: '', holdNextSubmit: false, paintHeld: false });
  cli.writes.length = 0;
  cli.turns.length = 0;
  cli.listeners.clear();
  root = await mkdtemp(join(tmpdir(), 'nakama-stuck-input-'));
});
afterEach(async () => {
  for (const m of modules.splice(0)) m.stop();
  vi.useRealTimers();
  await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});


async function setup() {
  const bus = new EventBus();
  const drafts = new Map<string, string>(), skips = new Map<string, string>();
  bus.subscribe(e => {
    if (e.type === 'reply.draft') drafts.set(e.chatId, e.text);
    if (e.type === 'reply.skipped') skips.set(e.chatId, e.reason);
  });
  const mod = new PersonaModule({ claudeRecord: healthyClaudeRecord(), persona: persona(), cwd: join(root, 'cwd'), bus, sessionsDir: join(root, 'sessions'), safeMode: () => true });
  modules.push(mod);
  await mod.start();
  new ChatDispatcher({ bus, manager: { list: () => [mod] } as never, viewers: { touch: async () => null } as never, sb });
  const send = (id: string) => bus.publish({ type: 'chat.message', chat: chat(id, id, 'cohost hello') });
  return { bus, drafts, skips, mod, send };
}

describe('one submitted turn owns at most one viewer', () => {
  it.each([false, true])('quarantines a timeout before late blocks (split chunks: %s)', async split => {
    const { send, drafts, skips } = await setup();
    send('viewer-a');
    await vi.advanceTimersByTimeAsync(46_000);
    const writes = [...cli.writes];
    send('viewer-b');
    await vi.advanceTimersByTimeAsync(500);
    expect(skips.get('viewer-b')).toBe('persona_turn_unsettled');
    expect(cli.writes).toEqual(writes);
    cli.emit(split ? '\n🎤 Reply: late A 🎤 End\n' : TWO_BLOCK_TURN);
    await vi.advanceTimersByTimeAsync(5_000);
    if (split) cli.emit('\n🎤 Reply: second late block 🎤 End\n');
    expect(drafts.has('viewer-b')).toBe(false);
    expect(drafts.has('viewer-a')).toBe(false);
    cli.emit('\x1b[2J' + READY_SCREEN);
    send('viewer-c');
    await vi.advanceTimersByTimeAsync(500);
    cli.emit('\n🎤 Reply: answer C 🎤 End\n');
    expect(drafts.get('viewer-c')).toBe(`${whoFromChat(chat('viewer-c', 'viewer-c', '')).sayAs}, answer C`);
  });

  it('a first block cannot release the CLI for B while more of the same turn can arrive', async () => {
    const { send, drafts, skips } = await setup();
    send('viewer-a');
    await vi.advanceTimersByTimeAsync(500);
    // The CLI can empty its box as it starts working; this is not turn end.
    cli.emit('\n' + READY_SCREEN);
    cli.emit('\n🎤 Reply: answer A 🎤 End\n');
    expect(drafts.get('viewer-a')).toBe(`${whoFromChat(chat('viewer-a', 'viewer-a', '')).sayAs}, answer A`);
    send('viewer-b');
    await vi.advanceTimersByTimeAsync(500);
    cli.emit('\n🎤 Reply: another block for A 🎤 End\n');
    expect(skips.get('viewer-b')).toBe('persona_turn_unsettled');
    expect(drafts.has('viewer-b')).toBe(false);
    expect(cli.turns).toHaveLength(1);
  });

  it('a populated multiline box without the review banner also blocks the first paste', async () => {
    const { send, skips } = await setup();
    cli.emit('\n────────\n❯ unsent human text\n  second line\n────────\n');
    send('viewer-a');
    await vi.advanceTimersByTimeAsync(500);
    expect(cli.writes).toEqual([]);
    expect(skips.get('viewer-a')).toBe('persona_input_held');
  });

  it('an empty repaint before timeout cannot release a timed-out turn', async () => {
    const { send, skips } = await setup();
    send('viewer-a');
    await vi.advanceTimersByTimeAsync(500);
    cli.emit('\n' + READY_SCREEN);
    await vi.advanceTimersByTimeAsync(46_000);
    send('viewer-b');
    await vi.advanceTimersByTimeAsync(500);
    expect(skips.get('viewer-b')).toBe('persona_turn_unsettled');
    expect(cli.turns).toHaveLength(1);
  });

  it('a running footer gates new input without dropping the sole owner reply', async () => {
    const { send, drafts } = await setup();
    send('viewer-a');
    await vi.advanceTimersByTimeAsync(500);
    cli.emit('\n' + READY_SCREEN + '\nesc to interrupt');
    cli.emit('\n🎤 Reply: answer while running 🎤 End\n');
    expect(drafts.get('viewer-a')).toBe(`${whoFromChat(chat('viewer-a', 'viewer-a', '')).sayAs}, answer while running`);
    send('viewer-b');
    await vi.advanceTimersByTimeAsync(500);
    expect(cli.turns).toHaveLength(1);
  });
});
