/**
 * The shared turn transport for non-interactive brains (Codex, Grok): one process per turn,
 * the prompt as UTF-8 data (stdin or a private prompt file, never argv or a shell), structured
 * output read line by line, and only a completed assistant answer published. Each persona and
 * role owns one session: bounded history (a turn's short form where it has one), overlap refused,
 * a stopped turn's late answer dropped. Where the CLI writes a record of each turn (Codex), a completed answer is
 * held until that record vouches for it (`TurnProtocol.recordCheck`); a stop sends it to nobody. A stop that keeps
 * the role (a call in an otherwise verified turn) ends that one turn and the next is taken in a fresh process; a
 * failed turn's record is still asked for a call, so the call is counted.
 */
import { spawn, spawnSync, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { buildPersonaEnv } from '../personaEnv.js';
import { noAnswerYetLine, SAFETY_STOPPED_TURN, retryWaitSeconds, serverRefusal, serverRefusalLine } from './conversation/refusal.js';
import { frameTurn } from './turnPrompt.js';
import { webLookupRefusal } from './webGate.js';
import type { TurnProtocol, TurnSession as TurnSessionContract, TurnSessionOptions, TurnStop, TurnSubmitOptions, TurnVerdict } from './types.js';

export const TURN_TIMEOUT_MS = 40_000;
const OUTPUT_LIMIT = 512 * 1024;
/** How many answered turns a session replays, counted in the short form a spoken turn keeps. */
export const HISTORY_TURNS = 7;
/**
 * One kept spoken turn, measured with the turn history: the short-form prompt (744 characters with
 * no stream context), a fenced stream context of about 410, an answer of about 160 and the two role labels.
 * Re-derive it when the pointer line or the spoken turn's wording in cli/pty/inject.ts changes.
 */
export const SHORT_TURN_CHARS = 1_340;
/**
 * The history cap, in characters: seven short-form turns (9,380). It was 16,000 while a kept turn held both long
 * rules and seven of those fit; with the short form the same seven turns need this much, and every turn past the
 * seventh is that much lighter. A longer stream context or longer answers keep fewer turns.
 */
export const HISTORY_LIMIT = HISTORY_TURNS * SHORT_TURN_CHARS;
const DIAGNOSTIC_LIMIT = 4_000;
const CLOSE_TIMEOUT_MS = 3_000;
/** How a stopped turn reads on the persona's page: the reason, and that nothing of the answer was used. */
const stoppedTurn = (stop: TurnStop): string => `${SAFETY_STOPPED_TURN} ${stop.reason} The reply was not used.`;

/** Same bounded Windows tree kill as the host's toolProcess; called only with a live owned handle. */
export function killPersonaProcess(pid: number | undefined, fallback: () => void): void {
  if (process.platform !== 'win32' || !pid) { fallback(); return; }
  const result = spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], {
    windowsHide: true, timeout: CLOSE_TIMEOUT_MS, stdio: 'ignore',
  });
  if (result.status !== 0) {
    try { process.kill(pid, 0); } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ESRCH') return;
    }
    throw Error('The old CLI process tree could not be stopped.');
  }
}

export class TurnSession implements TurnSessionContract {
  private child: ChildProcessWithoutNullStreams | null = null;
  private history = '';
  private generation = 0;
  private active = false;
  /** A closed turn's answer is waiting on its record: the turn is not over, and no other may begin. */
  private settling = false;
  private closed: Promise<void> = Promise.resolve();
  get busy(): boolean { return this.active || this.settling; }
  get pid(): number | undefined { return this.child?.pid; }

  constructor(private readonly protocol: TurnProtocol, private readonly options: TurnSessionOptions) {}

  async submit(prompt: string, options?: TurnSubmitOptions): Promise<void> {
    const { name } = this.protocol;
    // What the history keeps of this turn once it is answered: its short form where the caller gave one, so a
    // turn's long rules are read once, as the current message, and never replayed.
    const kept = options?.history?.trim() ? options.history : prompt;
    if (this.active || this.settling || this.child) throw Error(`${name} is still answering or closing the previous turn.`);
    this.active = true;
    const generation = ++this.generation;
    let promptFile: string | null = null;
    try {
      // A private empty working root: no project config, rules or skills can supply tools.
      // The instructions are read by the daemon, never by a tool.
      const cwd = join(this.options.cwd, this.protocol.workDir);
      await mkdir(cwd, { recursive: true });
      // cli.env cannot inject another config, startup hook, proxy or API key; the guard env wins.
      const env = { ...buildPersonaEnv(process.env, {}), ...this.protocol.env };
      // The record check reads the CLI's home from the very environment the process is launched with.
      const record = this.protocol.recordCheck?.({ cwd, began: Date.now(), env });
      const instructions = await readFile(resolve(this.options.cwd, this.options.instructionFile), 'utf8')
        .catch((error: NodeJS.ErrnoException) => { if (error.code === 'ENOENT') return ''; throw error; });
      if (generation !== this.generation) return;
      // The web gate reads the outside text this process will be given: the replayed history and this turn's prompt.
      const grant = { web: !webLookupRefusal({ role: this.options.role, origin: options?.origin, text: `${this.history}\n${prompt}` }) };
      const framed = this.protocol.promptBody
        ? this.protocol.promptBody({ instructions, format: this.options.format, history: this.history, message: prompt, preface: this.options.preface, web: grant.web })
        : frameTurn(instructions, this.options.format, this.history, prompt, this.options.preface, grant.web);
      const body = Buffer.from(this.protocol.sanitize?.(framed) ?? framed, 'utf8');
      if (this.protocol.delivery === 'file') {
        promptFile = join(cwd, `turn-${randomUUID()}.txt`);
        await writeFile(promptFile, body, { mode: 0o600 });
        if (generation !== this.generation) { void rm(promptFile, { force: true }); return; }
      }
      const child = spawn(this.options.command, this.protocol.args(this.options.args, promptFile, grant), {
        cwd, env, shell: false, windowsHide: true, detached: process.platform !== 'win32', stdio: ['pipe', 'pipe', 'pipe'],
      });
      this.child = child;
      this.closed = new Promise<void>(resolve => {
        const exited = () => {
          if (this.child === child) { this.child = null; this.active = false; }
          resolve();
        };
        child.once('exit', exited); child.once('close', exited);
      });
      let pending = '', diagnostic = '', bytes = 0, reply = '', completed = false, failure = '';
      /** The safety stop that ended this turn, read off its own output. */
      let stopped: TurnStop | undefined;
      const stop = (why: string) => {
        failure ||= why;
        try { this.killChild(child); } catch (error) { this.options.onError(String(error)); }
      };
      // No answer in the wait: plainly so, with the likely cause (refusal.ts).
      const timer = setTimeout(() => stop(noAnswerYetLine(name)), TURN_TIMEOUT_MS);
      child.once('exit', () => clearTimeout(timer));
      const consume = (line: string) => {
        if (!line.trim() || failure) return;
        let event: unknown;
        try { event = JSON.parse(line); } catch { stop(`${name} returned an unreadable event.`); return; }
        if (!event || typeof event !== 'object') return;
        record?.note(event as Record<string, unknown>);
        const signal = this.protocol.read(event as Record<string, unknown>, grant);
        if (signal.stop) { stopped = signal.stop; stop(stoppedTurn(signal.stop)); return; }
        if (signal.refuse) { stop(signal.refuse); return; }
        if (signal.reply !== undefined) reply = signal.reply;
        if (signal.completed) completed = true;
        // The CLI's servers turned the turn away, or it is retrying them: it would wait for minutes and answer
        // nothing. The turn stops now, in plain words; any other failure keeps its own way.
        const turnedAway = signal.failure ? serverRefusal(signal.failure) : undefined;
        if (turnedAway) { failure = serverRefusalLine(name, turnedAway, retryWaitSeconds(signal.failure)); stop(failure); return; }
        if (signal.failure) failure = signal.failure;
        // Display only, after the safety reading: a window that cannot draw never touches the turn.
        try { this.options.onEvent?.(event as Record<string, unknown>); } catch { /* the window's problem, not the turn's */ }
      };
      child.stdout.setEncoding('utf8');
      child.stdout.on('data', (chunk: string) => {
        bytes += Buffer.byteLength(chunk);
        if (bytes > OUTPUT_LIMIT) { stop(`${name} output exceeded its limit.`); return; }
        pending += chunk;
        let end: number;
        while ((end = pending.indexOf('\n')) >= 0) { consume(pending.slice(0, end)); pending = pending.slice(end + 1); }
      });
      child.stderr.setEncoding('utf8');
      child.stderr.on('data', (chunk: string) => { diagnostic = (diagnostic + chunk).slice(-DIAGNOSTIC_LIMIT); });
      child.stdin.on('error', () => { /* close/error owns the outcome */ });
      child.once('error', () => { failure ||= `${name} could not start. Check its installation. ${this.protocol.signIn}`; });
      child.once('close', code => {
        clearTimeout(timer);
        if (promptFile) void rm(promptFile, { force: true });
        // A turn stopped from outside tells nobody anything; its record is still asked, so it does not stay behind.
        if (generation !== this.generation) { void record?.failed().catch(() => undefined); return; }
        this.child = null; this.active = false;
        consume(pending);
        const failed = !!stopped || code !== 0 || !completed || !reply || !!failure;
        const tellFailure = () => {
          const signIn = this.protocol.signInPattern.test(diagnostic + failure) ? ` ${this.protocol.signIn}` : '';
          this.options.onError((failure || `${name} did not return a completed answer.`) + signIn, diagnostic.trim() || undefined);
        };
        const release = () => {
          this.history = (this.history + `\nUser: ${kept}\nAssistant: ${reply}\n`).slice(-HISTORY_LIMIT);
          this.options.onReply(reply);
        };
        /** A stop is counted once; then the turn ends: dropped when the role is kept, a safety stop when not. */
        const refuse = (stop: TurnStop, keepsRole: boolean | undefined) => {
          this.options.onRefused?.(stop);
          if (keepsRole && this.options.onDropped) this.options.onDropped(stop);
          else this.options.onError(stoppedTurn(stop));
        };
        if (!record) {
          if (stopped) refuse(stopped, false);
          else if (failed) tellFailure();
          else release();
          return;
        }
        // The answer is held until the CLI's own record vouches for the turn; a failed turn's record is asked for a
        // call. The turn is not over while either is being read.
        this.settling = true;
        const asked: Promise<TurnVerdict> = failed
          ? record.failed().catch((): TurnVerdict => ({}))
          : record.verdict(reply).catch((): TurnVerdict => ({ stop: { reason: `${name}'s record of this turn could not be checked.`, what: 'a record check that failed' } }));
        void asked.then((verdict) => {
          if (generation !== this.generation) return; // stopped meanwhile: nothing is delivered or counted
          this.settling = false;
          if (verdict.recordLeft) this.options.onRecordLeft?.();
          // The stream's own stop is the one count; it keeps the role when the record's tool list was the measured one.
          if (stopped) { refuse(stopped, verdict.surfaceOk); return; }
          if (failed) { if (verdict.stop) this.options.onRefused?.(verdict.stop); tellFailure(); return; }
          if (!verdict.stop) { release(); return; }
          refuse(verdict.stop, verdict.keepsRole);
        });
      });
      if (this.protocol.delivery === 'stdin') child.stdin.end(body);
      else child.stdin.end();
    } catch (error) {
      if (promptFile) void rm(promptFile, { force: true });
      if (generation === this.generation) this.active = false;
      throw error;
    }
  }

  private killChild(child: ChildProcessWithoutNullStreams): void {
    killPersonaProcess(child.pid, () => {
      try { if (child.pid) process.kill(-child.pid, 'SIGTERM'); else child.kill(); }
      catch { child.kill(); }
    });
  }

  stop(): void { ++this.generation; if (this.child) this.killChild(this.child); this.active = false; this.settling = false; this.history = ''; }

  async stopAndWait(timeoutMs = CLOSE_TIMEOUT_MS): Promise<void> {
    this.stop();
    if (!this.child) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([this.closed, new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(Error(`${this.protocol.name} process has not exited; the brain was not replaced.`)), timeoutMs);
      })]);
    } finally { clearTimeout(timer); }
  }
}
