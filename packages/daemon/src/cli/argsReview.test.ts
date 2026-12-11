/**
 * Security's pins on the CLI-args allowlist (eb71c6f). Copy unchanged to
 *   packages/daemon/src/cli/argsReview.test.ts
 * Run: packages/daemon/node_modules/.bin/vitest run --no-cache src/cli/argsReview.test.ts
 * Expected on eb71c6f: ONE red ("F1 ... safeMode dep absent"); everything else green and worth keeping.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { PtySpawnOptions } from './pty/client.js';
import type { PersonaStore } from '../personas/store.js';
import { PersonaManager } from '../personas/manager.js';
import { defaultPersonaConfig } from '../personas/defaults.js';
import { EventBus } from '../core/eventBus.js';
import { CLI_ADAPTERS } from './adapters.js';
import { hardenCliArgs } from './providers/registry.js';
import { hardenClaudeArgs } from './providers/claude/guard.js';
import { ROLE_NOTES_DIR } from './providers/roleNotes.js';
import { PRIVACY_NOTE } from './providers/turnPrompt.js';
import { rolePreface } from './providers/rolePreface.js';
import { codexPreferences } from './providers/codex/guard.js';
import { grokPreferences } from './providers/grok/guard.js';

const launches = vi.hoisted(() => ({ pty: vi.fn(), exec: vi.fn() }));
vi.mock('./pty/client.js', () => ({ spawnPtyProcess: launches.pty }));
vi.mock('node:child_process', async importOriginal => ({
  ...await importOriginal<typeof import('node:child_process')>(), spawn: launches.exec,
}));
vi.mock('./resolve.js', () => ({ resolveSpawn: async (command: string, args: string[]) => ({ command, args, requested: command }) }));
vi.mock('./version.js', () => ({ readCliVersion: async () => '99.0.0' }));

// ── item 2: the guards as properties, over a deterministic hostile corpus ────────────────────────────────
const POOL = [
  '--model', '--effort', '-m', '-c', '--config', '--reasoning-effort', '--append-system-prompt-file', '--append-system-prompt',
  '--system-prompt', '--', '-', '---', '–model', '—model', '‑m', '--MODEL', '--Model', '--model=', '--effort=', '-m=', '--model=--x', '--model=opus',
  '--add-dir', '--add-dir=C:\\', '--mcp-config', '--tools', '--settings', '--dangerously-skip-permissions', '--fork-session', '-p', '-r',
  'opus', 'max', 'high', 'gpt-6-astra', 'grok-4.7', 'model_reasoning_effort=high', 'model_reasoning_effort=ultra', '-c', '',
  ' ', ' --x', '--x ', 'a\n--chrome', 'a\0b', '$(calc)', 'a;b', 'C:\\evil.md', '@file', '-1', '_x', '.x', 'ａ', '--model\u200b', '\u2013oops',
];
function* corpus(count: number): Generator<string[]> {
  let seed = 0x9e3779b9;
  const next = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0);
  for (let n = 0; n < count; n++) {
    const length = next() % 7;
    yield Array.from({ length }, () => POOL[next() % POOL.length]!);
  }
}
const MODEL = /^[a-zA-Z0-9_][a-zA-Z0-9_.-]*$/;
const CLAUDE_TAIL = ['--strict-mcp-config', '--tools=', '--setting-sources', 'project,local', '--permission-mode', 'dontAsk'];

describe('item 2: the three guards are total and closed over any argv', () => {
  it('Claude: output is the fixed shape for every input; never "--", never a foreign flag, values validated', () => {
    for (const args of corpus(20000)) {
      const out = hardenClaudeArgs(args, true).args;
      expect(out.slice(-CLAUDE_TAIL.length), JSON.stringify(args)).toEqual(CLAUDE_TAIL);
      // Changed on purpose when every Claude role got an empty tool list: the locked line leads with --safe-mode.
      expect(out[0], JSON.stringify(args)).toBe('--safe-mode');
      const head = out.slice(1, -CLAUDE_TAIL.length);
      expect(head.length % 2, JSON.stringify(args)).toBe(0);
      const seen = new Set<string>();
      for (let i = 0; i < head.length; i += 2) {
        const [flag, value] = [head[i]!, head[i + 1]!];
        expect(['--append-system-prompt-file', '--model', '--effort'], JSON.stringify(args)).toContain(flag);
        expect(seen.has(flag), `repeat ${flag}`).toBe(false);
        seen.add(flag);
        if (flag === '--model') expect(MODEL.test(value), value).toBe(true);
        if (flag === '--effort') expect(['low', 'medium', 'high', 'xhigh', 'max']).toContain(value);
        if (flag === '--append-system-prompt-file') { expect(value.startsWith('-')).toBe(false); expect(/[\x00-\x1f\x7f]/.test(value)).toBe(false); }
      }
      expect(out).not.toContain('--');
    }
  });

  it('Codex and Grok: at most a validated model and effort pair, whatever the argv', () => {
    for (const args of corpus(20000)) {
      const codex = codexPreferences(args);
      const grok = grokPreferences(args);
      for (const [out, effort] of [[codex, /^model_reasoning_effort=(low|medium|high|xhigh)$/], [grok, /^(low|medium|high|xhigh)$/]] as const) {
        expect(out.length % 2, JSON.stringify(args)).toBe(0);
        for (let i = 0; i < out.length; i += 2) {
          if (out[i] === '-m') expect(MODEL.test(out[i + 1]!), out[i + 1]).toBe(true);
          else { expect(['-c', '--reasoning-effort']).toContain(out[i]); expect(effort.test(out[i + 1]!), out[i + 1]).toBe(true); }
        }
      }
    }
  });

  it('nothing after a "--" can change any guard: output equals the output for the prefix alone (the swallowed-separator class)', () => {
    for (const args of corpus(20000)) {
      const cut = args.indexOf('--');
      if (cut < 0) continue;
      const prefix = args.slice(0, cut);
      expect(hardenClaudeArgs(args, true).args, JSON.stringify(args)).toEqual(hardenClaudeArgs(prefix, true).args);
      expect(codexPreferences(args), JSON.stringify(args)).toEqual(codexPreferences(prefix));
      expect(grokPreferences(args), JSON.stringify(args)).toEqual(grokPreferences(prefix));
    }
  });
});

// ── item 5: the catalog and the guards agree ────────────────────────────────────────────────────────────
describe('item 5: every catalog model and effort survives its own guard', () => {
  it.each(CLI_ADAPTERS.filter(a => a.id !== 'gemini').map(a => [a.id, a] as const))('%s', (id, adapter) => {
    const efforts = adapter.effort?.options.map(o => o.id) ?? [];
    for (const model of adapter.model.options.map(o => o.id)) {
      for (const effort of efforts) {
        if (id === 'claude') expect(hardenClaudeArgs(['--model', model, '--effort', effort], true).args.slice(0, 5)).toEqual(['--safe-mode', '--model', model, '--effort', effort]);
        if (id === 'codex') expect(codexPreferences(['-m', model, '-c', `model_reasoning_effort=${effort}`])).toEqual(['-m', model, '-c', `model_reasoning_effort=${effort}`]);
        if (id === 'grok') expect(grokPreferences(['-m', model, '--reasoning-effort', effort])).toEqual(['-m', model, '--reasoning-effort', effort]);
      }
    }
  });
});

// ── item 4: the honest edge, written down so a change to it is noticed ──────────────────────────────────
describe('item 4: the opt-outs, characterised', () => {
  it('Gemini is refused even with safe mode OFF, by name or by path', () => {
    for (const command of ['gemini', 'C:\\tools\\gemini.cmd', 'gemini.exe']) {
      expect(() => hardenCliArgs(command, ['-m', 'x'], false)).toThrow(/not yet supported/);
      expect(() => hardenCliArgs(command, [], true)).toThrow(/not yet supported/);
    }
  });
  it('safe mode OFF on a managed CLI passes every argument untouched (the streamer\'s own opt-out)', () => {
    const args = ['--add-dir', 'C:\\', '--dangerously-skip-permissions', '--', 'literal'];
    expect(hardenCliArgs('claude', args, false).args).toEqual(args);
  });
  it('an unmanaged command keeps ALL its arguments even with safe mode ON (the edge of "refused on every provider")', () => {
    const args = ['-e', 'require("child_process")', '--add-dir', 'C:\\'];
    expect(hardenCliArgs('node', args, true).args).toEqual(args);
  });
});

// ── items 2/3 at the real launch boundary ───────────────────────────────────────────────────────────────
describe('real launch: the manager-owned instruction file is the only one that reaches Claude', () => {
  let root: string;
  let manager: PersonaManager | undefined;
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'nakama-sec-argv-'));
    launches.pty.mockReset(); launches.exec.mockReset();
    launches.pty.mockImplementation((_o: PtySpawnOptions) => {
      const events = new EventEmitter();
      return { pid: 4242, pty: {}, resize() {}, write() {}, kill: () => events.emit('exit', { exitCode: 0 }), onData: () => () => {},
        onExit: (l: (...a: unknown[]) => void) => { events.on('exit', l); return () => events.off('exit', l); } };
    });
    launches.exec.mockImplementation(() => Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough() }));
  });
  afterEach(async () => {
    for (const mod of manager?.list() ?? []) await mod.stopAndWait();
    await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 25 });
  });
  async function launch(args: string[], opts: { safeMode?: () => boolean; claudeMd?: boolean } = {}) {
    const persona = defaultPersonaConfig('cohost', 'Cohost', { cooldowns: { perPersonaSeconds: 0, perChatterSeconds: 0, globalCapPerHour: 100 } });
    persona.cli = { ...persona.cli, command: 'claude', args };
    const cwd = join(root, 'cohost');
    await mkdir(cwd, { recursive: true });
    if (opts.claudeMd !== false) await writeFile(join(cwd, 'CLAUDE.md'), 'You are a friendly text companion.');
    manager = new PersonaManager({ store: { read: async () => persona } as unknown as PersonaStore, bus: new EventBus(), personasDir: root,
      sessionsDir: join(root, 'sessions'), ...('safeMode' in opts ? { safeMode: opts.safeMode } : { safeMode: () => true }) });
    const mod = await manager.spawn(persona.id);
    return { mod, argv: launches.pty.mock.calls[0]?.[0].args as string[] | undefined, cwd };
  }

  // Changed on purpose when no user name went on stream (the Claude terminal route): the owned file is now the daemon's chat
  // notes file, which holds the persona's CLAUDE.md and then the privacy note; it used to be CLAUDE.md itself.
  it('a trailing --model with no value cannot swallow the owned instruction file (green, keep)', async () => {
    for (const args of [['--model'], ['--model', '--'], ['--effort'], ['--append-system-prompt-file']]) {
      const { argv, cwd } = await launch(args);
      const owned = argv![argv!.indexOf('--append-system-prompt-file') + 1];
      expect(owned, JSON.stringify(args)).toBe(join(cwd, ROLE_NOTES_DIR, 'chat-instructions.md'));
      // Changed on purpose by brain topology S3: the chat CLI is a helper, so its owned file also carries its seat's preface.
      const text = await readFile(owned!, 'utf8');
      expect(text.startsWith('You are a friendly text companion.\n\n'), JSON.stringify(args)).toBe(true);
      expect(text, JSON.stringify(args)).toContain(rolePreface('chat')!);
      expect(text.endsWith(`${PRIVACY_NOTE}\n`), JSON.stringify(args)).toBe(true);
      for (const mod of manager!.list()) await mod.stopAndWait();
      launches.pty.mockClear();
    }
  });

  // Changed on purpose when no user name went on stream: with CLAUDE.md missing, the one owned file now holds the privacy
  // note alone (it used to be no flag at all). The foreign file still never reaches argv, nor its words the file.
  it('a foreign instruction file with the persona\'s own CLAUDE.md MISSING adds nothing of its own (green, keep)', async () => {
    const { argv, cwd } = await launch(['--append-system-prompt-file', 'C:\\foreign.md'], { claudeMd: false });
    expect(argv!.join(' ')).not.toContain('foreign.md');
    expect(argv!.filter((a) => a === '--append-system-prompt-file')).toHaveLength(1);
    const owned = argv![argv!.indexOf('--append-system-prompt-file') + 1];
    expect(owned).toBe(join(cwd, ROLE_NOTES_DIR, 'chat-instructions.md'));
    // Changed on purpose by brain topology S3: the chat seat's preface, then the privacy note; nothing of the foreign file.
    const text = await readFile(owned!, 'utf8');
    expect(text).toContain(rolePreface('chat')!);
    expect(text.endsWith(`${PRIVACY_NOTE}\n`)).toBe(true);
    expect(text).not.toContain('foreign');
  });

  it('F1: a foreign instruction file never reaches argv even when the manager is built without a safeMode dependency (RED on eb71c6f)', async () => {
    // module.ts decides `safeOn = safeMode?.() ?? true`; manager.ts strips persona prompt flags only when `safeMode?.() === true`.
    // With the dependency absent the module hardens (safe) but nobody stripped, so hardenClaudeArgs admits the persona's file.
    const { argv, cwd } = await launch(['--append-system-prompt-file', 'C:\\foreign.md'], { safeMode: undefined });
    expect(argv!.join(' ')).not.toContain('foreign.md');
    void cwd;
  });
});
