import { describe, expect, it } from 'vitest';
import type { CompanionCliSnapshot, CompanionCliStatus } from '../api/cli.ts';
import { brainVerdict, canSave, cliNote, detectedClis, fromSelect, initialDraft, launchLine, swapNotice, switchCli, unsavedNotice } from './companionCli.ts';

const cli = (over: Partial<CompanionCliStatus>): CompanionCliStatus => ({
  id: 'claude', label: 'Claude Code', command: 'claude', installed: true, version: '2.1.300 (Claude Code)', installs: [],
  loggedIn: true, launchable: true, models: [{ id: 'sonnet', label: 'Sonnet' }], efforts: [{ id: 'low', label: 'low' }], ...over,
});
const snap = (over: Partial<CompanionCliSnapshot> = {}): CompanionCliSnapshot => ({
  choice: null, firstRun: false, refusal: null, launch: null, detectedAt: 1,
  clis: [cli({}), cli({ id: 'codex', label: 'Codex CLI', launchable: false, loggedIn: null }),
    cli({ id: 'gemini', label: 'Gemini CLI', installed: false, version: null, launchable: false })],
  ...over,
});

describe('the companion brain picker rules', () => {
  it('offers Codex on a Codex-only machine and explains an old version without a Claude error', () => {
    const codex = cli({ id: 'codex', command: 'codex', label: 'Codex CLI', version: 'codex-cli 0.154.0', models: [], efforts: [] });
    const onlyCodex = snap({ firstRun: true, clis: [codex] });
    expect(initialDraft(onlyCodex)).toEqual({ cli: 'codex', model: null, effort: null });
    expect(canSave(onlyCodex, initialDraft(onlyCodex))).toBe(true);
    expect(cliNote({ ...codex, launchable: false, unavailableReason: 'Update Codex to 0.154.0 or newer.' })).toContain('Update Codex');
  });
  it('offers only detected CLIs', () => {
    expect(detectedClis(snap()).map((c) => c.id)).toEqual(['claude', 'codex']);
  });

  it('starts from the saved choice, else the first runnable CLI on its defaults', () => {
    expect(initialDraft(snap())).toEqual({ cli: 'claude', model: null, effort: null });
    expect(initialDraft(snap({ choice: { cli: 'claude', model: 'sonnet', effort: 'low' } }))).toEqual({ cli: 'claude', model: 'sonnet', effort: 'low' });
    expect(initialDraft(snap({ clis: [cli({ launchable: false })] }))).toBeNull();
  });

  it('resets model and effort when the CLI changes, and maps "CLI default" to null', () => {
    expect(switchCli('codex')).toEqual({ cli: 'codex', model: null, effort: null });
    expect(fromSelect('')).toBeNull();
    expect(fromSelect('sonnet')).toBe('sonnet');
  });

  it('saves only a changed choice on a CLI a session can run on', () => {
    const saved = snap({ choice: { cli: 'claude', model: 'sonnet', effort: null } });
    expect(canSave(saved, { cli: 'claude', model: 'sonnet', effort: null })).toBe(false);
    expect(canSave(saved, { cli: 'claude', model: 'sonnet', effort: 'low' })).toBe(true);
    expect(canSave(saved, { cli: 'codex', model: null, effort: null })).toBe(false);
    expect(canSave(saved, null)).toBe(false);
  });

  it('describes each CLI and the next launch plainly', () => {
    expect(cliNote(cli({}))).toBe('2.1.300 (Claude Code) · signed in');
    expect(cliNote(cli({ loggedIn: null, launchable: false }))).toContain('not supported yet');
    expect(launchLine(snap({ launch: { command: 'claude', args: ['--model', 'sonnet', '--effort', 'low'] } }))).toBe('claude --model sonnet --effort low');
    expect(launchLine(snap())).toBeNull();
  });
});

describe('the live switch, in plain words', () => {
  const swap = (over: object = {}) => ({ relaunched: ['dragon'], refused: [], checking: 'dragon', ...over });
  it('says the running companion switched and is being checked, with no restart', () => {
    expect(swapNotice({ ...snap({ choice: { cli: 'claude', model: null, effort: null } }), swap: swap() })).toBe('Switched to Claude Code. Checking that it answers now; no restart needed.');
  });
  it('names a persona that could not start on the new brain, and why', () => {
    expect(swapNotice({ ...snap({ choice: { cli: 'claude', model: null, effort: null } }), swap: swap({ relaunched: [], checking: null, refused: [{ id: 'dragon', message: 'Update Grok to 1.0.60 or newer.' }] }) }))
      .toBe('Saved, but dragon could not start: Update Grok to 1.0.60 or newer.');
  });
  it('a daemon with nothing running just saves', () => {
    expect(swapNotice(snap({ choice: { cli: 'claude', model: null, effort: null } }))).toBe('Saved. Your companion uses it the next time it starts.');
  });
});

describe('the hatch waits for nothing', () => {
  const swap = { relaunched: ['dragon'], refused: [], checking: 'dragon' };
  it('hatches while the check runs or after it passes', () => {
    expect(brainVerdict(swap, null).hatch).toBe('Hatch');
    expect(brainVerdict(swap, { result: 'running', held: true }).hatch).toBe('Hatch');
    expect(brainVerdict(swap, { result: 'passed', held: false })).toEqual({ hatch: 'Hatch', line: 'Its brain answered. Ready to hatch.' });
  });
  it('a failed check or a refused brain offers the hatch anyway, in plain words', () => {
    expect(brainVerdict(swap, { result: 'failed', held: true }).hatch).toBe('Hatch anyway');
    expect(brainVerdict(swap, { result: 'failed', held: true }).line).toMatch(/can't answer yet/);
    expect(brainVerdict({ relaunched: [], refused: [{ id: 'dragon', message: 'x' }], checking: null }, null).hatch).toBe('Hatch anyway');
  });
});

describe('a highlighted CLI is never mistaken for a saved choice', () => {
  it('says nothing is saved while the picker only pre-selects, and stops once a choice is saved', () => {
    // The live case behind "Claude is selected but the persona shows no Settings brain".
    const unsaved = snap();
    const draft = initialDraft(unsaved);
    expect(draft).toEqual({ cli: 'claude', model: null, effort: null });
    expect(unsavedNotice(unsaved, draft)).toContain('Nothing is saved yet');
    expect(unsavedNotice(unsaved, draft)).toContain('Claude Code');
    expect(unsavedNotice(snap({ choice: { cli: 'claude', model: null, effort: null } }), draft)).toBeNull();
    expect(unsavedNotice(unsaved, null)).toBeNull();
  });
});
