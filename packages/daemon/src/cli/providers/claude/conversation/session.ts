/**
 * One running Claude CLI for a persona's conversation role, from On to Off. Owning the running CLI is the shared
 * session (`../../conversation/session.ts`), the code the Codex session runs on; what is here is Claude, and its
 * shape is the conversation prototype's Claude adapter (`lib/claude-native.mjs`, `lib/claude-rollout.mjs`).
 *
 * The record owns the turn. The exact receipt of the line (a `user` row holding exactly what was sent) opens it;
 * every later row is tied to it by the record's parent links; the answer is the text of the `assistant` rows in
 * that chain; only the `turn_duration` row in that chain ends it. An `end_turn` ends nothing: Claude writes a
 * thinking block as its own row, already carrying it, before the text row. A row that does not chain to the open
 * turn is not that turn's, whatever it says. An answer is delivered once, to the turn that owns it, when it ends.
 *
 * Where it differs from the Codex session, each forced by the CLI:
 *  - the record is found by a session id Nakama chooses, in the persona's own folder, not by a new folder: Claude
 *    asks the user to trust each new folder, and Nakama never answers that question;
 *  - the rules go once as the session's system-prompt file (the persona notes, the reply markers, the no-tools line);
 *  - there is no canary turn. Codex advertises a dead code tool, so each start proves it dead with one call.
 *    Claude, under this launch line, advertises nothing (measured on 2.1.322, 2026-11-12), and
 *    it states the tool list of every request in its record. So the conditions are read there: the list must be
 *    there and must be empty, and a request on a list the record never stated, a tool call, a tool result, a
 *    helper agent's row, or a list that changes ends the session, and the turn's answer goes to nobody.
 *    And the check is per turn, not per session: each answer row names the request that produced it
 *    (`requestRef`, the `id` of an `api-request` row; true of every answer row in the live records read). A
 *    turn's answer is released only when every one of its answer rows names a request the record holds, on a
 *    tool list that was read and was empty; a request vouches for one turn. An answer with no such request
 *    ends the session unanswered: an empty list seen earlier says nothing about a request nobody recorded.
 *    The request row may be written before its line's receipt (measured), so requests are kept as they are
 *    read, with a turn open or none, and matched by id, never by order.
 *  - nothing is read off the screen for speech (a turn has no phrase reader, and `onPhrase` is never called).
 *    The Codex session speaks while Codex writes because Codex paints its answer as it writes it. Claude Code
 *    2.1.322 does not: while it writes, the screen shows a spinner and a token count, and the whole answer is
 *    written to the terminal in one frame together with its "done" row, 39 to 51 ms AFTER the record holds the
 *    answer's row (measured on five answers, from "Yes." to about 418 characters, with and without
 *    `--safe-mode`, 2026-11-12). The record is the earliest place a Claude answer can be read, so it is spoken once,
 *    whole, from the record. A reader of that screen would speak nothing sooner and could only speak a repaint.
 * Safety owns every row the reader yields, before any turn logic and whether or not a turn is open.
 */
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { logger } from '../../../../core/logger.js';
import type { PtySpawnOptions } from '../../../pty/client.js';
import { matchesNativeInput } from '../../../pty/inputReceipt.js';
import { markerRules, PRIVACY_NOTE } from '../../turnPrompt.js';
import type { StartQuestion, TurnSessionOptions } from '../../types.js';
import { conversationEnv } from '../../conversation/paste.js';
import { HeldConversationSession, NO_TOOLS_NOTE, SCREEN_POLL_MS, STOPPED_WHILE_STARTING, type HeldSessionDeps, type HeldTurn, type RecordReader } from '../../conversation/session.js';
import { ensureCliGuard } from '../guard.js';
import { ClaudeToolSurface, NO_LIST, NO_REQUEST } from '../toolSurface.js';
import { brainSpawnEnv, END_CONVERSATION } from '../toolList.js';
import { brainFileArgs, brainFileSettings, brainFilesNote, foldersProblem } from '../brainFiles.js';
import { claudeBlockingScreen, claudeBrain, claudeComposerHoldsPaste, claudeComposerIdle, claudeConfirmsBrain, claudeConversationArgs, claudePaste, type ClaudeBlockKind, type ClaudeBrain } from './launch.js';
import { ClaudeConversationRecord, claudeRecordRoot, type ClaudeRow } from './record.js';

/** The private folder, inside the persona folder, that holds one new folder per session: its notes file. */
export const CLAUDE_SESSION_WORK_DIR = '.nakama-claude-session';
const NOTES_FILE = 'conversation-instructions.md';
/** The Brain's own settings file (its file tools' allow and deny rules), beside the notes file. */
const FILES_SETTINGS = 'brain-files.json';
/** How long the empty composer must hold still before the first line may go in (the prototype's figure: a line pasted
 *  into a composer that was still settling was lost without a record). */
const READY_SETTLE_MS = 1_000;
/** How long the composer has to settle after it first showed. */
const READY_WAIT_MS = 10_000;
/** The screens no answer in the CLI clears: these fail the start; every other blocking screen is a question it waits on. */
const FAILS_AT_ONCE: ReadonlySet<ClaudeBlockKind> = new Set(['usage', 'login']);


interface ClaudeConversationDeps extends HeldSessionDeps {
  reader?: (cwd: string, id: string, onRow: (row: ClaudeRow) => void) => RecordReader;
  /** How long the empty composer must hold still at start. */
  readyMs?: number;
}

interface ClaudeTurn extends HeldTurn {
  /** The ids of the rows that belong to this turn: its receipt and everything chained to it. */
  chain?: Set<string>;
  /** The text of each answer row, in the order the record wrote them. */
  replies: string[];
  /** The request each answer row of this turn names (`requestRef`); undefined for a row that names none. */
  requests: Array<string | undefined>;
}

/** What a `user` row says, when it is something typed: a string, or text parts only. */
function typedText(row: ClaudeRow): string | undefined {
  const content: unknown = row.message?.content;
  if (typeof content === 'string') return content;
  return Array.isArray(content) && content.length > 0 && content.every((part) => part?.type === 'text' && typeof part.text === 'string')
    ? content.map((part) => part.text as string).join('') : undefined;
}

export class ClaudeConversationSession extends HeldConversationSession<ClaudeTurn> {
  protected readonly name = 'Claude';
  protected readonly noComposer = 'Claude did not show an empty composer with the chosen effort.';
  /** This session's identity in Claude's own records: new for every session, so Off then On is a new conversation. */
  private readonly id = randomUUID();
  /** The persona's own folder: the one the user already trusted for Claude. */
  private readonly cwd: string;
  /** This session's own new folder inside it, for the notes file. */
  private readonly folder: string;
  private readonly brain: ClaudeBrain;
  protected readonly reader: RecordReader;
  /** What this session's record says about its tools: the check every Claude role is held to (`../toolSurface.ts`).
   *  With folders it admits the five file tools, each call judged against them. */
  private readonly surface: ClaudeToolSurface;
  /** The folders this session may use, when they are usable; otherwise none, and no file tools. */
  private readonly folders: TurnSessionOptions['folders'];
  /** The lines sent so far: the turn the Brain ended the conversation on is named by it. */
  private turnCount = 0;

  constructor(options: TurnSessionOptions, private readonly deps: ClaudeConversationDeps = {}) {
    super(options, deps);
    this.cwd = resolve(options.cwd);
    this.folder = join(this.cwd, CLAUDE_SESSION_WORK_DIR, `conversation-${this.id}`);
    this.brain = claudeBrain(options.args);
    const unusable = options.folders && foldersProblem(options.folders, this.cwd);
    if (unusable) logger.warn({ why: unusable }, 'Claude conversation: its folders are not usable; it starts with no file tools');
    this.folders = options.folders && !unusable ? options.folders : undefined;
    this.surface = new ClaudeToolSurface(this.folders ? { folders: this.folders, cwd: this.cwd } : undefined);
    this.reader = deps.reader?.(this.cwd, this.id, (row) => this.record(row))
      ?? new ClaudeConversationRecord(this.cwd, this.id, (row) => this.record(row), claudeRecordRoot(conversationEnv()));
  }

  /** Nakama's managed deny file in the persona folder, the session's notes file, and the measured launch line. */
  protected async prepare(): Promise<PtySpawnOptions> {
    // The second layer under the launch line, as on Claude's terminal route. A settings file the user wrote is
    // never replaced, and a session never starts beside one: it could grant what the line takes away.
    const lock = await ensureCliGuard(this.cwd, true);
    if (!lock.locked) throw Error(`The Claude conversation was not started: ${lock.reason ?? 'the tool lockdown could not be applied'}.`);
    const notes = await readFile(resolve(this.cwd, this.options.instructionFile), 'utf8')
      .catch((error: NodeJS.ErrnoException) => { if (error.code === 'ENOENT') return ''; throw error; });
    await mkdir(this.folder, { recursive: true });
    const notesFile = join(this.folder, NOTES_FILE);
    const locked = claudeConversationArgs(this.options.args, this.id, notesFile);
    let args = locked;
    if (this.folders) {
      const settingsFile = join(this.folder, FILES_SETTINGS);
      await writeFile(settingsFile, JSON.stringify(brainFileSettings(this.folders, this.cwd), null, 2) + '\n', 'utf8');
      const opened = brainFileArgs(locked, settingsFile, this.folders);
      // A line that no longer has the measured shape is not started: the record check would hold it to no tools.
      if (!opened) throw Error('The Claude conversation was not started: its launch line could not be opened to its notes folder.');
      args = opened;
    }
    const toolsNote = this.folders ? brainFilesNote(this.folders) : NO_TOOLS_NOTE;
    await writeFile(notesFile, `${notes}\n\n${markerRules(this.options.format)}\n\n${toolsNote}\n\n${PRIVACY_NOTE}\n`, 'utf8');
    // The Brain's two narrow switch-offs, set here and nowhere else; the broad ones are never set (`../toolList.ts`).
    return { command: this.options.command, args, cwd: this.cwd, env: brainSpawnEnv(conversationEnv()) };
  }

  /** Read with the same frame as written (dim cells blank) when the terminal can give it, so a greyed prompt suggestion
   *  is not held text (`claudeComposerIdle`). Both reads come from one paint callback, so they are one frame. */
  protected composerIdle(screen: string): boolean { return claudeComposerIdle(screen, this.terminal.writtenText?.()); }
  protected composerHoldsPaste(screen: string, text: string): boolean { return claudeComposerHoldsPaste(screen, text); }
  protected override paste(text: string): string { return claudePaste(text); }

  /** A screen no answer in the CLI clears (a usage limit, a sign-in): the start fails at once, in plain words. */
  protected override startupBlock(screen: string): string | undefined {
    const blocked = claudeBlockingScreen(screen);
    if (!blocked || !FAILS_AT_ONCE.has(blocked.kind)) return undefined;
    return `${blocked.message} Nakama does not answer it; the conversation was not started.`;
  }

  /** A question only the user may answer (the design, 2026-12-01): the start waits on it and Nakama never answers
   *  it. The trust question names the persona folder, the one it is about; its kind is the one the persona page
   *  already knows (`workspace_trust`). */
  protected override startupQuestion(screen: string): StartQuestion | undefined {
    const blocked = claudeBlockingScreen(screen);
    if (!blocked || FAILS_AT_ONCE.has(blocked.kind)) return undefined;
    return blocked.kind === 'trust' ? { kind: 'workspace_trust', words: `Claude is asking whether to trust the persona folder: ${this.cwd}.` }
      : { kind: blocked.kind, words: blocked.message };
  }

  /** Nothing is asked of the model at start. The composer must hold still, empty, and the fresh banner must name
   *  the effort the persona chose. */
  protected override async prove(epoch: number): Promise<void> {
    const settle = this.deps.readyMs ?? READY_SETTLE_MS;
    const deadline = Date.now() + settle + READY_WAIT_MS;
    let since = Date.now();
    while (epoch === this.epoch) {
      if (this.terminal.exited) throw this.exitedAtStart();
      if (!this.composerIdle(this.terminal.text())) {
        since = Date.now();
        if (Date.now() >= deadline) throw this.notShown(this.terminal.text());
      } else if (Date.now() - since >= settle) break;
      await delay(SCREEN_POLL_MS);
    }
    if (epoch !== this.epoch) throw Error(STOPPED_WHILE_STARTING);
    const banner = this.terminal.lines?.() ?? this.terminal.text().split('\n');
    if (!claudeConfirmsBrain(banner, this.brain)) throw Error(this.noComposer);
  }

  protected openTurn(text: string): ClaudeTurn { this.turnCount++; return { text, received: false, replies: [], requests: [] }; }

  /** A safety stop: logged by what it was and by a tool's name, never by an argument, which can carry what chat said. */
  private safetyStop(reason: string, what: string, call?: string, tools?: readonly string[]): true {
    logger.warn({ ...(call ? { call } : {}), ...(tools?.length ? { tools } : {}) }, `Claude conversation stopped: ${what}${tools?.length ? ` (${tools.join(', ')})` : ''}`);
    this.fail(this.refusal(reason));
    return true;
  }

  /** The safety conditions, on every row the reader yields: before any turn logic, with an open turn or none.
   *  True when the session must not be used. */
  private unsafe(row: ClaudeRow): boolean {
    if (this.failed) return true;
    const stop = this.surface.judge(row);
    if (stop) return this.safetyStop(stop.reason, stop.what, stop.call, stop.tools);
    if (this.surface.ended) { this.endedByBrain(); return true; }
    return false;
  }

  /**
   * The Brain called EndConversation (admitted by name): its CLI ended its own conversation. Not a
   * safety stop and not a failure. The turn it ended on is logged, this CLI is closed before its own exit could read
   * as a failure, nothing of the turn is delivered, and whoever runs the session is told (`onEnded`): it says so in
   * plain words and starts a fresh conversation. With nobody to tell, the session ends in plain words.
   */
  private endedByBrain(): void {
    const turn = this.turnCount;
    logger.info({ turn, call: END_CONVERSATION }, 'Claude conversation ended by the Brain (EndConversation)');
    const told = this.options.onEnded;
    if (!told) { this.fail(Error(`The Brain ended the conversation on turn ${turn}; the next thing you say starts a new one.`)); return; }
    this.pending = undefined;
    this.stop();
    told({ turn });
  }

  private record(row: ClaudeRow): void {
    if (this.ended) return; // a closed session reads nothing more
    if (this.unsafe(row)) return;
    const pending = this.pending;
    if (!pending || pending.error) return;
    // Only this session's own rows, in its own folder, take part in a turn.
    if (row.sessionId !== this.id || (typeof row.cwd === 'string' && resolve(row.cwd).toLowerCase() !== this.cwd.toLowerCase())) return;
    if (!pending.received) {
      // The receipt: the next thing typed that the record holds must be exactly the line sent.
      if (row.type !== 'user' || row.isMeta || typeof row.uuid !== 'string') return;
      const typed = typedText(row);
      if (typed === undefined) return;
      if (!matchesNativeInput(typed, pending.text)) return this.fail(Error('The message Claude recorded did not match the one sent.'));
      pending.received = true;
      pending.chain = new Set([row.uuid]);
      return;
    }
    // From here a row is this turn's only if it chains to the receipt.
    if (typeof row.uuid !== 'string' || !pending.chain!.has(row.parentUuid)) return;
    pending.chain!.add(row.uuid);
    if (row.type === 'system' && row.subtype === 'turn_duration') return this.finish(pending);
    if (row.type !== 'assistant') return;
    // What the CLI writes in place of an answer when its service fails or a limit is reached is never spoken.
    if (row.isApiErrorMessage) return this.fail(Error('Claude reported an error instead of an answer; the conversation was ended.'));
    // Which request produced this row: judged when the turn ends, so a row and its request may arrive in either order.
    pending.requests.push(typeof row.requestRef === 'string' ? row.requestRef : undefined);
    const content: unknown = row.message?.content;
    const text = Array.isArray(content) ? content.filter((block) => block?.type === 'text').map((block) => String(block.text ?? '')).join('') : '';
    if (text) pending.replies.push(text);
  }

  /** The turn's own end arrived. Nothing of a turn is delivered unless every row of its answer names a request the
   *  record holds, on a tool list that was stated and was empty. */
  private finish(pending: ClaudeTurn): void {
    if (!this.surface.seen) return this.fail(this.refusal(NO_LIST));
    if (!this.surface.vouches(pending.requests)) {
      this.safetyStop(NO_REQUEST, 'an answer with no checked request');
      return;
    }
    // A request vouches for one turn: a later answer cannot ride on it.
    this.surface.consume(pending.requests);
    const text = pending.replies.join('\n');
    if (!text) return this.fail(Error('Claude completed the turn without an answer.'));
    this.pending = undefined;
    this.options.onReply(text);
  }

  /** Remove this session's folder. The persona folder and Nakama's deny file in it stay. */
  protected cleanup(): Promise<void> {
    return rm(this.folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}
