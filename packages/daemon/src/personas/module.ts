import type { CliSession } from '../cli/canaryTypes.js';
import { mkdir } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { ClaudeInputReceipt, type InputReceipt, type TurnRecord } from '../cli/pty/inputReceipt.js';
import { logger } from '../core/logger.js';
import { spawnPtyProcess, type PtyHandle } from '../cli/pty/client.js';
import { resolveSpawn } from '../cli/resolve.js';
import { brainRole, hardenCliArgs, prepareLaunch, providerFor, roleTransport, type TurnSession } from '../cli/providers/registry.js';
import type { RoleTransport } from '../cli/providers/roleTransport.js';
import { rolePreface } from '../cli/providers/rolePreface.js';
import { writeRoleNotes } from '../cli/providers/roleNotes.js';
import type { BrainFolders, ConversationSession, TerminalView, TurnSessionOptions, TurnStop, TurnSubmitOptions } from '../cli/providers/types.js';
import type { RollableSession } from '../cli/providers/conversation/session.js';
import { toolGuardLedger, type ToolGuardLedger } from '../diagnostics/toolGuard.js';
import { ClaudeToolSurface, type AnswerMarkers, type ClaudeRecordRow } from '../cli/providers/claude/toolSurface.js';
import { CONVERSATION_ENDED_LINE, SAFETY_STOPPED_TURN, type ServerWait } from '../cli/providers/conversation/refusal.js';
import { buildPersonaEnv } from '../cli/personaEnv.js';
import type { EventBus } from '../core/eventBus.js';
import type { PersonaRuntimeState } from '../core/events.js';
import type { PersonaConfig } from './types.js';
import { PersonaLifecycle, type LifecycleEntry } from './lifecycle.js';
import { ReplyDecoder, type DecoderBlock, type DecoderBlockKind } from './decoder.js';
import { CLI_RUNNING_DETAIL, cliReadiness, freshInputSettled, paintsInput, paintsRunning, READINESS_POLL_MS, type CliReadiness } from '../cli/pty/readiness.js';
import { SUBMIT_CONFIRM_WAIT_MS, type InputObservation } from '../cli/pty/inject.js';
import { describeBrain } from '../cli/companion.js';
import { ReplyShapeWatch, type ReplyShapeKind } from '../security/replyShape.js';
import type { PersonaBrainRuntime } from '../cli/conversationAgent.js';
import { ownCliChoice, questionDetail, type StartQuestion } from '@nakama/contracts/cli';
import { drawAnswer, drawHeader, drawInput, drawNotice, drawTurnEvent } from './turnView.js';

/** The reason a reply held for a private shape carries (no user name on stream, B). */
const PRIVATE_SHAPE = 'private_shape';

const MAX_BUFFER_BYTES = 64 * 1024; // last 64KB of output kept for new xterm clients
/** One whole bracketed paste as the injector writes it (`cli/pty/inject.ts` `bracketedPaste`); group 1 is its text. */
const BRACKETED_PASTE = /^\x1b\[200~([\s\S]*)\x1b\[201~$/;
/** How long a reply waits for the record to hold its request before the CLI is refused. Claude writes the request
 *  row when it sends the request, long before the answer is painted; this covers a row still on its way to disk.
 *  The record is polled, never sampled once. */
const RECORD_VOUCH_WAIT_MS = 2_000;
const RECORD_VOUCH_POLL_MS = 100;
/** How long a block identical to the last one released waits for something new of its kind in the record before
 *  it counts as the screen painting that block again. Short: a real answer's row is in the record before its paint. */
const REPAINT_WAIT_MS = 300;

/** What a locked Claude terminal role's guard reads the CLI's record through. */
interface ClaudeRecordSource {
  /** Read what the record holds now, handing every new row to the judge. True only when that read completed on a
   *  record that can be trusted. `next` is the kind of the block waiting to be released. A source that needs no
   *  I/O may answer at once; the CLI's own record answers after its file was read. */
  read(next: DecoderBlockKind): boolean | Promise<boolean>;
}
/** Makes that source for one start: `judge` takes every row; `markers` are the persona's own. */
export type ClaudeRecordFactory = (judge: (row: ClaudeRecordRow) => void, markers: AnswerMarkers) => ClaudeRecordSource;
/** Bound on waiting for a killed CLI's exit event (stop-then-delete, restart). */
const STOP_EXIT_WAIT_MS = 3000;

/** The launch flags that resume or pick a Claude session, or switch its record off. */
const CLAUDE_SESSION_FLAGS = ['--resume', '-r', '--continue', '-c', '--session-id', '--fork-session',
  '--no-session-persistence', '--resume-session-at', '--from-pr', '--teleport'];

/**
 * The session id Nakama gives a managed Claude at launch; undefined for any other CLI. Only Nakama may select
 * the native transcript identity of a managed spawn: a resume or disabled persistence would make exact receipt
 * unverifiable, so persona args that carry one of those flags refuse the start. Args after `--` are not flags.
 */
function managedSessionId(provider: ReturnType<typeof providerFor>, args: readonly string[]): string | undefined {
  if (provider?.adapter.id !== 'claude') return undefined;
  for (const arg of args) {
    if (arg === '--') break;
    if (CLAUDE_SESSION_FLAGS.includes(arg.split('=')[0]!)) {
      throw new Error('persona_input_session_conflict: managed Claude sessions require a fresh persistent session');
    }
  }
  return randomUUID();
}

interface PersonaModuleDeps {
  /** Composition owns OS process-tree termination; the PTY still closes its own console handles. */
  stopProcessTree?: (pid: number) => void;
  persona: PersonaConfig;
  /** The role this CLI serves (the pool's role name). Absent: the persona's own chat CLI. With the brain, it
   *  decides the transport (cli/providers/roleTransport). */
  role?: string;
  /** Resolved cwd. Manager passes `<dataDir>/personas/<id>/` when persona.cli.cwd is null. */
  cwd: string;
  bus: EventBus;
  /** Root of `<dataDir>/sessions/`. */
  sessionsDir: string;
  /** Chat-safety: when true, the brain provider locks the CLI's tools down before spawn
   *  (a turn brain is always locked). Read fresh each spawn so the Settings toggle takes effect on
   *  the next (re)start. Absent = lockdown enabled. */
  safeMode?: () => boolean;
  captureCliSession?: (command: string) => Promise<CliSession>;
  validateBrain?: (persona: PersonaConfig) => Promise<void>;
  /** Test seam: how long a reply waits for its request to reach the record (RECORD_VOUCH_WAIT_MS). */
  recordWaitMs?: number;
  /** Test seam, and the only one: where a locked Claude terminal role's guard reads the record from. Absent (the
   *  app, always): the CLI's own record file. A test whose terminal is a fake, with no CLI to write a record,
   *  hands in a record double (testSupport/claudeRecordDouble). The guard itself is the same either way. */
  claudeRecord?: ClaudeRecordFactory;
  /** Where the tool guard's counts go beside this module's own. Absent (the app, always): the daemon's one ledger. */
  toolGuardLedger?: ToolGuardLedger;
  /** The conversation role's own folders, read at each start; handed to a held session only. */
  brainFolders?: () => BrainFolders | undefined;
  /** Each reply this CLI delivers, decoded (markers gone, the private shape withheld): the session transcript's
   *  feed (personas/sessionTranscript). Absent: nobody keeps it. */
  transcriptReply?: (text: string) => void;
}

export class PersonaModule {
  private startGeneration = 0;
  private launchedBrain?: PersonaBrainRuntime;
  get runtimeBrain(): PersonaBrainRuntime | undefined { return this.launchedBrain; }
  private _cliSession: CliSession | undefined;
  /** The brain's receipt of what it was sent; where the brain also records its turns, their end is read from it. */
  private inputReceipt: (InputReceipt & Partial<TurnRecord>) | undefined;
  get cliSession(): CliSession | undefined { return this._cliSession; }

  private handle: PtyHandle | null = null;
  /** A turn brain's session (Codex, Grok) or a held conversation session (Codex, Claude, Grok): structured, one owned turn
   *  at a time; null on a terminal role. `held` when
   *  it is one running CLI that remembers the conversation, not one process per turn. */
  private turns: { session: TurnSession; name: string; held: boolean; view?: TerminalView; unview?: () => void } | null = null;
  /** This CLI is one running session that remembers its conversation (a brain's conversation role). */
  get holdsSession(): boolean { return !!this.turns?.held && this._state === 'running'; }
  /** The held session's 429 retry wait, live from the session, for the pool to outlast;
   *  undefined when this CLI holds no session. */
  serverWait(): ServerWait | undefined { return this.turns?.held ? (this.turns.session as ConversationSession).serverWait : undefined; }
  /** The held session's thread size, for the pool's rollover; undefined when it holds none or cannot say. */
  get contextTokens(): number | undefined { return this.turns?.held ? (this.turns.session as Partial<RollableSession>).contextTokens : undefined; }
  /** End the held session's open turn nobody waits on any more; false when it could not be ended. */
  async abandonTurn(): Promise<boolean> {
    if (!this.turns?.held) return true;
    const session = this.turns.session as Partial<RollableSession>;
    return session.abandonTurn ? session.abandonTurn() : false;
  }
  /** The question this CLI's held session asks the user at start, from the session's own state; undefined at any
   *  other time (the gate is the daemon's). */
  get question(): StartQuestion | undefined {
    return this._state === 'spawning' && this.turns?.held ? (this.turns.session as ConversationSession).question : undefined;
  }
  /** One of the three question keys, pressed by the user on the CLI page: reaches the session only while it is still
   *  starting and its question is up. False, and nothing written, otherwise. */
  answerQuestion(data: string): boolean {
    if (!this.question) return false;
    return (this.turns!.session as ConversationSession).pressQuestionKey?.(data) ?? false;
  }
  /** This CLI's route is a held conversation session, whether one is up, still starting or not started yet:
   *  what Off must reach. Read from the brain and the role alone, so it is true before any start. */
  get conversationSession(): boolean {
    return roleTransport(providerFor(this.deps.persona.cli.command), brainRole(this.deps.role)).kind === 'session';
  }
  get submitPrompt(): ((text: string, options?: TurnSubmitOptions) => Promise<void>) | undefined {
    let turns = this.turns;
    let generation = this.startGeneration;
    // A conversation the Brain ended is starting fresh: the line waits for it and goes to the new session.
    const renewal = this.renewing;
    return turns || renewal ? async (text, options) => {
      if (renewal) {
        await renewal;
        turns = this.turns; generation = this.startGeneration;
        if (!turns) throw Error('The conversation did not start again after the Brain ended it.');
      }
      await this.deps.validateBrain?.(this.deps.persona);
      if (generation !== this.startGeneration || this._state !== 'running') throw Error('The brain changed before input could be submitted.');
      // A new turn starts clean: a turn that ended with no block (an error, a stop) never holds the next one.
      this.replyShape.reset();
      await turns!.session.submit(text, options);
      this.appendTurnTranscript('Input', text, drawInput(text));
    } : undefined;
  }
  /** A turn's line: `label: text` to the file record, and `drawn` (personas/turnView: inert, shape-checked) to the
   *  window. */
  private appendTurnTranscript(label: string, text: string, drawn: string): void {
    const chunk = `\n${label}: ${text}\n`;
    this.bytesReceived += chunk.length;
    this.lifecycle.appendTranscript(chunk);
    this.drawTurnWindow(drawn);
  }
  /** What a per-turn seat's Open CLI shows. A session with a real terminal is shown as that terminal; Nakama never
   *  draws over it, so its lines are its file record only. */
  private drawTurnWindow(drawn: string): void {
    if (this.turns?.view) return;
    this.appendBuffer(drawn);
    for (const listener of this.dataListeners) listener(drawn);
  }
  /** Stop looking at a session's terminal. */
  private unwatch(turns: PersonaModule['turns']): void {
    turns?.unview?.();
    if (turns) { turns.unview = undefined; turns.view = undefined; }
  }
  private _state: PersonaRuntimeState = 'stopped';
  private _detail: string | undefined;
  private dataListeners = new Set<(chunk: string) => void>();
  /** Who hears a phrase this CLI's session releases while it is still writing its answer. */
  private speechListeners = new Set<(phrase: string) => void>();
  /** Listen for the phrases of an answer as they are written (a session that reads them hands them over; any
   *  other CLI never calls). Returns the way to stop listening. */
  onSpeech(listener: (phrase: string) => void): () => void {
    this.speechListeners.add(listener);
    return () => this.speechListeners.delete(listener);
  }
  private blockListeners = new Set<(b: DecoderBlock) => void>();
  /** Rolling tail of PTY output for late-attaching xterm clients. */
  private buffer = '';
  /** Count of bytes received from PTY this session. Surfaced via the lifecycle route. */
  private bytesReceived = 0;
  /** True until we've recorded the first-output lifecycle event. */
  private firstOutputLogged = false;
  /** Set by stop(); the next onExit treats any non-zero code as a clean stop. */
  private userStopRequested = false;
  /** Resolved on the next process exit — see stopAndWait(). */
  private exitWaiters = new Set<() => void>();
  private readonly lifecycle: PersonaLifecycle;
  private decoder: ReplyDecoder | null = null;
  /** The open turn's shape watch (no user name on stream, B): every phrase and every reply passes it on the way out. */
  private readonly replyShape = new ReplyShapeWatch();
  /** A block was held since the last Enter written: it may be the new line's own answer, so that line's confirmed
   *  submit keeps the hold (fails closed) instead of ending it. */
  private heldSinceEnter = false;
  private inputCheckpoint: number | null = null;
  /** The last line written to the CLI: the prompts its record held then, when its last key went in, where in the
   *  output it began, and what was pasted. */
  private input: { prompts: number; at: number; offset: number; text: string } | null = null;
  /** The screen's last word was "a turn is running": the reason to ask the record. */
  private screenRunning = false;
  private readinessPoll: ReturnType<typeof setInterval> | null = null;
  /** A locked Claude terminal role's record check (cli/providers/claude/toolSurface): what its own record says
   *  about its tools. Absent on any other CLI or route, and when the lock is switched off in Settings. */
  private surface: ClaudeToolSurface | undefined;
  /** Why that check closed this CLI. Kept so the process's exit is told as the refusal it was, not as a stop. */
  private refusal: string | undefined;
  /** This start's record was read at least once, by this guard or by anyone else (the receipt check): from then
   *  on a record that cannot be read is a refusal at once. */
  private recordRead = false;
  /** Where that guard reads the record from: the CLI's own file, or a test's double. Set with `surface`. */
  private claudeRecord: ClaudeRecordSource | undefined;
  /** The last block released: a block identical to it with nothing new behind it is a repaint. */
  private lastReleased: { kind: DecoderBlockKind; text: string } | undefined;
  /** How often the guard closed this module's CLI or sent a turn's answer to nobody, and how many repainted blocks
   *  it dropped (no text of any). */
  private guardCounts = { refused: 0, repaintsDropped: 0, recordsLeft: 0 };
  get toolGuard(): { refused: number; repaintsDropped: number; recordsLeft: number } { return { ...this.guardCounts }; }
  /** Counts one guard event here and in the diagnostics ledger (diagnostics/toolGuard), which a seat can read on
   *  disk or from the diagnostics route. A reason's short form and a tool's name at most. */
  private countGuard(cli: string, kind: 'refused' | 'repaint_dropped' | 'record_left', stop?: TurnStop): void {
    if (kind === 'refused') this.guardCounts.refused++; else if (kind === 'repaint_dropped') this.guardCounts.repaintsDropped++; else this.guardCounts.recordsLeft++;
    (this.deps.toolGuardLedger ?? toolGuardLedger).note({ cli, role: brainRole(this.deps.role), personaId: this.id, kind,
      ...(stop ? { what: stop.what, ...(stop.call ? { call: stop.call } : {}) } : {}) });
  }
  /** Replies waiting on the record, released in the order they were decoded. */
  private releasing: Promise<void> = Promise.resolve();
  /** How many blocks are in that queue: a block is settled in the step it was decoded in only when none is. */
  private releasesWaiting = 0;

  constructor(private deps: PersonaModuleDeps) {
    this.lifecycle = new PersonaLifecycle({
      personaId: deps.persona.id,
      sessionsDir: deps.sessionsDir,
      bus: deps.bus,
    });
  }

  get id(): string {
    return this.deps.persona.id;
  }

  get state(): PersonaRuntimeState {
    return this._state;
  }

  get detail(): string | undefined {
    return this._detail;
  }

  /** Process state and permission to inject are distinct; derive from the latest output. */
  get readiness(): CliReadiness {
    if (this.turns) return this.turns.session.busy
      ? { state: 'starting', reason: 'not_ready', detail: `${this.turns.name} is answering` }
      : { state: 'ready' };
    const output = this.handle && !this.userStopRequested ? this.buffer : '';
    let readiness = cliReadiness(output, this.handle?.pty?.cols);
    this.screenRunning = readiness.state === 'starting' && readiness.detail === CLI_RUNNING_DETAIL;
    // The screen is repainted cell by cell and can keep a running footer for good; the CLI's record is asked.
    // Its "ended" retires a footer painted before the last line went in, never one painted since.
    if (this.screenRunning && this.inputReceipt?.turn?.ended && !this.runningSinceUnrecordedInput) {
      readiness = cliReadiness(output, this.handle?.pty?.cols, { turnEnded: true });
    }
    return readiness.state === 'blocked' && readiness.reason === 'workspace_trust'
      ? { ...readiness, detail: readiness.detail + '\nExact folder to trust: ' + this.deps.cwd }
      : readiness;
  }

  /** A Reply marker is not a turn boundary; require a new empty box after submission. */
  get chatInputPending(): boolean {
    if (this.turns) return this.turns.session.busy;
    if (this.inputCheckpoint === null) return false;
    const retainedStart = this.bytesReceived - this.buffer.length;
    const fresh = this.buffer.slice(Math.max(0, this.inputCheckpoint - retainedStart));
    if (!freshInputSettled(fresh, this.handle?.pty?.cols) && !this.turnSettledOnRecord) return true;
    this.inputCheckpoint = null;
    return false;
  }

  /**
   * The record decides only about a turn it has seen. While the last line written to the CLI is not in the record,
   * the record's "ended" belongs to the turn before it; this is that line, or undefined once the record has it.
   */
  private get unrecordedInput(): PersonaModule['input'] | undefined {
    const turn = this.inputReceipt?.turn;
    return this.input && turn && turn.prompts <= this.input.prompts ? this.input : undefined;
  }

  /** What the CLI has painted since a line went in; undefined once that has left the kept tail, which proves nothing. */
  private paintedSince(input: NonNullable<PersonaModule['input']>): string | undefined {
    const retainedStart = this.bytesReceived - this.buffer.length;
    return input.offset < retainedStart ? undefined : this.buffer.slice(input.offset - retainedStart);
  }

  /** A running footer painted after a line the record has not seen may be that line's own turn: the screen's word
   *  stands, however long the record takes. A footer older than the line is the turn before, which the record ended. */
  private get runningSinceUnrecordedInput(): boolean {
    const input = this.unrecordedInput;
    if (!input) return false;
    const painted = this.paintedSince(input);
    return painted === undefined || paintsRunning(painted, this.handle?.pty?.cols);
  }

  /** The CLI's record says its last turn has ended, and no line written since is still unaccounted for. */
  private get turnSettledOnRecord(): boolean {
    if (!this.inputReceipt?.turn?.ended) return false;
    const input = this.unrecordedInput;
    return !input || this.inputDropped(input);
  }

  /**
   * Dropped whole, on the screen's evidence and never on age alone: since the line went in, the CLI has painted no
   * running footer, no paste placeholder and no echo of it, and its submit can no longer be confirmed. The same
   * traces the injector's own dropped-paste signal reads.
   */
  private inputDropped(input: NonNullable<PersonaModule['input']>): boolean {
    if (Date.now() - input.at < SUBMIT_CONFIRM_WAIT_MS) return false;
    const painted = this.paintedSince(input);
    return painted !== undefined && !paintsInput(painted, input.text, this.handle?.pty?.cols);
  }

  markChatInput(endOffset = this.bytesReceived): void {
    if (this.turns) return;
    this.inputCheckpoint = endOffset;
  }

  observeInput(after?: number): InputObservation {
    const start = this.bytesReceived - this.buffer.length;
    const output = after === undefined ? this.buffer : this.buffer.slice(Math.max(0, after - start));
    return {
      session: this.startGeneration,
      offset: this.bytesReceived,
      inputReady: !!this.handle && !this.userStopRequested,
      output,
      readiness: cliReadiness(output, this.handle?.pty?.cols),
      receipt: this.inputReceipt,
      confirmSubmit: () => this.confirmSubmit(),
    };
  }

  /** The injector confirmed its line was received as a new prompt (`cli/pty/inject.ts`): on the terminal route, the only
   *  place a held turn ends. A paste with no Enter, or an Enter that did not submit, never gets here. A block held
   *  between that line's Enter and this confirm may be the new turn's own, so the hold then stays (fails closed). */
  private confirmSubmit(): void {
    if (!this.heldSinceEnter) this.replyShape.reset();
    this.heldSinceEnter = false;
  }

  get pid(): number | undefined {
    return this.turns?.session.pid ?? this.handle?.pid;
  }

  /** What a late-attaching page is given first: a held session's real terminal so far, else the rolling tail. */
  get snapshot(): string {
    return this.turns?.view?.snapshot ?? this.buffer;
  }

  /** Last N lifecycle entries, most recent first. */
  recentLifecycle(limit?: number): LifecycleEntry[] {
    return this.lifecycle.recent(limit);
  }

  get transcriptPath(): string | null {
    return this.lifecycle.transcriptPath;
  }

  get bytesSeen(): number {
    return this.bytesReceived;
  }

  updateConfig(persona: PersonaConfig): void {
    const before = this.deps.persona;
    this.deps.persona = persona;
    if (before.cli.command !== persona.cli.command || before.enabled !== persona.enabled) {
      this.lifecycle.record('config_updated', 'persona config changed', {
        commandChanged: before.cli.command !== persona.cli.command,
        enabledChanged: before.enabled !== persona.enabled,
        nextCommand: persona.cli.command,
        nextEnabled: persona.enabled,
      });
    }
  }

  /**
   * Start this persona's CLI; a module that is already starting or running is left alone. The brain and this
   * module's role pick one of two routes: a structured session (`startTurnRoute`: one process per turn, or one
   * held conversation), or an interactive CLI in a terminal (`startTerminal`). Any failure on the way ends in
   * the `error` state with its reason (`failStart`).
   *
   * Every wait is followed by a check that this start is still the newest one (`generation`): a stop or a later
   * start that came in meanwhile owns the module, and this start ends without touching it.
   */
  async start(): Promise<void> {
    if (this._state === 'spawning' || this._state === 'running') return;
    await this.launch();
  }

  /** The pool rolls a held conversation over to a fresh session: the same renewal as an ended
   *  conversation's, without its ended line. Resolves once the fresh session is up, or its start failed. */
  async renew(): Promise<void> {
    if (!this.turns?.held || this._state !== 'running') return;
    this.renewAfterEnd();
    await this.renewing;
  }

  /** A held conversation the Brain ended itself (EndConversation) starts again at once, as a new session: the
   *  persona stays On, no error and no Off is published, and a line said meanwhile waits for it (`submitPrompt`). */
  private renewing: Promise<void> | undefined;
  private renewAfterEnd(): void {
    this.unwatch(this.turns);
    this.lifecycle.closeTranscript();
    const renewal: Promise<void> = this.launch().catch(() => undefined).finally(() => { if (this.renewing === renewal) this.renewing = undefined; });
    this.renewing = renewal;
  }

  /** One launch of this module's CLI, from whatever state it is in (`start`, and a renewal after an ended conversation). */
  private async launch(): Promise<void> {
    const generation = ++this.startGeneration;
    this.inputReceipt = undefined;

    const { cli } = this.deps.persona;
    this.lifecycle.record('spawn_requested', `start requested for '${cli.command}'`, {
      command: cli.command,
      args: cli.args,
      cwd: this.deps.cwd,
    });

    this._cliSession = undefined;
    // A turn session left by a failed turn (state 'error') never answers for the new start.
    this.unwatch(this.turns);
    await this.turns?.session.stopAndWait();
    if (generation !== this.startGeneration) return;
    this.turns = null;
    this.setState('spawning');
    this.resetForStart();
    this.replyShape.reset();
    this.heldSinceEnter = false;
    this.decoder = this.newDecoder(cli, generation);

    try {
      await this.deps.validateBrain?.(this.deps.persona);
      if (generation !== this.startGeneration) return;
      await mkdir(this.deps.cwd, { recursive: true });
      const provider = providerFor(cli.command);
      const nativeId = managedSessionId(provider, cli.args);
      // The transport is chosen from the brain AND this module's role, in one place (cli/providers/roleTransport).
      const route = roleTransport(provider, brainRole(this.deps.role));
      if (route.kind !== 'pty') await this.startTurnRoute(route, cli, generation);
      else await this.startTerminal(provider, cli, nativeId, generation);
    } catch (err) {
      if (generation !== this.startGeneration) return;
      await this.failStart(err);
    }
  }

  /** Forget everything the last run left behind: its output, its input marks, its record guard and its refusal. */
  private resetForStart(): void {
    this.buffer = '';
    this.inputCheckpoint = null;
    this.input = null;
    this.screenRunning = false;
    this.bytesReceived = 0;
    this.firstOutputLogged = false;
    this.userStopRequested = false;
    this.surface = undefined;
    this.claudeRecord = undefined;
    this.lastReleased = undefined;
    this.refusal = undefined;
    this.recordRead = false;
    this.releasing = Promise.resolve();
  }

  /**
   * A fresh decoder per start, so leftover state from a previous session can't bleed in. Markers come from the
   * persona's current config. The old decoder is disposed first.
   */
  private newDecoder(cli: PersonaConfig['cli'], generation: number): ReplyDecoder {
    this.decoder?.dispose();
    return new ReplyDecoder({
      openMarker: this.deps.persona.responseFormat.openMarker,
      closeMarker: this.deps.persona.responseFormat.closeMarker,
      skipMarker: this.deps.persona.responseFormat.skipMarker,
      // Only a terminal's screen repaints. A turn brain hands over one finished answer per process, and a held
      // session one finished answer from the CLI's record: the same words twice are two answers.
      repaints: roleTransport(providerFor(cli.command), brainRole(this.deps.role)).kind === 'pty',
      onBlock: (block) => this.release(block, generation),
    });
  }

  /**
   * The structured route: a turn brain's one process per turn, or a brain's one held conversation session.
   * A session role runs on one CLI from On to Off, whatever the brain's other roles run on; every other role
   * of a turn brain is one process per turn.
   */
  private async startTurnRoute(route: Exclude<RoleTransport, { kind: 'pty' }>, cli: PersonaConfig['cli'], generation: number): Promise<void> {
    const session = await this.deps.captureCliSession?.(cli.command);
    const resolved = await resolveSpawn(cli.command, []);
    if (generation !== this.startGeneration) return;
    this._cliSession = session;
    await this.lifecycle.openTranscript();
    if (generation !== this.startGeneration) { this.lifecycle.closeTranscript(); return; }
    const options = this.turnSessionOptions(route, cli, resolved.command, generation);
    const conversation = route.kind === 'session' ? route.provider.conversation.createSession(options) : undefined;
    const turns: NonNullable<PersonaModule['turns']> = { session: route.kind === 'session' ? conversation! : route.provider.createSession(options), name: route.provider.adapter.label, held: !!conversation };
    this.turns = turns;
    this.watchTerminal(turns, conversation?.view, generation);
    if (conversation) {
      // The one launch of the conversation: it throws in plain words when the CLI cannot take a line.
      await conversation.start();
      if (generation !== this.startGeneration) return;
    }
    this.launchedBrain = describeBrain(cli);
    const isolation = route.kind === 'session' ? route.provider.conversation.isolation : route.provider.isolation;
    this.lifecycle.record('spawn_started', isolation);
    // A per-turn seat has no terminal of its own, and the chat seat gets no turn at On: its window says what it is
    // from the start, never a black screen (a held session's own terminal is its window, so this is its file only).
    const choice = ownCliChoice(cli);
    this.appendTurnTranscript('Started', isolation, drawHeader({ cli: route.provider.adapter.id, label: route.provider.adapter.label,
      version: session?.version ?? null, model: choice?.model ?? null, effort: choice?.effort ?? null, isolation }));
    this.setState('running');
  }

  /**
   * What a structured session is launched with, and what this module does with everything the session tells it.
   * Every callback first checks that the start it belongs to is still the newest: a session that outlives its
   * start is never heard.
   */
  private turnSessionOptions(route: Exclude<RoleTransport, { kind: 'pty' }>, cli: PersonaConfig['cli'], command: string, generation: number): TurnSessionOptions {
    const current = (): boolean => generation === this.startGeneration;
    return {
      command, args: cli.args,
      cwd: this.deps.cwd, instructionFile: this.deps.persona.claudeMdPath, format: this.deps.persona.responseFormat,
      // A role seat is told which seat it is in the frame's trusted section (cli/providers/rolePreface).
      ...(route.kind === 'turn' && rolePreface(brainRole(this.deps.role)) ? { preface: rolePreface(brainRole(this.deps.role))! } : {}),
      // The web gate (cli/providers/webGate) grants the web only to the conversation role's turns.
      role: brainRole(this.deps.role),
      stateDir: this.deps.sessionsDir,
      // Only the Brain's held session gets folders; a helper (chat, data) never does (the topology rules).
      ...(route.kind === 'session' && brainRole(this.deps.role) === 'conversation' && this.deps.brainFolders?.() ? { folders: this.deps.brainFolders()! } : {}),
      // A question the CLI asks at start: the start waits on the user, and the page says so in the runtime detail a
      // terminal's question already uses (`blocked: <kind>. <words>`); cleared when it is gone.
      onQuestion: question => {
        if (!current() || this._state !== 'spawning') return;
        const detail = question ? questionDetail(question) : undefined;
        if (detail) this.lifecycle.record('filter_skip', detail, { readiness: 'blocked', reason: question!.kind });
        this.setState('spawning', detail);
      },
      // A finished answer goes through the decoder like a terminal's output, between line breaks of its own.
      onReply: text => {
        if (!current()) return;
        this.appendTurnTranscript('Answer', text, drawAnswer(text));
        this.decoder?.feed('\n' + text + '\n');
      },
      onError: message => {
        if (!current()) return;
        this.lifecycle.record('spawn_failed', message);
        this.drawTurnWindow(drawNotice(message));
        this.setState('error', message);
      },
      // Each streamed event, after the safety reading: the turn's session and thinking, drawn live (personas/turnView).
      onEvent: event => {
        if (!current()) return;
        const drawn = drawTurnEvent(route.provider.adapter.id, event);
        if (drawn) this.drawTurnWindow(drawn);
      },
      // A turn whose own record did not vouch for it (cli/providers/codex/turnRecord), or a failed turn whose
      // record holds a call: counted and logged here, by the tool's name at most. What ends the turn follows:
      // `onDropped` (the role is kept) or `onError` (the check itself failed, or the turn had failed anyway).
      onRefused: stop => {
        if (!current()) return;
        this.countGuard(route.provider.adapter.id, 'refused', stop);
        logger.warn({ personaId: this.id, role: brainRole(this.deps.role), ...(stop.call ? { call: stop.call } : {}) }, `${route.provider.adapter.label} turn stopped: ${stop.what}`);
      },
      // A call in an otherwise verified turn: that one reply is dropped and the role goes on. Whoever waits
      // for this turn hears it end with nothing to say (a skip block, with no text); the line is not sent
      // again, and the next one is answered in a fresh guarded process.
      onDropped: stop => {
        if (!current()) return;
        this.lifecycle.record('reply_skipped', `reply dropped by the tool guard: ${stop.what}`, { reason: 'tool_guard', safety: stop.what, ...(stop.call ? { call: stop.call } : {}) });
        this.drawTurnWindow(drawNotice(`Reply not used: ${stop.reason}`));
        this.deliver({ kind: 'skip', text: '', closedAt: Date.now(), fallback: false });
      },
      // The Brain ended the conversation itself (Claude's EndConversation, admitted by name): not a
      // stop and not a lost thought. The persona says so in plain words, the record names the turn, and a fresh
      // conversation starts at once, so one abusive line never switches the companion off.
      onEnded: ({ turn }) => {
        if (!current()) return;
        this.lifecycle.record('reply_drafted', `the Brain ended the conversation on turn ${turn}; a fresh one starts now`, { ended: 'EndConversation', turn });
        this.drawTurnWindow(drawNotice(CONVERSATION_ENDED_LINE));
        this.deliver({ kind: 'reply', text: CONVERSATION_ENDED_LINE, closedAt: Date.now(), fallback: false });
        this.renewAfterEnd();
      },
      onRecordLeft: () => {
        if (!current()) return;
        this.countGuard(route.provider.adapter.id, 'record_left');
        logger.warn({ personaId: this.id, role: brainRole(this.deps.role) }, `${route.provider.adapter.label} turn record was found and not deleted`);
      },
      onPhrase: phrase => {
        if (!current()) return;
        if (this.holdsPrivateShape(phrase)) return; // this phrase and the rest of the turn are never spoken
        for (const listener of this.speechListeners) {
          try { listener(phrase); } catch (err) { logger.warn({ err, personaId: this.id }, 'speech listener threw'); }
        }
      },
    };
  }

  /**
   * Open CLI shows a held session's own terminal: its raw bytes go to whoever watches this module, from the
   * launch on. The module only looks; nothing it is handed (write, resize) ever reaches that terminal. A session
   * with no terminal to show has no `view`, and nothing is watched.
   */
  private watchTerminal(turns: NonNullable<PersonaModule['turns']>, view: TerminalView | undefined, generation: number): void {
    if (!view) return;
    turns.view = view;
    turns.unview = view.onData((chunk) => {
      if (this.turns !== turns || generation !== this.startGeneration) return;
      for (const listener of this.dataListeners) listener(chunk);
    });
  }

  /**
   * The terminal route: an interactive CLI in a PTY. The tools are locked down before the CLI reads its config
   * (`lockDown`), a locked Claude is held to its own record (`guardClaudeRecord`), and from the spawn on the
   * process's output and exit are this module's (`onPtyData`, `onPtyExit`). `nativeId` is the session id Nakama
   * chose for a managed Claude; undefined for any other CLI.
   */
  private async startTerminal(provider: ReturnType<typeof providerFor>, cli: PersonaConfig['cli'], nativeId: string | undefined, generation: number): Promise<void> {
    const { safeOn, args } = await this.lockDown(provider, cli);

    const session = await this.deps.captureCliSession?.(cli.command);
    if (generation !== this.startGeneration) return;
    this._cliSession = session;
    const resolved = await resolveSpawn(cli.command, nativeId ? ['--session-id', nativeId, ...args] : args);
    if (generation !== this.startGeneration) return;
    this.lifecycle.record('spawn_resolved', `resolved to ${resolved.command}`, {
      requested: resolved.requested,
      command: resolved.command,
      args: resolved.args,
    });

    await this.lifecycle.openTranscript();
    if (generation !== this.startGeneration) { this.lifecycle.closeTranscript(); return; }

    const env = buildPersonaEnv(process.env, cli.env);
    this.guardClaudeRecord(nativeId, safeOn, env, generation);
    const handle = spawnPtyProcess({
      command: resolved.command,
      args: resolved.args,
      cwd: this.deps.cwd,
      env,
    });
    this.handle = handle;
    this.launchedBrain = describeBrain(cli);

    this.lifecycle.record('spawn_started', `pid ${handle.pid} started`, {
      pid: handle.pid,
      transcript: this.lifecycle.transcriptPath,
    });

    handle.onData((chunk) => {
      if (generation !== this.startGeneration) return;
      this.onPtyData(chunk);
    });
    handle.onExit((exit) => this.onPtyExit(exit));

    this.setState('running');
    this.publishReadiness();
    this.readinessPoll = setInterval(() => this.publishReadiness(), READINESS_POLL_MS);
    this.readinessPoll.unref();
  }

  /**
   * The CLI's tool lockdown, applied before the CLI reads its config: the provider (re)writes its lock in the
   * working folder, and the launch args are hardened (permission-bypass flags stripped, MCP isolated). With
   * safe mode on, a lock that could not be applied refuses the start. A command Nakama does not manage cannot
   * be locked here, and the persona's page says so. Returns whether safe mode is on and the args to launch with.
   */
  /**
   * A pool role on a terminal brain is told which seat it is through its trusted channel, the instruction file handed
   * over by flag (cli/providers/roleNotes): the persona's notes then the role's preface, in place of the persona's
   * notes. Safe mode off: the CLI loads the persona's notes itself, and the preface alone rides beside them; in both
   * modes the owned flag replaces any persona-supplied prompt flag and leads, ahead of a literal `--`. The chat
   * CLI has no preface, and its file still carries the privacy note (no user name on stream). A command Nakama does
   * not manage keeps its args.
   */
  private async withRoleNotes(provider: ReturnType<typeof providerFor>, args: readonly string[], safeOn: boolean): Promise<string[]> {
    const role = brainRole(this.deps.role);
    const preface = rolePreface(role);
    const route = roleTransport(provider, role);
    if (route.kind !== 'pty' || !route.provider) return [...args];
    const file = await writeRoleNotes({ cwd: this.deps.cwd, instructionFile: this.deps.persona.claudeMdPath, role, preface, withPersonaNotes: safeOn, format: this.deps.persona.responseFormat });
    // Both modes: the owned flag leads, ahead of any literal `--` (after it, the CLI reads prompt text).
    return route.provider.withInstructions(args, file, true);
  }

  private async lockDown(provider: ReturnType<typeof providerFor>, cli: PersonaConfig['cli']): Promise<{ safeOn: boolean; args: string[] }> {
    const safeOn = this.deps.safeMode?.() ?? true;
    const guard = await prepareLaunch(cli.command, this.deps.cwd, safeOn, brainRole(this.deps.role));
    if (safeOn && !guard.locked) {
      throw new Error(`CLI safe mode refused startup: ${guard.reason ?? 'tool lockdown not applied'}`);
    }
    const hardened = hardenCliArgs(cli.command, await this.withRoleNotes(provider, cli.args, safeOn), safeOn);
    if (hardened.notes.length) {
      this.lifecycle.record('spawn_requested', `safe mode hardened CLI args: ${hardened.notes.join('; ')}`, {
        notes: hardened.notes,
      });
    }
    if (safeOn && !provider) {
      this.lifecycle.record(
        'spawn_requested',
        `safe mode cannot auto-lockdown '${cli.command}' (a CLI Nakama does not manage) — input guards still apply; lock its tools down yourself`,
        { command: cli.command },
      );
    }
    return { safeOn, args: hardened.args };
  }

  /**
   * A managed Claude's own record of this session: the receipt of what it was sent, and, under the lock, the
   * guard on its tools. A locked Claude is held to its own record: every row the reader reads is judged, and no
   * reply is released before the record was read (`release`). The launch flag asks; the record says. Any other
   * CLI has no such record, and nothing is set.
   */
  private guardClaudeRecord(nativeId: string | undefined, safeOn: boolean, env: NodeJS.ProcessEnv, generation: number): void {
    // Resolve against the environment the child actually receives, not this daemon's.
    const envValue = (key: string) => Object.entries(env).find(([name]) =>
      process.platform === 'win32' ? name.toUpperCase() === key : name === key)?.[1];
    const configRoot = envValue('CLAUDE_CONFIG_DIR') || join(
      envValue(process.platform === 'win32' ? 'USERPROFILE' : 'HOME') || homedir(), '.claude');
    this.surface = nativeId && safeOn ? new ClaudeToolSurface() : undefined;
    this.inputReceipt = nativeId ? new ClaudeInputReceipt(this.deps.cwd, nativeId, join(configRoot, 'projects'),
      this.surface && ((row) => this.judge(row, generation))) : undefined;
    if (this.surface) {
      const receipt = this.inputReceipt;
      const format = this.deps.persona.responseFormat;
      this.claudeRecord = this.deps.claudeRecord?.((row) => this.judge(row, generation), { open: format.openMarker, skip: format.skipMarker })
        // The CLI's own record: a read counts only when it completed on a file that is there and unchanged.
        ?? { read: async () => { await receipt?.refresh?.(); return receipt?.turn !== undefined; } };
    }
  }

  /** One chunk of the terminal's output: counted, kept for late viewers, written to the transcript, decoded,
   *  and handed to whoever watches the terminal. */
  private onPtyData(chunk: string): void {
    this.bytesReceived += chunk.length;
    this.appendBuffer(chunk);
    this.lifecycle.appendTranscript(chunk);
    if (!this.firstOutputLogged) {
      this.firstOutputLogged = true;
      this.lifecycle.record(
        'first_output',
        `first pty output (${chunk.length} bytes)`,
        { preview: stripAnsi(chunk).slice(0, 200), bytes: chunk.length },
      );
    }
    // Decoder eats every chunk — markers might fire even when no one is
    // currently subscribed via onBlock, e.g. if claude self-emits a
    // reply block before a chat event is dispatched.
    this.decoder?.feed(chunk);
    for (const l of this.dataListeners) {
      try {
        l(chunk);
      } catch (err) {
        logger.warn({ err, personaId: this.id }, 'persona data listener threw');
      }
    }
  }

  /**
   * The terminal's process has exited: its readers are closed, the exit is recorded, and the module's state says
   * how it ended. Anyone waiting on the exit (`stopAndWait`) is woken last.
   */
  private onPtyExit({ exitCode, signal }: { exitCode: number; signal?: number }): void {
    this.inputReceipt = undefined;
    this.stopReadinessPoll();
    this.decoder?.dispose();
    this.decoder = null;
    const killed = this.userStopRequested;
    const detail = killed
      ? `stopped (exit ${exitCode}${signal ? `, signal ${signal}` : ''})`
      : `exit code ${exitCode}${signal ? ` (signal ${signal})` : ''}`;
    this.lifecycle.record(
      'exited',
      killed
        ? `pty stopped (code ${exitCode}${signal ? `, signal ${signal}` : ''})`
        : `pty exited with code ${exitCode}${signal ? ` (signal ${signal})` : ''}`,
      { exitCode, signal, killed, transcript: this.lifecycle.transcriptPath },
    );
    this.lifecycle.closeTranscript();
    this.handle = null;
    // After a user-initiated stop, treat any exit as a clean stop —
    // claude/codex/etc. often return non-zero when killed mid-prompt.
    // A CLI the record check closed stays refused, with the reason it was closed for.
    const refused = this.refusal;
    const nextState: PersonaRuntimeState =
      refused ? 'error' : killed || exitCode === 0 ? 'stopped' : 'error';
    this.setState(nextState, refused ?? (nextState === 'stopped' ? undefined : detail));
    this.userStopRequested = false;
    // Wake anyone awaiting the process to fully exit (e.g. delete, which
    // can't remove the cwd dir on Windows until the process is gone).
    for (const w of this.exitWaiters) w();
    this.exitWaiters.clear();
  }

  /**
   * A start that threw: nothing of it is left running, and the module ends in `error` with the reason. A session
   * that could not start is closed and awaited, so nothing of it is left to answer or to run.
   */
  private async failStart(err: unknown): Promise<void> {
    this.stopReadinessPoll();
    this.inputReceipt = undefined;
    this.handle = null;
    const failed = this.turns;
    this.unwatch(failed);
    this.turns = null;
    await failed?.session.stopAndWait().catch(() => undefined);
    const message = err instanceof Error ? err.message : String(err);
    this.lifecycle.record('spawn_failed', `spawn failed: ${message}`, { error: message });
    this.lifecycle.closeTranscript();
    this.setState('error', message);
  }

  /** A streamed phrase about to be spoken, against the turn's running text: true holds it (one line, first time). */
  private holdsPrivateShape(phrase: string): boolean {
    const before = this.replyShape.held;
    const kind = this.replyShape.phrase(phrase);
    if (kind && !before) this.recordShapeHold(kind);
    if (kind) this.heldSinceEnter = true;
    return kind !== null;
  }

  /** A reply that holds a private shape, or comes in a turn already held, leaves as a skip. The hold lasts through
   *  every block of the turn; only a turn boundary (start, a session submit, a terminal submit the injector
   *  confirmed) clears it. */
  private withoutPrivateShape(block: DecoderBlock): DecoderBlock {
    const before = this.replyShape.held;
    const kind = block.kind === 'reply' ? this.replyShape.reply(block.text) : null;
    if (!kind) return block;
    if (!before) this.recordShapeHold(kind);
    this.heldSinceEnter = true;
    return { ...block, kind: 'skip', text: '' };
  }

  /** One line per held reply: the shape's kind, never the words. */
  private recordShapeHold(kind: ReplyShapeKind): void {
    this.lifecycle.record('reply_skipped', `reply held: it holds a private shape (${kind})`, { reason: PRIVATE_SHAPE, shape: kind });
  }

  /** Hand a decoded block to whoever listens. Every reply a model writes leaves here, so the shape check sits here. */
  private deliver(decoded: DecoderBlock): void {
    const block = this.withoutPrivateShape(decoded);
    if (block.kind === 'reply' && block.text.trim()) {
      try { this.deps.transcriptReply?.(block.text); } catch (err) { logger.warn({ err, personaId: this.id }, 'reply listener threw'); }
    }
    for (const l of this.blockListeners) {
      try {
        l(block);
      } catch (err) {
        logger.warn({ err, personaId: this.id }, 'decoder block listener threw');
      }
    }
  }

  /** One row of a locked Claude terminal role's record, as its reader reads it. */
  private judge(row: ClaudeRecordRow, generation: number): void {
    if (generation !== this.startGeneration || this.refusal) return;
    this.recordRead = true; // a row was read: the record existed, whoever asked for the read
    const stop = this.surface?.judge(row);
    if (stop) this.refuse(stop);
  }

  /**
   * A block the decoder read off the screen. On a locked Claude terminal role it is released only on what the CLI's
   * own record says, and the check fails closed:
   *  - every attempt begins with a read of the record, and only a read that completed on a record that can be
   *    trusted counts. No record at all within the wait, a record that was ever read and now cannot be, or a read
   *    that fails: the CLI is closed and the block goes to nobody. Nothing cached is spent on a read that failed;
   *  - every row read is judged first (a declared tool, a call, a helper row: a stop at that row);
   *  - the block then needs a tool list that was stated and empty, and a checked request, not spent by an earlier
   *    block, whose own answer in the record is of the block's kind (a reply, or a skip). One that is not there
   *    yet is waited for, polled, a bounded time.
   * A block identical to the last one released, with nothing new of its kind behind it in the record, is the
   * screen painting that block again: it is dropped and counted, and the CLI is left alone. The decoder drops a
   * repainted reply by its text; a skip has no text to tell it by, so the record tells.
   */
  private release(block: DecoderBlock, generation: number): void {
    const surface = this.surface, record = this.claudeRecord;
    if (!surface || !record) { this.deliver(block); return; } // no lock, or not a Claude terminal role
    const format = this.deps.persona.responseFormat;
    const markers = { open: format.openMarker, skip: format.skipMarker };
    const repaint = this.lastReleased?.kind === block.kind && this.lastReleased.text === block.text;
    const wait = this.deps.recordWaitMs ?? RECORD_VOUCH_WAIT_MS;
    const deadline = Date.now() + (repaint ? Math.min(wait, REPAINT_WAIT_MS) : wait);
    /** One attempt, on one read's word. True once the block is settled: delivered, dropped, or the CLI refused. */
    const settle = (trusted: boolean): boolean => {
      if (generation !== this.startGeneration || this.refusal) return true;
      if (trusted) {
        this.recordRead = true;
        const stop = surface.release(block.kind, markers);
        if (!stop) { this.lastReleased = { kind: block.kind, text: block.text }; this.deliver(block); return true; }
        if (Date.now() < deadline) return false;
        if (repaint) {
          this.countGuard('claude', 'repaint_dropped');
          logger.debug({ personaId: this.id, kind: block.kind }, 'a repainted block was dropped: nothing new of its kind is in the record');
        } else this.refuse(stop);
        return true;
      }
      if (this.recordRead) {
        // It was read before, by this guard or by the receipt check, and this read did not complete on it.
        this.refuse({ reason: "Claude's record of this session can no longer be read, so its tool list could not be checked.", what: 'a record that went away or cannot be read' });
        return true;
      }
      if (Date.now() < deadline) return false;
      this.refuse({ reason: 'Claude wrote no record of this session, so its tool list could not be checked.', what: 'no record of the session' });
      return true;
    };
    const read = (): boolean | Promise<boolean> => { try { return record.read(block.kind); } catch { return false; } };
    // Nothing ahead of it and a source that answers at once: settled in this same step, in order by construction.
    let first: boolean | Promise<boolean> | undefined;
    if (this.releasesWaiting === 0) {
      first = read();
      if (typeof first === 'boolean' && settle(first)) return;
    }
    this.releasesWaiting++;
    this.releasing = this.releasing.then(async () => {
      let pending = first;
      for (;;) {
        const trusted = await Promise.resolve(pending ?? read()).catch(() => false);
        pending = undefined;
        if (settle(trusted)) return;
        await new Promise((resolve) => setTimeout(resolve, RECORD_VOUCH_POLL_MS));
      }
    }).catch((err) => logger.warn({ err, personaId: this.id }, 'releasing a reply on the record failed'))
      .finally(() => { this.releasesWaiting--; });
  }

  /** The record check closes this CLI: the reason goes on the page and in the log (a tool's name at most, never
   *  an argument or any text of a turn or of the block), it is counted, no further block is decoded, and the
   *  process tree is ended. */
  private refuse(stop: TurnStop): void {
    if (this.refusal) return;
    const message = `${SAFETY_STOPPED_TURN} ${stop.reason} The CLI was closed and its reply was not used.`;
    this.refusal = message;
    this.countGuard('claude', 'refused', stop);
    logger.warn({ personaId: this.id, ...(stop.call ? { call: stop.call } : {}), ...(stop.tools?.length ? { tools: stop.tools } : {}) },
      `Claude terminal role stopped: ${stop.what}${stop.tools?.length ? ` (${stop.tools.join(', ')})` : ''}`);
    this.lifecycle.record('spawn_failed', message, { safety: stop.what });
    this.decoder?.dispose();
    this.decoder = null;
    this.stopReadinessPoll();
    const handle = this.handle;
    this.setState('error', message);
    if (handle) { this.deps.stopProcessTree?.(handle.pid); handle.kill(); }
  }

  stop(): void {
    ++this.startGeneration;
    this.inputReceipt = undefined;
    this.stopReadinessPoll();
    if (this.turns) {
      this.lifecycle.record('stop_requested', `${this.turns.name} session stopped`);
      this.unwatch(this.turns);
      this.turns.session.stop();
      this.decoder?.dispose(); this.decoder = null;
      this.lifecycle.closeTranscript(); this.setState('stopped');
      return;
    }
    if (!this.handle) {
      if (this._state !== 'stopped') this.setState('stopped');
      return;
    }
    this.userStopRequested = true;
    this.lifecycle.record('stop_requested', 'stop requested', { pid: this.handle.pid });
    this.deps.stopProcessTree?.(this.handle.pid);
    this.handle.kill();
  }

  /**
   * Stop and resolve once the process has actually exited; timeout rejects.
   * Required before deleting a persona on Windows — the spawned
   * CLI's cwd is the persona dir, and the OS refuses to remove a directory
   * that is a live process's working directory.
   */
  async stopAndWait(timeoutMs = STOP_EXIT_WAIT_MS): Promise<void> {
    if (this.turns) {
      const turns = this.turns;
      this.stop();
      await turns.session.stopAndWait(timeoutMs);
      if (this.turns === turns) this.turns = null;
      return;
    }
    if (!this.handle) { this.stop(); return; } // also cancels a spawn still in flight
    let onExit!: () => void;
    const exited = new Promise<void>((resolve) => { onExit = resolve; this.exitWaiters.add(onExit); });
    this.stop();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([exited, new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(Error('persona_restart_exit_timeout: the old CLI process has not exited')), timeoutMs);
      })]);
    } finally { clearTimeout(timer); this.exitWaiters.delete(onExit); }
  }

  /**
   * The state stays `running` until the PTY exit event (~230 ms after kill on
   * Windows), and start() ignores a running module, so wait for the real exit.
   */
  async restart(): Promise<void> {
    await this.stopAndWait();
    if (this.handle) throw new Error('persona_restart_exit_timeout: the old CLI process has not exited');
    await this.start();
  }

  resize(cols: number, rows: number): void {
    this.handle?.resize(cols, rows);
    // A held session's own terminal takes the view's grid between turns only (HeldConversationSession.requestSize).
    this.turns?.view?.resize?.(cols, rows);
  }

  write(data: string): void {
    this.noteInput(data);
    this.handle?.write(data);
  }

  /** Remember what goes in: a paste starts a new line; later keys (its Enter) belong to it. */
  private noteInput(data: string): void {
    const paste = data.match(BRACKETED_PASTE);
    // A held turn ends only at the injector's confirmed submit (`confirmSubmit`), never on a paste or an Enter alone.
    // An Enter opens the window in which a held block may belong to the line it submits.
    if (data === '\r') this.heldSinceEnter = false;
    const prompts = this.inputReceipt?.turn?.prompts ?? 0;
    // A line the record has since seen is finished business: a later key belongs to a new one.
    if (paste || !this.input || prompts > this.input.prompts) {
      this.input = { prompts, at: Date.now(), offset: this.bytesReceived, text: paste?.[1] ?? '' };
    } else this.input.at = Date.now();
  }

  onData(listener: (chunk: string) => void): () => void {
    this.dataListeners.add(listener);
    return () => this.dataListeners.delete(listener);
  }

  /** Subscribe to decoded reply/skip blocks. Used by ChatDispatcher. */
  get decoderOffset(): number { return this.decoder?.offset ?? 0; }

  onDecoderBlock(listener: (block: DecoderBlock) => void): () => void {
    this.blockListeners.add(listener);
    return () => this.blockListeners.delete(listener);
  }

  /**
   * Surface a chat-related event in this persona's lifecycle log so the
   * PersonaCli view shows the full chat → reply story without grepping
   * daemon stdout. Used by ChatDispatcher.
   */
  recordChatLifecycle(
    kind:
      | 'filter_skip'
      | 'filter_match'
      | 'chat_injected'
      | 'reply_drafted'
      | 'reply_skipped',
    message: string,
    detail?: Record<string, unknown>,
  ): void {
    this.lifecycle.record(kind, message, detail);
  }

  /** Expose persona config for downstream consumers (dispatcher, etc.). */
  get persona(): PersonaConfig {
    return this.deps.persona;
  }

  private setState(state: PersonaRuntimeState, detail?: string): void {
    this._state = state;
    this._detail = detail;
    this.deps.bus.publish({
      type: 'persona.state',
      personaId: this.id,
      state,
      detail,
      pid: this.handle?.pid,
    });
  }

  private publishReadiness(): void {
    if (this._state !== 'running' || !this.handle) return;
    // Only while a gate is shut on the screen's word is the record read; an idle CLI costs no file read.
    if (this.screenRunning || this.inputCheckpoint !== null) void this.inputReceipt?.refresh?.();
    const readiness = this.readiness;
    const detail = readiness.state === 'ready' ? undefined : `${readiness.state}: ${readiness.reason}. ${readiness.detail}`;
    if (detail === this._detail) return;
    this.lifecycle.record(readiness.state === 'ready' ? 'spawn_started' : 'filter_skip',
      detail ?? 'CLI ready for input', {
        readiness: readiness.state,
        ...(readiness.state === 'ready' ? {} : { reason: readiness.reason }),
      });
    this.setState(this._state, detail);
  }

  private stopReadinessPoll(): void {
    if (this.readinessPoll) clearInterval(this.readinessPoll);
    this.readinessPoll = null;
  }

  private appendBuffer(chunk: string): void {
    this.buffer += chunk;
    if (this.buffer.length > MAX_BUFFER_BYTES) {
      this.buffer = this.buffer.slice(this.buffer.length - MAX_BUFFER_BYTES);
    }
  }
}

/**
 * Minimal ANSI-strip for log previews. Strips CSI/OSC/G0-G1/control sequences
 * commonly emitted by TUIs — good enough for "what did the model first say?"
 * not good enough to be a general-purpose decoder.
 */
function stripAnsi(input: string): string {
  return input
    // eslint-disable-next-line no-control-regex
    .replace(/\x1b\][^\x07]*\x07/g, '') // OSC … BEL
    // eslint-disable-next-line no-control-regex
    .replace(/\x1b\[[\d;?]*[a-zA-Z]/g, '') // CSI …
    // eslint-disable-next-line no-control-regex
    .replace(/\x1b[()][\w]/g, '') // G0/G1 charset
    // eslint-disable-next-line no-control-regex
    .replace(/[\x00-\x08\x0b-\x1f\x7f]/g, '') // remaining control chars except \t and \n
    .trim();
}
