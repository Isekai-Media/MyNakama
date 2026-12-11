import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtemp, rm, readFile, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ensureCliGuard, safeModeSettings, SAFE_MODE_DENY } from './providers/claude/guard.js';
import { hardenCliArgs } from './providers/registry.js';

let dir: string;
const settingsPath = () => join(dir, '.claude', 'settings.json');
async function readSettings(): Promise<Record<string, unknown> | null> {
  try {
    return JSON.parse(await readFile(settingsPath(), 'utf8')) as Record<string, unknown>;
  } catch {
    return null;
  }
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'nakama-guard-'));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('safeModeSettings', () => {
  it('denies every file/bash/read tool a chat co-host must not hold', () => {
    const s = safeModeSettings();
    const deny = (s.permissions as { deny: string[] }).deny;
    for (const t of ['Bash', 'Edit', 'Write', 'Read']) expect(deny).toContain(t);
    expect(deny).toEqual(SAFE_MODE_DENY);
    expect(s._nakamaSafeMode).toBe(true);
  });
});

describe('ensureCliGuard', () => {
  it('writes the lockdown when enabled and none exists', async () => {
    await ensureCliGuard(dir, true);
    const s = await readSettings();
    expect(s?._nakamaSafeMode).toBe(true);
    expect((s?.permissions as { deny: string[] }).deny).toContain('Bash');
  });

  it('is idempotent (re-running keeps the same locked-down file)', async () => {
    await ensureCliGuard(dir, true);
    await ensureCliGuard(dir, true);
    expect((await readSettings())?._nakamaSafeMode).toBe(true);
  });

  it('NEVER clobbers a user-authored settings.json (no sentinel = leave it)', async () => {
    await mkdir(join(dir, '.claude'), { recursive: true });
    const userFile = { permissions: { allow: ['Bash'] }, mine: 'do not touch' };
    await writeFile(settingsPath(), JSON.stringify(userFile), 'utf8');
    await ensureCliGuard(dir, true); // safe mode ON, but user file present → must not overwrite
    const s = await readSettings();
    expect(s?.mine).toBe('do not touch');
    expect(s?._nakamaSafeMode).toBeUndefined();
  });

  it('removes ONLY a Nakama-managed file when disabled', async () => {
    await ensureCliGuard(dir, true); // write managed file
    expect(await readSettings()).not.toBeNull();
    await ensureCliGuard(dir, false); // disable → remove it
    expect(await readSettings()).toBeNull();
  });

  it('leaves a user file in place when disabled (only removes ours)', async () => {
    await mkdir(join(dir, '.claude'), { recursive: true });
    await writeFile(settingsPath(), JSON.stringify({ mine: true }), 'utf8');
    await ensureCliGuard(dir, false);
    expect((await readSettings())?.mine).toBe(true);
  });
});

/**
 * The hardened tail every safe-mode claude spawn must end with (F9, 2026-09-24): strict MCP
 * isolation, no built-in tools, only project/local settings, and a permission mode that can
 * never prompt. Written out here on purpose, NOT imported from guardConfig.ts, so a change to
 * the source's list can't silently change what this test expects.
 */
const HARDENED_TAIL = [
  '--strict-mcp-config',
  '--tools=',
  '--setting-sources', 'project,local',
  '--permission-mode', 'dontAsk',
];

describe('hardenCliArgs — spawn-arg enforcement (safe mode, claude CLIs)', () => {
  it('adds --strict-mcp-config so account/project MCP servers never load in a chat CLI', () => {
    const r = hardenCliArgs('claude', [], true);
    // Changed on purpose when every Claude role got an empty tool list: the lock leads with --safe-mode (was: the tail alone).
    expect(r.args).toEqual(['--safe-mode', ...HARDENED_TAIL]);
    // Each mandated property, stated on its own:
    expect(r.args.filter((a) => a === '--strict-mcp-config').length).toBe(1);
    expect(r.args).toContain('--tools=');
    expect(r.args[r.args.indexOf('--setting-sources') + 1]).toBe('project,local');
    expect(r.args[r.args.indexOf('--permission-mode') + 1]).toBe('dontAsk');
    // Lifecycle notes: exactly one per change made (strict MCP added, safe-mode flags added, customizations off).
    expect(r.notes.length).toBe(3);
    expect(r.notes[0]).toMatch(/strict-mcp-config/);
    expect(r.notes[1]).toMatch(/tools|settings|permissions/);
    expect(r.notes[2]).toMatch(/--safe-mode/);
  });

  it('STRIPS --dangerously-skip-permissions (it would defeat the whole lockdown)', () => {
    const r = hardenCliArgs('claude', ['--dangerously-skip-permissions', '--model', 'opus'], true);
    expect(r.args).toEqual(['--safe-mode', '--model', 'opus', ...HARDENED_TAIL]);
    expect(r.args).not.toContain('--dangerously-skip-permissions');
    expect(r.notes.join(' ')).toMatch(/dangerously-skip-permissions/);
  });

  it('strips tool/MCP-granting flags WITH their values (both --flag value and --flag=value)', () => {
    const r = hardenCliArgs('claude', ['--allowedTools', 'Bash Edit', '--mcp-config=servers.json', '--model', 'opus'], true);
    expect(r.args).toEqual(['--safe-mode', '--model', 'opus', ...HARDENED_TAIL]);
    // No grant flag and no grant value survives, in either spelling:
    for (const gone of ['--allowedTools', 'Bash Edit', '--mcp-config', '--mcp-config=servers.json', 'servers.json']) {
      expect(r.args).not.toContain(gone);
    }
  });

  it('is idempotent (no duplicate --strict-mcp-config)', () => {
    const once = hardenCliArgs('claude', [], true);
    const twice = hardenCliArgs('claude', once.args, true);
    expect(twice.args.filter((a) => a === '--strict-mcp-config').length).toBe(1);
  });

  it('does not touch non-claude CLIs or safe-mode-off spawns', () => {
    expect(hardenCliArgs('ollama', ['run', 'llama3'], true).args).toEqual(['run', 'llama3']);
    expect(hardenCliArgs('claude', ['--dangerously-skip-permissions'], false).args).toEqual(['--dangerously-skip-permissions']);
  });

  it('recognizes claude by path and extension (claude.cmd, C:\\bin\\claude.exe)', () => {
    expect(hardenCliArgs('claude.cmd', [], true).args).toEqual(['--safe-mode', ...HARDENED_TAIL]);
    expect(hardenCliArgs('C:\\tools\\claude.exe', [], true).args).toEqual(['--safe-mode', ...HARDENED_TAIL]);
  });
});

describe('the Claude lock starts with every customization off', () => {
  it('RED: --safe-mode leads the locked line, for a terminal role and for the function check alike', () => {
    // Measured on Claude Code 2.1.322 with the Claude in Chrome extension installed: without it the chat, data and
    // analyst roles declared 22 to 23 tools, 20 of them browser tools; with it the record declares none.
    const { args, notes } = hardenCliArgs('claude', ['--model', 'sonnet', '--effort', 'low'], true);
    expect(args).toEqual(['--safe-mode', '--model', 'sonnet', '--effort', 'low', '--strict-mcp-config', '--tools=',
      '--setting-sources', 'project,local', '--permission-mode', 'dontAsk']);
    expect(notes.join(' ')).toMatch(/safe-mode/);
  });

  it('RED: a persona cannot take it away, and cannot bring the browser back', () => {
    const { args } = hardenCliArgs('claude', ['--chrome', '--no-safe-mode', '--safe-mode=off', '--model', 'opus'], true);
    expect(args[0]).toBe('--safe-mode');
    expect(args.filter((arg) => /safe-mode/.test(arg))).toEqual(['--safe-mode']);
    expect(args).not.toContain('--chrome');
  });

  it('with the lock off the line is the persona\'s own, as before', () => {
    expect(hardenCliArgs('claude', ['--model', 'opus'], false).args).toEqual(['--model', 'opus']);
  });
});
