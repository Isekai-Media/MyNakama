/**
 * The brain provider interface: everything Nakama needs from an AI CLI, implemented once per CLI
 * (claude/, codex/, grok/). Nothing above this interface knows which CLI it is talking to; the
 * registry (registry.ts) picks the provider from the command or the Settings choice.
 */
import type { CliAdapter } from '../adapters.js';
import type { ResponseFormat } from '../../personas/types.js';

/** Why a turn's answer must go to nobody, or why a CLI must not be used any more: the shape every brain's record
 *  check stops with. `reason` is for the persona's page; `what` and `call` (a tool's name at most) are for the log
 *  and the count. None of them ever holds an argument or any text of a turn, which can carry what chat said. */
/** Why a CLI must not be used any more. `call`: the tool it called; `tools`: the unknown tools it declared. Names only. */
export interface TurnStop { reason: string; what: string; call?: string; tools?: string[] }

export interface HardenResult {
  args: string[];
  /** Human-readable notes about what changed ('' = untouched). Logged to the lifecycle. */
  notes: string[];
}

export interface CliLock {
  locked: boolean;
  reason?: string;
}

interface ProviderBase {
  /** The registry data: label, command, model and effort flags, options, login traces, tiers. */
  readonly adapter: CliAdapter;
  /** Absolute executable path (a native binary before a shell shim); null when absent. */
  resolve(command: string): Promise<string | null>;
  /** The locked-down launch args: persona args can only choose a model and an effort. */
  harden(args: readonly string[], safeOn: boolean): HardenResult;
  /** Plain words for a turn that failed because the CLI is not signed in. */
  readonly signIn: string;
  /** One lifecycle line saying how this CLI is isolated. */
  readonly isolation: string;
  /** Present when this brain can also hold one running conversation session. Which role runs on it is decided in
   *  roleTransport.ts, never here; a brain without it keeps its own transport for every role. */
  readonly conversation?: ConversationTransport;
}

/** An interactive CLI in a PTY: input is typed, readiness is read off the screen (pty/readiness). */
export interface PtyProvider extends ProviderBase {
  readonly transport: 'pty';
  /** Lock the session's working folder before the CLI reads its config. Never throws. */
  prepare(cwd: string, safeOn: boolean): Promise<CliLock>;
  /** Hand the persona's instruction file to the CLI by flag under the lockdown. */
  withInstructions(args: readonly string[], instructionFile: string | null, safeOn: boolean): string[];
  /** The argv for one non-interactive turn under the same lockdown args (the prompt arrives on
   *  stdin, the answer is plain text on stdout). Used by the function check only. */
  checkArgs(args: readonly string[], safeOn: boolean): string[];
}

/** A question a CLI shows at start that only the user may answer (`folder`, `workspace_trust`, …): one home, the
 *  contracts, because its runtime detail and its three keys cross the daemon's sockets. */
export type { StartQuestion } from '@nakama/contracts/cli';
import type { StartQuestion } from '@nakama/contracts/cli';
import type { ServerWait } from './conversation/refusal.js';

/** Where a Brain may work with its own file tools: one folder it may write, and folders it may only read. */
export interface BrainFolders {
  /** The notes root (Settings → Notes folder, its `notebook` folder): read, write, edit, find. */
  notes: string;
  /**
   * The notes root is read and searched, never written (Brainstorm 6: the Data Scientist is
   * the only hand on the notes and the notebook; the Brain hands it a job). The Brain then holds no write tool at all.
   */
  readOnly?: boolean;
  /** Read only (the screenshots' home, the spellbook). */
  read: readonly string[];
}

export interface TurnSessionOptions {
  /** The resolved executable. */
  command: string;
  /** The persona's launch args; only the provider's preferences survive. */
  args: readonly string[];
  /** The persona's folder; the session works in a private empty folder inside it. */
  cwd: string;
  /** The persona's instruction file, relative to cwd: read by the daemon, never by a tool. */
  instructionFile: string;
  /** A role seat's trusted preface (cli/providers/rolePreface), framed after the instructions in the trusted section
   *  of every turn. Absent: the persona itself (chat, conversation). */
  preface?: string;
  /** The brain role this session runs (chat, conversation, data). Only the conversation role's turns can be granted
   *  the web (cli/providers/webGate); absent, none can. */
  role?: string;
  /** A folder in the daemon's data folder where a session may keep small records of its own (never where a CLI
   *  or chat can write). Absent: the session keeps none. */
  stateDir?: string;
  /** The conversation role's own folders: the notes root it may write and the folders it may
   *  only read. A brain that can fence its own file tools to them uses them (Claude, `claude/brainFiles.ts`); every
   *  other brain, and every other role, has none. Absent: no file tools. */
  folders?: BrainFolders;
  /** A held session's CLI asks the user a question at start (the design, 2026-12-01: the start WAITS on the user
   *  and Nakama never answers it): told here with its kind and its own words while it is on screen, and once with
   *  undefined when it is gone. Absent: nobody is told, and the start still waits. */
  onQuestion?: (question: StartQuestion | undefined) => void;
  format: ResponseFormat;
  onReply: (text: string) => void;
  /** A session that can read its answer as it is written hands each finished phrase here, in order and once,
   *  while the turn is still open; the whole answer still arrives through `onReply`. Absent: nothing is read early. */
  onPhrase?: (phrase: string) => void;
  /** `diagnostic` is the CLI's own last words (its stderr), when the turn failed with any. */
  onError: (message: string, diagnostic?: string) => void;
  /** A record check stopped a turn and its answer went to nobody, or found a call in a failed turn's record: told
   *  here once, to be counted. What ends the turn follows: `onDropped` when the role is kept, `onError` when it is
   *  not, or when the turn had failed anyway. Absent: nothing counts it. */
  onRefused?: (stop: TurnStop) => void;
  /** A turn ended with no answer and the role is kept: the stop was a call in an otherwise verified turn. The
   *  session takes the next turn in a fresh process; the dropped one is never sent again. Absent: such a turn is
   *  told through `onError` as a safety stop. */
  onDropped?: (stop: TurnStop) => void;
  /** A turn's record was found and could not be deleted: told once, to be counted. It carries no text. */
  onRecordLeft?: () => void;
  /** A held session's Brain ended the conversation itself (Claude's EndConversation, admitted by
   *  name), on the line numbered `turn`. Not a stop: the session's CLI is closed and nothing of that turn is
   *  delivered; whoever runs it says so and starts a fresh one. Absent: the session ends in plain words (`onError`). */
  onEnded?: (end: { turn: number }) => void;
  /** Each event a turn's process streams, handed over after the safety reading has read it and only when that
   *  reading did not stop the turn. Display only (the seat's window draws it); it never changes the turn. */
  onEvent?: (event: Record<string, unknown>) => void;
}

/** What a submitted turn may carry beside its prompt. */
export interface TurnSubmitOptions {
  /** The form of this turn kept in the replayed history (a spoken turn's short rules form). Absent or blank,
   *  the prompt is kept as it was sent. The process always reads `prompt` itself as the current message. */
  history?: string;
  /** Where this turn began (avatar/conversation TurnTrigger), written by the daemon's own code path. The web gate
   *  (cli/providers/webGate) reads it; absent, the turn has no web lookup. */
  origin?: string;
}

/** What one turn's process is granted beside its text: decided per turn by the daemon, never by a prompt. */
interface TurnGrant {
  /** The web gate opened for this turn (cli/providers/webGate). */
  web: boolean;
}

/** One owned turn at a time; only a completed answer is published. */
export interface TurnSession {
  readonly busy: boolean;
  readonly pid: number | undefined;
  submit(prompt: string, options?: TurnSubmitOptions): Promise<void>;
  stop(): void;
  /** Cancels a turn, suppresses its answer and waits for the actual child close. */
  stopAndWait(timeoutMs?: number): Promise<void>;
}

/** A non-interactive CLI: one process per turn, structured output, nothing typed. */
export interface TurnProvider extends ProviderBase {
  readonly transport: 'turn';
  createSession(options: TurnSessionOptions): TurnSession;
}

/** A session's own terminal, to look at: its size, what it has written so far, and what it writes from now on.
 *  It carries no way to type into the terminal: looking, and asking for a size, is all a view can do. */
export interface TerminalView {
  readonly cols: number;
  readonly rows: number;
  /** The tail of the raw bytes written so far, read when asked. */
  readonly snapshot: string;
  onData(listener: (chunk: string) => void): () => void;
  /** Ask for the terminal to take the viewer's panel grid. Not input: the session applies the newest size asked
   *  for only while no turn is open, so a repaint never lands in the middle of a turn. Absent: a fixed size. */
  resize?(cols: number, rows: number): void;
}

/** One running CLI that remembers its conversation: driven like any turn session, and started once. */
export interface ConversationSession extends TurnSession {
  /** Launch the CLI and wait until it can take a line. Throws, in plain words, when it cannot. */
  start(): Promise<void>;
  /** The session's real terminal, for Open CLI to show. Absent: the session has no terminal that can be watched. */
  readonly view?: TerminalView;
  /** The question its CLI is asking the user at start, while it is on screen; undefined otherwise. */
  readonly question?: StartQuestion;
  /** One of the three question keys (`QUESTION_KEYS`), pressed by the user, written only while a question is on
   *  screen at start. False, and nothing written, for anything else or at any other time. */
  pressQuestionKey?(data: string): boolean;
  /** The CLI's servers answered 429 and it is waiting out its own retry, while the open turn's answer is owed; read
   *  off the CLI's own output. Undefined at any other time. Never ends anything. */
  readonly serverWait?: ServerWait;
}

/** A brain's one running, locked-down CLI for the conversation role (conversation mode). */
interface ConversationTransport {
  /** One lifecycle line saying how the running session is isolated. */
  readonly isolation: string;
  /** The session carries its own lock-down in its launch line; nothing is prepared in the folder. */
  createSession(options: TurnSessionOptions): ConversationSession;
  /** The size of the real terminal the session runs in, when it runs in one a page can show. */
  readonly terminal?: { readonly cols: number; readonly rows: number };
}

export type BrainProvider = PtyProvider | TurnProvider;

/** A brain that offers a conversation session, whatever its other roles run on. */
export type SessionCapableProvider = BrainProvider & { readonly conversation: ConversationTransport };

/** What one line of a turn CLI's structured output means. */
export interface TurnSignal {
  /** A completed assistant answer (the latest one wins). */
  reply?: string;
  /** The CLI finished its turn normally. */
  completed?: boolean;
  /** The turn failed; plain words. */
  failure?: string;
  /** The CLI broke the text-only contract (offered a tool): the turn is stopped and dropped. */
  refuse?: string;
  /** The same, as a counted safety stop: the turn is stopped where it is, dropped, and told through `onRefused`. */
  stop?: TurnStop;
}

/** What a record check found. */
export interface TurnVerdict {
  /** Why the answer must go to nobody. Absent: the record vouches for the turn. */
  stop?: TurnStop;
  /** The stop is a call in a turn the record otherwise verified: that turn is dropped and the role is kept. Any
   *  other stop means the check itself failed, and the role stops. */
  keepsRole?: boolean;
  /** From `failed()`: the record declared a tool list, and it was the measured one. */
  surfaceOk?: boolean;
  /** A record was found for the turn and was not deleted. */
  recordLeft?: boolean;
}

/** What a turn's own record says about it, asked for one turn. Whichever is asked, the check removes the record
 *  it judged when that record is the turn's own. */
export interface TurnRecordCheck {
  /** Every event of the turn's output, as it is read and before anything else is done with it. */
  note(event: Record<string, unknown>): void;
  /** Asked once, when the turn's process has closed with a completed answer and before that answer (`reply`) is
   *  released. A check that throws is a stop that does not keep the role. */
  verdict(reply: string): Promise<TurnVerdict>;
  /** Asked once instead, when the turn failed or was stopped: a call in whatever record there is, so it is
   *  counted. The turn stays failed whatever this says. */
  failed(): Promise<TurnVerdict>;
}

/** How one CLI's non-interactive mode is driven by the shared turn transport. */
export interface TurnProtocol {
  /** The CLI's name in plain words ("Codex", "Grok"). */
  readonly name: string;
  /** The private working folder inside the persona folder. */
  readonly workDir: string;
  /** stdin: the prompt is written to standard input; file: a private UTF-8 prompt file. */
  readonly delivery: 'stdin' | 'file';
  /** The complete argv for one turn; `promptFile` is set when delivery is 'file'. */
  args(personaArgs: readonly string[], promptFile: string | null, turn?: TurnGrant): string[];
  /** The text this turn's process reads, instead of the shared frame. Absent: instructions, markers, history and
   *  the message, every turn (`frameTurn`). A resumed thread uses this so the notes are not sent again. */
  promptBody?(input: { instructions: string; format: ResponseFormat; history: string; message: string; preface?: string; web: boolean }): string;
  /** Guard variables layered over the persona environment allowlist. */
  readonly env?: Readonly<Record<string, string>>;
  /** Makes untrusted text inert in this CLI's own prompt syntax. */
  sanitize?(prompt: string): string;
  /** Reads one event of the turn that was granted `turn`; a tool the turn was not granted is refused. */
  read(event: Record<string, unknown>, turn?: TurnGrant): TurnSignal;
  /** Plain words for a sign-in failure. */
  readonly signIn: string;
  /** Matches a sign-in failure in the CLI's diagnostics. */
  readonly signInPattern: RegExp;
  /** Present when the CLI writes a record of each turn that Nakama holds the answer to: one check per turn, for
   *  the turn that runs in `cwd`, began at `began` and is launched with `env` (where the CLI's home is read from).
   *  Absent: an answer is released when its process closes. */
  recordCheck?(turn: { cwd: string; began: number; env: NodeJS.ProcessEnv }): TurnRecordCheck;
}
