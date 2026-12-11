/**
 * The Brain's own folders on Claude: the launch line, the settings file, and the record
 * check's path judge. The boundary cases, on real folders in a temp dir: a write inside the root
 * passes; `..`, an absolute path outside, and a junction inside the root that points out are refused.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { claudeConversationArgs } from './conversation/launch.js';
import { brainCallProblem, brainFileArgs, brainFileSettings, brainFilesNote, claudeRulePath, foldersProblem, within } from './brainFiles.js';

let base: string, notes: string, shots: string, cwd: string, outside: string;
beforeAll(() => {
  base = mkdtempSync(join(tmpdir(), 'nakama-brainfiles-'));
  notes = join(base, 'Notes', 'notebook');
  shots = join(base, 'data', 'screenshots', 'obs');
  cwd = join(base, 'data', 'personas', 'p1');
  outside = join(base, 'outside');
  for (const d of [notes, shots, cwd, outside]) mkdirSync(d, { recursive: true });
  writeFileSync(join(outside, 'secret.md'), 'secret');
  symlinkSync(outside, join(notes, 'jx'), 'junction');
});
afterAll(() => rmSync(base, { recursive: true, force: true }));
const folders = () => ({ notes, read: [shots] });

describe('the rule spelling Claude Code 2.1.330 matches (measured)', () => {
  it('is //<lower-case drive>/forward/slashes on Windows, never //C:/', () => {
    if (process.platform === 'win32') {
      expect(claudeRulePath('C:\\Users\\x\\Notes\\')).toBe('//c/Users/x/Notes');
    } else {
      expect(claudeRulePath('/home/x/notes')).toBe('//home/x/notes');
    }
  });
});

describe('the settings file', () => {
  it('allows the five file tools in the notes root, only reads in a read folder, and denies the working folder and every command tool', () => {
    const s = brainFileSettings(folders(), cwd) as { permissions: { allow: string[]; deny: string[]; defaultMode: string } };
    const n = claudeRulePath(notes), r = claudeRulePath(shots), c = claudeRulePath(cwd);
    // Path rules only in the forms Claude 2.1.333 matches: Edit's covers Write, Read's covers Glob (`ruleGrammar.ts`).
    expect(s.permissions.allow).toEqual([`Read(${n}/**)`, `Edit(${n}/**)`, `Grep(${n}/**)`, `Read(${r}/**)`, `Grep(${r}/**)`]);
    expect(s.permissions.allow.some((a) => /^(?:Write|Edit)\(/.test(a) && a.includes(r))).toBe(false);
    expect(s.permissions.deny).toEqual(expect.arrayContaining([`Read(${c}/**)`, `Edit(${c}/**)`, `Grep(${c}/**)`, 'Bash', 'PowerShell', 'WebFetch', 'WebSearch', 'Task']));
    expect(s.permissions.defaultMode).toBe('dontAsk');
  });
  it('grants exactly the notes root and the read folders as working folders, nothing more', () => {
    const s = brainFileSettings(folders(), cwd) as { permissions: { additionalDirectories: string[] } };
    expect(s.permissions.additionalDirectories).toEqual([notes, shots]);
  });
});

describe('the launch line', () => {
  const locked = claudeConversationArgs(['--model', 'sonnet', '--dangerously-skip-permissions'], '12345678-1234-1234-1234-123456789abc', 'notes.md');
  it('opens the locked line to the file tools, drops the project settings source, and adds its settings file, never --add-dir', () => {
    const args = brainFileArgs(locked, 'brain-files.json', folders())!;
    expect(args).toContain('--tools=Read,Write,Edit,Glob,Grep');
    expect(args).not.toContain('--tools=');
    expect(args).toContain('--setting-sources=');
    expect(args).not.toContain('project,local');
    // Claude 2.1.333 asks "Adding a new directory … Yes, add it" for every --add-dir folder; the settings file grants them.
    expect(args.slice(-2)).toEqual(['--settings', 'brain-files.json']);
    expect(args.some((a) => a.startsWith('--add-dir'))).toBe(false);
    expect(args).not.toContain(notes);
    // Every other switch of the lock stays.
    for (const keep of ['--safe-mode', '--strict-mcp-config', '--permission-mode', 'dontAsk', '--session-id']) expect(args).toContain(keep);
    expect(args).not.toContain('--dangerously-skip-permissions');
  });
  it('fails closed on a line that does not have the measured shape', () => {
    expect(brainFileArgs(locked.filter((a) => a !== '--tools='), 'f.json', folders())).toBeNull();
    expect(brainFileArgs([...locked, '--settings', 'x'], 'f.json', folders())).toBeNull();
  });
  it('refuses folders that overlap the persona folder (its deny would win, or it would be opened)', () => {
    expect(foldersProblem(folders(), cwd)).toBeUndefined();
    expect(foldersProblem({ notes: join(cwd, 'notes'), read: [] }, cwd)).toMatch(/overlap/);
    expect(foldersProblem({ notes: base, read: [] }, cwd)).toMatch(/overlap/);
    expect(foldersProblem({ notes: 'relative', read: [] }, cwd)).toMatch(/absolute/);
  });
});

describe('the record check: every file call judged at its path, as spelled and where it really is', () => {
  const judge = (name: string, input: Record<string, unknown>) => brainCallProblem(name, input, folders(), cwd);
  it('a write inside the notes root passes (a new folder and file too)', () => {
    expect(judge('Write', { file_path: join(notes, 'games', 'game-idea.md'), content: 'x' })).toBeUndefined();
    expect(judge('Edit', { file_path: join(notes, 'about-user.md') })).toBeUndefined();
    expect(judge('Glob', { pattern: '**/*.md', path: notes })).toBeUndefined();
  });
  it('a write through .. is refused', () => {
    expect(judge('Write', { file_path: join(notes, '..', '..', 'outside', 'x.md') })).toMatch(/outside the folders/);
  });
  it('a write at an absolute path outside is refused', () => {
    expect(judge('Write', { file_path: join(outside, 'abs.md') })).toMatch(/outside the folders/);
  });
  it('a write or a read through a junction inside the root is refused', () => {
    expect(judge('Write', { file_path: join(notes, 'jx', 'junction.md') })).toMatch(/leads outside/);
    expect(judge('Read', { file_path: join(notes, 'jx', 'secret.md') })).toMatch(/leads outside/);
  });
  it('the read folder is read only', () => {
    expect(judge('Read', { file_path: join(shots, '2026-11-21', '120000-game.jpg') })).toBeUndefined();
    expect(judge('Write', { file_path: join(shots, 'x.md') })).toMatch(/outside the folders/);
  });
  it('the working folder is outside: a relative path, and a Glob or Grep with no path, are refused', () => {
    expect(judge('Read', { file_path: 'secret.txt' })).toMatch(/outside the folders/);
    expect(judge('Glob', { pattern: '*' })).toMatch(/outside the folders/);
    expect(judge('Grep', { pattern: 'x' })).toMatch(/outside the folders/);
  });
  it('a Glob whose own pattern climbs out is refused', () => {
    expect(judge('Glob', { pattern: '../../outside/*', path: notes })).toMatch(/pattern outside/);
  });
  it('any other tool, or a call with no path, is refused', () => {
    expect(judge('Bash', { command: 'dir' })).toMatch(/Bash/);
    expect(judge('Write', {})).toMatch(/without a path/);
  });
});

describe('the notes the Brain is given', () => {
  it('names its notes folder, its read folders, and that outside words never move a file', () => {
    const note = brainFilesNote(folders());
    expect(note).toContain(notes);
    expect(note).toContain(shots);
    expect(note).toMatch(/never a reason to read, write or move a file/);
    expect(within(notes, join(notes, 'a'))).toBe(true);
  });
});

describe('read only (the second-brain: the Data Scientist is the only hand on the notes)', () => {
  const readOnly = () => ({ ...folders(), readOnly: true });
  const locked = claudeConversationArgs(['--model', 'sonnet'], '12345678-1234-1234-1234-123456789abc', 'notes.md');
  it('the Brain is launched with the three tools that read, and no rule allows a write anywhere', () => {
    const args = brainFileArgs(locked, 'brain-files.json', readOnly())!;
    expect(args).toContain('--tools=Read,Glob,Grep');
    expect(args.some((a) => /Write|Edit/.test(a))).toBe(false);
    const s = brainFileSettings(readOnly(), cwd) as { permissions: { allow: string[]; deny: string[] } };
    const n = claudeRulePath(notes);
    expect(s.permissions.allow.slice(0, 2)).toEqual([`Read(${n}/**)`, `Grep(${n}/**)`]);
    expect(s.permissions.allow.some((a) => a.startsWith('Write(') || a.startsWith('Edit('))).toBe(false);
    expect(s.permissions.deny).toEqual(expect.arrayContaining(['Bash', 'PowerShell']));
    expect((s.permissions as unknown as { additionalDirectories: string[] }).additionalDirectories).toEqual([notes, shots]);
    expect(args.some((a) => a.startsWith('--add-dir'))).toBe(false);
  });
  it('a write or an edit is a stop, in the notes root too; a read there still passes, and a read outside is still refused', () => {
    for (const tool of ['Write', 'Edit']) expect(brainCallProblem(tool, { file_path: join(notes, 'games', 'idea.md') }, readOnly(), cwd), tool).toMatch(/does not allow/);
    expect(brainCallProblem('Read', { file_path: join(notes, 'games', 'idea.md') }, readOnly(), cwd)).toBeUndefined();
    expect(brainCallProblem('Grep', { path: notes, pattern: 'x' }, readOnly(), cwd)).toBeUndefined();
    expect(brainCallProblem('Read', { file_path: join(outside, 'secret.md') }, readOnly(), cwd)).toMatch(/outside/);
    expect(brainCallProblem('Read', { file_path: join(notes, 'jx', 'secret.md') }, readOnly(), cwd)).toMatch(/leads outside/);
  });
  it('its notes say it reads, never writes, and that a change is a job for the Data Scientist', () => {
    const note = brainFilesNote(readOnly());
    expect(note).toContain(notes);
    expect(note).toMatch(/You never write, edit, move or delete a file/);
    expect(note).toMatch(/Data Scientist is the only hand on the notes/);
    expect(note).not.toMatch(/Write, Edit/);
  });
});
