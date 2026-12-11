/**
 * The record of a per-turn Codex turn, for tests whose process is a fake.
 *
 * A per-turn Codex role releases its answer only on what the turn's own record says, and it fails closed: no
 * record, no answer (cli/providers/codex/turnRecord). A test that plays Codex's JSON events from a fake process
 * has no CLI to write that record, so it writes this one and plays the line this returns first.
 *
 * It is a double of the record, not a way round the check. The file is a real one where Codex writes its own
 * (`<home>/.codex/sessions/<y>/<m>/<d>/rollout-…-<thread>.jsonl`), found, judged and deleted by the real reader
 * and the real rules. The rows are the ones a real Codex 0.167.0 turn writes (read from eight real records,
 * 2026-11-12): the thread and its folder, the turn's start, its tool list, its answer, and the turn's completion
 * carrying the same turn id and the answer's text. The test points the home folder at a scratch one
 * (`vi.stubEnv('USERPROFILE', home)` and `'HOME'`), so nothing is ever written in the user's own.
 */
import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { functions } from '../cli/providers/codex/conversation/__fixtures__/surface.js';

const two = (n: number): string => String(n).padStart(2, '0');

export interface CodexTurnDouble {
  threadId?: string;
  /** The declared tool list. Absent: the measured four. */
  tools?: unknown[];
  /** Rows written between the tool list and the answer: a call, say. */
  rows?: unknown[];
  /** False: the record stops before the turn's completion row, as a record cut short does. */
  complete?: boolean;
}

/** Where today's records go under a home folder. */
export const codexSessionsDay = (home: string, at = new Date()): string =>
  join(home, '.codex', 'sessions', String(at.getFullYear()), two(at.getMonth() + 1), two(at.getDate()));

/** The rows of one turn that ran in `cwd` and answered `reply`. */
export function codexTurnRows(cwd: string, reply: string, { threadId = randomUUID(), tools = [functions()], rows = [], complete = true }: CodexTurnDouble = {}): Array<{ type: string; payload: Record<string, unknown> }> {
  const turnId = randomUUID();
  return [
    { type: 'session_meta', payload: { id: threadId, session_id: threadId, cwd, originator: 'codex_exec' } },
    { type: 'event_msg', payload: { type: 'task_started', turn_id: turnId, root_turn_id: turnId } },
    { type: 'response_item', payload: { type: 'additional_tools', role: 'developer', tools } },
    { type: 'turn_context', payload: { model: 'made-up', approval_policy: 'never' } },
    ...(rows as Array<{ type: string; payload: Record<string, unknown> }>),
    { type: 'response_item', payload: { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: reply }] } },
    ...(complete ? [{ type: 'event_msg', payload: { type: 'task_complete', turn_id: turnId, root_turn_id: turnId, last_agent_message: reply } }] : []),
  ];
}

/** Writes a turn's record under `home` and returns its path and the first line such a turn prints: the event
 *  that names its thread. */
export function writeCodexTurn(home: string, cwd: string, reply: string, options: CodexTurnDouble = {}): { file: string; threadId: string; line: string } {
  const threadId = options.threadId ?? randomUUID();
  const dir = codexSessionsDay(home);
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `rollout-double-${threadId}.jsonl`);
  writeFileSync(file, codexTurnRows(cwd, reply, { ...options, threadId }).map((row) => JSON.stringify(row)).join('\n') + '\n', 'utf8');
  return { file, threadId, line: JSON.stringify({ type: 'thread.started', thread_id: threadId }) };
}

/** The record of one healthy turn that ran in `cwd` (the turn's own working folder) and answered `reply`.
 *  Returns the first line such a turn prints. */
export function healthyCodexTurn(home: string, cwd: string, reply: string): string {
  return writeCodexTurn(home, cwd, reply).line;
}
