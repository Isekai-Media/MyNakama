/**
 * Per CLI, measured: only Grok's web lookup is chosen per
 * process, so only Grok honours a turn the web gate opened. Codex keeps `web_search="disabled"` whatever it is handed;
 * Claude's Brain and every Claude helper keep WebSearch and WebFetch denied (pinned in claude/brainFiles.test.ts and
 * claude/ruleGrammar.test.ts). Every turn the gate did not open launches Grok with no web at all.
 */
import { describe, expect, it } from 'vitest';
import { GROK_SYSTEM_PROMPT, GROK_WEB_SYSTEM_PROMPT, GROK_WEB_TOOL, grokGuardArgs } from './grok/guard.js';
import { grokProtocol } from './grok/index.js';
import { codexProtocol } from './codex/index.js';

const OPEN = { web: true };
const CLOSED = { web: false };
// The shapes Grok 1.0.104 streamed on a real searching turn (probe, 2026-12-06), trimmed.
const SEARCH_CALL = { type: 'server_tool_use', id: 'ws_1', name: 'web_search', input: { query: 'Claude Code changelog' } };
const SEARCH_RESULT = { type: 'web_search_tool_result', tool_use_id: 'ws_1', content: [] };
const SEARCH_RECORD = { type: 'tool_use', id: 'ws_1', name: 'Web search:', input: { variant: 'WebSearch', backend: true } };
const assistant = (...content: object[]) => ({ type: 'assistant', message: { content } });
const init = (tools: string[]) => ({ type: 'system', subtype: 'init', tools, mcp_servers: [] });

describe('Grok: the web only on a turn the gate opened', () => {
  it('a turn with no grant, or a closed one, launches with web search disabled and no web tool', () => {
    for (const argv of [grokGuardArgs([], 'p.txt'), grokProtocol.args([], 'p.txt'), grokProtocol.args([], 'p.txt', CLOSED)]) {
      expect(argv).toContain('--disable-web-search');
      expect(argv.join(' ')).not.toContain(GROK_WEB_TOOL);
      expect(argv[argv.indexOf('--tools') + 1]).toBe('todo_write');
      expect(argv[argv.indexOf('--system-prompt-override') + 1]).toBe(GROK_SYSTEM_PROMPT);
    }
  });
  it('an opened turn offers the one web tool, and every other lock stays', () => {
    const argv = grokProtocol.args(['--tools', 'run_terminal_cmd', '--yolo'], 'p.txt', OPEN);
    expect(argv).not.toContain('--disable-web-search');
    expect(argv[argv.indexOf('--tools') + 1]).toBe(`todo_write,${GROK_WEB_TOOL}`);
    expect(argv[argv.indexOf('--disallowed-tools') + 1]).toBe('todo_write,search_tool,use_tool,workflow,spawn_subagent,Agent');
    expect(argv[argv.indexOf('--permission-mode') + 1]).toBe('dontAsk');
    for (const rule of ['Bash', 'Edit', 'Write', 'Read', 'Grep', 'WebFetch', 'MCPTool']) expect(argv.join(' ')).toContain(`--deny ${rule}`);
    expect(argv.join(' ')).not.toMatch(/run_terminal_cmd|yolo/);
    expect(argv[argv.indexOf('--system-prompt-override') + 1]).toBe(GROK_WEB_SYSTEM_PROMPT);
  });
  it('a closed turn that is offered the web tool, or streams a search, is stopped', () => {
    for (const turn of [undefined, CLOSED]) {
      expect(grokProtocol.read(init([GROK_WEB_TOOL]), turn).refuse).toBeDefined();
      for (const block of [SEARCH_CALL, SEARCH_RESULT, SEARCH_RECORD]) expect(grokProtocol.read(assistant(block), turn).refuse, block.type).toBeDefined();
    }
  });
  it('an opened turn reads its own search, and is still stopped by any other tool', () => {
    expect(grokProtocol.read(init([GROK_WEB_TOOL]), OPEN)).toEqual({});
    expect(grokProtocol.read(init([]), OPEN)).toEqual({});
    expect(grokProtocol.read(assistant(SEARCH_CALL, SEARCH_RESULT, SEARCH_RECORD, { type: 'text', text: 'hi' }), OPEN)).toEqual({});
    expect(grokProtocol.read(init([GROK_WEB_TOOL, 'run_terminal_cmd']), OPEN).refuse).toBeDefined();
    for (const block of [{ type: 'tool_use', name: 'Bash', input: {} }, { type: 'server_tool_use', name: 'code_execution', input: {} },
      { type: 'tool_use', name: 'Web search:', input: { variant: 'WebFetch' } }]) {
      expect(grokProtocol.read(assistant(block), OPEN).refuse, JSON.stringify(block)).toBeDefined();
    }
  });
});

describe('Codex: no per-turn web; a grant changes nothing', () => {
  it('every turn, opened or not, launches with web_search disabled', () => {
    for (const turn of [undefined, CLOSED, OPEN]) {
      const argv = codexProtocol.args(['--search'], null, turn);
      expect(argv.join(' ')).toContain('web_search="disabled"');
      expect(argv).not.toContain('--search');
      expect(argv).toEqual(codexProtocol.args([], null));
    }
  });
});
