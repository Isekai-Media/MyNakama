/**
 * The guard deny rules: every permission rule Nakama writes for a Claude CLI is one the installed
 * version matches. Claude Code 2.1.333 printed three warnings with the Brain's settings loaded; those lines are kept
 * here as the version's own words, and the grammar (`ruleGrammar.ts`) must read each of them as dead, and every rule
 * the guard writes as live. A dead rule reads like a wall and protects nothing.
 */
import { describe, expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll } from 'vitest';
import { brainFileSettings } from './brainFiles.js';
import { safeModeSettings } from './guard.js';
import { deadClaudeRule } from './ruleGrammar.js';

/** Claude Code 2.1.333's start-up warnings, as it printed them (the persona path shortened to `P`). */
const P = '//c/Users/x/AppData/Local/Temp/probe/data/personas/probe';
const WARNINGS = [
  `Deny rule REPL matches no tool · check for typos`,
  `Deny rule Write(${P}/**) never matches · use Edit(${P}/**)`,
  `Deny rule Glob(${P}/**) never matches · use Read(${P}/**)`,
];
const named = (warning: string): string => /^Deny rule (\S+) /.exec(warning)![1]!;

const base = mkdtempSync(join(tmpdir(), 'nakama-rule-grammar-'));
const notes = join(base, 'Notes'), shots = join(base, 'shots'), cwd = join(base, 'data', 'personas', 'p1');
for (const d of [notes, shots, cwd]) mkdirSync(d, { recursive: true });
afterAll(() => rmSync(base, { recursive: true, force: true }));

type Perms = { permissions: { allow?: string[]; deny: string[] } };
const rulesOf = (s: Record<string, unknown>): string[] => [...((s as Perms).permissions.allow ?? []), ...(s as Perms).permissions.deny];
const SETTINGS: Array<[string, Record<string, unknown>]> = [
  ['the other roles\' deny-all file (guard.ts)', safeModeSettings()],
  ['the Brain\'s settings file, notes writable', brainFileSettings({ notes, read: [shots] }, cwd)],
  ['the Brain\'s settings file, notes read only', brainFileSettings({ notes, read: [shots], readOnly: true }, cwd)],
];

describe('the grammar agrees with the installed version\'s own warnings', () => {
  it('reads every rule Claude 2.1.333 warned about as dead, with the tool it named instead', () => {
    for (const w of WARNINGS) expect(deadClaudeRule(named(w)), w).toBeDefined();
    expect(deadClaudeRule(`Write(${P}/**)`)).toContain(`use Edit(${P}/**)`);
    expect(deadClaudeRule(`Glob(${P}/**)`)).toContain(`use Read(${P}/**)`);
  });
  it('reads the forms that drew no warning as live', () => {
    for (const r of [`Read(${P}/**)`, `Edit(${P}/**)`, `Grep(${P}/**)`, 'Bash', 'PowerShell', 'Write', 'Glob', 'Agent']) expect(deadClaudeRule(r), r).toBeUndefined();
  });
});

describe('no dead rule is left in any settings Nakama writes', () => {
  for (const [label, s] of SETTINGS) {
    it(label, () => {
      const dead = rulesOf(s).map((r) => deadClaudeRule(r)).filter(Boolean);
      expect(dead).toEqual([]);
      // Nor any rule of the shape a warning named: a path rule on that tool, or that bare name.
      for (const w of WARNINGS) {
        const rule = named(w), tool = rule.split('(')[0]!, scoped = rule.includes('(');
        expect(rulesOf(s).filter((r) => (scoped ? r.startsWith(`${tool}(`) : r === tool)), w).toEqual([]);
      }
    });
  }
});

describe('the lock is still whole after the dead rules go', () => {
  it('the persona folder is denied to reads (Read, Grep, and so Glob) and to writes (Edit, and so Write)', () => {
    const s = brainFileSettings({ notes, read: [shots] }, cwd) as Perms;
    const c = s.permissions.deny.find((r) => r.startsWith('Read('))!.slice('Read('.length, -1);
    expect(s.permissions.deny).toEqual(expect.arrayContaining([`Read(${c})`, `Edit(${c})`, `Grep(${c})`]));
    expect(s.permissions.deny).toEqual(expect.arrayContaining(['Bash', 'PowerShell', 'NotebookEdit', 'WebFetch', 'WebSearch', 'Task', 'Agent']));
  });
  it('the other roles still deny every built-in tool by name', () => {
    expect((safeModeSettings() as Perms).permissions.deny).toEqual(expect.arrayContaining(['Bash', 'PowerShell', 'Edit', 'Write', 'NotebookEdit', 'Read', 'Glob', 'Grep', 'WebFetch', 'WebSearch', 'Task']));
  });
});
