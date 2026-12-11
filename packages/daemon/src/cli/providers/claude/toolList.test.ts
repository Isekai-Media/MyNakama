/**
 * The Claude tool-list wall, Phase 2: a tool Claude began declaring is switched off at
 * the Brain's spawn when it can be (two narrow env switches), admitted only by name with a reason and a ruling, and
 * every other unknown tool still stops the session, in words that name it and say Nakama needs an update.
 * Measured on Claude Code 2.1.333 (15 scratch launches).
 */
import { afterAll, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ADMITTED_TOOLS, BRAIN_SWITCH_OFFS, BROAD_SWITCHES, MEASURED_BRAIN_DECLARED, MEASURED_READ_ONLY_BRAIN_DECLARED, brainSpawnEnv } from './toolList.js';
import { ClaudeToolSurface } from './toolSurface.js';
import { NAKAMA_NEEDS_UPDATE } from '../conversation/refusal.js';

const shape = (names: readonly string[]) => ({ type: 'api-request-shape', shapeHash: 'h1', shape: { tools: names.map((name) => ({ name })) } });

describe('the admitted list: by name, each with its reason and who ruled it', () => {
  it('holds exactly one tool today, EndConversation, admitted by name', () => {
    expect(ADMITTED_TOOLS.map((t) => t.name)).toEqual(['EndConversation']);
    const [end] = ADMITTED_TOOLS;
    expect(end!.reason).toMatch(/ends only its own session/);
    expect(end!.ruledBy).toMatch(/^ruling of 2026-11-30/);
  });
});

describe('the Brain\'s spawn env: the two narrow switch-offs, never the broad ones', () => {
  it('sets CLAUDE_CODE_DISABLE_ADVISOR_TOOL=1 and ENABLE_TOOL_SEARCH=false', () => {
    expect(BRAIN_SWITCH_OFFS).toEqual({ CLAUDE_CODE_DISABLE_ADVISOR_TOOL: '1', ENABLE_TOOL_SEARCH: 'false' });
    const env = brainSpawnEnv({ PATH: 'x', ENABLE_TOOL_SEARCH: 'true' });
    expect(env).toMatchObject({ PATH: 'x', CLAUDE_CODE_DISABLE_ADVISOR_TOOL: '1', ENABLE_TOOL_SEARCH: 'false' });
  });
  it('never carries DISABLE_GROWTHBOOK or CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC, even when the base env has them', () => {
    expect(BROAD_SWITCHES).toEqual(['DISABLE_GROWTHBOOK', 'CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC']);
    const env = brainSpawnEnv({ DISABLE_GROWTHBOOK: '1', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', PATH: 'x' });
    for (const name of BROAD_SWITCHES) expect(name in env, name).toBe(false);
  });
});

describe('the declared list, pinned: the five file tools plus the admitted name', () => {
  const top = mkdtempSync(join(tmpdir(), 'nakama-toollist-'));
  afterAll(() => rmSync(top, { recursive: true, force: true }));
  const notes = join(top, 'notes'), cwd = join(top, 'persona');
  for (const d of [notes, cwd]) mkdirSync(d, { recursive: true });
  const brain = () => new ClaudeToolSurface({ folders: { notes, read: [] }, cwd });

  it('the list measured on 2.1.333 under the switch-offs is exactly the five plus EndConversation', () => {
    expect(MEASURED_BRAIN_DECLARED.cli).toBe('2.1.333');
    expect([...MEASURED_BRAIN_DECLARED.tools].sort()).toEqual(['Edit', 'EndConversation', 'Glob', 'Grep', 'Read', 'Write']);
  });
  it('the Brain holds that list, and the list without the admitted name (haiku), with no stop', () => {
    expect(brain().judge(shape(MEASURED_BRAIN_DECLARED.tools))).toBeUndefined();
    expect(brain().judge(shape(MEASURED_BRAIN_DECLARED.tools.filter((t) => t !== 'EndConversation')))).toBeUndefined();
  });
  it('the read-only Brain holds the list measured live for it (the three that read, plus EndConversation), with no stop', () => {
    expect([...MEASURED_READ_ONLY_BRAIN_DECLARED.tools].sort()).toEqual(['EndConversation', 'Glob', 'Grep', 'Read']);
    const readOnly = new ClaudeToolSurface({ folders: { notes, read: [], readOnly: true }, cwd });
    expect(readOnly.judge(shape(MEASURED_READ_ONLY_BRAIN_DECLARED.tools))).toBeUndefined();
    expect(new ClaudeToolSurface({ folders: { notes, read: [], readOnly: true }, cwd }).judge(shape(MEASURED_BRAIN_DECLARED.tools))).toBeDefined();
  });
  it('an admitted name is admitted once: twice, or on a role with no tools, is still a stop', () => {
    expect(brain().judge(shape([...MEASURED_BRAIN_DECLARED.tools, 'EndConversation']))).toBeDefined();
    expect(new ClaudeToolSurface().judge(shape(['EndConversation']))).toBeDefined();
  });
});

describe('an unknown tool still stops the session, and the stop is honest', () => {
  const top = mkdtempSync(join(tmpdir(), 'nakama-toollist-stop-'));
  afterAll(() => rmSync(top, { recursive: true, force: true }));
  const notes = join(top, 'notes'), cwd = join(top, 'persona');
  for (const d of [notes, cwd]) mkdirSync(d, { recursive: true });
  const brain = () => new ClaudeToolSurface({ folders: { notes, read: [] }, cwd });
  const declared = ['Edit', 'EndConversation', 'Glob', 'Grep', 'Read', 'DeferredToolPlaceholder', 'Write', 'advisor'];

  it('names ONLY the unknown tools, never the allowed or the admitted ones, and says Nakama needs an update', () => {
    const stop = brain().judge(shape(declared));
    expect(stop).toBeDefined();
    expect(stop!.reason).toContain('DeferredToolPlaceholder');
    expect(stop!.reason).toContain('advisor');
    for (const known of ['Edit', 'Glob', 'Grep', 'Read', 'Write', 'EndConversation']) expect(stop!.reason, known).not.toMatch(new RegExp(`\\b${known}\\b`));
    expect(stop!.reason).toContain(NAKAMA_NEEDS_UPDATE);
    expect(stop!.tools).toEqual(['DeferredToolPlaceholder', 'advisor']);
  });
  it('a role with no tools names every declared tool as unknown', () => {
    const stop = new ClaudeToolSurface().judge(shape(['Read', 'advisor']));
    expect(stop!.tools).toEqual(['Read', 'advisor']);
    expect(stop!.reason).toContain(NAKAMA_NEEDS_UPDATE);
  });
  it('a list that lacks one of the five names what is missing, not an unknown tool', () => {
    const stop = brain().judge(shape(['Read', 'Write', 'Edit', 'Glob']));
    expect(stop!.reason).toContain('Grep');
    expect(stop!.reason).toMatch(/missing/);
  });
});

describe('a Brain call of EndConversation ends the conversation: it is not a stop', () => {
  const top = mkdtempSync(join(tmpdir(), 'nakama-toollist-end-'));
  afterAll(() => rmSync(top, { recursive: true, force: true }));
  const notes = join(top, 'notes'), cwd = join(top, 'persona');
  for (const d of [notes, cwd]) mkdirSync(d, { recursive: true });
  const call = (name: string) => ({ type: 'assistant', uuid: 'a', requestRef: 'q1', message: { content: [{ type: 'text', text: 'Goodbye.' }, { type: 'tool_use', id: 'end1', name, input: {} }] } });
  const result = { type: 'user', uuid: 'u', message: { content: [{ type: 'tool_result', tool_use_id: 'end1', content: 'ended' }] } };

  it('the Brain\'s call is no stop, the surface says the conversation ended, and its result is no stop', () => {
    const s = new ClaudeToolSurface({ folders: { notes, read: [] }, cwd });
    s.judge(shape(MEASURED_BRAIN_DECLARED.tools));
    expect(s.ended).toBe(false);
    expect(s.judge(call('EndConversation'))).toBeUndefined();
    expect(s.ended).toBe(true);
    expect(s.judge(result)).toBeUndefined();
  });
  it('the same call on a role with no tools is still a stop, by name', () => {
    const s = new ClaudeToolSurface();
    s.judge(shape([]));
    expect(s.judge(call('EndConversation'))?.call).toBe('EndConversation');
    expect(s.ended).toBe(false);
  });
});
