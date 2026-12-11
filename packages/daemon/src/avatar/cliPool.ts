/**
 * CliPool — the MANAGER PATTERN for Nakama's role-specialized CLIs: the DAEMON is the manager.
 * Routing is a DECLARATIVE role registry (this class), not an LLM middle-man — 0ms routing on
 * the hot path, and the intelligence lives at the edges (each role CLI has the context for its
 * own job).
 *
 * Guarantees the co-host stays responsive while streaming:
 *   - ONE persistent CLI per role (chat/alerts stay on the persona's MAIN CLI outside
 *     this pool — the audience is never queued behind background work).
 *   - Per-role SERIALIZED turn chains: turns to one role queue; a slow role (data digest
 *     rendering an hour of chat) can NEVER delay another role (a mic conversation) —
 *     different processes, different queues, no shared lock.
 *   - Everything is async fire-and-forget at the daemon level: nothing here ever blocks
 *     the event loop, the brain, or the renderer.
 *   - Per-role METRICS (turns, last/avg latency, queue depth) surfaced in /api/clis so
 *     slow roles are visible in the Overview, not mysterious.
 *   - `warm(role)` pre-spawns a role's CLI (e.g. when the mic toggles on) so the first
 *     turn doesn't pay the spawn+boot cost.
 */
import { logger } from '../core/logger.js';
import { PersonaModule, type ClaudeRecordFactory } from '../personas/module.js';
import type { PersonaConfig } from '../personas/types.js';
import type { EventBus } from '../core/eventBus.js';
import { injectPrompt, type InputObservation } from '../cli/pty/inject.js';
import type { DecoderBlock } from '../personas/decoder.js';
import { inputBlock, READINESS_POLL_MS, screenText, type CliReadiness } from '../cli/pty/readiness.js';
import type { BrainReplacement } from '../personas/manager.js';
import type { BrainFolders, StartQuestion, TurnSubmitOptions } from '../cli/providers/types.js';
import { NO_ANSWER_YET, noAnswerYetLine, type ServerWait } from '../cli/providers/conversation/refusal.js';
import { describeBrain } from '../cli/companion.js';
import { CarryLog, withCarry, type CarriedTurn } from '../cli/providers/conversation/carryOver.js';
import { ROLLOVER_INPUT_TOKENS, ROLLOVER_SPEECH_GRACE_MS, SpeakingClock } from '../cli/providers/conversation/rollover.js';

export { ROLLOVER_INPUT_TOKENS, ROLLOVER_SPEECH_GRACE_MS };

const poolLog = logger.child({ component: 'cli-pool' });

/**
 * A turn whose long security rules the CLI session may already hold. `full` carries them;
 * `brief` is the same turn, the same data and fences, with a short pointer back to them. The pool sends `brief` only
 * to a session it knows holds the rules, and `full` in every other case. A turn with no `brief` (the warm-up at On)
 * always goes whole, and answered, it is what gives the session its rules.
 *
 * A turn brain (one process per turn) is always sent `full`, and replays its earlier turns as history. What it keeps
 * of this turn there is `history`, or `brief` when there is none, so the long rules are never replayed; a turn with
 * neither is kept as it was sent.
 *
 * `resend` is the cadence form: the long rules again, for the same session that already holds the turn's other long
 * blocks (the self brief, the scene, the memory line), so it carries those only when they changed. Absent, the cadence
 * sends `full`. A new or respawned session, and a turn brain, always get `full`.
 */
export interface SessionPrompt {
  full: string;
  brief?: string;
  history?: string;
  resend?: string;
}

/**
 * The long rules go again after this many spoken turns in one session, whatever else is known. It is the bound on what
 * Nakama cannot see: a context compaction whose banner a future CLI words differently, or rules that have drifted far
 * back in a long context. At 10, a session never answers more than 9 turns in a row on the pointer line alone, and 9
 * turns in 10 still save the rules' characters.
 */
export const RULES_RESEND_EVERY_TURNS = 10;
/** The pool's refusals a turn returns as its error; the dev events name a failed turn from them (diagnostics/devEvents/voiceTurn.ts). */
export const POOL_NO_PERSONA_ERROR = 'no avatar-enabled persona';
export const POOL_NOT_READY_PREFIX = 'role CLI not ready';
/** The words of a turn that got no answer in its role's reply wait: the turn's line is `noAnswerYetLine(<its CLI>)`
 *  ("Codex has not answered yet; it may be busy on its servers, try again in a few minutes."), which carries them. */
export const POOL_REPLY_TIMEOUT_ERROR = NO_ANSWER_YET;

/**
 * How long a turn outlasts its CLI's 429 retry wait, from the last try the CLI showed (the
 * warm-up never gives up while Codex is still inside a 429 retry wait). Codex waits
 * 44 to 51 s between tries when its servers answer 429 (its own log, 2026-12-01), longer than the conversation's
 * 45 s reply wait, which gave up first and lost the answer. One full wait plus margin for the try itself. Each new
 * try the CLI shows renews it, and the CLI's own try count (five on Codex) bounds the whole.
 * HONESTLY (2026-12-02 night): the retry rows this waits on were measured against a MOCK provider on the HTTP
 * path. A real Codex 0.172.0 429 (the Responses WebSocket) paints nothing at all, and waits 133 to 581 s, so live
 * this outlast does not fire and the turn ends at its reply wait with the plain no-answer-yet line.
 */
export const SERVER_RETRY_OUTLAST_MS = 60_000;
/** How often a turn outlasting a retry wait looks again: it ends at once when the CLI gives up. */
const SERVER_WAIT_CHECK_MS = 1_000;

/** Claude Code paints this while it summarizes a session's context (measured on the PTY); whitespace-free. */
const COMPACTION_BANNER = /compactingconversation/i;
/** Enough of the PTY tail to hold the banner across chunk boundaries and redraws. */
const COMPACTION_TAIL_CHARS = 2_000;

/** The PersonaModule surface the pool needs — injectable for headless tests. */
export interface PoolModule {
  readonly id: string;
  readonly state: string;
  readonly readiness?: CliReadiness;
  readonly detail?: string;
  readonly pid?: number;
  readonly bytesSeen: number;
  start(): Promise<void>;
  stop(): void;
  /** Stop and wait for the process to exit (PersonaModule); used before a respawn. */
  stopAndWait?(): Promise<void>;
  write(data: string): void;
  readonly submitPrompt?: (text: string, options?: TurnSubmitOptions) => Promise<void>;
  /** This CLI is one running session that remembers its conversation (a Codex or Claude persona's conversation
   *  role): it is never ended for being idle, it holds the rules once sent, and Off ends it. */
  readonly holdsSession?: boolean;
  /** This CLI's route is a held conversation session, whether it is up, starting or not started: what Off ends. */
  readonly conversationSession?: boolean;
  /** Listen for the phrases of an answer as its CLI writes them (a session that reads them early). */
  onSpeech?(listener: (phrase: string) => void): () => void;
  observeInput?(after?: number): InputObservation;
  readonly chatInputPending?: boolean;
  markChatInput?(endOffset?: number): void;
  onDecoderBlock(listener: (b: DecoderBlock) => void): () => void;
  recordChatLifecycle?(kind: string, detail: string, data?: Record<string, unknown>): void;
  /** The terminal view (PersonaModule has it): the rolling tail and the raw chunk stream. */
  readonly snapshot?: string;
  onData?(listener: (chunk: string) => void): () => void;
  resize?(cols: number, rows: number): void;
  /** The question its held session asks the user at start (PersonaModule.question). */
  readonly question?: StartQuestion;
  /** One of the three question keys, pressed by the user (PersonaModule.answerQuestion). */
  answerQuestion?(data: string): boolean;
  /** Its held session's CLI is inside its servers' 429 retry wait during the open turn, read off that CLI's own
   *  screen (the Codex session's `serverWait`); undefined otherwise. The turn outlasts it (SERVER_RETRY_OUTLAST_MS). */
  serverWait?(): ServerWait | undefined;
  /** Its held session's thread size: the input tokens of the last request its CLI recorded. */
  readonly contextTokens?: number;
  /** End the held session's open turn nobody waits on any more; false when it could not be ended. */
  abandonTurn?(): Promise<boolean>;
  /** Replace the held session with a fresh one, the persona staying On (PersonaModule.renew). */
  renew?(): Promise<void>;
}

/** A role CLI's terminal, read-only: what `/api/pty/<persona>.<role>` shows. Its one exception is a start-up
 *  question: `startQuestion` says one is up now, and `pressQuestionKey` takes one of the three keys while it is (ruling). */
interface PoolTerminal {
  readonly snapshot?: string;
  onData(listener: (chunk: string) => void): () => void;
  resize?(cols: number, rows: number): void;
  startQuestion?(): StartQuestion | undefined;
  pressQuestionKey?(data: string): boolean;
}

/** A role in the registry — adding a role is CONFIG, not new code paths. */
interface RoleConfig {
  role: string;
  /** Overview badge text (e.g. 'Conversation (mic)'). */
  label: string;
  /** How long to wait for the CLI's Reply/Skip block before failing the turn. */
  replyWaitMs: number;
  /** @deprecated Readiness now comes from the CLI screen, never a fixed boot delay. */
  bootDelayMs?: number;
  /** Stop the CLI after this long unused (RAM/CPU back to the game — this app runs
   *  while streaming). Lazy respawn on the next turn/warm. Omit = never evict. */
  idleEvictMs?: number;
  /** This role's launch from the persona's (e.g. its model tier: brain/agents/roles.ts, cli/tiers.ts). */
  launch?: (persona: PersonaConfig) => PersonaConfig;
  /**
   * The brain role its CLI is launched as (cli/providers/roleTransport: its transport, lockdown and notes), when that
   * is not the pool role's own name. Two pool roles of one brain role are two processes with two sessions: the data
   * seat's voice session (`data-voice`, launched as `data`) is never shown what the `data` session reads.
   */
  brain?: string;
  /**
   * A CORE SEAT of the companion (the brain topology: the Brain and the Data Scientist here; Chat is the
   * persona's own CLI, outside this pool). While its companion is On it is never stopped for being idle, whatever
   * `idleEvictMs` says: a helper that came back cold would hold no brief. Off, it is evicted like any other role.
   */
  core?: true;
}

export interface TurnResult {
  ok: boolean;
  reply?: string;
  /** The reply with its line breaks kept (`DecoderBlock.lines`): read only for the Brain's last-line ASKED. */
  lines?: string;
  skipped?: boolean;
  error?: string;
  /** The pool ended this turn itself because the brain changed or the persona went Off: the turn no longer owns
   *  the floor. A reader asks this field, never the words in `error`. */
  cancelled?: true;
  /** The caller's own `begin` said no when the turn's place came up: nothing was sent to the CLI. */
  withdrawn?: true;
  /** Round-trip ms (inject → reply decoded) — the latency the user feels. */
  ms: number;
  /** The form of a rules turn the pool sent (`full`, `brief`, `resend`); absent for a plain prompt. */
  form?: 'full' | 'brief' | 'resend';
  /** With `form`: false when the CLI keeps no session of its own (one process per turn), so it is sent `full` every turn. */
  held?: boolean;
}

/** What a turn the pool cancelled resolves with, in every place it cancels one. */
const cancelledTurn = (): Omit<TurnResult, 'ms'> & { ok: false; cancelled: true } =>
  ({ ok: false, cancelled: true, error: 'Brain changed; the old turn was cancelled.' });

interface PoolCliInfo {
  personaId: string;
  cliId: string;
  role: string;
  label: string;
  state: string;
  pid?: number;
  bytes: number;
  /** Latency metrics — the Overview shows these per CLI. */
  turns: number;
  lastMs: number;
  avgMs: number;
  queued: number;
  /** The question this CLI asks the user at start, while it is up: what the pages point at. */
  question?: StartQuestion;
}

interface CliPoolDeps {
  stopProcessTree?: (pid: number) => void;
  bus: EventBus;
  sessionsDir: string;
  personasDir: string;
  /** The active avatar persona — role CLIs are spawned per persona (same CLAUDE.md voice). */
  activePersona: () => PersonaConfig | undefined;
  /** Chat-safety: is chat-CLI safe mode on? Pool role CLIs get the same tool-lockdown as the
   *  main CLI — they're text-in→text-out too (the daemon persists the data summary, not the CLI). */
  safeMode?: () => boolean;
  validateBrain?: (persona: PersonaConfig) => Promise<void>;
  /** Test seam, handed to each real module: where a locked Claude terminal role's guard reads the record from (PersonaModuleDeps.claudeRecord). */
  claudeRecord?: ClaudeRecordFactory;
  /** Test seam: fake module factory. Defaults to a real PersonaModule. */
  createModule?: (persona: PersonaConfig, cwd: string) => PoolModule;
  /** The session transcript (personas/sessionTranscript): each role's decoded replies, under the persona's own id. */
  transcript?: { reply(personaId: string, role: string, text: string): void };
  /** Is this persona's companion On? Asked by the idle sweep for a `core` role. Absent: no role is held as core. */
  isOn?: (personaId: string) => boolean;
  /**
   * A role's CLI was started as a NEW process (its first start, a start after an eviction or a crash, a new launch).
   * It holds nothing of what the old one was told: whoever briefed it briefs it again (brain/spoolUp.ts). Called
   * once per start, after the process is up; a throw here is logged and never fails the turn.
   */
  onSpawn?: (role: string, personaId: string) => void;
  /** The Brain's own folders, handed to the conversation role's module only. */
  brainFolders?: () => BrainFolders | undefined;
}

/** What a role CLI was launched with; a change (e.g. a new companion CLI choice) means respawn. */
function personaLaunchKey(persona: PersonaConfig): string {
  return JSON.stringify([persona.cli?.command ?? null, persona.cli?.args ?? []]);
}

/** The CLI a runner was launched with, in plain words ("Codex", as the Brain line names it); "The CLI" for none. */
function launchedCliName(launchKey: string): string {
  const [command, args] = JSON.parse(launchKey) as [string | null, string[]];
  return command ? describeBrain({ command, args, cwd: null, env: {} }).label : 'The CLI';
}

interface RoleRunner {
  generation: number;
  cancel?: () => void;
  cfg: RoleConfig;
  personaId: string;
  module: PoolModule;
  /** The persona launch (command + args) this module was created with. */
  launchKey: string;
  /** A newer persona launch (e.g. a companion-CLI switch after a persona restart), applied
   *  inside the chain before the next turn or warm, so an in-flight turn finishes first. */
  pendingLaunch?: { persona: PersonaConfig; key: string };
  /** Serializes this role's turns — one PTY, one prompt at a time. */
  chain: Promise<unknown>;
  queued: number;
  turns: number;
  totalMs: number;
  lastMs: number;
  /** Last activity (spawn/turn/warm) — drives idle eviction. */
  lastUsedAt: number;
  /** The CLI session that holds the long rules: set only when a turn carrying them was answered by that session. */
  rules?: { module: PoolModule; session: number | undefined; briefTurns: number };
  /** Context compactions seen on this runner's PTY; a turn that spans one never counts as holding the rules. */
  compactions: number;
  /** Stops the current module's compaction watch. */
  unwatch?: () => void;
  /** A held session's answered turns, kept for a rollover. */
  carry: CarryLog;
  /** The turns the next turn carries into a fresh session; cleared once that turn's input is confirmed. */
  carryNext?: CarriedTurn[];
  /** The module whose turn was given up at its reply wait: the chain ends it before the next turn. */
  hung?: PoolModule;
  /** The rollover check waiting after a turn. */
  rollCheck?: ReturnType<typeof setTimeout>;
  rolling?: boolean;
}

/** One process per turn, with no session of its own to remember the rules. */
const perTurn = (mod: PoolModule): boolean => !!mod.submitPrompt && !mod.holdsSession;

export class CliPool {
  /** Resolve the current persona each turn; marker edits must take effect immediately. */
  responseMarkers(): { open: string; close: string; skip: string } | undefined {
    const format = this.deps.activePersona()?.responseFormat;
    return format && { open: format.openMarker, close: format.closeMarker, skip: format.skipMarker };
  }
  private readonly roles = new Map<string, RoleConfig>();
  /** Keyed `${role}:${personaId}` — a persona swap spawns fresh role CLIs. */
  private readonly runners = new Map<string, RoleRunner>();
  private readonly timers: ReturnType<typeof setInterval>[] = [];
  private disposed = false;
  private readonly replacing = new Map<string, Promise<void>>();
  private readonly speaking: SpeakingClock;

  /** Freeze this persona synchronously, drop old queued/in-flight turns, then await real exits. */
  async beginBrainReplacement(personaId: string): Promise<BrainReplacement> {
    let release!: () => void;
    const barrier = new Promise<void>(resolve => { release = resolve; });
    this.replacing.set(personaId, barrier);
    const rows = [...this.runners.values()].filter(r => r.personaId === personaId);
    const active = rows.filter(r => r.module.state === 'running' || r.module.state === 'spawning');
    const unlock = () => { if (this.replacing.get(personaId) === barrier) this.replacing.delete(personaId); release(); };
    for (const r of rows) { r.generation++; r.cancel?.(); r.pendingLaunch = undefined; r.rules = undefined; this.forgetCarry(r); }
    try {
      await Promise.all(rows.map(async r => {
        await (r.module.stopAndWait ? r.module.stopAndWait() : r.module.stop());
        await r.chain;
      }));
    } catch (error) {
      // Some roles may already be stopped. Restore their existing config before unfreezing.
      await Promise.allSettled(active.map(async r => {
        await r.module.stopAndWait?.();
        await r.module.start();
        this.spawned(r);
      }));
      unlock(); throw error;
    }
    return { release: unlock, restart: async persona => {
      const failures: string[] = [];
      for (const r of active) {
        try {
          const launched = r.cfg.launch ? r.cfg.launch(persona) : persona;
          r.module = this.createModule({ ...launched, id: `${personaId}.${r.cfg.role}` }, personaId, r.cfg.role);
          this.newSession(r);
          r.launchKey = personaLaunchKey(launched);
          await r.module.start();
          if (r.module.state !== 'running') throw Error(r.module.detail || 'CLI could not start.');
          this.spawned(r);
        } catch (error) { failures.push(`role ${r.cfg.role} did not start: ${String(error)}`); }
      }
      if (failures.length) throw Error(failures.join('; '));
    } };
  }

  constructor(private readonly deps: CliPoolDeps) {
    // Idle-eviction sweep: a role CLI unused past its idleEvictMs is stopped (RAM/CPU
    // back to the game); the runner stays registered and lazily respawns on next use.
    this.timers.push(setInterval(() => this.sweepIdle(), 60_000));
    this.speaking = new SpeakingClock(deps.bus);
  }

  /** Evict role CLIs idle past their window. Never mid-turn (queued>0 = in flight).
   *  Runs on a minute interval; `now` injectable for tests. */
  sweepIdle(now = Date.now()): void {
    for (const r of this.runners.values()) {
      if (!r.cfg.idleEvictMs || r.queued > 0) continue;
      if (r.module.state !== 'running') continue;
      // A held conversation is ended by Off, never by a quiet stretch in the middle of a stream.
      if (r.module.holdsSession) continue;
      // A core seat lives as long as its companion is On: the Brain and its helpers are one mind, up together.
      if (r.cfg.core && this.deps.isOn?.(r.personaId)) continue;
      if (now - r.lastUsedAt < r.cfg.idleEvictMs) continue;
      poolLog.info({ role: r.cfg.role, idleMs: now - r.lastUsedAt }, 'idle role CLI evicted');
      r.module.stop();
    }
  }

  /**
   * Off: end this persona's conversation, whether its session is running, still starting, or only queued to
   * start. The runner is fenced first (a turn in flight is cancelled; a warm-up or turn queued on it finds a newer
   * generation and is dropped), then its module is stopped at once and awaited. Not behind the chain: a start in
   * flight is the chain's own head, and it must not finish and run with the persona Off. The chain then waits
   * for that close, so an On that follows at once starts a new conversation only when the old tree is gone.
   * Per-turn and terminal role CLIs are left as they are.
   */
  async endConversations(personaId: string): Promise<void> {
    const owned = [...this.runners.values()].filter((r) => r.personaId === personaId && (r.module.conversationSession || r.module.holdsSession));
    await Promise.all(owned.map((r) => {
      r.generation++; r.cancel?.(); r.pendingLaunch = undefined; r.rules = undefined; this.forgetCarry(r);
      const mod = r.module;
      const closed = Promise.resolve().then(() => mod.stopAndWait ? mod.stopAndWait() : mod.stop());
      const settled = closed.catch((err) => poolLog.warn({ role: r.cfg.role, err: String(err) }, 'the conversation session did not close'));
      r.chain = r.chain.then(() => settled);
      return closed;
    }));
  }

  /** Register a role (idempotent). The registry IS the routing table. */
  registerRole(cfg: RoleConfig): void {
    this.roles.set(cfg.role, cfg);
  }

  /** Pre-spawn a role's CLI so the first turn doesn't pay spawn+boot (fire-and-forget). */
  warm(role: string): void {
    const held = this.replacing.get(this.deps.activePersona()?.id ?? '');
    if (held) { void held.then(() => this.warm(role)); return; }
    const runner = this.runnerSync(role);
    if (!runner) return;
    runner.lastUsedAt = Date.now(); // warming counts as use (don't evict a fresh warm)
    // Ride the serialized chain so a warm can't race a concurrent turn's spawn.
    const generation = runner.generation;
    runner.chain = runner.chain
      .then(() => generation === runner.generation ? this.ensureStarted(runner) : undefined)
      .then(() => poolLog.info({ role, state: runner.module.state }, 'role warmed'))
      .catch((err) => poolLog.warn({ role, err: String(err) }, 'warm failed'));
  }

  /**
   * One serialized turn against a role's CLI. Resolves with the decoded reply. NEVER
   * blocks other roles — each role has its own chain + process. Safe to fire-and-forget.
   *
   * The chain claim is a SYNCHRONOUS critical section (no await between "get the
   * runner" and "extend its chain") — same race-free-by-construction rule as
   * AvatarChannel.submit. The (async) spawn happens INSIDE the chain, so concurrent
   * submits can never interleave prompts into one PTY.
   */
  submit(role: string, prompt: string | SessionPrompt, opts: { waitMs?: number; onInputConfirmed?: () => void; awaitReadyMs?: number;
    /** Each phrase of the answer as it is written, while this turn is open; the whole answer is still the result. */
    onPhrase?: (phrase: string) => void;
    /** Asked once, when this turn's place in the chain comes up and before anything is sent. False withdraws the
     *  turn: it is never run, and the next turn goes at once. A caller with its own deadline starts its clock here. */
    begin?: () => boolean;
    /** Where the turn began (conversation's TurnTrigger), carried to a turn brain's session for the web gate
     *  (cli/providers/webGate). Absent: the turn has no web lookup. */
    origin?: string } = {}): Promise<TurnResult> {
    const held = this.replacing.get(this.deps.activePersona()?.id ?? '');
    if (held) return held.then(() => this.submit(role, prompt, opts));
    const cfg = this.roles.get(role);
    if (!cfg) return Promise.resolve({ ok: false, error: `unknown role '${role}'`, ms: 0 });
    const t: string | SessionPrompt = typeof prompt === 'string' ? (prompt ?? '').trim()
      : { full: (prompt.full ?? '').trim(), ...(prompt.brief?.trim() ? { brief: prompt.brief.trim() } : {}),
        ...(prompt.history?.trim() ? { history: prompt.history.trim() } : {}),
        ...(prompt.resend?.trim() ? { resend: prompt.resend.trim() } : {}) };
    if (!(typeof t === 'string' ? t : t.full)) return Promise.resolve({ ok: false, error: 'empty prompt', ms: 0 });
    const runner = this.runnerSync(role);
    if (!runner) return Promise.resolve({ ok: false, error: this.noPersona(), ms: 0 });

    runner.queued++;
    const generation = runner.generation;
    runner.lastUsedAt = Date.now(); // a queued turn resets the idle clock immediately
    const run = runner.chain
      .then(async () => {
        if (generation !== runner.generation) return { ...cancelledTurn(), ms: 0 };
        if (opts.begin && !opts.begin()) return { ok: false, withdrawn: true as const, error: 'The turn was withdrawn before it ran.', ms: 0 };
        await this.ensureStarted(runner);
        // A turn sent the moment its CLI was spawned (the warm-up at persona On) may wait here, in its own place
        // in the chain, for the ready prompt. Without the option a booting CLI refuses the turn, as it always has.
        if (opts.awaitReadyMs) await this.untilReady(runner, generation, opts.awaitReadyMs);
        if (generation !== runner.generation) return { ...cancelledTurn(), ms: 0 };
        return this.runTurn(runner, t, opts.waitMs ?? cfg.replyWaitMs, opts.onInputConfirmed, opts.onPhrase, opts.origin);
      })
      .finally(() => {
        runner.queued--;
        runner.lastUsedAt = Date.now(); // ...and again when the turn settles
      });
    // One bad turn never wedges the queue. A held session's turn is followed, in the chain, by its upkeep.
    runner.chain = run.then(() => this.afterTurn(runner)).catch(() => undefined);
    return run;
  }

  /** The terminal of a role CLI that already exists, by its id (`<persona>.<role>`). Looking never
   *  creates or spawns one, and the view carries no write: the CLI's only input is `submit`. */
  terminal(cliId: string): PoolTerminal | undefined {
    for (const r of this.runners.values()) {
      const m = r.module;
      if (m.id !== cliId || !m.onData) continue;
      const onData = m.onData.bind(m);
      return { get snapshot() { return m.snapshot; }, onData, resize: m.resize?.bind(m),
        startQuestion: () => m.question, pressQuestionKey: (data) => m.answerQuestion?.(data) ?? false };
    }
    return undefined;
  }

  /** All pool CLIs, role-labeled + metric'd (the Overview panel + /api/clis). EVERY
   *  registered role is listed — an unspawned one shows as `idle`, so the Overview
   *  always reflects the full role architecture (roles are lazy; visibility isn't). */
  list(): PoolCliInfo[] {
    const live = [...this.runners.values()].map((r) => ({
      personaId: r.personaId,
      cliId: r.module.id,
      role: r.cfg.role,
      label: r.cfg.label,
      state: r.module.state,
      pid: r.module.pid,
      bytes: r.module.bytesSeen,
      turns: r.turns,
      lastMs: Math.round(r.lastMs),
      avgMs: r.turns ? Math.round(r.totalMs / r.turns) : 0,
      queued: r.queued,
      ...(r.module.question ? { question: r.module.question } : {}),
    }));
    const liveRoles = new Set(live.map((c) => c.role));
    const personaId = this.deps.activePersona()?.id ?? '—';
    const idle = [...this.roles.values()]
      .filter((cfg) => !liveRoles.has(cfg.role))
      .map((cfg) => ({
        personaId,
        cliId: `${personaId}.${cfg.role}`,
        role: cfg.role,
        label: cfg.label,
        state: 'idle', // registered, not spawned yet (lazy — starts on first use or warm)
        pid: undefined,
        bytes: 0,
        turns: 0,
        lastMs: 0,
        avgMs: 0,
        queued: 0,
      }));
    return [...live, ...idle];
  }

  stopAll(): void {
    this.disposed = true;
    for (const t of this.timers) clearInterval(t);
    this.timers.length = 0;
    this.speaking.dispose();
    for (const r of this.runners.values()) { r.unwatch?.(); if (r.rollCheck) clearTimeout(r.rollCheck); r.module.stop(); }
  }

  // ── internals ────────────────────────────────────────────────────────────────

  /**
   * No persona is running. When that is because the Brain's start failed, the refusal says why, in the Brain's own
   * last words (its module's error detail, which PersonaModule recorded as `spawn_failed`): the converse door's 502
   * and the spool-up's seat line both carry it. It keeps its first words, so it is still
   * named POOL_NO_PERSONA. With no failed Brain on record it stays bare.
   */
  private noPersona(): string {
    const brain = [...this.runners.values()].find((r) => r.cfg.role === 'conversation' && r.module.state === 'error' && r.module.detail);
    return brain ? `${POOL_NO_PERSONA_ERROR}: the Brain did not start. ${brain.module.detail}` : POOL_NO_PERSONA_ERROR;
  }

  /** Find-or-create the runner SYNCHRONOUSLY (no awaits — the chain claim depends on it).
   *  The module is only CREATED here; spawning happens inside the serialized chain. */
  private runnerSync(role: string): RoleRunner | null {
    const cfg = this.roles.get(role);
    const persona = this.deps.activePersona();
    if (!cfg || !persona) return null;
    const key = `${role}:${persona.id}`;
    // Derived id → own transcript/lifecycle; the persona's own cwd → same CLAUDE.md
    // personality + the SAME response-format markers the decoder needs.
    const launched = cfg.launch ? cfg.launch(persona) : persona;
    const derived: PersonaConfig = { ...launched, id: `${persona.id}.${role}` };
    const launchKey = personaLaunchKey(launched);
    let runner = this.runners.get(key);
    if (!runner) {
      runner = { generation: 0, cfg, personaId: persona.id, module: this.createModule(derived, persona.id, role), launchKey, chain: Promise.resolve(), queued: 0, turns: 0, totalMs: 0, lastMs: 0, lastUsedAt: Date.now(), compactions: 0, carry: new CarryLog() };
      this.newSession(runner);
      this.runners.set(key, runner);
    } else if (launchKey !== runner.launchKey) {
      runner.pendingLaunch = { persona: derived, key: launchKey };
    } else {
      runner.pendingLaunch = undefined;
    }
    return runner;
  }

  /** The role goes with the module: with the persona's brain it decides the CLI's transport (cli/providers/roleTransport). */
  private createModule(derived: PersonaConfig, personaId: string, poolRole: string): PoolModule {
    const cwd = `${this.deps.personasDir}/${personaId}`;
    const role = this.roles.get(poolRole)?.brain ?? poolRole; // the brain role it is launched as (`RoleConfig.brain`)
    return this.deps.createModule?.(derived, cwd) ??
      new PersonaModule({ persona: derived, role, cwd, bus: this.deps.bus, sessionsDir: this.deps.sessionsDir, safeMode: this.deps.safeMode, validateBrain: this.deps.validateBrain, stopProcessTree: this.deps.stopProcessTree, claudeRecord: this.deps.claudeRecord,
        ...(role === 'conversation' && this.deps.brainFolders ? { brainFolders: this.deps.brainFolders } : {}),
        ...(this.deps.transcript ? { transcriptReply: (text: string) => this.deps.transcript!.reply(personaId, poolRole, text) } : {}) });
  }

  /** Spawn the runner's CLI if it isn't up. Runs INSIDE the serialized chain. A pending
   *  persona launch replaces the old CLI first, so the next turn runs on the new choice. */
  private async ensureStarted(runner: RoleRunner): Promise<void> {
    const next = runner.pendingLaunch;
    if (next) {
      runner.pendingLaunch = undefined;
      poolLog.info({ role: runner.cfg.role, personaId: runner.personaId }, 'persona launch changed; respawning role CLI');
      const old = runner.module;
      await (old.stopAndWait ? old.stopAndWait() : old.stop());
      runner.module = this.createModule(next.persona, runner.personaId, runner.cfg.role);
      this.newSession(runner);
      this.forgetCarry(runner);
      runner.launchKey = next.key;
    }
    if (runner.module.state === 'running' || runner.module.state === 'spawning') return;
    poolLog.info({ role: runner.cfg.role, personaId: runner.personaId }, 'starting role CLI');
    runner.rules = undefined; // a fresh spawn is a fresh session: it has read no rules
    await runner.module.start();
    this.spawned(runner);
  }

  /** A role's CLI is up as a new process: tell whoever briefs it (`CliPoolDeps.onSpawn`). A CLI that did not come up tells nobody. */
  private spawned(runner: RoleRunner): void {
    if (runner.module.state !== 'running' && runner.module.state !== 'spawning') return;
    try { this.deps.onSpawn?.(runner.cfg.role, runner.personaId); }
    catch (err) { poolLog.warn({ role: runner.cfg.role, err: String(err) }, 'the spawn hook threw'); }
  }

  /** The runner has a new module: no session of it holds the rules yet, and its PTY is watched for a compaction. */
  private newSession(runner: RoleRunner): void {
    runner.rules = undefined;
    runner.unwatch?.();
    runner.unwatch = undefined;
    const mod = runner.module;
    // The banner is Claude's own wording, read off a Claude terminal role's output. A held session's feed, Codex's
    // or Claude's, is its real screen (Open CLI): the prompt, the stream context and the answers, repainted on every
    // reply. Words standing there are not a compaction, so that screen is not watched at all. What a held session's
    // own compaction looks like is read from its record, when that is built; until then the
    // rules go again every RULES_RESEND_EVERY_TURNS turns, and a Claude session's notes are its system prompt.
    if (mod.conversationSession || mod.holdsSession) return;
    let tail = '';
    runner.unwatch = mod.onData?.((chunk) => {
      // The kept tail plus the WHOLE chunk is tested; only then is it cut to the tail kept for the next chunk.
      const seen = tail + chunk;
      tail = seen.slice(-COMPACTION_TAIL_CHARS);
      if (runner.module !== mod || !COMPACTION_BANNER.test(screenText(seen).replace(/\s+/g, ''))) return;
      tail = '';
      runner.compactions++;
      if (runner.rules) poolLog.info({ role: runner.cfg.role }, 'context compaction seen; the rules go again with the next turn');
      runner.rules = undefined;
    });
  }

  /** The CLI session a module is on now: its own start count where it reports one. */
  private sessionOf(mod: PoolModule): number | undefined {
    try { return mod.observeInput?.().session; } catch { return undefined; }
  }

  /**
   * Which form of a rules turn this session gets. The pointer form goes only to a PTY session known to hold the
   * rules: the same module, the same start, no compaction seen since, and fewer than the cadence's turns on the
   * pointer. A turn brain (one process per turn, no session of its own) always gets the rules; a turn brain's held
   * conversation session is a session like any other, told apart by its own start count.
   */
  private rulesForm(runner: RoleRunner, prompt: SessionPrompt): 'full' | 'brief' | 'resend' {
    const mod = runner.module, held = runner.rules;
    if (!prompt.brief || perTurn(mod) || !held) return 'full';
    if (held.module !== mod || held.session !== this.sessionOf(mod)) return 'full';
    if (held.briefTurns < RULES_RESEND_EVERY_TURNS - 1) return 'brief';
    // The cadence: the same session, so it holds the turn's other blocks; only the rules go again.
    return prompt.resend ? 'resend' : 'full';
  }

  /** Off, a brain replacement, a new launch: the conversation that follows starts with nothing carried. */
  private forgetCarry(runner: RoleRunner): void {
    runner.carry.clear();
    runner.carryNext = undefined;
    runner.hung = undefined;
    if (runner.rollCheck) clearTimeout(runner.rollCheck);
    runner.rollCheck = undefined;
  }

  /**
   * A held session's upkeep after each turn, in the chain, so the next turn waits for it. A turn given
   * up at its reply wait is ended in its CLI; one that cannot be ended is recycled, so no later turn is refused for it.
   * Then the rollover check is set.
   */
  private async afterTurn(runner: RoleRunner): Promise<void> {
    const hung = runner.hung;
    runner.hung = undefined;
    const mod = runner.module;
    if (!mod.holdsSession) return;
    if (hung === mod && mod.abandonTurn) {
      let ended = false;
      try { ended = await mod.abandonTurn(); } catch (err) { poolLog.warn({ role: runner.cfg.role, err: String(err) }, 'the abandoned turn could not be ended'); }
      if (ended) poolLog.info({ role: runner.cfg.role }, 'the abandoned turn was ended; the session takes the next turn');
      else await this.roll(runner, 'hung_turn');
    }
    if (!mod.renew) return;
    if (runner.rollCheck) clearTimeout(runner.rollCheck);
    runner.rollCheck = setTimeout(() => this.checkRoll(runner, runner.generation), ROLLOVER_SPEECH_GRACE_MS);
  }

  /** Roll the held session over once its thread passes the budget: only between turns (none open, none queued) and
   *  never while the companion is speaking. A turn arriving meanwhile resets the check when it settles. */
  private checkRoll(runner: RoleRunner, generation: number): void {
    runner.rollCheck = undefined;
    if (this.disposed || runner.rolling || generation !== runner.generation) return;
    const now = Date.now(), speaking = this.speaking.speakingUntil(runner.personaId);
    if (speaking > now) { runner.rollCheck = setTimeout(() => this.checkRoll(runner, generation), speaking - now + 50); return; }
    const mod = runner.module, tokens = mod.contextTokens;
    if (runner.queued > 0 || inputBlock(mod) || !mod.renew || tokens === undefined || tokens < ROLLOVER_INPUT_TOKENS) return;
    runner.rolling = true;
    runner.chain = runner.chain
      .then(() => (generation === runner.generation && runner.module === mod ? this.roll(runner, 'token_budget') : undefined))
      .catch(() => undefined)
      .finally(() => { runner.rolling = false; });
  }

  /** The held session is replaced by a fresh one (the module's renewal, the persona staying On). The fresh one gets the
   *  full rules, its briefer is told it is new (the persona brief and the memory load go again, as at any start), and
   *  its first turn carries the last turns verbatim. */
  private async roll(runner: RoleRunner, reason: 'token_budget' | 'hung_turn'): Promise<void> {
    const mod = runner.module, tokens = mod.contextTokens, carried = runner.carry.turns();
    try { await mod.renew!(); } catch (err) {
      runner.rules = undefined;
      poolLog.warn({ role: runner.cfg.role, reason, err: String(err) }, 'the held session could not roll over');
      return;
    }
    runner.rules = undefined;
    runner.carryNext = carried.length ? carried : undefined;
    poolLog.info({ role: runner.cfg.role, reason, tokens, carried: carried.length }, 'the held session rolled over to a fresh one');
    this.spawned(runner);
  }

  /** Wait while the CLI is only STARTING (booting to its ready prompt). A blocked CLI (the trust prompt, held
   *  input) is not waited for: only the user clears those, and the turn then fails with that reason. */
  private async untilReady(runner: RoleRunner, generation: number, maxMs: number): Promise<void> {
    const deadline = Date.now() + maxMs;
    while (generation === runner.generation && runner.module.state === 'running' &&
        runner.module.readiness?.state === 'starting' && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, READINESS_POLL_MS));
    }
  }

  private runTurn(runner: RoleRunner, turn: string | SessionPrompt, waitMs: number, onInputConfirmed?: () => void, onPhrase?: (phrase: string) => void, origin?: string): Promise<TurnResult> {
    const mod = runner.module;
    // Chosen here, inside the chain and after any respawn, so the form always matches the session that reads it.
    const form = typeof turn === 'string' ? undefined : this.rulesForm(runner, turn);
    const prompt = typeof turn === 'string' ? turn : form === 'brief' ? turn.brief! : form === 'resend' ? turn.resend! : turn.full;
    // A turn brain is sent `prompt` and keeps this form of it in the history it replays; never the long rules twice.
    const kept = typeof turn === 'string' ? undefined : turn.history ?? turn.brief;
    // A fresh session after a rollover: its first turn carries the last turns before it.
    const carried = mod.holdsSession ? runner.carryNext : undefined;
    const sentText = carried ? withCarry(prompt, carried) : prompt;
    const submitPrompt = mod.submitPrompt;
    const sent = { session: this.sessionOf(mod), compactions: runner.compactions, held: runner.rules, keeps: !perTurn(mod) };
    // A CLI that stopped with a reason of its own (a safety refusal, a failed start) gives that reason, word for word.
    if (mod.state === 'error' && mod.detail) {
      mod.recordChatLifecycle?.('reply_skipped', mod.detail, { role: runner.cfg.role, reason: 'not_ready' });
      return Promise.resolve({ ok: false, error: mod.detail, ms: 0 });
    }
    const blocked = inputBlock(mod) ?? (mod.chatInputPending ? 'persona_turn_unsettled: waiting for a fresh empty CLI input box' : undefined);
    if (blocked) {
      mod.recordChatLifecycle?.('reply_skipped', blocked, { role: runner.cfg.role, reason: 'not_ready' });
      return Promise.resolve({ ok: false, error: `${POOL_NOT_READY_PREFIX} (${blocked})`, ms: 0 });
    }
    const t0 = Date.now();
    return new Promise<TurnResult>((resolve) => {
      let settled = false;
      let timer: ReturnType<typeof setTimeout> | null = null;
      let unsubscribe: () => void = () => undefined;
      let unwatchState: () => void = () => undefined;
      let unhear: () => void = () => undefined;
      let submitConfirmed = !mod.observeInput;
      let pendingBlock: DecoderBlock | undefined;
      const settle = (result: Omit<TurnResult, 'ms'>) => {
        if (settled) return;
        settled = true;
        runner.cancel = undefined;
        if (timer) clearTimeout(timer);
        unsubscribe();
        unwatchState();
        unhear();
        const ms = Date.now() - t0;
        if (result.ok) {
          runner.turns++;
          runner.totalMs += ms;
          runner.lastMs = ms;
          if (mod.holdsSession && !result.skipped && result.reply) runner.carry.push({ said: kept ?? prompt, answer: result.reply });
        }
        if (form) {
          // The session holds the rules only on evidence: this turn was answered by the session it was sent to, with
          // no compaction in between. Anything else (a failed or cancelled turn, a respawn, a compaction) forgets, so
          // the next turn carries them again. A turn brain never holds them.
          const same = result.ok && !perTurn(mod) && runner.module === mod && this.sessionOf(mod) === sent.session && runner.compactions === sent.compactions;
          if (!same) runner.rules = undefined;
          else if (form === 'full' || form === 'resend') runner.rules = { module: mod, session: sent.session, briefTurns: 0 };
          else if (runner.rules && runner.rules === sent.held) runner.rules.briefTurns++;
          else runner.rules = undefined;
        }
        resolve({ ...result, ms, ...(form ? { form, held: sent.keeps } : {}) });
      };
      runner.cancel = () => settle(cancelledTurn());
      // The seam for streamed speech: this turn, and only while it is open, hears its CLI's phrases.
      if (onPhrase && mod.onSpeech) unhear = mod.onSpeech((phrase) => { if (!settled) onPhrase(phrase); });
      // A CLI that stops in the middle of the turn ends it at once, with its reason; the reply timer is not waited out.
      unwatchState = this.deps.bus.subscribe((event) => {
        if (event.type === 'persona.state' && event.personaId === mod.id && event.state === 'error') {
          settle({ ok: false, error: event.detail || 'the CLI stopped before it answered' });
        }
      });

      const receiveBlock = (block: DecoderBlock) => {
        if (!submitConfirmed) { pendingBlock ??= block; return; }
        mod.markChatInput?.(block.endOffset);
        if (block.kind === 'reply') {
          mod.recordChatLifecycle?.('reply_drafted', `${runner.cfg.role} reply (${block.text.length} chars)`, {
            role: runner.cfg.role,
            textLen: block.text.length,
          });
          settle({ ok: true, reply: block.text.trim(), ...(block.lines ? { lines: block.lines } : {}) });
        } else {
          settle({ ok: true, reply: '', skipped: true });
        }
      };
      unsubscribe = mod.onDecoderBlock(receiveBlock);

      // The reply wait. A CLI still inside its servers' 429 retry wait is outlasted, never given up on (STAGE 2); a
      // turn that ends on such a wait says so in the plain busy line, never the timeout.
      let outlasting = false;
      const giveUp = () => {
        if (settled) return;
        let wait: ServerWait | undefined;
        try { wait = mod.serverWait?.(); } catch { wait = undefined; }
        const left = wait && !wait.gaveUp ? wait.since + SERVER_RETRY_OUTLAST_MS - Date.now() : 0;
        if (wait && left > 0) {
          if (!outlasting) poolLog.info({ role: runner.cfg.role, attempt: wait.attempt, of: wait.of }, 'the CLI is waiting out its servers (429); the turn waits with it');
          outlasting = true;
          timer = setTimeout(giveUp, Math.min(left, SERVER_WAIT_CHECK_MS));
          return;
        }
        mod.markChatInput?.();
        mod.recordChatLifecycle?.('reply_skipped', wait ? `${runner.cfg.role} servers busy (429, try ${wait.attempt}/${wait.of})` : `${runner.cfg.role} timeout (${waitMs}ms)`, {
          role: runner.cfg.role,
          reason: wait ? 'server_busy' : 'decoder_timeout',
        });
        // A held session's turn stays open in its CLI after this: the chain ends it before the next turn (afterTurn).
        if (mod.abandonTurn) runner.hung = mod;
        settle({ ok: false, error: wait ? wait.line : noAnswerYetLine(launchedCliName(runner.launchKey)) });
      };
      timer = setTimeout(giveUp, waitMs);

      void injectPrompt({ write: (d) => mod.write(d), id: mod.id,
        submitPrompt: submitPrompt && ((text) => submitPrompt(text, kept || origin ? { ...(kept ? { history: kept } : {}), ...(origin ? { origin } : {}) } : undefined)),
        inputBlock: (pendingText) => settled ? 'persona_input_not_ready: turn ended' : inputBlock(mod, pendingText),
        observeInput: mod.observeInput?.bind(mod), onInput: () => mod.markChatInput?.() }, sentText).then(() => {
        if (carried && runner.carryNext === carried) runner.carryNext = undefined;
        if (settled) return;
        submitConfirmed = true;
        onInputConfirmed?.();
        if (pendingBlock && !settled) receiveBlock(pendingBlock);
      }).catch((err) => {
        if (settled) return;
        mod.recordChatLifecycle?.('reply_skipped', String(err), { role: runner.cfg.role, reason: 'inject_failed' });
        settle({ ok: false, error: err instanceof Error ? err.message : 'inject failed' });
      });
    });
  }
}
