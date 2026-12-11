/**
 * Grok's conversation role: the same contract as Codex and Claude (one session, the notes once, later turns only
 * the new words), on the resume the probe proved (2026-12-07, grok 1.0.104). Each line is still one headless
 * process with `grokGuardArgs` unchanged, including every deny. The first process's init `session_id` is resumed
 * with `-r` on the next. A held interactive CLI was not what the probe locked down, so this session does not start one.
 */
import type { ResponseFormat } from '../../../personas/types.js';
import { CURRENT_HEADING, frameTurn, markerRules, PRIVACY_NOTE, withInertHeadings } from '../turnPrompt.js';
import { TurnSession } from '../turnSession.js';
import type { ConversationSession, TurnProtocol, TurnSessionOptions, TurnSubmitOptions } from '../types.js';
import { grokGuardArgs } from './guard.js';
import { grokProtocol } from './index.js';

/** The id shape the probe's init frame returned. Anything else is not put on the command line. */
const THREAD_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const NO_THREAD = 'Grok did not keep a thread id, so the conversation cannot continue on the same notes.';
const OTHER_THREAD = 'Grok resumed a different thread, so Nakama stopped the turn.';

/** Guard args, then `-r <id>` in front. The guard list is the same list a fresh turn gets. */
export function grokResumeArgs(personaArgs: readonly string[], promptFile: string, threadId: string, web = false): string[] {
  return ['-r', threadId, ...grokGuardArgs(personaArgs, promptFile, web)];
}

/** A later turn: the reply markers, the privacy note and the message. No persona notes and no replayed history. */
export function grokFollowUp(format: ResponseFormat, message: string, web = false): string {
  return `${markerRules(format, web)}\n\n${PRIVACY_NOTE}\n\n${CURRENT_HEADING}\n${withInertHeadings(message)}`;
}

interface GrokResultUsage { input_tokens?: unknown; cache_read_input_tokens?: unknown }
interface GrokFrame { type?: string; subtype?: string; session_id?: unknown; usage?: GrokResultUsage }

export class GrokConversationSession implements ConversationSession {
  private readonly inner: TurnSession;
  private threadId: string | undefined;
  private pendingId: string | undefined;
  /** A turn already answered. The next one resumes, or stops when Grok gave no id. */
  private answered = false;
  private tokens: number | undefined;

  constructor(private readonly options: TurnSessionOptions) {
    const protocol: TurnProtocol = {
      ...grokProtocol,
      args: (personaArgs, promptFile, turn) => this.threadId
        ? grokResumeArgs(personaArgs, promptFile ?? '', this.threadId, turn?.web === true)
        : grokGuardArgs(personaArgs, promptFile ?? '', turn?.web === true),
      promptBody: (input) => this.threadId
        ? grokFollowUp(input.format, input.message, input.web)
        : frameTurn(input.instructions, input.format, input.history, input.message, input.preface, input.web),
      read: (event, turn) => this.read(event, turn),
    };
    this.inner = new TurnSession(protocol, options);
  }

  /** Ready for a line. The CLI itself starts on the first line, with the guard, and exits when that line is answered. */
  async start(): Promise<void> {}

  get busy(): boolean { return this.inner.busy; }
  get pid(): number | undefined { return this.inner.pid; }
  /** Input tokens plus cache read, the size the resume probe measured. Absent until a turn reports it. */
  get contextTokens(): number | undefined { return this.tokens; }

  async submit(prompt: string, submitOptions?: TurnSubmitOptions): Promise<void> {
    if (this.answered && !this.threadId) {
      this.options.onError(NO_THREAD);
      return;
    }
    await this.inner.submit(prompt, submitOptions);
  }

  stop(): void { this.inner.stop(); }
  stopAndWait(timeoutMs?: number): Promise<void> { return this.inner.stopAndWait(timeoutMs); }

  /** No composer to press Esc in. The open process, if any, is the turn, and stopping it ends the turn. */
  async abandonTurn(): Promise<boolean> {
    this.stop();
    return true;
  }

  private read(event: Record<string, unknown>, turn?: { web: boolean }) {
    const signal = grokProtocol.read(event, turn);
    if (signal.refuse || signal.stop) {
      this.pendingId = undefined;
      return signal;
    }
    const frame = event as GrokFrame;
    if (frame.type === 'system' && frame.subtype === 'init') {
      const id = typeof frame.session_id === 'string' ? frame.session_id : '';
      if (this.threadId && id !== this.threadId) return { refuse: OTHER_THREAD };
      if (!this.threadId && THREAD_ID.test(id)) this.pendingId = id;
    }
    if (frame.type === 'result' && frame.usage) {
      const input = frame.usage.input_tokens;
      const cache = frame.usage.cache_read_input_tokens;
      if (typeof input === 'number' && Number.isFinite(input)) {
        this.tokens = input + (typeof cache === 'number' && Number.isFinite(cache) ? cache : 0);
      }
    }
    if (signal.completed && signal.reply !== undefined && !this.threadId && this.pendingId) {
      this.threadId = this.pendingId;
      this.answered = true;
    } else if (signal.completed && signal.reply !== undefined) {
      this.answered = true;
    }
    return signal;
  }
}
