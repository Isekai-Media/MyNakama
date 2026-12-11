/**
 * What a per-turn Codex role's own record says about its turn (chat, data, analyst). The conversation session
 * reads its record while it runs (`conversation/rollout.ts`, `conversation/session.ts`); a per-turn role is one
 * process per turn, so its record is read once, whole, when that process has closed and before the answer is
 * released. The rules are the conversation session's (`conversation/safety.ts`), on the per-turn list.
 *
 * Why the record and not the JSON events: measured on Codex 0.167.0, a turn
 * that called `exec`, `clock.sleep` and `collaboration.list_agents` reported none of the three in its events, and
 * its record held all three. So the line no longer passes `--ephemeral` (`guard.ts`), and each turn writes one
 * file under the user's `~/.codex/sessions` (65 to 96 KB measured).
 *
 * A record is evidence only when it is complete for its own turn (the review's finding 1). Read from eight real
 * records: one `task_started` row, and a `task_complete` row with the same `turn_id` that carries the answer's
 * text (`last_agent_message`). So a record vouches for an answer only when:
 *  - every row can be classified: a known row kind with an object payload, and every `response_item` one of the
 *    kinds measured (the tool list, a message, reasoning). Anything else there is a call, or unknown, and both stop;
 *  - it holds exactly one turn, started and completed under one id, and the completion carries this very answer;
 *  - its tool list is within the measured one (an allow-list: a tool the judge does not know is refused);
 *  - it holds no call.
 * A call in a record that passes everything else drops that one turn and keeps the role (`keepsRole`). Anything
 * else means the check itself failed, and the role stops. A failed turn's record is still read for a call.
 *
 * The one record just judged is then deleted (ruling 1), and only when all three hold:
 *  - it is the process's own thread: the id the process printed is the file's name suffix and its first row's id;
 *  - it is inside the sessions folder of the Codex home the launch used (`codexSessionsRoot`, from the launch's own
 *    environment), and its first row reports the turn's own working folder as where it ran;
 *  - it was created after that process was started.
 * The folder is never listed for deletion, and no pattern is ever deleted: one exact path, or nothing. A record
 * that was found and not deleted is reported (`recordLeft`) and counted, with no text.
 */
import { lstat, open, readdir, realpath, unlink } from 'node:fs/promises';
import { homedir } from 'node:os';
import { isAbsolute, join, relative, resolve } from 'node:path';
import type { TurnRecordCheck, TurnStop, TurnVerdict } from '../types.js';
import type { ConversationRecord } from './conversation/rollout.js';
import { isHelperCall, surfaceProblem, toolCallName, turnCallProblem, TURN_SURFACE } from './conversation/safety.js';

/** A thread as Codex names it: the last part of its record's file name. Nothing else is ever put in a path. */
const THREAD_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
/** One turn's record is its instructions, its tool list and a few rows: 65 to 96 KB measured. Past this it is not one. */
const RECORD_LIMIT_BYTES = 8 * 1024 * 1024;
const DAY_MS = 86_400_000;
const normalized = (path: string): string => (process.platform === 'win32' ? resolve(path).toLowerCase() : resolve(path));
const two = (n: number): string => String(n).padStart(2, '0');

/** The row kinds a per-turn record holds (eight real records), and the `response_item` kinds that are no call. */
const ROW_KINDS: readonly string[] = ['session_meta', 'event_msg', 'response_item', 'world_state', 'turn_context', 'token_usage_record'];
const TEXT_ITEMS: readonly string[] = ['additional_tools', 'message', 'reasoning'];

const NO_TURN_LIST = 'Codex did not declare its tools in its record, so they could not be checked.';
const NO_TURN_RECORD = 'Codex wrote no record of this turn that Nakama can trust, so its tools could not be checked.';
const UNREADABLE_TURN_RECORD = "Codex's record of this turn could not be read, so its tools could not be checked.";
const INCOMPLETE_TURN_RECORD = "Codex's record does not hold the end of this turn, so its tools could not be checked.";
const noRecord = (): TurnStop => ({ reason: NO_TURN_RECORD, what: 'no record of the turn' });
const unreadable = (): TurnStop => ({ reason: UNREADABLE_TURN_RECORD, what: 'a record that cannot be read' });
const unclassified = (): TurnStop => ({ reason: "Codex's record of this turn holds a row Nakama cannot classify, so its tools could not be checked.", what: 'a row that cannot be classified' });

const plain = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const callStop = (payload: Record<string, unknown>, problem: string): TurnStop =>
  ({ reason: problem, what: isHelperCall(payload) ? 'a helper agent call' : 'a tool call', call: toolCallName(payload) });

/** What a record says about its turn: nothing (it vouches), or a stop, and whether that stop keeps the role. */
interface TurnRecordJudgement { stop?: TurnStop; keepsRole?: boolean }

/**
 * The rule, with no I/O: every row is judged, in order. `reply` is the answer the turn's process delivered.
 * A stop holds a tool's name at most. Anything that means the record cannot be trusted comes before a call:
 * only a call in a record that passes everything else keeps the role.
 */
export function judgeTurnRecord(rows: readonly ConversationRecord[], reply: string): TurnRecordJudgement {
  let listed = false, started: unknown, starts = 0, completed = false, answer: unknown;
  let call: TurnStop | undefined;
  const openCalls = new Set<unknown>();
  for (const row of rows) {
    if (!row || !ROW_KINDS.includes(row.type) || !plain(row.payload)) return { stop: unclassified() };
    const payload = row.payload;
    if (row.type === 'event_msg') {
      if (payload.type === 'task_started') { starts++; started = payload.turn_id; }
      if (payload.type === 'task_complete' && typeof payload.turn_id === 'string' && payload.turn_id === started) { completed = true; answer = payload.last_agent_message; }
      continue;
    }
    if (row.type !== 'response_item') continue;
    if (typeof payload.type !== 'string' || !payload.type) return { stop: unclassified() };
    if (payload.type === 'additional_tools') {
      const problem = surfaceProblem(payload.tools, TURN_SURFACE);
      if (problem) return { stop: { reason: problem, what: 'a declared tool' } };
      listed = true;
      continue;
    }
    const problem = turnCallProblem(payload);
    if (problem) { call ??= callStop(payload, problem); openCalls.add(payload.call_id); continue; }
    // A call's result belongs to a call this record holds; any other kind is one the judge never measured.
    if (payload.type.endsWith('_call_output') && openCalls.has(payload.call_id)) continue;
    if (!TEXT_ITEMS.includes(payload.type)) return { stop: unclassified() };
  }
  if (starts > 1) return { stop: { reason: 'Codex recorded more than one turn in one process, which Nakama does not allow.', what: 'a record of more than one turn' } };
  if (starts !== 1 || !completed) return { stop: { reason: INCOMPLETE_TURN_RECORD, what: 'a record with no completion of its turn' } };
  if (answer !== reply) return { stop: { reason: "Codex's record of this turn ends on another answer than the one it gave, so its tools could not be checked.", what: 'a record of another answer' } };
  if (!listed) return { stop: { reason: NO_TURN_LIST, what: 'no tool list in the record' } };
  return call ? { stop: call, keepsRole: true } : {};
}

/** The first call in whatever rows a failed turn left, complete or not; undefined when there is none. Rows that
 *  cannot be read as a call are passed over: a failed turn is told as its failure. */
export function callInTurnRecord(rows: readonly ConversationRecord[]): TurnStop | undefined {
  for (const row of rows) {
    if (row?.type !== 'response_item' || !plain(row.payload)) continue;
    const problem = turnCallProblem(row.payload);
    if (problem) return callStop(row.payload, problem);
  }
  return undefined;
}

/** Whether the rows declare a tool list, and every list they declare is within the measured one. */
function surfaceWithinMeasured(rows: readonly ConversationRecord[]): boolean {
  const lists = rows.filter((row) => row?.type === 'response_item' && plain(row.payload) && row.payload.type === 'additional_tools');
  return lists.length > 0 && lists.every((row) => !surfaceProblem(row.payload.tools, TURN_SURFACE));
}

/** The day folders a turn's record can be in: Codex names them by date, and a turn can cross midnight. */
function dayFolders(root: string, began: number): string[] {
  const folders = new Set<string>();
  for (const delta of [0, -DAY_MS, DAY_MS]) {
    const at = new Date(began + delta);
    folders.add(join(root, String(at.getFullYear()), two(at.getMonth() + 1), two(at.getDate())));
    folders.add(join(root, String(at.getUTCFullYear()), two(at.getUTCMonth() + 1), two(at.getUTCDate())));
  }
  return [...folders];
}

/**
 * The sessions folder of the Codex that a launch runs, read from the environment that launch was given, as Codex
 * itself resolves it: under `CODEX_HOME` when the launch carries one, else under `.codex` in the launch's home
 * folder. Codex prints a thread id and never a path, so this is "the sessions folder that process reported".
 * Never a fixed path.
 */
export function codexSessionsRoot(env: NodeJS.ProcessEnv): string {
  const given = env.CODEX_HOME?.trim();
  const home = (process.platform === 'win32' ? env.USERPROFILE : env.HOME)?.trim() || homedir();
  return join(given || join(home, '.codex'), 'sessions');
}

/** What one read of a thread's record found. */
interface FoundRecord {
  /** A file by the thread's name was found (one, or more than one). */
  found: boolean;
  /** The record is this turn's own: one file, the three checks hold. Only then is `file` deleted. */
  file?: string;
  /** Its rows, when every line of it could be read. */
  rows?: ConversationRecord[];
  /** Its first row could not be read, so whose record it is cannot be told. */
  unreadable?: boolean;
}

/**
 * Finds the record Codex wrote for one thread and decides whether it is this turn's own: exactly one file whose
 * name ends on the thread's id, a regular file inside the sessions folder, created after the turn's process was
 * started, whose first row names that thread and the turn's own working folder. Read-only.
 */
async function findTurnRecord(threadId: string, turn: { cwd: string; began: number }, root: string): Promise<FoundRecord> {
  if (!THREAD_ID.test(threadId)) return { found: false };
  const suffix = `-${threadId.toLowerCase()}.jsonl`;
  const files: string[] = [];
  for (const dir of dayFolders(root, turn.began)) {
    const names = await readdir(dir).catch((error: NodeJS.ErrnoException) => { if (error.code === 'ENOENT') return [] as string[]; throw error; });
    for (const name of names) if (name.startsWith('rollout-') && name.toLowerCase().endsWith(suffix)) files.push(join(dir, name));
  }
  if (!files.length) return { found: false };
  if (files.length > 1) return { found: true };
  const file = files[0]!;
  const info = await lstat(file);
  const inside = relative(await realpath(root), await realpath(file));
  if (!info.isFile() || !inside || inside.startsWith('..') || isAbsolute(inside)) return { found: true };
  // Created after the process was started. A file system that cannot say when a file was made says nothing.
  if (!(info.birthtimeMs > 0) || info.birthtimeMs < turn.began) return { found: true };
  if (info.size > RECORD_LIMIT_BYTES) return { found: true };
  const fd = await open(file, 'r');
  let text: string;
  try { text = (await fd.readFile()).toString('utf8'); } finally { await fd.close(); }
  const lines = text.split('\n').filter((line) => line.trim());
  let first: ConversationRecord | undefined;
  try { first = JSON.parse(lines[0] ?? '') as ConversationRecord; } catch { return { found: true, unreadable: true }; }
  const own = first?.type === 'session_meta' && plain(first.payload) && first.payload.id === threadId
    && typeof first.payload.cwd === 'string' && normalized(first.payload.cwd) === normalized(turn.cwd);
  if (!own) return { found: true };
  const rows: ConversationRecord[] = [];
  for (const line of lines) {
    let row: ConversationRecord;
    try { row = JSON.parse(line) as ConversationRecord; } catch { return { found: true, file }; }
    if (!row || typeof row.type !== 'string') return { found: true, file };
    rows.push(row);
  }
  // One record is one thread: a second identity row that names another is not this turn's record.
  if (rows.some((row) => row.type === 'session_meta' && (!plain(row.payload) || row.payload.id !== threadId))) return { found: true };
  return { found: true, file, rows };
}

/** One turn's check: it learns the thread from the turn's own first event, reads that thread's record once, and
 *  deletes it once it is judged. */
export class CodexTurnRecord implements TurnRecordCheck {
  private thread: string | undefined;
  private threads = 0;

  /** `turn.env` is the environment the turn's process is launched with; `root` is given by tests only. */
  constructor(private readonly turn: { cwd: string; began: number; env?: NodeJS.ProcessEnv }, private readonly root: string = codexSessionsRoot(turn.env ?? process.env)) {}

  note(event: Record<string, unknown>): void {
    if (event.type !== 'thread.started') return;
    this.threads++;
    if (typeof event.thread_id === 'string') this.thread = event.thread_id;
  }

  /** Reads the turn's record, has it judged, then deletes it when it is this turn's own. */
  private async judged(judge: (rows: ConversationRecord[] | undefined) => TurnVerdict): Promise<TurnVerdict> {
    if (!this.thread) return judge(undefined);
    let found: FoundRecord;
    try { found = await findTurnRecord(this.thread, this.turn, this.root); }
    catch { return { ...judge(undefined), stop: unreadable(), recordLeft: true }; }
    if (!found.found) return judge(undefined);
    // Judged first, then deleted: one exact path, the one that passed the three checks.
    const verdict = found.file ? (found.rows ? judge(found.rows) : { ...judge(undefined), stop: unreadable() }) : judge(undefined);
    if (!found.file) return { ...verdict, ...(found.unreadable ? { stop: unreadable() } : {}), recordLeft: true };
    try { await unlink(found.file); return verdict; } catch { return { ...verdict, recordLeft: true }; }
  }

  async verdict(reply: string): Promise<TurnVerdict> {
    if (this.threads > 1) return { stop: { reason: 'Codex started a second thread in one turn, which Nakama does not allow.', what: 'a second thread in one turn' } };
    return this.judged((rows) => (rows ? judgeTurnRecord(rows, reply) : { stop: noRecord() }));
  }

  async failed(): Promise<TurnVerdict> {
    const verdict = await this.judged((rows) => (rows ? { stop: callInTurnRecord(rows), surfaceOk: surfaceWithinMeasured(rows) } : {}));
    // A failed turn is told as its failure: only a call is handed back.
    const stop = verdict.stop && verdict.stop.call ? verdict.stop : undefined;
    return { ...(stop ? { stop } : {}), ...(verdict.surfaceOk ? { surfaceOk: true } : {}), ...(verdict.recordLeft ? { recordLeft: true } : {}) };
  }
}
