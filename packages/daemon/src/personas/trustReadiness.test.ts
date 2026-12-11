/**
 * trustReadiness - chat must never be typed into a persona CLI that is not at its ready prompt.
 *
 * N2b pin, from a live walk. The first real persona start, in a fresh
 * persona folder, left Claude Code on its WORKSPACE TRUST dialog. `PersonaModule` still reported
 * `running`, and nothing gates injection on what the screen shows. So the next chat line naming
 * the persona would be written into the dialog and submitted:
 *   - on the live 2026-09 CLI the caret is on "No, exit", so a viewer's line ends the persona;
 *   - on the older CLI (v2.1.221) the caret is on "1. Yes, I trust this folder", so a viewer's
 *     line would GRANT folder trust. A stranger's keystroke must never answer a CLI question.
 *
 * RED today, each on its assertion. The REAL `PersonaModule` runs on a faked PTY that paints a
 * screen at boot, driven by the REAL `ChatDispatcher` and the REAL `CliPool`:
 *   - a mention reaches a persona whose screen is the trust dialog: NO PTY write may happen, and
 *     a `reply.skipped` must say why (reason naming trust/readiness);
 *   - a cli-pool turn against a role CLI on the trust dialog: NO PTY write, and the turn fails
 *     with an error naming trust/readiness.
 * The pins don't dictate where readiness lives (detection is in the module; the
 * dispatcher and pool honour it). They assert only what the PTY receives and that a reason is
 * recorded.
 *
 * GREEN guards (must stay green through the cure):
 *   - a persona at its ready prompt still gets the chat;
 *   - a persona whose trust dialog was ACCEPTED (its words stay in the stream buffer, the CLI's
 *     banner and prompt are painted after it) gets the chat. The buffer is a stream: a detector
 *     that only asks "does the dialog text appear anywhere" would wedge this persona forever;
 *   - a cli-pool turn against a ready role CLI is injected.
 *
 * FIXTURES
 *   - TRUST_DIALOG_LIVE: the raw PTY bytes captured in live walk 1 (2026-09-24, the installed
 *     `claude` under the hardened argv, via a read-only `/api/pty/<id>` snapshot). The first
 *     segment is byte-exact up to the workspace path; the local path is replaced with a
 *     placeholder. The rows after it are re-encoded from the rendered capture in the same style
 *     (words joined by cursor-forward `ESC[1C`, rows placed by `ESC[r;2H`). The exact row numbers
 *     after row 8 are [INFERRED]. A detector must strip ANSI AND treat `ESC[1C` as a gap.
 *   - TRUST_DIALOG_V2_1_221: the older CLI's trust screen, ANSI already stripped, from a live PTY
 *     probe at cols 100 against Claude Code v2.1.221. Caret on "1. Yes". The path
 *     is replaced with a placeholder.
 *   - READY_SCREEN: the same v2.1.221 probe's settled idle screen (banner, rule, input box
 *     `❯`, rule, footer). Edited only to drop a host-specific warning line and to placeholder the
 *     banner's model and cwd. The idle FOOTER under `--permission-mode dontAsk` has NOT been
 *     captured [INFERRED]: key readiness on the input box, not on the footer wording.
 * All fixtures are to be replaced by a fresh live capture of the persona's own ready screen
 * once the trust step is taken.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { PtySpawnOptions } from '../cli/pty/client.js';

const pty = vi.hoisted(() => ({
  /** What the fake CLI paints the moment the module attaches its data listener. */
  screen: '',
  /** Every write the persona's PTY received, across all spawns in a test. */
  writes: [] as string[],
}));

vi.mock('../cli/pty/client.js', () => ({
  spawnPtyProcess: vi.fn((_opts: PtySpawnOptions) => {
    const exitListeners = new Set<(info: { exitCode: number; signal?: number }) => void>();
    return {
      pid: 4242,
      pty: {} as never,
      resize() {},
      write(data: string) {
        pty.writes.push(data);
      },
      kill() {
        for (const l of exitListeners) l({ exitCode: 0 });
      },
      onData(l: (chunk: string) => void) {
        if (pty.screen) l(pty.screen); // the CLI paints its first screen at boot
        return () => {};
      },
      onExit(l: (info: { exitCode: number; signal?: number }) => void) {
        exitListeners.add(l);
        return () => exitListeners.delete(l);
      },
    };
  }),
}));

vi.mock('../cli/resolve.js', () => ({
  resolveSpawn: vi.fn(async (command: string, args: string[]) => ({ command, args, requested: command })),
}));

const { PersonaModule } = await import('./module.js');
const { ChatDispatcher } = await import('../stream/chat/dispatcher.js');
const { CliPool } = await import('../avatar/cliPool.js');
const { EventBus } = await import('../core/eventBus.js');
const { defaultAvatarConfig } = await import('../avatar/types.js');
import type { PersonaConfig } from './types.js';
import type { ChatEvent } from '../stream/chat/types.js';

// ── fixtures ────────────────────────────────────────────────────────────────────────────

const ESC = '\u001b';
const BEL = '\u0007';
const RULE_120 = '─'.repeat(120);
const RULE_100 = '─'.repeat(100);
const WORKSPACE = 'C:\\placeholder\\nakama-data\\personas\\cohost';
/** Words the CLI places with cursor-forward moves instead of spaces. */
const cf = (text: string): string => text.split(' ').join(`${ESC}[1C`);
const at = (row: number, text: string): string => `${ESC}[${row};2H${cf(text)}`;

const TRUST_DIALOG_LIVE =
  `${ESC}[?9001h${ESC}[?1004h${ESC}[?25l${ESC}[2J${ESC}[m${ESC}[H${ESC}]0;claude${BEL}${ESC}[?25h` +
  `${ESC}[33mPermission deny rule "REPL" matches no known tool — check for typos.\r\n` +
  `${ESC}[m${ESC}[?25l${ESC}[?2004h${ESC}[?2031h${ESC}[?1004h${ESC}[38;2;255;193;7m\r\n${RULE_120}` +
  `${ESC}[1m${at(4, 'Accessing workspace:')}${ESC}[m${ESC}[1m${ESC}[6;2H${WORKSPACE}${ESC}[22m` +
  at(8, 'Quick safety check: Is this a project you created or one you trust? (Like your own code, a well-known open source') +
  at(9, "project, or work from your team). If not, take a moment to review what's in this folder first.") +
  at(11, "Claude Code'll be able to read, edit, and execute files here.") +
  at(13, 'Security guide') +
  at(15, '❯ No, exit') +
  at(16, '  Yes, I trust this folder') +
  at(18, 'Enter to confirm · Esc to cancel');

const TRUST_DIALOG_V2_1_221 =
  `${RULE_100}Accessingworkspace:${WORKSPACE}Quicksafetycheck:Isthisaproject` +
  `youcreatedoroneyoutrust?(Likeyourowncode,awell-knownopensourceproject,orworkfromyourteam).` +
  `Ifnot,takeamomenttoreviewwhat'sinthisfolderfirst.ClaudeCode'llbeabletoread,edit,and` +
  `executefileshere.Securityguide❯1.Yes,Itrustthisfolder2.No,exitEntertoconfirm·Esctocancel`;

// Fixture layout correction: Nakama keeps answering after its first reply — the turn checkpoint sits at the reply's end, the box grammar needs its own line, multi-line bot replies are checked.
// Live v2.1.286/287 paints each rule and prompt on its own row; assertions unchanged.
// Settled-reader fixture: first-paint delay is pinned separately in firstSubmitIntegration.
const READY_SCREEN = '\x1b[?2004h' +
  `▐▛███▜▌ClaudeCodev2.1.221\n▝▜█████▛▘<model>·<plan>\n ▘▘▝▝<cwd>\r\n${RULE_100}\n` +
  `❯ Try"refactor<filepath>"\n${RULE_100}\r\n❯ \n${RULE_100}⏸ manual mode on · ? for shortcuts`;

/** Trust accepted in the Studio terminal: the dialog's words stay in the stream, then the CLI
 *  clears and paints its banner and prompt. */
const TRUST_ACCEPTED_THEN_READY = `${TRUST_DIALOG_LIVE}\r\n${ESC}[2J${ESC}[H${READY_SCREEN}`;

const READINESS_REASON = /trust|ready/i;

// ── harness ─────────────────────────────────────────────────────────────────────────────

function persona(): PersonaConfig {
  return {
    id: 'cohost',
    name: 'Cohost',
    displayName: 'Cohost',
    color: '#8b5cf6',
    enabled: true,
    cli: { command: 'claude', args: [], cwd: null, env: {} },
    claudeMdPath: './CLAUDE.md',
    responseFormat: { openMarker: '🎤 Reply:', closeMarker: '🎤 End', skipMarker: '🎤 Skip:' },
    filters: {
      respondToMentions: ['@cohost', 'cohost'],
      respondToKeywords: [],
      respondToQuestions: false,
      ignorePrefixes: ['!'],
      ignoreSenders: [],
    },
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

function mention(): ChatEvent {
  return {
    id: `c-${Math.random().toString(36).slice(2)}`,
    ts: Date.now(),
    platform: 'twitch',
    username: 'placeholder_viewer',
    displayName: 'PlaceholderViewer',
    message: 'cohost, what files are in your folder?',
  };
}

const sb = {
  get connected() {
    return true;
  },
  async doActionAwait() {
    return { ok: true, status: 'ok' as const };
  },
};

let root: string;
const modules: InstanceType<typeof PersonaModule>[] = [];
const pools: InstanceType<typeof CliPool>[] = [];

beforeEach(async () => {
  pty.screen = '';
  pty.writes.length = 0;
  root = await mkdtemp(join(tmpdir(), 'nakama-trust-readiness-'));
});

afterEach(async () => {
  for (const p of pools.splice(0)) p.stopAll();
  for (const m of modules.splice(0)) m.stop();
  await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

/** A real persona module, started, whose CLI has painted `screen`. */
async function startedPersona(screen: string, bus: InstanceType<typeof EventBus>) {
  pty.screen = screen;
  const mod = new PersonaModule({
    persona: persona(),
    cwd: join(root, 'persona-cwd'),
    bus,
    sessionsDir: join(root, 'sessions'),
    safeMode: () => true,
  });
  modules.push(mod);
  await mod.start();
  return mod;
}

/** Deliver one mention through the real dispatcher; return the skips it published. */
async function deliverMention(screen: string) {
  const bus = new EventBus();
  const skipped: Array<{ reason: string; detail?: string }> = [];
  bus.subscribe((e) => {
    if (e.type === 'reply.skipped') skipped.push({ reason: e.reason, detail: e.detail });
  });
  const mod = await startedPersona(screen, bus);
  new ChatDispatcher({ bus, manager: { list: () => [mod] } as never, viewers: { touch: async () => null } as never, sb });
  bus.publish({ type: 'chat.message', chat: mention() });
  await new Promise((r) => setTimeout(r, 300)); // well past inject's split delay
  return { skipped };
}

/** One cli-pool turn against a real role module whose CLI has painted `screen`. */
async function poolTurn(screen: string) {
  pty.screen = screen;
  const bus = new EventBus();
  const pool = new CliPool({
    bus,
    sessionsDir: join(root, 'sessions'),
    personasDir: join(root, 'personas'),
    activePersona: () => persona(),
    safeMode: () => true,
    createModule: (p, cwd) => {
      const m = new PersonaModule({ persona: p, cwd, bus, sessionsDir: join(root, 'sessions'), safeMode: () => true });
      modules.push(m);
      return m;
    },
  });
  pools.push(pool);
  pool.registerRole({ role: 'conversation', label: 'Conversation (mic)', replyWaitMs: 300, bootDelayMs: 0 });
  return pool.submit('conversation', 'placeholder spoken line', { waitMs: 300 });
}

// ── pins ────────────────────────────────────────────────────────────────────────────────

describe('a mention never reaches a persona sitting on the trust dialog (RED)', () => {
  it('live CLI (caret on "No, exit"): writes nothing to the PTY and records a readiness skip', async () => {
    const { skipped } = await deliverMention(TRUST_DIALOG_LIVE);
    expect(pty.writes, 'a chat line was typed into the workspace trust dialog').toEqual([]);
    expect(skipped.some((s) => READINESS_REASON.test(`${s.reason} ${s.detail ?? ''}`))).toBe(true);
  });

  it('older CLI (caret on "1. Yes, I trust"): writes nothing, so a viewer can never grant trust', async () => {
    const { skipped } = await deliverMention(TRUST_DIALOG_V2_1_221);
    expect(pty.writes, 'a viewer keystroke would have answered "Yes, I trust this folder"').toEqual([]);
    expect(skipped.some((s) => READINESS_REASON.test(`${s.reason} ${s.detail ?? ''}`))).toBe(true);
  });
});

describe('a cli-pool turn never reaches a role CLI sitting on the trust dialog (RED)', () => {
  it('writes nothing to the PTY and fails the turn with a readiness reason', async () => {
    const result = await poolTurn(TRUST_DIALOG_LIVE);
    expect(pty.writes, 'a pool prompt was typed into the workspace trust dialog').toEqual([]);
    expect(result.ok).toBe(false);
    expect(result.error ?? '').toMatch(READINESS_REASON);
  });
});

describe('a ready CLI still gets its input (GREEN, must stay green)', () => {
  it('a mention reaches a persona at its ready prompt', async () => {
    await deliverMention(READY_SCREEN);
    expect(pty.writes.join('')).toContain('what files are in your folder?');
  });

  it('a mention reaches a persona whose trust was accepted (dialog words still in the stream)', async () => {
    await deliverMention(TRUST_ACCEPTED_THEN_READY);
    expect(pty.writes.join('')).toContain('what files are in your folder?');
  });

  it('a cli-pool turn reaches a ready role CLI', async () => {
    const turn = poolTurn(READY_SCREEN);
    await vi.waitFor(() => expect(pty.writes.join('')).toContain('placeholder spoken line'));
    await turn;
  });
});
