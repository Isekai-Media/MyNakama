/**
 * The supervised terminal a conversation session runs in: the conversation prototype's `lib/terminal.mjs` in Nakama's TypeScript.
 * Taken from the parked prototype's `cli/conversationTerminal.ts` (hash-matched); only the
 * import paths and the worker's file name differ from it. Every brain's session runs in it (it began under the
 * Codex adapter and was moved here unchanged when Claude got a session).
 */
import { createRequire } from 'node:module';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { IBufferLine, Terminal as XTerm } from '@xterm/xterm';
import type { PtySpawnOptions } from '../../pty/client.js';
import { readVoiceLibrary } from '../../../voice/library.js';
import { conversationGridFits } from './grid.js';
export { CONVERSATION_GRID, conversationGridFits } from './grid.js';
const { Terminal } = createRequire(import.meta.url)('@xterm/xterm') as { Terminal: typeof XTerm };

/** The size the session's terminal is started at, until a view of it (Open CLI) asks for its panel's grid
 *  (`HeldConversationSession.requestSize`, applied between turns only). */
export const CONVERSATION_TERMINAL = { cols: 120, rows: 24 } as const;

/** The prototype's scrollback. The phrase reader counts the prompt rows on the whole screen, so a turn's own prompt
 *  must still be in it while its answer is written. */
const SCROLLBACK_LINES = 3000;

export interface ConversationTerminal {
  readonly pid?: number;
  readonly snapshot: string;
  readonly exited: boolean;
  start(options: PtySpawnOptions): Promise<void>;
  text(): string;
  write(text: string): void;
  close(): Promise<void>;
  resize(cols: number, rows: number): void;
  /** Every line of the screen and its scrollback, wrapped rows joined (the prototype's `lines()`): what the phrase
   *  reader reads. A terminal without it is never read for speech. */
  lines?(): string[];
  /** The rows of `text()`, from the same frame, with every dim cell blank: what is written on the screen, without what
   *  a CLI only greys in (Claude Code's prompt suggestion). A terminal without it cannot
   *  tell the two apart, and its composer is read as it is painted. */
  writtenText?(): string;
  /** Called after a whole frame has been painted, never in the middle of one. */
  onScreen?: (() => void) | undefined;
  /** The terminal's size now. */
  readonly cols?: number;
  readonly rows?: number;
  /** Watch the raw bytes the CLI writes, as they arrive ("one terminal, viewed"): what a page needs to
   *  draw the same terminal. Watching sends nothing to the CLI. Returns the way to stop watching. A terminal
   *  without it cannot be viewed. */
  onOutput?(listener: (chunk: string) => void): () => void;
}

/** One painted row with every dim cell blank, trimmed at the end as `translateToString(true)` trims. The second half
 *  of a wide character (width 0) is skipped, as `translateToString` skips it, so the row lines up with `text()`. */
export function writtenRow(line: IBufferLine): string {
  let row = '';
  for (let x = 0; x < line.length; x++) {
    const cell = line.getCell(x);
    if (!cell || cell.getWidth() === 0) continue;
    row += cell.isDim() ? ' '.repeat(cell.getWidth()) : (cell.getChars() || ' ');
  }
  return row.trimEnd();
}

/** Same kill-on-close Job supervisor as the published audio core.
 * A short-lived worker owns ConPTY; native output never becomes an answer here. */
export class NativeConversationTerminal implements ConversationTerminal {
  private screen?: XTerm;
  private child?: ChildProcessWithoutNullStreams;
  private exit?: Promise<void>;
  private painted = '';
  private written = '';
  private synchronized = false;
  private readonly watchers = new Set<(chunk: string) => void>();
  get cols(): number { return this.screen?.cols ?? CONVERSATION_TERMINAL.cols; }
  get rows(): number { return this.screen?.rows ?? CONVERSATION_TERMINAL.rows; }
  onOutput(listener: (chunk: string) => void): () => void {
    this.watchers.add(listener);
    return () => { this.watchers.delete(listener); };
  }
  snapshot = '';
  onScreen: (() => void) | undefined;
  exited = true;
  pid?: number;
  constructor(private onData: (data: string) => void = () => {}) {}
  async start(options: PtySpawnOptions): Promise<void> {
    await this.close();
    if (process.platform !== 'win32') throw Error('Native conversation supervision requires Windows.');
    const library = await readVoiceLibrary();
    this.snapshot = ''; this.painted = ''; this.written = '';
    const screen = new Terminal({ ...CONVERSATION_TERMINAL, allowProposedApi: true, scrollback: SCROLLBACK_LINES });
    this.screen = screen; this.synchronized = false;
    for (const [final, active] of [['h', true], ['l', false]] as const) {
      screen.parser.registerCsiHandler({ prefix: '?', final }, params => {
        if (params.includes(2026)) this.synchronized = active;
        return false;
      });
    }
    const compiled = new URL('./terminalWorker.js', import.meta.url);
    const workerArgs = existsSync(compiled)
      ? [fileURLToPath(compiled)]
      : ['--import', import.meta.resolve('tsx'), fileURLToPath(new URL('./terminalWorker.ts', import.meta.url))];
    const child = spawn(library.pocket.guardianPython, ['-I', '-B', '-u', join(library.workers, 'guardian.py'),
      String(process.pid), process.execPath, ...workerArgs, JSON.stringify({ command: options.command, args: options.args, cwd: options.cwd })],
      { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'], cwd: options.cwd, env: options.env });
    this.child = child; this.exited = false;
    this.exit = new Promise(resolve => {
      child.once('close', () => { this.exited = true; resolve(); });
      child.once('error', () => { this.exited = true; resolve(); });
    });
    child.stderr.resume();
    child.stdin.on('error', () => { child.kill(); });
    screen.onData(data => { if (this.child === child && !this.exited) this.send({ type: 'input', data }); });
    let buffer = '';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      if (this.child !== child) return;
      buffer += chunk;
      if (buffer.length > 2_000_000) { child.kill(); return; }
      let end: number;
      while ((end = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, end); buffer = buffer.slice(end + 1);
        try {
          const message = JSON.parse(line);
          if (message.type === 'ready' && Number.isInteger(message.pid)) this.pid = message.pid;
          else if (message.type === 'data' && typeof message.data === 'string') {
            const data: string = message.data;
            this.snapshot = (this.snapshot + data).slice(-256_000); this.onData(data);
            for (const watcher of this.watchers) { try { watcher(data); } catch { /* a viewer's fault never reaches the terminal */ } }
            screen.write(data, () => {
              if (this.screen !== screen || this.synchronized) return;
              const b = screen.buffer.active;
              const rows = Array.from({ length: screen.rows }, (_, i) => b.getLine(b.baseY + i));
              this.painted = rows.map((line) => line?.translateToString(true) ?? '').join('\n');
              this.written = rows.map((line) => (line ? writtenRow(line) : '')).join('\n');
              try { this.onScreen?.(); } catch { /* a reader's fault never reaches the terminal */ }
            });
          }
        } catch { child.kill(); }
      }
    });
  }
  text(): string { return this.painted; }
  writtenText(): string { return this.written; }
  lines(): string[] {
    const screen = this.screen;
    if (!screen) return [];
    const b = screen.buffer.active, lines: string[] = [];
    for (let i = 0; i < b.length; i++) {
      const line = b.getLine(i), text = line?.translateToString(false) ?? '';
      if (line?.isWrapped && lines.length) lines[lines.length - 1] += text;
      else lines.push(text);
    }
    return lines.map((line) => line.trimEnd());
  }
  private send(message: object): void {
    if (!this.child || this.exited) throw Error('Conversation terminal is closed.');
    this.child.stdin.write(JSON.stringify(message) + '\n');
  }
  write(text: string): void { this.send({ type: 'input', data: text }); }
  resize(cols: number, rows: number): void {
    if (!conversationGridFits(cols, rows)) return;
    this.screen?.resize(cols, rows);
    if (this.child && !this.exited) this.send({ type: 'resize', cols, rows });
  }
  async close(): Promise<void> {
    const child = this.child;
    if (child && !this.exited) {
      child.kill(); // Closing the guardian's Job kills the worker, ConPTY and CLI together.
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        await Promise.race([this.exit, new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(Error('Old conversation process tree did not exit.')), 8000);
        })]);
      } finally { clearTimeout(timer); }
      if (!this.exited) throw Error('Old conversation process tree is still running.');
    }
    this.child = undefined; this.exit = undefined; this.pid = undefined;
    this.screen?.dispose(); this.screen = undefined;
  }
}
