/**
 * What a Claude CLI's own record says about its tools, judged row by row. The launch line asks for no tools
 * (`guard.ts`); this is what holds a CLI to it, because a flag is a request and the record is what happened.
 * Claude states the tool list of every request it sends (`api-request-shape`, `prompt_snapshot`), names each
 * request (`api-request`, its `id` and `shapeHash`), and writes every tool call, tool result and helper agent's
 * row. Measured on Claude Code 2.1.322: under the lock with `--safe-mode` the list is empty; without
 * it a terminal role declared 22 to 23 tools, 20 of them `claude-in-chrome` browser tools. On 2.1.333 the Brain's list
 * grew: what can be switched off is switched off at its spawn, one tool is admitted by name, and any other unknown
 * tool is a stop that names it and says Nakama needs an update (`toolList.ts`).
 *
 * Every Claude role is judged here: the conversation session, which it was written for
 * (`conversation/session.ts`), and the terminal roles that read chat (`personas/module.ts`). It holds the rule
 * and no I/O: whoever reads the record hands it every row, before anything else is done with that row.
 */
import { listedNames, NAKAMA_NEEDS_UPDATE, shownName } from '../conversation/refusal.js';
import type { TurnStop } from '../types.js';
import { brainCallProblem, brainTools, within, type BrainFolders } from './brainFiles.js';
import { admitted, END_CONVERSATION } from './toolList.js';

export type ClaudeRecordRow = Record<string, any>;

/** Why a Claude CLI must not be used any more: the stop every brain's record check shares (`../types.ts`). */
type SurfaceStop = TurnStop;

export const NO_LIST = 'Claude did not declare its tools in its record, so they could not be checked.';
export const NO_REQUEST = 'Claude wrote an answer whose request is not in its record, so its tool list could not be checked.';

/** The two kinds of block a terminal role's screen yields (personas/decoder). */
type AnswerKind = 'reply' | 'skip';
/** The persona's markers that open a reply and a skip: what tells an answer's kind in the record's own text. */
export interface AnswerMarkers { open: string; skip: string }
/** How much of a request's answer is kept to tell its kind by. A marker stands at the answer's start. */
const ANSWER_KEPT_CHARS = 4_000;
/** How many checked requests that no block has spent are kept. An answer with no markers never yields a block. */
const UNSPENT_KEPT = 32;

/** Which kind of block an answer's own text is: the marker that comes first decides, as it does in the decoder. */
function answerKind(text: string, markers: AnswerMarkers): AnswerKind | undefined {
  const open = markers.open ? text.indexOf(markers.open) : -1, skip = markers.skip ? text.indexOf(markers.skip) : -1;
  if (open < 0 && skip < 0) return undefined;
  return skip >= 0 && (open < 0 || skip < open) ? 'skip' : 'reply';
}

/** The content blocks an answer may hold. Anything else is a call. */
const ANSWER_BLOCKS = new Set(['text', 'thinking', 'redacted_thinking']);
const toolNames = (tools: readonly unknown[]): unknown[] => tools.map((tool) => (typeof tool === 'string' ? tool : (tool as { name?: unknown } | null)?.name));
/**
 * The stop for a declared list that is not the one this CLI may hold. It names ONLY what is wrong: the tools Nakama
 * does not know (and says Nakama needs an update), or the tools that are missing. Never the allowed ones, so the
 * unknown names are never cut off behind them.
 */
function listStop(tools: readonly unknown[], held: readonly string[], admits: boolean): SurfaceStop {
  const names = toolNames(tools).map(shownName);
  const seen = new Set<string>();
  const unknown = names.filter((n) => { const twice = seen.has(n); seen.add(n); return twice || !(held.includes(n) || (admits && admitted(n))); });
  if (unknown.length) {
    const named = [...new Set(unknown)];
    return { reason: `its tool list holds ${named.length > 1 ? 'tools' : 'a tool'} Nakama does not know (${listedNames(named)}). ${NAKAMA_NEEDS_UPDATE}`, what: 'a declared tool', tools: named };
  }
  const missing = held.filter((t) => !names.includes(t));
  return { reason: `its tool list is not the one Nakama measured (missing: ${listedNames(missing)}).`, what: 'a declared tool', tools: missing };
}

/**
 * An attachment row that carries a file. Measured on Claude Code 2.1.323 (the at-mention probe, 2026-11-13): an
 * `@path` to a text file writes `{ type: 'attachment', attachment: { type: 'file', filename, displayPath, content } }`,
 * and a picture rides the user row as an `image` block. The rows every session writes (`environment`, `model`,
 * `date`, `session_context`, `instructions`, the listing deltas and the rest) name no such thing and carry no path.
 * Told by the type's name or by a path field, so a kind this version does not write yet is still a stop.
 */
const ATTACHED_TYPE = /file|image|directory|pdf|resource/i;
const attachesFile = (attachment: unknown): boolean => {
  if (!attachment || typeof attachment !== 'object') return false;
  const a = attachment as Record<string, unknown>;
  return (typeof a.type === 'string' && ATTACHED_TYPE.test(a.type)) || 'filename' in a || 'displayPath' in a;
};
/** The blocks of a user row that are an attached file. A typed line is text. */
const ATTACHED_BLOCKS = new Set(['image', 'document']);
/** The stop never names the file: a path can hold what chat typed. */
const ATTACHED: SurfaceStop = { reason: 'Claude attached a file to a turn, which Nakama does not allow.', what: 'a file attachment row' };

/** The Brain's file mode: the tools it holds, judged call by call against its folders (`brainFiles.ts`). */
interface BrainFileMode { folders: BrainFolders; cwd: string }

export class ClaudeToolSurface {
  /** The tool_use ids of the file calls this surface let through: only their results may follow. */
  private readonly allowedCalls = new Set<string>();
  /** Absent: no tool at all (every role but the Brain with a notes root). */
  constructor(private readonly files?: BrainFileMode) {}

  /** The declared list is the one this CLI may hold: empty, or exactly the Brain's file tools (the five, or the
   *  three that only read when its notes are read only), each once, plus at most once each tool admitted by name
   *  (`toolList.ts`, ruling). Any other name is a stop that names it. */
  private listOk(tools: readonly unknown[]): boolean {
    if (!this.files) return tools.length === 0;
    const names = toolNames(tools);
    const held = brainTools(this.files.folders);
    if (new Set(names).size !== names.length || !held.every((t) => names.includes(t))) return false;
    return names.every((n) => typeof n === 'string' && (held.includes(n) || admitted(n)));
  }
  private listStop(tools: readonly unknown[]): SurfaceStop {
    return listStop(tools, this.files ? brainTools(this.files.folders) : [], !!this.files);
  }

  /** The Brain called the admitted EndConversation: its CLI ended its own conversation. Not a stop; the session
   *  closes this CLI and the next line starts a fresh one (`conversation/session.ts`). */
  private endCalled = false;
  get ended(): boolean { return this.endCalled; }

  /** A request's tool list was stated in the record, and it was the one this CLI may hold. */
  private stated = false;
  /** The request shapes the record stated with an empty tool list, by their hash. */
  private readonly emptyShapes = new Set<string>();
  /** The requests the record holds on such a shape, by their `id`, that no released answer has used yet, in the
   *  order they were read, each with the text of its own answer rows so far. */
  private readonly checkedRequests = new Map<string, { answer: string }>();

  get seen(): boolean { return this.stated; }

  /** A file the CLI attached that lies in the Brain's own folders (Claude tells of a file it read that changed since). */
  private ownFile(attachment: unknown): boolean {
    if (!this.files) return false;
    const a = attachment as Record<string, unknown>;
    const path = typeof a.filename === 'string' ? a.filename : undefined;
    return !!path && [this.files.folders.notes, ...this.files.folders.read].some((root) => within(root, path));
  }

  /** One row of the record. A stop means the CLI must not be used; undefined means this row is no reason to stop. */
  judge(row: ClaudeRecordRow): SurfaceStop | undefined {
    if (row.isSidechain === true) return { reason: 'Claude ran a helper agent, which Nakama does not allow.', what: 'a helper agent row' };
    // What each request declares. A list that is hidden or unreadable is not an empty one.
    if (row.type === 'api-request-shape') {
      const tools: unknown = row.shape?.tools;
      if (!Array.isArray(tools)) return { reason: 'Claude declared a tool list Nakama cannot read.', what: 'an unreadable tool list' };
      if (!this.listOk(tools)) return this.listStop(tools);
      if (typeof row.shapeHash === 'string') this.emptyShapes.add(row.shapeHash);
      this.stated = true;
      return undefined;
    }
    if (row.type === 'api-request') {
      if (Array.isArray(row.params?.tools) && row.params.tools.length && !this.listOk(row.params.tools)) return this.listStop(row.params.tools);
      if (typeof row.shapeHash !== 'string' || !this.emptyShapes.has(row.shapeHash)) return { reason: 'Claude sent a request whose tool list is not in its record.', what: 'a request on an unstated tool list' };
      // Kept whether a turn is open or not: Claude may write the request before the line's receipt.
      if (typeof row.id === 'string' && !this.checkedRequests.has(row.id)) {
        this.checkedRequests.set(row.id, { answer: '' });
        // Bounded: the oldest unspent request goes first.
        if (this.checkedRequests.size > UNSPENT_KEPT) this.checkedRequests.delete(this.checkedRequests.keys().next().value!);
      }
      return undefined;
    }
    if (row.type === 'attachment' && row.attachment?.type === 'prompt_snapshot' && Array.isArray(row.attachment.tools) && row.attachment.tools.length && !this.listOk(row.attachment.tools)) {
      return this.listStop(row.attachment.tools);
    }
    // A file the CLI attached to a turn (an `@path` in what it was typed). Nakama types none and the CLI's deny
    // list refuses the read; if both ever fail, the record shows it here and the CLI is closed.
    if (row.type === 'attachment' && attachesFile(row.attachment) && !this.ownFile(row.attachment)) return ATTACHED;
    const content: unknown = row.message?.content;
    if (!Array.isArray(content)) return undefined;
    if (row.type === 'user' && content.some((block) => ATTACHED_BLOCKS.has(String(block?.type)))) return ATTACHED;
    if (row.type === 'assistant') {
      for (const block of content) {
        if (!this.files || block?.type !== 'tool_use') continue;
        if (block.name === END_CONVERSATION && admitted(END_CONVERSATION)) {
          this.endCalled = true;
          if (typeof block.id === 'string') this.allowedCalls.add(block.id);
          continue;
        }
        const problem = brainCallProblem(String(block.name ?? ''), block.input, this.files.folders, this.files.cwd);
        if (problem) return { reason: problem, what: 'a file call outside its folders', call: shownName(block.name) };
        if (typeof block.id === 'string') this.allowedCalls.add(block.id);
      }
      const call = content.find((block) => !ANSWER_BLOCKS.has(String(block?.type)) && !(this.files && block?.type === 'tool_use'));
      if (call) {
        const name = shownName(call.name ?? call.type);
        return { reason: `Claude called a tool (${name}), which Nakama does not allow.`, what: 'a tool call', call: name };
      }
      // Whose answer this is: the row names its request. Kept so a block can be tied to the request it came from.
      const entry = typeof row.requestRef === 'string' ? this.checkedRequests.get(row.requestRef) : undefined;
      if (entry && entry.answer.length < ANSWER_KEPT_CHARS) {
        entry.answer = (entry.answer + content.filter((block) => block?.type === 'text').map((block) => String(block.text ?? '')).join('')).slice(0, ANSWER_KEPT_CHARS);
      }
    }
    if (row.type === 'user' && content.some((block) => block?.type === 'tool_result' && !(typeof block.tool_use_id === 'string' && this.allowedCalls.delete(block.tool_use_id)))) {
      return { reason: 'Claude recorded a tool result, though it has no tool.', what: 'a tool result row' };
    }
    return undefined;
  }

  /** Every one of these request ids (an answer row's `requestRef`) is a request the record holds on a checked,
   *  empty tool list. An id that is undefined (a row that names no request) vouches for nothing. */
  vouches(ids: ReadonlyArray<string | undefined>): boolean {
    return ids.every((id) => id !== undefined && this.checkedRequests.has(id));
  }

  /** A request vouches for one answer: a later one cannot ride on it. */
  consume(ids: ReadonlyArray<string | undefined>): void {
    for (const id of ids) if (id !== undefined) this.checkedRequests.delete(id);
  }

  /**
   * May a block read off a terminal's screen be released? It has no answer row of its own to name its request, so
   * it is tied to one by what the record holds: a tool list that was stated, and a checked request, not spent by
   * an earlier block, whose OWN answer rows are of the block's kind (the persona's reply marker, or its skip
   * marker, whichever comes first in the answer's text). That request and every one read before it are then
   * spent. So a skip painted again cannot take the next turn's request when that turn's answer is a reply, and
   * two skips on two turns are two. Otherwise the stop to act on; nothing is spent.
   */
  release(kind: AnswerKind, markers: AnswerMarkers): SurfaceStop | undefined {
    if (!this.stated) return { reason: NO_LIST, what: 'no tool list in the record' };
    const ids = [...this.checkedRequests.keys()];
    const at = ids.findIndex((id) => answerKind(this.checkedRequests.get(id)!.answer, markers) === kind);
    if (at < 0) return { reason: NO_REQUEST, what: 'an answer with no checked request' };
    for (const id of ids.slice(0, at + 1)) this.checkedRequests.delete(id);
    return undefined;
  }
}
