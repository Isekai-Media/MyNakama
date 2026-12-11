/**
 * THE SESSION TRANSCRIPT WRITER (contract: `contracts/src/transcript.ts`). One plain-text file per companion session in
 * the lifecycle log's folder, `<sessionsDir>/<day>/<personaId>-session-<HH-MM-SS>.txt`.
 *
 * Why it exists (the nine-line file, 2026-12-01): each CLI's own transcript (`lifecycle.ts`) is that one process's
 * output, and the lifecycle panel names the persona's OWN module's file, which is its chat CLI. With the Brain on, the
 * conversation, the data seat and the data voice seat are pool modules with files of their own
 * (`<persona>.conversation-…`), started again after an eviction or an ended conversation; the heard lines reach no CLI
 * at all. So the file the panel pointed at held only the chat CLI's start.
 *
 * What it hears, all from the daemon, never from a CLI's screen:
 * - the bus: `mic.sentence` (heard and asked, with the fate), `spoken.utterance` (lines said aloud that no CLI reply
 *   holds: never the `conversation` source, whose text is the Brain's reply below), `alert`, `chat.message`, and
 *   `persona.state` (a persona that stops closes its file);
 * - `reply`: every decoded reply of every CLI module of the persona (`PersonaModule.deliver`), the Brain's as the
 *   companion's and each helper's as that helper's;
 * - `line`: any other writer's line, by source (the plugin door's place, `plugin`; nothing calls it yet).
 *
 * Lines are held for `settleMs` and written in the order things happened: an ask's fate is known only after its
 * reply, so its line (stamped when it was heard) still lands above that reply. Everything held is written at close.
 * A file that cannot be opened or written is dropped with one log line; the companion runs on without it.
 */
import { createWriteStream, mkdirSync, type WriteStream } from 'node:fs';
import { join } from 'node:path';
import { logger } from '../core/logger.js';
import type { EventBus } from '../core/eventBus.js';
import type { DaemonEvent } from '../core/events.js';
import { SPOKEN_UTTERANCE_TOPIC } from '../voice/utterance.js';
import { withoutLinkWords } from '../stream/chat/linkStrikes.js';
import { spokenExit } from '../avatar/conversation.js';
import {
  TRANSCRIPT_FILE_MARK, formatTranscriptLine, keepsSource, flatTranscriptText,
  type TranscriptLine, type TranscriptScope,
} from '@nakama/contracts/transcript';

/** How long a line is held before it is written, so lines decided late still land in the order they happened. */
const TRANSCRIPT_SETTLE_MS = 60_000;
/** The pool role whose replies are the companion's own; every other role is a helper. */
const BRAIN_ROLE = 'conversation';

interface SessionTranscriptDeps {
  /** `<dataDir>/sessions`: the lifecycle log's folder. */
  sessionsDir: string;
  bus: EventBus;
  /** What the file covers, read at each line (the save setting). */
  scope: () => TranscriptScope;
  /** The persona that is On: a line that names none (an alert, a chat line) goes to its file. */
  activePersona: () => string | undefined;
  now?: () => number;
  settleMs?: number;
}

interface OpenFile { path: string; stream: WriteStream; held: TranscriptLine[]; scope: TranscriptScope }

const SCOPE_WORDS: Readonly<Record<TranscriptScope, string>> = {
  everything: 'everything heard (Save everything heard is on)',
  said: 'only what was said to the companion (Save everything heard is off)',
};

export class SessionTranscript {
  private readonly files = new Map<string, OpenFile>();
  private readonly unsubscribe: () => void;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private readonly now: () => number;
  private readonly settleMs: number;

  constructor(private readonly deps: SessionTranscriptDeps) {
    this.now = deps.now ?? Date.now;
    this.settleMs = deps.settleMs ?? TRANSCRIPT_SETTLE_MS;
    this.unsubscribe = deps.bus.subscribe((event) => this.on(event));
  }

  /** The open file of this persona's session, or null when none is open. */
  pathFor(personaId: string): string | null {
    return this.files.get(personaId)?.path ?? null;
  }

  /** A CLI module's decoded reply: the Brain's is the companion's, any other role's is that helper's. The companion's
   *  line is what was SAID: it passes the one exit for spoken text (`spokenExit`), so the Brain's private rows (its
   *  ASKED line, a SKILL row, folded or alone) never reach the file the streamer reads. A reply that was only rows writes none. */
  reply(personaId: string, role: string, text: string): void {
    const companion = role === BRAIN_ROLE;
    const said = companion ? spokenExit(text) : text;
    if (!flatTranscriptText(said)) return;
    this.line(personaId, companion
      ? { ts: this.now(), source: 'companion', text: said }
      : { ts: this.now(), source: 'helper', who: role, text: said });
  }

  /** One line for this persona's session (undefined: the persona that is On). Dropped when the scope does not keep
   *  its source, or when no persona is named and none is On. */
  line(personaId: string | undefined, line: TranscriptLine): void {
    const id = personaId ?? this.deps.activePersona();
    if (!id) return;
    const scope = this.deps.scope();
    if (!keepsSource(scope, line.source)) return;
    const file = this.files.get(id) ?? this.open(id, scope);
    if (!file) return;
    if (file.scope !== scope) {
      file.scope = scope;
      file.held.push({ ts: this.now(), source: 'nakama', text: `from here on this file covers ${SCOPE_WORDS[scope]}` });
    }
    file.held.push(line);
    this.flush(false);
  }

  /** Write everything held for this persona and close its file; the next line opens a new one. */
  close(personaId: string): void {
    const file = this.files.get(personaId);
    if (!file) return;
    file.held.push({ ts: Math.max(this.now(), ...file.held.map((l) => l.ts)), source: 'nakama', text: 'session transcript closed' });
    this.write(file, file.held.splice(0));
    this.files.delete(personaId);
    if (!file.stream.destroyed) file.stream.end();
  }

  dispose(): void {
    this.unsubscribe();
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    for (const id of [...this.files.keys()]) this.close(id);
  }

  private on(event: DaemonEvent): void {
    switch (event.type) {
      case 'mic.sentence': {
        // A talk box line reads "typed" (the label on the event), never "heard": it was typed, not spoken.
        const note = `${event.typed === true ? 'typed: ' : ''}${event.afterHold ? 'after hold: ' : ''}${event.fate}${event.reason ? `: ${event.reason}` : ''}`;
        if (event.fate === 'heard') this.line(event.personaId, { ts: event.heardAt, source: 'heard', who: 'streamer', text: event.text, ...(event.reason ? { note: event.reason } : {}) });
        else this.line(event.personaId, { ts: event.heardAt, source: 'asked', who: 'streamer', text: event.text, note });
        return;
      }
      case SPOKEN_UTTERANCE_TOPIC:
        // The Brain's reply is written whole from its CLI (`reply`); its phrases would only say it twice.
        if (event.source !== 'conversation') this.line(event.personaId, { ts: event.startedAt, source: 'said', who: event.source, text: event.text });
        return;
      case 'alert': {
        if (event.test) return;
        const message = typeof event.params?.message === 'string' ? `: ${event.params.message}` : '';
        this.line(undefined, { ts: event.ts, source: 'event', who: event.user, text: `${event.kind}${message}`, note: event.platform });
        return;
      }
      case 'chat.message':
        // A line that carries a link keeps who and when, never its words.
        this.line(undefined, { ts: event.chat.ts, source: 'chat', who: event.chat.displayName || event.chat.username, text: withoutLinkWords(event.chat).message, note: event.chat.platform });
        return;
      case 'persona.state':
        if (event.state === 'stopped') this.close(event.personaId);
        return;
      default:
        return;
    }
  }

  private open(personaId: string, scope: TranscriptScope): OpenFile | null {
    const at = new Date(this.now());
    const dir = join(this.deps.sessionsDir, ymd(at));
    const path = join(dir, `${personaId}${TRANSCRIPT_FILE_MARK}${hms(at)}.txt`);
    try {
      mkdirSync(dir, { recursive: true });
    } catch (err) {
      logger.warn({ err: errorText(err), personaId }, 'session transcript could not be opened; the companion runs on without it');
      return null;
    }
    const stream = createWriteStream(path, { flags: 'a', encoding: 'utf8' });
    const file: OpenFile = { path, stream, held: [], scope };
    // Absorbs a late open or write error: the file is dropped, never the daemon.
    stream.on('error', (err) => {
      if (this.files.get(personaId) === file) this.files.delete(personaId);
      stream.destroy();
      logger.warn({ err: errorText(err), personaId, path }, 'session transcript dropped after a write failed');
    });
    this.files.set(personaId, file);
    this.write(file, [{ ts: at.getTime(), source: 'nakama', text: `session transcript of ${personaId}; it covers ${SCOPE_WORDS[scope]}` }]);
    return file;
  }

  /** Write the held lines old enough to be in order (all of them when `all`), and wake again for the rest. */
  private flush(all: boolean): void {
    const cutoff = this.now() - this.settleMs;
    let next = Infinity;
    for (const file of this.files.values()) {
      file.held.sort((a, b) => a.ts - b.ts);
      const due = all ? file.held.length : file.held.findIndex((l) => l.ts > cutoff);
      const count = due === -1 ? file.held.length : due;
      if (count > 0) this.write(file, file.held.splice(0, count));
      if (file.held.length) next = Math.min(next, file.held[0]!.ts + this.settleMs);
    }
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
    if (next !== Infinity) {
      this.timer = setTimeout(() => { this.timer = null; this.flush(false); }, Math.max(0, next - this.now()) + 1);
      this.timer.unref?.();
    }
  }

  private write(file: OpenFile, lines: readonly TranscriptLine[]): void {
    if (!lines.length || file.stream.destroyed) return;
    file.stream.write(lines.map((l) => `${formatTranscriptLine(l)}\n`).join(''));
  }
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
const pad = (n: number): string => (n < 10 ? `0${n}` : String(n));
function ymd(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
function hms(d: Date): string {
  return `${pad(d.getHours())}-${pad(d.getMinutes())}-${pad(d.getSeconds())}`;
}
