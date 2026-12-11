import { describe, expect, it } from 'vitest';
import { companionRefusal, isFirstRun } from './companion.js';
import type { CompanionCliStatus } from './companionTypes.js';

/** Nakama refuses to start the companion without a usable choice, and says why in plain
 *  words. One pin per reason, plus the cases that must keep starting (a working install). */
const status = (id: CompanionCliStatus['id'], installed: boolean, launchable = installed): CompanionCliStatus => ({
  id, label: { claude: 'Claude Code', codex: 'Codex CLI', grok: 'Grok CLI', gemini: 'Gemini CLI' }[id], command: id,
  installed, version: installed ? '1.0' : null, installs: [], loggedIn: null, launchable, models: [], efforts: [],
});
const machine = (claude: boolean, codex: boolean, grok = false): CompanionCliStatus[] =>
  [status('claude', claude), status('codex', codex, false), status('grok', grok, false), status('gemini', false)];

describe('the companion is refused without a usable choice, with the reason in plain words', () => {
  it('nothing detected', () => {
    const r = companionRefusal(undefined, 'claude', machine(false, false));
    expect(r?.code).toBe('none_detected');
    expect(r?.message).toMatch(/No supported AI CLI was found/);
    expect(r?.message).toMatch(/Companion brain/);
  });

  it('a CLI detected but not yet supported (the saved choice is Codex)', () => {
    const r = companionRefusal({ cli: 'codex', model: null, effort: null }, 'claude', machine(true, true));
    expect(r?.code).toBe('not_supported');
    expect(r?.message).toMatch(/Codex CLI is installed, but Nakama can't run a companion on it yet/);
  });

  it("a CLI detected but not yet supported (the persona's own CLI, nothing saved)", () => {
    const r = companionRefusal(undefined, 'codex', machine(false, true));
    expect(r?.code).toBe('not_supported');
  });

  it('the saved choice is no longer installed', () => {
    const r = companionRefusal({ cli: 'claude', model: 'sonnet', effort: 'low' }, 'claude', machine(false, true));
    expect(r?.code).toBe('not_installed');
    expect(r?.message).toMatch(/set to Claude Code, but Claude Code is no longer installed/);
  });
});

describe('a usable choice starts as before', () => {
  it("a machine with nothing saved: the persona's own Claude Code starts", () => {
    expect(companionRefusal(undefined, 'claude', machine(true, true, true))).toBeNull();
  });
  it('the saved Sonnet/low choice on a detected Claude Code starts', () => {
    expect(companionRefusal({ cli: 'claude', model: 'sonnet', effort: 'low' }, 'claude', machine(true, false))).toBeNull();
  });
  it('a persona on a command Nakama does not manage is never blocked by detection', () => {
    expect(companionRefusal(undefined, 'C:/tools/my-cli.exe', machine(true, false))).toBeNull();
  });
  it('a Windows command path still maps to its adapter', () => {
    expect(companionRefusal(undefined, 'C:\\Users\\x\\.local\\bin\\claude.exe', machine(true, false))).toBeNull();
    expect(companionRefusal(undefined, 'C:\\npm\\codex.cmd', machine(true, true))?.code).toBe('not_supported');
  });
});

describe('the onboarding step shows on first run only', () => {
  it('a fresh install (no choice, no proven CLI) is a first run', () => {
    expect(isFirstRun({ companionCli: undefined, cliProofs: {} })).toBe(true);
    expect(isFirstRun({})).toBe(true);
  });
  it('a saved choice skips it', () => {
    expect(isFirstRun({ companionCli: { cli: 'claude', model: 'sonnet', effort: 'low' }, cliProofs: {} })).toBe(false);
  });
  it('an install that already proved a CLI skips it (no saved choice, Claude proven)', () => {
    expect(isFirstRun({ companionCli: undefined, cliProofs: { claude: '2.1.300 (Claude Code)' } })).toBe(false);
  });
});
