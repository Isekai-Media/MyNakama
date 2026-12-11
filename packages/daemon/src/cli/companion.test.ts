import { describe, expect, it, vi } from 'vitest';
import { CLI_ADAPTERS, findCliAdapter } from './adapters.js';
import { findProvider } from './providers/registry.js';
import { companionLaunch, companionRefusal, detectCompanionClis, validateCompanionChoice, type CompanionCliStatus } from './companion.js';

const persona = { command: 'claude', args: [] as string[], cwd: null, env: {} };
const claudeStatus = (over: Partial<CompanionCliStatus> = {}): CompanionCliStatus => ({
  id: 'claude', label: 'Claude Code', command: 'claude', installed: true, version: '2.1.300 (Claude Code)',
  installs: [], loggedIn: true, launchable: true, models: [], efforts: [], ...over,
});

describe('the CLI adapter registry', () => {
  it('holds one data entry per supported CLI, each naming its command and flags', () => {
    expect(CLI_ADAPTERS.map((a) => a.id)).toEqual(['claude', 'codex', 'grok', 'gemini']);
    for (const a of CLI_ADAPTERS) {
      expect(a.command).toMatch(/^[a-z]+$/);
      expect(a.model.flag).toMatch(/^-/);
    }
  });

  it("offers Sonnet among Claude's models and Claude's effort levels", () => {
    const claude = findCliAdapter('claude')!;
    expect(claude.model.options.map((o) => o.id)).toContain('sonnet');
    expect(claude.effort!.options.map((o) => o.id)).toEqual(['low', 'medium', 'high', 'xhigh', 'max']);
    expect(findProvider('claude')!.transport).toBe('pty');
  });

  it('names the structured transports of Codex and Grok and keeps a CLI without an adapter unavailable', () => {
    expect(findProvider('codex')!.transport).toBe('turn');
    expect(findProvider('grok')!.transport).toBe('turn');
    expect(findProvider('gemini')).toBeUndefined();
    expect(findCliAdapter('nope')).toBeUndefined();
  });
});

describe('Codex-only installation', () => {
  it('detects a supported Codex without another CLI and accepts its Settings choice', async () => {
    const statuses = await detectCompanionClis({ resolve: async c => c === 'codex' ? '/test/codex' : null, probe: async c => c === 'codex' ? 'codex-cli 0.154.0' : null, loginSeen: async () => true });
    expect(statuses.filter(s => s.launchable).map(s => s.id)).toEqual(['codex']);
    expect(validateCompanionChoice({ cli: 'codex', model: 'gpt-6-astra', effort: 'low' }, statuses).ok).toBe(true);
    expect(companionRefusal(undefined, 'claude', statuses)?.message).not.toContain('Claude');
  });
  it('pins no version: an old version is shown and the choice still saves', async () => {
    for (const version of ['codex-cli 0.153.4', 'codex-cli 0.0.1']) {
      const statuses = await detectCompanionClis({ resolve: async c => c === 'codex' ? '/test/codex' : null, probe: async c => c === 'codex' ? version : null });
      const codex = statuses.find(s => s.id === 'codex')!;
      expect(codex).toMatchObject({ installed: true, launchable: true, version });
      expect(codex.unavailableReason).toBeUndefined();
      expect(validateCompanionChoice({ cli: 'codex' }, statuses)).toMatchObject({ ok: true });
    }
  });
  it('a Codex that answers no readable version cannot be ranked, so it is skipped', async () => {
    const statuses = await detectCompanionClis({ resolve: async c => c === 'codex' ? '/test/codex' : null, probe: async () => null });
    expect(statuses.find(s => s.id === 'codex')).toMatchObject({ installed: false, installs: [] });
  });
  it('never carries another provider model, instruction file or permission flags into Codex', () => {
    expect(companionLaunch({ ...persona, args: ['--model', 'sonnet', '--effort', 'max', '--append-system-prompt-file', 'other.md'] }, { cli: 'codex', model: 'gpt-6-astra', effort: 'low' }).args)
      .toEqual(['-m', 'gpt-6-astra', '-c', 'model_reasoning_effort=low']);
  });
});

describe('the launch command carries the choice', () => {
  it('puts the chosen model and effort on the Claude command line', () => {
    const cli = companionLaunch(persona, { cli: 'claude', model: 'sonnet', effort: 'low' });
    expect(cli.command).toBe('claude');
    expect(cli.args).toEqual(['--model', 'sonnet', '--effort', 'low']);
  });

  it('replaces a model or effort the persona pinned itself, in either flag form', () => {
    const cli = companionLaunch(
      { ...persona, args: ['--model', 'opus', '--verbose', '--effort=max', '--', '--model', 'literal'] },
      { cli: 'claude', model: 'sonnet', effort: 'medium' },
    );
    expect(cli.args).toEqual(['--model', 'sonnet', '--effort', 'medium', '--verbose', '--', '--model', 'literal']);
  });

  it('leaves the CLI default alone when no model or effort is chosen', () => {
    const cli = companionLaunch({ ...persona, args: ['--model', 'opus'] }, { cli: 'claude', model: null, effort: null });
    expect(cli.args).toEqual(['--model', 'opus']);
  });

  it('switches the command to the chosen CLI and uses its own flags', () => {
    const cli = companionLaunch(persona, { cli: 'codex', model: null, effort: 'high' });
    expect(cli.command).toBe('codex');
    expect(cli.args).toEqual(['-c', 'model_reasoning_effort=high']);
  });

  it('keeps the persona CLI untouched when nothing (or an unknown CLI) is chosen', () => {
    expect(companionLaunch(persona, undefined)).toBe(persona);
    expect(companionLaunch(persona, { cli: 'gone' as never, model: null, effort: null })).toBe(persona);
  });
});

describe('a choice is refused unless it is usable', () => {
  const statuses = [claudeStatus(), claudeStatus({ id: 'codex', command: 'codex', launchable: false }),
    claudeStatus({ id: 'grok', command: 'grok', installed: false, version: null, launchable: false })];

  it('accepts Sonnet with an effort on a detected Claude', () => {
    expect(validateCompanionChoice({ cli: 'claude', model: 'sonnet', effort: 'low' }, statuses)).toEqual({
      ok: true, choice: { cli: 'claude', model: 'sonnet', effort: 'low' },
    });
  });

  it.each([
    [{ cli: 'zzz', model: null, effort: null }, 'unknown CLI'],
    [{ cli: 'grok', model: null, effort: null }, 'not detected'],
    [{ cli: 'codex', model: null, effort: null }, 'readiness'],
    [{ cli: 'claude', model: 'gpt-9', effort: null }, 'model'],
    [{ cli: 'claude', model: null, effort: 'turbo' }, 'effort'],
    [{ cli: 'claude', model: 3, effort: null }, 'model'],
    [null, 'choice'],
  ])('refuses %j and says why', (choice, reason) => {
    const result = validateCompanionChoice(choice, statuses);
    expect(result.ok).toBe(false);
    expect(!result.ok && result.reason).toContain(reason);
  });
});

describe('detection spends no tokens', () => {
  it('asks each CLI only for its version and reports what it found', async () => {
    const probe = vi.fn(async (command: string) => (command === 'claude' ? '2.1.300 (Claude Code)' : null));
    const loginSeen = vi.fn(async (paths: readonly string[]) => paths.length > 0);
    const statuses = await detectCompanionClis({ resolve: async c => c === 'claude' ? '/test/claude' : null, probe, loginSeen });
    expect(probe.mock.calls.map(([c]) => c)).toEqual(['claude']);
    const claude = statuses.find((s) => s.id === 'claude')!;
    expect(claude).toMatchObject({ installed: true, version: '2.1.300 (Claude Code)', loggedIn: true, launchable: true });
    expect(claude.models.map((m) => m.id)).toContain('sonnet');
    expect(statuses.find((s) => s.id === 'codex')).toMatchObject({ installed: false, version: null, launchable: false, loggedIn: null });
  });

  it('never claims a login it cannot see locally', async () => {
    const statuses = await detectCompanionClis({ resolve: async c => '/test/' + c, probe: async () => '1.0.0', loginSeen: async () => false });
    expect(statuses.every((s) => s.loggedIn === null)).toBe(true);
  });
});
