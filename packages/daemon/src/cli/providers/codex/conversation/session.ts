/**
 * One running Codex CLI for a persona's conversation role, from On to Off. The shape is the conversation prototype's Codex
 * adapter (`lib/codex-native.mjs`), reached through the parked prototype's TypeScript port
 * (`cli/codexConversation.ts`, hash-matched), and fitted to the contract a turn brain
 * already has in Nakama (`TurnSession`), so the persona module and the pool drive it as they drive any turn brain.
 * What owning a running CLI takes whatever the CLI is (the terminal, the start, a line going in, the stop) is the
 * shared session (`../../conversation/session.ts`), lifted out of this file unchanged in behaviour when Claude got
 * a session; what is here is Codex: its launch line, its composer, its record, its safety conditions.
 *
 * The record owns the turn. The exact receipt of the prompt opens it; the final message is the answer; the
 * `task_complete` or `turn_aborted` row carrying the turn's own `turn_id` ends it. An answer is delivered once,
 * to the turn that owns it, when that turn ends. The screen is read for the composer only: empty before a line
 * goes in, and holding the whole pasted line, still, before Enter. A line whose delivery is not certain is never sent
 * again: the session ends there.
 *
 * The safety conditions are read from the same record and are Nakama's own (safety.ts):
 *  - at every start, one canary turn asks for one `exec` call; the session becomes usable only when that call
 *    came back with the dead code runner's refusal, and the tool list the session declared is the measured one;
 *  - the list must be there: a session that declares nothing (what `incremental_tools` off does) is refused;
 *  - for as long as it runs, a helper agent call, a call to anything unmeasured, any `exec` call at all (the
 *    canary's is the only one there may be; refused or answered, a later one is a stop at the call itself), or
 *    a newly declared tool ends the session, and the turn's answer goes to nobody.
 * Safety owns every row the reader yields, before any turn logic and whether or not a turn is open: the rows after
 * a turn's end in the same read, and the rows written while the session is idle. So the record is read while the
 * session is up, not only during a turn (the prototype reads only during a turn; it has no safety rows to watch).
 * The canary's pass is remembered per Codex build (canaryCache.ts): a start whose key is in the cache skips the
 * canary turn. Nothing else is skipped. The tool list then has no canary turn to arrive in, so the first real
 * turn must have declared it before its receipt is taken; and any safety stop forgets the pass, so the next start
 * proves again. A start that cannot be sure of a hit runs the canary.
 * A session is used once: after it closes, for any reason, it never starts again. A stop reaches a start that is
 * still in flight: it waits for it, and whatever that start brought up is closed too.
 */
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import type { PtySpawnOptions } from '../../../pty/client.js';
import { logger } from '../../../../core/logger.js';
import { markerRules, PRIVACY_NOTE } from '../../turnPrompt.js';
import type { TurnSessionOptions } from '../../types.js';
import { conversationEnv, conversationPaste } from '../../conversation/paste.js';
import { noAnswerAtStart, retryWaitSeconds, safetyRefusal, serverBusyLine, serverRefusal, serverRefusalLine, type ServerWait } from '../../conversation/refusal.js';
import { HeldConversationSession, NO_TOOLS_NOTE, SCREEN_POLL_MS, STOPPED_WHILE_STARTING, type HeldSessionDeps, type HeldTurn } from '../../conversation/session.js';
import { CODEX_OPTIONS_UNREAD, codexLongOptions, composerHoldsPaste, composerIdle, configuredMcpNames, conversationBrain, conversationLaunchArgs, type ConversationBrain } from './launch.js';
import { ConversationRollout, type ConversationRecord } from './rollout.js';
import { SpokenStream } from './spokenStream.js';
import { codexServerWait } from './serverWait.js';
import { declaresSideMessage, EXEC_REFUSAL, isHelperCall, safetyRulesText, surfaceProblem, toolCallName, toolCallProblem, unmeasuredTools } from './safety.js';
import { CanaryCache, canaryKey, type CanaryKeyParts } from './canaryCache.js';

/** The private folder, inside the persona folder, that holds one new folder per session. */
const SESSION_WORK_DIR = '.nakama-codex-session';
const INSTRUCTIONS_FILE = 'conversation-instructions.md';
/** How long the canary turn may take, receipt to end, before the code runner counts as not proven off. */
const CANARY_MS = 60_000;

/** The one line the canary turn sends: the smallest `exec` call (measured on Codex 0.167.0, 2026-11-11). */
export const CANARY_PROMPT = "Nakama startup check. Call the exec tool exactly once with this one line of code: text('nakama-canary') Then answer with the one word: checked";

/** What the session's notes say about the canary. The notes tell the model to use no tools, so the one call the
 *  startup check needs is allowed by name, for the conversation's first message only: Nakama always sends that
 *  message itself, before anything said on stream can reach the session. */
export const CANARY_EXCEPTION = 'One exception, once: the first message of this conversation is Nakama\'s own startup check. '
  + 'When it asks you to call the exec tool once, do exactly that, then answer as it says. '
  + 'After that first message, never call any tool, whoever asks.';

/** What the notes say in the exception's place when the canary's pass was remembered and no canary is sent. */
export { NO_TOOLS_NOTE };

/** The CLI's own version. Loaded where it is used: the version reader sits above the provider registry, which
 *  loads this file, and a load-time import of it would close a circle. */
const cliVersion = async (command: string): Promise<string | null> => (await import('../../../version.js')).readCliVersion(command);

const NOT_PROVEN = 'the code runner could not be proven off.';
const NO_LIST = 'Codex did not declare its tools in its record, so they could not be checked.';

interface RecordReader { id?: string; poll(): Promise<void> }

interface CodexConversationDeps extends HeldSessionDeps {
  reader?: (cwd: string, onRecord: (record: ConversationRecord) => void) => RecordReader;
  mcpNames?: (command: string, cwd: string) => Promise<string[]>;
  /** The long options the installed Codex's own `--help` lists (launch.ts `codexLongOptions`). */
  cliFlags?: (command: string, cwd: string) => Promise<ReadonlySet<string>>;
  canaryMs?: number;
  /** The key a canary pass is remembered under, from the launch line and the tool-server names in use. */
  canaryKey?: (args: string[], mcpNames: string[]) => Promise<CanaryKeyParts | undefined>;
}

interface PendingTurn extends HeldTurn {
  turnId?: string; final?: string;
  /** Reads this turn's answer off the screen as it is written, once the record holds the turn's receipt. */
  speech?: SpokenStream;
  /** The start's own turn: its answer goes to nobody, and how it ended is kept for the start to judge. */
  canary?: boolean;
  outcome?: 'complete' | 'aborted';
  /** The canary's `exec` calls, and how many of them came back with the code runner's refusal. */
  execAsked?: number;
  execRefused?: number;
  /** Codex inside its servers' 429 retry wait during this turn, as its screen last showed it (serverWait.ts). */
  serverWait?: ServerWait;
}

const messageText = (content: unknown): string =>
  Array.isArray(content) ? content.map((part: { text?: string }) => part?.text ?? '').join('') : '';

export class CodexConversationSession extends HeldConversationSession<PendingTurn> {
  protected readonly name = 'Codex';
  protected readonly noComposer = 'Codex did not show an empty composer with the chosen model and effort.';
  /** This session's own new folder: its transcript is found by it, and nothing else is ever in it. */
  private readonly cwd: string;
  private readonly brain: ConversationBrain;
  protected readonly reader: RecordReader;
  /** The session declared its tool list in the record, and it was the measured one. */
  private surfaceSeen = false;
  /** The catalog side-message tool was declared. The screen is not spoken for the rest of this session. */
  private screenSpeechMuted = false;
  /** `exec` calls the record shows with no result yet, by call id; whoever's turn they were in, or none's. */
  private readonly openExec = new Set<string>();
  /** Where canary passes are remembered; absent when the session was given no folder for its records. */
  private readonly passes: CanaryCache | undefined;
  /** This start's key, when one could be made. */
  private passKey: CanaryKeyParts | undefined;
  /** This start's canary pass was remembered: no canary turn is sent. */
  private proven = false;
  /** The start skipped the canary on a remembered pass, so no turn has carried the tool list yet. */
  private listOwed = false;
  private tokens: number | undefined;

  /** The held thread's size: the input tokens of the last request Codex recorded (its `token_count`
   *  rows, `info.last_token_usage.input_tokens`). Undefined until the record has shown one. */
  get contextTokens(): number | undefined { return this.tokens; }

  constructor(options: TurnSessionOptions, private readonly deps: CodexConversationDeps = {}) {
    super(options, deps);
    this.cwd = join(options.cwd, SESSION_WORK_DIR, `conversation-${randomUUID()}`);
    this.brain = conversationBrain(options.args);
    const rows = deps.reader?.(this.cwd, (record) => this.record(record)) ?? new ConversationRollout(this.cwd, (record) => this.record(record));
    // Every read of the record during the canary also reads the screen for Codex's servers turning it away.
    // During a turn, it also reads the screen for Codex waiting out its servers' 429 (`serverWait`).
    this.reader = { get id() { return rows.id; }, poll: async () => { await rows.poll(); this.turnedAway(); this.waitingOnServers(); } };
    this.passes = options.stateDir ? new CanaryCache(options.stateDir) : undefined;
  }

  /** Is the canary's pass remembered for exactly this build? Anything but a sure yes is no, and the canary runs. */
  private async rememberedPass(args: string[], names: string[]): Promise<boolean> {
    if (!this.passes) return false;
    try {
      this.passKey = await (this.deps.canaryKey ?? ((launch, mcp) => canaryKey({ command: this.options.command, args: launch, sessionDir: this.cwd,
        mcpNames: mcp, version: () => cliVersion(this.options.command), rules: safetyRulesText() + CANARY_PROMPT })))(args, names);
    } catch { this.passKey = undefined; }
    return this.passKey ? this.passes.holds(this.passKey) : false;
  }

  /** The session's own new folder, the persona notes and the reply markers by file, and the measured launch line. */
  protected async prepare(): Promise<PtySpawnOptions> {
    await mkdir(this.cwd, { recursive: true });
    const notes = await readFile(resolve(this.options.cwd, this.options.instructionFile), 'utf8')
      .catch((error: NodeJS.ErrnoException) => { if (error.code === 'ENOENT') return ''; throw error; });
    const instructionsFile = join(this.cwd, INSTRUCTIONS_FILE);
    const names = await (this.deps.mcpNames ?? configuredMcpNames)(this.options.command, this.cwd);
    const options = await (this.deps.cliFlags ?? codexLongOptions)(this.options.command, this.cwd)
      .catch(() => { throw new Error(CODEX_OPTIONS_UNREAD); });
    const args = conversationLaunchArgs(this.brain, this.cwd, instructionsFile, names, options);
    // Decided before the CLI is launched, from the very launch line that is used.
    this.proven = await this.rememberedPass(args, names);
    // With no canary to send, the notes make no exception for a tool call.
    await writeFile(instructionsFile, `${notes}\n\n${markerRules(this.options.format)}\n\n${this.proven ? NO_TOOLS_NOTE : CANARY_EXCEPTION}\n\n${PRIVACY_NOTE}\n`, 'utf8');
    return { command: this.options.command, args, cwd: this.cwd, env: conversationEnv() };
  }

  protected composerIdle(screen: string): boolean { return composerIdle(screen, this.brain); }
  protected composerHoldsPaste(screen: string, text: string): boolean { return composerHoldsPaste(screen, text); }

  /** The canary, or its remembered pass. */
  protected override async prove(epoch: number): Promise<void> {
    if (this.proven) {
      // Guard B rides on the first real turn: its tool list must be in the record before its receipt is taken.
      this.listOwed = true;
      return;
    }
    const began = Date.now();
    await this.proveSafe(epoch);
    if (this.failed) throw this.failed;
    // Only a canary that passed, whole, is remembered, with when it began: a key rejected since then stays
    // rejected. A cache that cannot be written costs the next start its canary.
    if (this.passKey) await this.passes?.remember(this.passKey, began);
  }

  /**
   * The canary turn. The whole lock rests on the code runner staying off, so every start asks for one `exec` call
   * and reads what the record says came back. Refused: the session may be used. Answered, or not provable (no
   * call, no result, a turn that did not end): it may not. The same turn carries the session's tool list, so the
   * two guards are judged here too.
   */
  private async proveSafe(epoch: number): Promise<void> {
    const pending: PendingTurn = { text: CANARY_PROMPT, received: false, canary: true };
    this.pending = pending;
    try {
      await this.deliver(pending, conversationPaste(CANARY_PROMPT), epoch);
      const deadline = Date.now() + (this.deps.canaryMs ?? CANARY_MS);
      while (this.pending === pending && !pending.error && epoch === this.epoch && Date.now() < deadline) {
        if (this.terminal.exited) throw this.exitedAtStart();
        await this.reader.poll();
        await delay(SCREEN_POLL_MS);
      }
      if (epoch !== this.epoch) throw Error(STOPPED_WHILE_STARTING);
      if (pending.error) throw pending.error;
      // A row after the canary's own end, in the same read, is judged like any other.
      if (this.failed) throw this.failed;
      // Nothing came back at all, and no reason was on screen: said as that, not as the safety line, which stays
      // for a canary that answered (wrong, partly, or not to the end).
      if (!pending.outcome && !pending.execAsked && pending.final === undefined) throw Error(noAnswerAtStart(this.name, (this.deps.canaryMs ?? CANARY_MS) / 1000));
      if (pending.outcome !== 'complete') throw this.refusal(NOT_PROVEN);
      // Guard B: the list must be there. Hidden from the record, guard A would have nothing to read.
      if (!this.surfaceSeen) throw this.refusal(NO_LIST);
      if (!pending.execAsked || pending.execRefused !== pending.execAsked) throw this.refusal(NOT_PROVEN);
    } finally { if (this.pending === pending) this.pending = undefined; }
  }

  /**
   * Codex's servers turning the canary away (a 429) or Codex retrying them: the start ends at once in plain words,
   * instead of running out the canary's minute. Codex retries on its own for minutes; Nakama
   * closes it and does not try again by itself. Read during the start only, while the screen holds nothing but
   * Nakama's own canary line: once the session is in use the screen also holds what chat said and what the model
   * wrote, and those words must never be able to end the conversation.
   */
  private turnedAway(): void {
    const pending = this.pending;
    if (this.ready || this.failed || !pending?.canary || pending.error) return;
    const screen = this.terminal.text();
    const kind = serverRefusal(screen);
    if (!kind) return;
    logger.warn({ kind }, 'Codex conversation start ended: its servers turned the request away');
    this.fail(Error(serverRefusalLine(this.name, kind, retryWaitSeconds(screen))));
  }

  /**
   * Codex inside its servers' 429 retry wait during an open turn, as its own screen shows it (serverWait.ts), for
   * whoever waits on the turn to outlast (cliPool): it ends nothing here. Read only once the record holds the turn's
   * receipt, never during the canary (`turnedAway` has that), and only from the rows Codex paints directly above its
   * composer. A give-up row counts only after a try was seen in this turn: a row left from an earlier turn is not it.
   * Live, a real 0.172.0 429 paints no such row (serverWait.ts, THE LIVE LIMIT): this stays undefined and the turn
   * ends at its reply wait with the plain no-answer-yet line.
   */
  get serverWait(): ServerWait | undefined { return this.pending?.serverWait; }

  private waitingOnServers(): void {
    const pending = this.pending;
    if (!this.ready || this.failed || !pending?.received || pending.canary || pending.error) return;
    const seen = codexServerWait(this.terminal.text());
    if (!seen) return;
    if (seen === 'gave-up') {
      if (pending.serverWait && !pending.serverWait.gaveUp) {
        pending.serverWait = { ...pending.serverWait, gaveUp: true };
        logger.warn({ attempt: pending.serverWait.attempt }, 'Codex gave up retrying its servers (429 Too Many Requests)');
      }
      return;
    }
    if (pending.serverWait?.attempt === seen.attempt && !pending.serverWait.gaveUp) return;
    pending.serverWait = { ...seen, since: Date.now(), line: serverBusyLine(this.name) };
    logger.warn({ attempt: seen.attempt, of: seen.of }, 'Codex is waiting out its servers (429 Too Many Requests); the turn waits with it');
  }

  /** The turn a submitted line opens. */
  protected openTurn(text: string): PendingTurn {
    const pending: PendingTurn = { text, received: false };
    // The reader owns this turn by its prompt: the last prompt row on the screen must be this text, whole.
    const onPhrase = this.options.onPhrase;
    // A declared side-message tool can paint words before its call row is read. Those words are not spoken.
    if (onPhrase && this.terminal.lines && !this.screenSpeechMuted) pending.speech = new SpokenStream({ format: this.options.format, prompt: text, onPhrase });
    return pending;
  }

  /** The safety conditions, on every row the reader yields: before any turn logic, with an open turn or none.
   *  True when the session must not be used. */
  private unsafe(record: ConversationRecord): boolean {
    if (this.failed) return true;
    const p = record.payload, pending = this.pending;
    if (record.type !== 'response_item') return false;
    // Guard A: whatever the session declares, now or later, holds no dangerous tool and keeps the startup check's own.
    if (p.type === 'additional_tools') {
      const problem = surfaceProblem(p.tools);
      if (problem) { logger.warn({ reason: problem }, 'Codex conversation refused at start: its declared tools'); this.fail(this.refusal(problem)); return true; }
      const unmeasured = unmeasuredTools(p.tools);
      if (unmeasured.length) logger.info({ tools: unmeasured }, 'Codex declared tools Nakama never measured: let in, and a call to any of them stops the conversation');
      // Declared, not called. Mute before the receipt, so a screen read of this turn never starts.
      if (declaresSideMessage(p.tools) && !this.screenSpeechMuted) {
        this.screenSpeechMuted = true;
        pending?.speech?.disable('side-message-declared');
        logger.info('Codex declared a side-message tool: the screen is not spoken, and a call to it still stops the conversation');
      }
      this.surfaceSeen = true;
      return false;
    }
    const problem = toolCallProblem(p);
    if (problem) {
      // Logged by turn and by the call's name; never its arguments, which can carry what chat said.
      logger.warn({ turnId: pending?.turnId, call: toolCallName(p) },
        isHelperCall(p) ? 'Codex conversation stopped: a helper agent call' : 'Codex conversation stopped: a call to an unmeasured tool');
      this.fail(this.refusal(problem));
      return true;
    }
    if (p.type === 'custom_tool_call' && p.name === 'exec') {
      // The canary's own call is the one `exec` call there may ever be: its code is Nakama's constant, so its
      // result is a proof. Any other, before the canary line was received, after the canary, in a turn or idle,
      // ends the session at the call itself. Its output is never asked: code can print the refusal's words, so a
      // live code runner told to print them would write exactly the row a dead one writes.
      if (!pending?.canary || !pending.received) {
        logger.warn({ turnId: pending?.turnId, call: 'exec' }, 'Codex conversation stopped: an exec call outside the startup check');
        this.fail(this.refusal('Codex tried to run code (exec) outside the startup check, which Nakama does not allow.'));
        return true;
      }
      pending.execAsked = (pending.execAsked ?? 0) + 1;
      if (typeof p.call_id === 'string') this.openExec.add(p.call_id);
    }
    if (p.type === 'custom_tool_call_output' && this.openExec.delete(p.call_id)) {
      if (p.output !== EXEC_REFUSAL) {
        logger.warn({ turnId: pending?.turnId, call: 'exec' }, 'Codex conversation stopped: the code runner answered');
        this.fail(this.refusal('the code runner answered a call instead of refusing it.'));
        return true;
      }
      if (pending?.canary) pending.execRefused = (pending.execRefused ?? 0) + 1;
    }
    return false;
  }

  private record(record: ConversationRecord): void {
    if (this.ended) return; // a closed session reads nothing more
    if (this.unsafe(record)) return;
    const pending = this.pending, p = record.payload;
    if (record.type === 'event_msg' && p.type === 'token_count') {
      const input = p.info?.last_token_usage?.input_tokens;
      if (typeof input === 'number' && input > 0) this.tokens = input;
      return;
    }
    if (!pending || pending.error) return;
    if (record.type === 'event_msg' && p.type === 'task_started') {
      if (pending.turnId && pending.turnId !== p.turn_id) return this.fail(Error('The Codex conversation turn changed identity.'));
      pending.turnId = p.turn_id;
    }
    // Startup context is also recorded as a user message; only the UserMessage item of this turn is the receipt.
    if (record.type === 'event_msg' && p.type === 'item_completed' && p.item?.type === 'UserMessage' &&
      p.turn_id === pending.turnId && (!this.reader.id || !p.thread_id || p.thread_id === this.reader.id)) {
      if (messageText(p.item.content) !== pending.text) return this.fail(Error('The message Codex recorded did not match the one sent.'));
      // A start that skipped the canary has seen no tool list yet: this first turn must have declared it by now.
      // Nothing of the turn is spoken or delivered before this is judged.
      if (this.listOwed && !this.surfaceSeen) return this.fail(this.refusal(NO_LIST));
      this.listOwed = false;
      pending.received = true;
    }
    if (!pending.received) return;
    if (record.type === 'response_item' && p.type === 'message' && p.role === 'assistant' &&
      (p.phase === 'final_answer' || p.channel === 'final' || !p.phase && !p.channel)) {
      pending.final = messageText(p.content);
    }
    if (record.type === 'event_msg' && p.turn_id === pending.turnId && (p.type === 'task_complete' || p.type === 'turn_aborted')) {
      if (pending.canary) { pending.outcome = p.type === 'task_complete' ? 'complete' : 'aborted'; this.pending = undefined; return; }
      if (p.type === 'turn_aborted') { this.pending = undefined; return; } // ended without an answer; the session goes on
      if (pending.abandoned) { this.pending = undefined; return; } // ended, but nobody waits on its answer any more
      const text = pending.final ?? p.last_agent_message;
      if (typeof text !== 'string' || !text) return this.fail(Error('Codex completed the turn without an answer.'));
      this.pending = undefined;
      // The record reconciles what was said: only the unsaid rest is spoken, and nothing more when the record
      // does not start with it. The record's message is the turn's answer either way.
      pending.speech?.finish(text);
      this.options.onReply(text);
    }
  }

  /** A session stopped for safety is the proof that the remembered pass no longer holds. The key is refused and
   *  out of the file before anything else happens, so the next start, however soon, proves again. */
  protected override onFail(failure: Error): void {
    if (this.passKey && safetyRefusal(failure.message)) this.passes?.reject(this.passKey);
  }

  /** Esc is Codex's own "interrupt" key for a running turn; the record then shows the turn's `turn_aborted`. */
  protected override interruptTurn(): boolean {
    this.terminal.write('\x1b');
    return true;
  }

  /** The canary turn is the start's own: the start reads how it failed, and drops it. */
  protected override keptOnFail(pending: PendingTurn): boolean { return !!pending.canary; }

  /** Remove this session's folder. */
  protected cleanup(): Promise<void> {
    return rm(this.cwd, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}
