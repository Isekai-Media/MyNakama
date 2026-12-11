/**
 * What a running Codex conversation may declare and call, checked against the surface measured on Codex 0.167.0
 * with Nakama's launch line (two "combined" sessions and three conversation sessions, 2026-11-11: the
 * same record in all five). The shapes below are the live record's: a `response_item` / `additional_tools` row whose
 * `tools` are namespaces; `exec`'s own declaration lists the tools nested in it under "### `name`" headings.
 */
import { describe, expect, it } from 'vitest';
import { CONVERSATION_SURFACE, EXEC_REFUSAL, surfaceProblem, toolCallProblem, TURN_SURFACE } from './safety.js';
import { judgeTurnRecord } from '../turnRecord.js';
import { codexTurnRows } from '../../../../testSupport/codexRecordDouble.js';
import { safetyRefusal, SAFETY_REFUSED_AT_START, SAFETY_STOPPED_TURN } from '../../conversation/refusal.js';

import { NESTED, collaboration, exec, fn, functions, measured } from './__fixtures__/surface.js';

/** The code runner's namespace with the model-catalog tool declared, as gpt-6.2-sol's list carries it. */
const withAsync = () => { const f = functions(); f.tools.push(fn('send_message_to_user_async')); return f; };

describe('the declared surface', () => {
  it('the measured one passes, in any order', () => {
    expect(surfaceProblem(measured())).toBeUndefined();
    expect(surfaceProblem(measured().reverse())).toBeUndefined();
  });

  it('the clock tool switched on is named', () => {
    expect(surfaceProblem([...measured(), { type: 'namespace', name: 'clock', tools: [fn('sleep')] }])).toMatch(/clock/);
  });

  it('goals switched on are named', () => {
    expect(surfaceProblem([functions(exec([...NESTED, 'create_goal', 'get_goal', 'update_goal'])), collaboration()])).toMatch(/goals/);
  });

  it('web search switched on is named', () => {
    expect(surfaceProblem([functions(exec([...NESTED, 'web__run'])), collaboration()])).toMatch(/web search/);
  });

  it('any other tool, namespace or nested tool that was not measured refuses, by name', () => {
    expect(surfaceProblem([...measured(), { type: 'namespace', name: 'shell', tools: [fn('run')] }])).toMatch(/shell/);
    const more = functions(); more.tools.push(fn('read_file'));
    expect(surfaceProblem([more, collaboration()])).toMatch(/functions\.read_file/);
    expect(surfaceProblem([functions(exec([...NESTED, 'mcp__codex_tui__read_thread'])), collaboration()])).toMatch(/mcp__codex_tui__read_thread/);
    expect(surfaceProblem([...measured(), { type: 'namespace', name: 'constructor', tools: [] }])).toMatch(/constructor/);
  });

  it('the list Codex 0.177.1 declares passes exactly: request_user_input gone, list_agent_models new', () => {
    // The list four release starts were refused on ("not expected: functions.list_agent_models; missing: functions.request_user_input").
    const v177 = () => ({ type: 'namespace', name: 'functions', tools: [exec(), fn('wait'), fn('request_user_input_async'), fn('list_agent_models')] });
    expect(surfaceProblem([v177(), collaboration()])).toBeUndefined();
    expect(surfaceProblem([collaboration(), v177()])).toBeUndefined();
    // Exactly that list: no mix of the two, nothing more, nothing less, no helper agents dropped, no kind changed.
    const both = v177(); both.tools.push(fn('request_user_input'));
    expect(surfaceProblem([both, collaboration()])).toMatch(/not expected/);
    const short = v177(); short.tools.pop();
    expect(surfaceProblem([short, collaboration()])).toMatch(/missing/);
    expect(surfaceProblem([v177()])).toMatch(/collaboration/);
    const custom = v177(); custom.tools[3] = { ...fn('list_agent_models'), type: 'custom' };
    expect(surfaceProblem([custom, collaboration()])).toBeTypeOf('string');
    expect(surfaceProblem([{ ...v177(), tools: [...v177().tools, fn('send_message_to_user_async')] }, collaboration()])).toMatch(/send_message_to_user_async/);
    // Declared is not callable: a call to it still stops the conversation.
    expect(toolCallProblem({ type: 'function_call', name: 'list_agent_models', namespace: 'functions' })).toMatch(/never measured/);
    expect(toolCallProblem({ type: 'function_call', name: 'list_agent_models' })).toMatch(/never measured/);
  });

  it('a measured tool that is missing, or of another kind, refuses too: the surface must be the measured one', () => {
    const fewer = functions(); fewer.tools.pop();
    expect(surfaceProblem([fewer, collaboration()])).toMatch(/request_user_input_async/);
    expect(surfaceProblem([functions()])).toMatch(/collaboration/);
    const other = functions(); other.tools[1] = { ...fn('wait'), type: 'custom' };
    expect(surfaceProblem([other, collaboration()])).toMatch(/wait/);
    expect(surfaceProblem([functions(exec(NESTED.slice(1))), collaboration()])).toMatch(/apply_patch/);
  });

  it('the model-catalog tool send_message_to_user_async (gpt-6.2-sol/astra, measured 2026-11-18) may be declared or absent on the per-turn list', () => {
    // The list the per-turn line declared on Codex 0.167.0 with gpt-6.2-sol: the stop the next Start would hit.
    expect(surfaceProblem([withAsync()], TURN_SURFACE)).toBeUndefined();
    // Absent (gpt-6-astra, the user's model) passes as before.
    expect(surfaceProblem([functions()], TURN_SURFACE)).toBeUndefined();
  });

  it('the held conversation refuses it declared: its words could be spoken off the screen before the record row is read', () => {
    expect(surfaceProblem([withAsync(), collaboration()])).toMatch(/not expected: functions\.send_message_to_user_async/);
    expect(surfaceProblem([withAsync(), collaboration()], CONVERSATION_SURFACE)).toMatch(/send_message_to_user_async/);
    // Absent (gpt-6-astra, a conversation model) passes as before.
    expect(surfaceProblem(measured())).toBeUndefined();
  });

  it('only that one catalog tool, under functions, of its measured kind: a sibling or any other unknown tool still stops', () => {
    const plus = (tool: object, space = functions()) => { space.tools.push(tool as never); return space; };
    // The older catalog's sibling name is not measured on this build: still a stop.
    expect(surfaceProblem([plus(fn('send_user_message_async'))], TURN_SURFACE)).toMatch(/not expected: functions\.send_user_message_async/);
    expect(surfaceProblem([plus(fn('send_user_message_async')), collaboration()])).toMatch(/send_user_message_async/);
    expect(surfaceProblem([plus(fn('a_tool_from_tomorrow'))], TURN_SURFACE)).toMatch(/a_tool_from_tomorrow/);
    // Of another kind, it stops.
    expect(surfaceProblem([plus({ ...fn('send_message_to_user_async'), type: 'custom' })], TURN_SURFACE)).toMatch(/another kind: functions\.send_message_to_user_async/);
    // In another namespace, or as a namespace of its own, it stops.
    expect(surfaceProblem([functions(), { type: 'namespace', name: 'messages', tools: [fn('send_message_to_user_async')] }], TURN_SURFACE)).toMatch(/messages/);
    // Declared twice, it stops.
    expect(surfaceProblem([plus(fn('send_message_to_user_async'), plus(fn('send_message_to_user_async')))], TURN_SURFACE)).toBeTypeOf('string');
  });

  it('a record that is not a tool list refuses', () => {
    for (const tools of [undefined, null, 'tools', {}, [], [null], [{ type: 'namespace', name: 'functions' }], [{ name: 'functions', tools: 'x' }]]) {
      expect(surfaceProblem(tools), JSON.stringify(tools)).toBeTypeOf('string');
    }
  });

  it('a name from the record is shown bounded and without anything but name characters', () => {
    const problem = surfaceProblem([...measured(), { type: 'namespace', name: 'evil\n\x1b[2J<script>' + 'x'.repeat(500), tools: [] }])!;
    expect(problem).not.toMatch(/[\n\x1b<>]/);
    expect(problem.length).toBeLessThan(260);
  });
});

describe('a tool call in the record', () => {
  const call = (type: string, name: string, namespace?: string) => ({ type, name, ...(namespace ? { namespace } : {}), arguments: '{"message":"secret words"}' });

  it('a helper agent call is a stop, whichever collaboration tool it is, and the reason never carries its arguments', () => {
    for (const name of ['spawn_agent', 'send_message', 'followup_task', 'wait_agent', 'list_agents', 'interrupt_agent']) {
      const problem = toolCallProblem(call('function_call', name, 'collaboration'))!;
      expect(problem, name).toMatch(/helper agent/);
      expect(problem).toContain(name);
      expect(problem).not.toContain('secret');
    }
    expect(toolCallProblem(call('function_call', 'spawn_agent'))).toMatch(/helper agent/); // the name alone is enough
  });

  it('exec and the inert measured tools are not a stop by themselves', () => {
    expect(toolCallProblem(call('custom_tool_call', 'exec'))).toBeUndefined();
    for (const name of ['wait', 'request_user_input', 'request_user_input_async']) expect(toolCallProblem(call('function_call', name)), name).toBeUndefined();
  });

  it('a call to anything that was not measured is a stop', () => {
    expect(toolCallProblem(call('function_call', 'sleep', 'clock'))).toMatch(/clock\.sleep/);
    expect(toolCallProblem(call('function_call', 'shell'))).toMatch(/shell/);
    expect(toolCallProblem(call('local_shell_call', ''))).toBeTypeOf('string');
    expect(toolCallProblem(call('custom_tool_call', 'apply_patch'))).toMatch(/apply_patch/);
    // A name every object answers to is not a measured tool.
    for (const name of ['constructor', 'toString', 'hasOwnProperty', '__proto__']) expect(toolCallProblem(call('function_call', name)), name).toMatch(/never measured/);
  });

  it('a call to the catalog tool send_message_to_user_async is a stop: its words would reach the user past Nakama\'s answer path', () => {
    const problem = toolCallProblem(call('function_call', 'send_message_to_user_async', 'functions'))!;
    expect(problem).toMatch(/send_message_to_user_async/);
    expect(problem).not.toContain('secret');
    expect(toolCallProblem(call('function_call', 'send_message_to_user_async'))).toBeTypeOf('string');
  });

  it('a row that is not a tool call says nothing', () => {
    expect(toolCallProblem({ type: 'message', role: 'assistant' })).toBeUndefined();
    expect(toolCallProblem({ type: 'custom_tool_call_output', call_id: 'c' })).toBeUndefined();
    expect(toolCallProblem({ type: 'additional_tools', tools: [] })).toBeUndefined();
  });
});

describe('a per-turn record end to end: the catalog tool declared passes, called it stops and keeps the role', () => {
  const REPLY = '<Reply>hello chat</Reply>';
  const asyncCall = { type: 'response_item', payload: { type: 'function_call', status: 'completed', name: 'send_message_to_user_async', namespace: 'functions', arguments: '{"message":"secret words"}', call_id: 'call_1' } };

  it('the measured additional_tools row with the tool declared passes', () => {
    expect(judgeTurnRecord(codexTurnRows('cwd', REPLY, { tools: [withAsync()] }), REPLY)).toEqual({});
  });

  it('the same record plus a function_call row to it is the stop, keeping the role, and never carries its words', () => {
    const judged = judgeTurnRecord(codexTurnRows('cwd', REPLY, { tools: [withAsync()], rows: [asyncCall] }), REPLY);
    expect(judged.keepsRole).toBe(true);
    expect(judged.stop?.reason).toMatch(/side message \(functions\.send_message_to_user_async\)/);
    expect(JSON.stringify(judged)).not.toContain('secret');
  });
});

describe('the words a refusal carries', () => {
  it('tell a refusal at start from a stopped turn, and both from any other failure', () => {
    expect(safetyRefusal(`${SAFETY_REFUSED_AT_START} the code runner answered.`)).toBe('start');
    expect(safetyRefusal(`${SAFETY_STOPPED_TURN} Codex tried to start a helper agent.`)).toBe('turn');
    expect(safetyRefusal('The Codex conversation CLI exited.')).toBeUndefined();
    expect(safetyRefusal(undefined)).toBeUndefined();
  });

  it('the refusal the dead code runner gives is the measured sentence', () => {
    expect(EXEC_REFUSAL).toBe('code-mode host is disabled');
  });
});
