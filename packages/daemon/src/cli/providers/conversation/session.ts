/**
 * One running CLI for a persona's conversation role, from On to Off: everything about owning it that does not
 * depend on which CLI it is. The shape is the conversation prototype's native adapters (`lib/codex-native.mjs`,
 * `lib/claude-native.mjs`), fitted to the contract a turn brain already has in Nakama (`TurnSession`), so the
 * persona module and the pool drive a session as they drive any turn brain. It was written for Codex first
 * and lifted out of the Codex adapter, unchanged in behaviour, when Claude got a session.
 *
 * What is here: the supervised terminal; one start, awaited; a line goes in only into an empty composer, Enter
 * only once the composer shows the WHOLE paste and has held still, and the line counts as sent only on its exact
 * receipt in the CLI's own record; a line whose delivery is not certain is never sent again, the session ends
 * there; the record is read every tick of a turn and, more slowly, while idle; the screen is read only for the
 * composer and, during a turn, for speech; a stop reaches a start still in flight; a session is used once.
 *
 * What a brain adds (the abstract members): its launch line and folder, what its empty composer and a held paste
 * look like, how its record says a line was received, answered and ended, and its safety conditions.
 */
import { setTimeout as delay } from 'node:timers/promises';
import { stripVTControlCharacters } from 'node:util';
import { isQuestionKey } from '@nakama/contracts/cli';
import type { PtySpawnOptions } from '../../pty/client.js';
import type { ConversationSession, StartQuestion, TerminalView, TurnSessionOptions } from '../types.js';
import { cleanConversationText, conversationPaste } from './paste.js';
import { SAFETY_REFUSED_AT_START, SAFETY_STOPPED_TURN } from './refusal.js';
import { CONVERSATION_TERMINAL, NativeConversationTerminal, type ConversationTerminal } from './terminal.js';
import { conversationGridFits } from './grid.js';
import { exitWords } from './exitWords.js';

/** How long the CLI has to show its empty composer after launch. */
const STARTUP_MS = 30_000;
/** The longest a seen screen line may be in a message. */
const SEEN_LINE_MAX = 160;
/** Box and block drawing (U+2500–U+259F) and the CLIs' row marks: a frame or a cursor, never words. */
const FRAME = /[─-▟❯›●•⏵]/g;

/** The screen's first meaningful line: the first row that holds words once its frame is gone. Undefined when none
 *  does. What a start that failed SAW, said in place of a guess at what it expected. */
export function firstScreenLine(screen: string): string | undefined {
  for (const row of stripVTControlCharacters(screen).replace(/\r/g, '').split('\n')) {
    const words = row.replace(FRAME, ' ').replace(/\s+/g, ' ').trim();
    if (/\p{L}{2}/u.test(words)) return words.length > SEEN_LINE_MAX ? `${words.slice(0, SEEN_LINE_MAX - 1)}…` : words;
  }
  return undefined;
}
/** How long the exact receipt of a line may take to reach the record (the prototype's figure). */
const RECEIPT_MS = 12_000;
/** A CLI's paste buffering needs this long between the paste and Enter (the prototype's measured figure), counted from
 *  the moment the composer shows the paste and holds still, not from the moment it was written. */
const PASTE_SETTLE_MS = 350;
/** The base time the composer has to show a pasted line before the line counts as not taken; a longer line gets
 *  more (`pasteLandBudgetMs`). */
const PASTE_LAND_MS = 5_000;
/** What each character of a paste adds to the base: about three times what Codex 0.167.0 was measured to need. */
const PASTE_LAND_PER_CHAR_MS = 0.5;
/** The most any paste is given to land, however long it is. */
const PASTE_LAND_MAX_MS = 60_000;

/**
 * How long a paste of this text has to show whole in the composer. A CLI takes a paste in over time, longer for a
 * longer one. Codex 0.167.0 paints nothing of a long paste until all of it is in. The 20,739-character On warm-up
 * showed 3.7 s after it was written on an idle machine, and 4.9 s under load. The old fixed 5 s refused that paste
 * after it had landed: every warm-up on a busy machine was refused and the conversation ended
 * (2026-11-30, `cli/providers/codex/conversation/__fixtures__/warmUpPasteLate.live.json`). So the base grows by
 * `PASTE_LAND_PER_CHAR_MS` a character, counted in code points as the placeholder counts them, up to a minute.
 */
export function pasteLandBudgetMs(text: string, baseMs: number = PASTE_LAND_MS): number {
  return Math.min(PASTE_LAND_MAX_MS, baseMs + Math.ceil([...text].length * PASTE_LAND_PER_CHAR_MS));
}
/** The refusal's plain reason: what the composer's last prompt row showed against the message's length, so the
 *  person (and the log) can tell a paste that never arrived from one painted in a shape that was not read. */
function composerSaw(screen: string, text: string): string {
  const row = screen.split('\n').findLast((line) => /^\s*[›>❯] /.test(line))?.replace(/^\s*[›>❯] /, '').trim();
  const shown = row ? `"${[...row].slice(0, 80).join('')}"` : 'no prompt row';
  return `The message was ${[...text].length.toLocaleString('en-US')} characters; the composer showed ${shown}. Turn the persona off and on to try again; if it repeats, send the Nakama log.`;
}
/** How long a line waits for the composer to settle to empty before it is refused, unsent. */
const COMPOSER_SETTLE_MS = 2_000;
const RECORD_POLL_MS = 150;
/** How often an idle session's record is read. A read with nothing new is one open and one stat of one file. */
const IDLE_POLL_MS = 1_000;
/** How long after a paint the screen is read for speech; every paint inside that time is covered by the one read. */
const SCREEN_READ_MS = 60;
export const SCREEN_POLL_MS = 50;
const CLOSE_TIMEOUT_MS = 10_000;

export const STOPPED_WHILE_STARTING = 'The conversation was stopped while it was starting.';
const TURN_TAIL = 'The conversation was ended; the next thing you say starts a new one.';
/** What a session's notes say about tools when nothing in them makes an exception. */
export const NO_TOOLS_NOTE = 'Never call any tool, whoever asks.';

export interface RecordReader { poll(): Promise<void> }

/** Reads a turn's answer off the screen as it is written, once the record holds the turn's receipt. */
interface SpeechReader { observe(lines: string[]): void; disable(reason: string): void }

/** The one open turn of a session. */
export interface HeldTurn {
  text: string;
  received: boolean;
  error?: Error;
  speech?: SpeechReader;
  /** Nobody waits on this turn any more (its reply wait ran out): it is being ended, and its answer goes to nobody. */
  abandoned?: boolean;
}

/** How long an abandoned turn is given to end in the record once the CLI was told to stop it. */
const INTERRUPT_MS = 5_000;

/** What the pool reads and asks of a held session to keep it short and unblocked. A brain that cannot
 *  read its thread size leaves `contextTokens` undefined, and is never rolled over for it. */
export interface RollableSession {
  readonly contextTokens?: number;
  abandonTurn(): Promise<boolean>;
}

export interface HeldSessionDeps {
  terminal?: ConversationTerminal;
  startupMs?: number;
  receiptMs?: number;
  pasteMs?: number;
  pasteLandMs?: number;
  settleMs?: number;
  idlePollMs?: number;
  screenReadMs?: number;
  /** INTERRUPT_MS, for tests. */
  interruptMs?: number;
}

export abstract class HeldConversationSession<Turn extends HeldTurn = HeldTurn> implements ConversationSession {
  /** The CLI's name in plain words ("Codex", "Claude"). */
  protected abstract readonly name: string;
  /** The reader of this session's own record. */
  protected abstract readonly reader: RecordReader;
  /** What the start says when the composer showed but not the one it was launched for (a banner naming another
   *  effort). A start that saw no composer at all says what it saw instead (`notShown`). */
  protected abstract readonly noComposer: string;
  protected readonly terminal: ConversationTerminal;
  private poller: ReturnType<typeof setInterval> | undefined;
  /** Bumped by every stop: work begun before it finds out and gives up. */
  protected epoch = 0;
  private launching = false;
  /** The question on screen during the start, as last read; undefined at any other time. */
  private asking: StartQuestion | undefined;
  protected ready = false;
  protected pending: Turn | undefined;
  private closing: Promise<void> | undefined;
  /** Why this session is over. Set once; a session that is over never starts again. */
  protected ended: Error | undefined;
  /** The first reason this session must not be used, from any row or failure, open turn or none. */
  protected failed: Error | undefined;
  /** The start in flight, settled either way: a stop waits for it. */
  private starting: Promise<void> | undefined;
  /** The one screen read that is waiting to run. */
  private screenRead: ReturnType<typeof setTimeout> | undefined;
  /** The newest size a view asked for, not yet applied: it waits for the session to be ready and between turns. */
  private wantedSize: { cols: number; rows: number } | undefined;

  get busy(): boolean { return this.launching || !!this.pending; }
  /** The question the CLI asks the user now, at start; undefined once it is answered, the start ends, or never. */
  get question(): StartQuestion | undefined { return this.launching ? this.asking : undefined; }

  /**
   * One of the three question keys, pressed by the user: written into the CLI only while
   * the start is waiting on a question AND the screen still shows it, read again now. Anything else, or at any other
   * time, writes nothing and says false. Nakama never presses one itself.
   */
  pressQuestionKey(data: string): boolean {
    if (!this.launching || !this.asking || !isQuestionKey(data)) return false;
    if (this.terminal.exited || !this.startupQuestion(this.terminal.text())) return false;
    this.terminal.write(data);
    return true;
  }
  get pid(): number | undefined { return this.terminal.pid; }

  constructor(protected readonly options: TurnSessionOptions, private readonly held: HeldSessionDeps = {}) {
    this.terminal = held.terminal ?? new NativeConversationTerminal();
    this.terminal.onScreen = () => this.painted();
  }

  // ── what a brain adds ────────────────────────────────────────────────────────────────────────────────────

  /** Make the session's folder and notes, and say how the CLI is launched. Nothing is running yet. */
  protected abstract prepare(): Promise<PtySpawnOptions>;
  /** The painted screen shows an empty composer: the one state a line may go in. */
  protected abstract composerIdle(screen: string): boolean;
  /** The composer holds the WHOLE pasted text: nothing less, and not one character more. */
  protected abstract composerHoldsPaste(screen: string, text: string): boolean;
  /** The turn a submitted line opens. */
  protected abstract openTurn(text: string): Turn;
  /** Remove what `prepare` made. Runs once the CLI's tree is gone and the record was read a last time. */
  protected abstract cleanup(): Promise<void>;
  /** A screen at start that can never become the composer and that no answer in the CLI clears (a usage limit, a
   *  sign-in): why, in plain words. The start fails at once. */
  protected startupBlock(_screen: string): string | undefined { return undefined; }
  /** A question at start that only the user may answer in the CLI (a folder, workspace trust, any choice screen):
   *  the start WAITS on it, types nothing, tells `onQuestion`, and carries on when the composer appears. */
  protected startupQuestion(_screen: string): StartQuestion | undefined { return undefined; }
  /** After the composer is up and before the session is usable: whatever the brain must prove first. */
  protected async prove(_epoch: number): Promise<void> { /* nothing to prove */ }
  /** One line for the composer, as terminal input: the shared cleaned paste; throws only when nothing is left to type. */
  protected paste(text: string): string { return conversationPaste(text); }
  /** The session is failing with this reason; called first, before anything is dropped or closed. */
  protected onFail(_failure: Error): void { /* nothing to note */ }
  /** An open turn the failure must leave in place for whoever is waiting on it (a start's own turn). */
  protected keptOnFail(_pending: Turn): boolean { return false; }
  /** Tell the CLI to stop its open turn; false when this brain has no way to. Its end is read from the
   *  record, as every turn's end is. */
  protected interruptTurn(): boolean { return false; }

  // ── the view ─────────────────────────────────────────────────────────────────────────────────────────────

  /**
   * This session's own terminal, for Open CLI to show ("one terminal, viewed, never a second process").
   * The view holds the size, the bytes written so far and the bytes as they come, and no way to type. It may ask
   * for a size (`requestSize`): that is not input, and it waits for the gap between turns. A viewer's fault stays
   * with the viewer.
   */
  get view(): TerminalView | undefined {
    const terminal = this.terminal;
    if (!terminal.onOutput) return undefined;
    return {
      get cols() { return terminal.cols ?? CONVERSATION_TERMINAL.cols; },
      get rows() { return terminal.rows ?? CONVERSATION_TERMINAL.rows; },
      get snapshot() { return terminal.snapshot; },
      onData: (listener) => terminal.onOutput!((chunk) => { try { listener(chunk); } catch { /* the viewer's own fault */ } }),
      resize: (cols, rows) => this.requestSize(cols, rows),
    };
  }

  /**
   * A view asks for its panel's grid. The newest ask wins; it is applied at once when the session is ready and no
   * turn is open, else on the first poll tick that finds it so. The CLI repaints on a resize, and a repaint while a
   * line is delivered (the composer is read) or answered (the screen feeds speech) is what this keeps out: the
   * record still decides every turn, and the screen is only re-laid out between them. A size the terminal does
   * not take is dropped.
   */
  requestSize(cols: number, rows: number): void {
    if (!conversationGridFits(cols, rows)) return;
    this.wantedSize = { cols, rows };
    this.applyWantedSize();
  }

  private applyWantedSize(): void {
    const wanted = this.wantedSize;
    if (!wanted || !this.ready || this.busy || this.terminal.exited) return;
    this.wantedSize = undefined;
    if (wanted.cols === this.terminal.cols && wanted.rows === this.terminal.rows) return;
    this.terminal.resize(wanted.cols, wanted.rows);
  }

  /** The screen was repainted. Reading it walks the whole buffer, and a CLI paints many times a second while it
   *  writes, so the read is coalesced: one read a short moment after the first paint, whatever came in between
   *  (the reader only ever needs the latest screen). */
  private painted(): void {
    if (!this.pending?.speech) return;
    const wait = this.held.screenReadMs ?? SCREEN_READ_MS;
    if (wait <= 0) { this.readScreen(); return; }
    this.screenRead ??= setTimeout(() => { this.screenRead = undefined; this.readScreen(); }, wait);
    this.screenRead.unref();
  }

  /** Between a turn's receipt and its final message, and only then, the screen feeds phrases to speech. It
   *  decides nothing else: the record opened the turn and the record will end it. */
  private readScreen(): void {
    const pending = this.pending;
    if (!this.ready || this.failed || !pending?.speech || !pending.received || pending.error || !this.terminal.lines) return;
    // A fault here must never lose what was already said: the reader is kept and switched off for the turn, so
    // the record's final message still speaks the unsaid rest.
    try { pending.speech.observe(this.terminal.lines()); } catch { pending.speech.disable('screen-read-fault'); }
  }

  // ── the start ────────────────────────────────────────────────────────────────────────────────────────────

  /** Launch the CLI, wait for its empty composer, and prove it safe. The persona notes and the reply markers go
   *  in here, once. */
  async start(): Promise<void> {
    if (this.ended) throw this.ended;
    if (this.ready || this.launching) return;
    const run = this.launch();
    this.starting = run.catch(() => undefined);
    return run;
  }

  private async launch(): Promise<void> {
    const epoch = ++this.epoch;
    this.launching = true;
    try {
      const spawn = await this.prepare();
      if (epoch !== this.epoch) throw Error(STOPPED_WHILE_STARTING);
      await this.terminal.start(spawn);
      const startupMs = this.held.startupMs ?? STARTUP_MS;
      let deadline = Date.now() + startupMs;
      /** The last question shown (for the words if the CLI then closes). The one on screen now is `this.asking`. */
      let lastAsked: StartQuestion | undefined;
      while (epoch === this.epoch && !this.composerIdle(this.terminal.text())) {
        const screen = this.terminal.text();
        if (this.terminal.exited) throw lastAsked ? this.closedOnQuestion(lastAsked) : this.exitedAtStart();
        const blocked = this.startupBlock(screen);
        if (blocked) throw Error(blocked);
        const question = this.startupQuestion(screen);
        if (question?.words !== this.asking?.words) { this.asking = question; lastAsked = question ?? lastAsked; this.options.onQuestion?.(question); }
        // While the user is being asked, the start never times out; the full window starts again once it is answered.
        if (question) deadline = Date.now() + startupMs;
        else if (Date.now() >= deadline) throw this.notShown(screen);
        await delay(SCREEN_POLL_MS);
      }
      if (this.asking) { this.asking = undefined; this.options.onQuestion?.(undefined); }
      if (epoch !== this.epoch) throw Error(STOPPED_WHILE_STARTING);
      await this.prove(epoch);
      if (this.failed) throw this.failed;
      this.ready = true;
      // A turn's rows are read every tick. An idle session is read too, more slowly: a row written between turns
      // (a late tool call, a newly declared tool) is checked without waiting for the next thing said.
      const idleEvery = Math.max(1, Math.round((this.held.idlePollMs ?? IDLE_POLL_MS) / RECORD_POLL_MS));
      let tick = 0;
      this.poller = setInterval(() => {
        if (this.pending || ++tick % idleEvery === 0) void this.reader.poll().catch((error) => this.fail(error));
        this.applyWantedSize();
        if (this.terminal.exited && this.ready) this.fail(Error(`The ${this.name} conversation CLI exited.`));
      }, RECORD_POLL_MS);
      this.poller.unref();
    } catch (error) {
      this.ended ??= error instanceof Error ? error : Error(String(error));
      // Its own failure: close here. Stopped from outside: that stop is waiting for this start and closes after it.
      if (epoch === this.epoch) await this.close(true).catch(() => undefined);
      throw error;
    } finally { this.launching = false; this.asking = undefined; }
  }

  /** The composer never showed in time: said with what the screen showed, its first meaningful line, never a guess. */
  protected notShown(screen: string): Error {
    const seen = firstScreenLine(screen);
    return Error(`The ${this.name} conversation CLI did not show an empty composer in time. ${seen ? `Its screen showed: "${seen}".` : 'Its screen stayed blank.'}`);
  }

  /** The CLI closed while it asked the user a question: the answer was No, or the window was closed. */
  protected closedOnQuestion(question: StartQuestion): Error {
    return Error(`The ${this.name} conversation CLI closed while it was asking: ${question.words} The answer was No, or it was closed, so the conversation was not started.`);
  }

  /** The CLI died before its session was ready: said with its own words when it wrote any (exitWords). */
  protected exitedAtStart(): Error {
    const words = exitWords(this.terminal.snapshot);
    return Error(`The ${this.name} conversation CLI exited during startup${words ? `: ${words}` : '.'}`);
  }

  /** A safety refusal in the words the persona's page shows; at start or in the middle of a conversation. */
  protected refusal(reason: string): Error {
    return this.ready ? Error(`${SAFETY_STOPPED_TURN} ${reason} ${TURN_TAIL}`)
      : Error(`${SAFETY_REFUSED_AT_START} ${reason} ${this.name} was closed and nothing you say was sent to it.`);
  }

  // ── a line ───────────────────────────────────────────────────────────────────────────────────────────────

  /** Paste one line and press Enter; resolves when the record holds its exact receipt. The answer arrives later,
   *  through `onReply`, when the record ends the turn. The line is the shared cleaner's (`paste.ts`): the turn opens
   *  on the text as typed, so the receipt it waits for is that text. */
  async submit(prompt: string): Promise<void> {
    const text = cleanConversationText(prompt);
    const paste = this.paste(text);
    if (!this.ready) throw Error(`The ${this.name} conversation is not running.`);
    if (this.pending) throw Error(`${this.name} is still answering the previous turn.`);
    const epoch = this.epoch;
    const pending = this.openTurn(text);
    this.pending = pending;
    await this.deliver(pending, paste, epoch);
  }

  /**
   * End the open turn nobody waits on any more (in a soak, an abandoned turn stayed open, and every later
   * turn was refused not_ready). Its speech stops, the CLI is told to stop it, and the record is read for its end.
   * True when no turn is open any more; false when the CLI did not end it in time, and the caller recycles the session.
   */
  async abandonTurn(): Promise<boolean> {
    const pending = this.pending;
    if (!pending) return true;
    pending.abandoned = true;
    pending.speech?.disable('abandoned');
    if (!this.ready || this.failed || this.terminal.exited || !this.interruptTurn()) return false;
    const deadline = Date.now() + (this.held.interruptMs ?? INTERRUPT_MS);
    while (this.pending === pending && !this.failed && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 25));
    return this.pending !== pending && !this.failed;
  }

  /** Type one line into the empty composer and wait for its exact receipt in the record. */
  protected async deliver(pending: Turn, paste: string, epoch: number): Promise<void> {
    let entered = false;
    try {
      await this.reader.poll();
      const settle = Date.now() + (this.held.settleMs ?? COMPOSER_SETTLE_MS);
      while (epoch === this.epoch && !this.composerIdle(this.terminal.text()) && Date.now() < settle) await delay(SCREEN_POLL_MS);
      if (epoch !== this.epoch) throw Error('The conversation was stopped before the message was sent.');
      if (!this.composerIdle(this.terminal.text())) throw Error(`The ${this.name} composer is not empty. No message was sent.`);
      this.terminal.write(paste);
      // From here the composer may hold the line: a failure is no longer "nothing was sent, carry on".
      entered = true;
      await this.pasteLanded(epoch, pending.text);
      if (epoch !== this.epoch) throw Error('The conversation was stopped before the message was sent.');
      this.terminal.write('\r');
      const deadline = Date.now() + (this.held.receiptMs ?? RECEIPT_MS);
      while (!pending.received && !pending.error && epoch === this.epoch && Date.now() < deadline) {
        await this.reader.poll();
        await delay(SCREEN_POLL_MS);
      }
      // Once the receipt is in, the line was delivered: whatever happens to the turn after is told by onError.
      if (pending.received) return;
      if (pending.error) throw pending.error;
      if (epoch !== this.epoch) throw Error('The conversation was stopped.');
      throw Error(`${this.name} gave no exact receipt of the message. It will not be sent again; the conversation was ended.`);
    } catch (error) {
      if (this.pending === pending && !pending.received) this.pending = undefined;
      // Before the paste nothing was typed and the session is as it was. After it the composer may hold the line,
      // and after Enter the delivery is unknown: end it.
      if (entered && epoch === this.epoch) this.fail(error);
      throw error;
    }
  }

  /**
   * Wait until the composer shows it holds the WHOLE pasted line and has held still for the settle time; only
   * then may Enter go in. A CLI takes a paste in over time, longer for a longer one, and an Enter that reaches it
   * before the paste has landed is taken as one more character of the paste, not as a submit (seen live on Codex,
   * on a real spoken turn of 2,423 characters: painted 440 ms after the paste, Enter at the prototype's fixed 350 ms,
   * never submitted). A composer that holds something else, a part of the paste included, is not the paste however
   * still it is. A composer that never shows the whole paste is not entered: what it holds is unknown, so the
   * session ends.
   *
   * The time to land grows with the paste (`pasteLandBudgetMs`). A paste first seen whole before the deadline
   * gets its full settle, even when the settle runs past the deadline: that paste has landed. Past the deadline
   * the wait goes on only while that same frame holds still, so it ends by the deadline plus one settle.
   */
  private async pasteLanded(epoch: number, text: string): Promise<void> {
    const settle = this.held.pasteMs ?? PASTE_SETTLE_MS;
    const deadline = Date.now() + pasteLandBudgetMs(text, this.held.pasteLandMs);
    let screen = '';
    const refused = () => Error(`${this.name} did not take the message into its composer. It was not sent and will not be sent again; the conversation was ended. ${composerSaw(screen, text)}`);
    let held: string | undefined, since = 0;
    while (epoch === this.epoch) {
      screen = this.terminal.text();
      const now = Date.now();
      if (this.composerHoldsPaste(screen, text)) {
        if (screen !== held) {
          if (now >= deadline) throw refused();
          held = screen; since = now;
        }
        if (now - since >= settle) return;
      } else {
        held = undefined;
        if (now >= deadline) throw refused();
      }
      await delay(Math.min(SCREEN_POLL_MS, Math.max(1, settle)));
    }
  }

  // ── the end ──────────────────────────────────────────────────────────────────────────────────────────────

  /** The session cannot go on: say why once, drop the open turn, and close the CLI. While it is still starting,
   *  the reason is kept for the start, which reads it, closes, and throws it. */
  protected fail(error: unknown): void {
    const failure = this.failed ??= error instanceof Error ? error : Error(`The ${this.name} conversation failed.`);
    this.onFail(failure);
    const pending = this.pending;
    if (pending) { pending.error ??= failure; if (pending.received && !this.keptOnFail(pending)) this.pending = undefined; }
    if (!this.ready) return;
    this.ended ??= failure;
    void this.close().catch(() => undefined);
    this.options.onError(failure.message);
  }

  /** Close the CLI's whole tree, wait for the reader, and remove what the session made. A start still in flight
   *  is waited for and what it brought up is closed as well, unless it is that start closing itself. */
  private close(fromStart = false): Promise<void> {
    ++this.epoch;
    this.ready = false;
    this.ended ??= Error(`The ${this.name} conversation is not running.`);
    clearInterval(this.poller); this.poller = undefined;
    clearTimeout(this.screenRead); this.screenRead = undefined;
    if (this.pending?.received) this.pending = undefined; // an open turn's answer is dropped
    return this.closing ??= this.terminal.close()
      .then(() => (fromStart ? undefined : this.starting))
      .then(() => this.terminal.close())
      .then(() => this.reader.poll().catch(() => undefined))
      .then(() => this.cleanup())
      .finally(() => { this.closing = undefined; });
  }

  stop(): void { void this.close().catch(() => undefined); }

  async stopAndWait(timeoutMs = CLOSE_TIMEOUT_MS): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([this.close(), new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(Error(`The ${this.name} conversation has not closed; the brain was not replaced.`)), timeoutMs);
      })]);
    } finally { clearTimeout(timer); }
  }
}
