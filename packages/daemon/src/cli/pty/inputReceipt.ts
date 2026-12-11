import { open, type FileHandle } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { StringDecoder } from 'node:string_decoder';

export interface InputReceipt {
  checkpoint(): Promise<number>;
  verify(after: number, expected: string): Promise<'pending' | 'match' | 'mismatch'>;
}

/** The CLI's own word on its last turn: how many prompts it has recorded, and whether the last one's turn ended. */
interface RecordedTurn { prompts: number; ended: boolean }

/**
 * Whether a session CLI's last turn has ended, read from the record it keeps and never from its screen.
 * A screen repainted cell by cell cannot say what it shows now; the record states each turn's end once.
 */
export interface TurnRecord {
  /** As of the last completed read, with no wait. Undefined while there is no record to trust: none written yet,
   *  or one that changed under the reader. The caller then keeps to what the screen says. */
  readonly turn: RecordedTurn | undefined;
  /** Read what the CLI has recorded since the last read. Never throws. */
  refresh(): Promise<void>;
}

/** Claude 2.1.318 wraps a collapsed paste in this exact native envelope.
 * Nothing inside the body is normalized, trimmed, reordered or substring-matched. */
export function matchesNativeInput(actual: unknown, expected: string): boolean {
  if (actual === expected) return true;
  if (typeof actual !== 'string') return false;
  const header = actual.match(/^\n\n<pasted_content id="([0-9a-f]{4})">\n/);
  return !!header && actual === `${header[0]}${expected}\n</pasted_content id="${header[1]}">\n`;
}

const MAX_READ = 512 * 1024;
/** Read only the UUID explicitly assigned to this process, never newest-file discovery. */
export class ClaudeInputReceipt implements InputReceipt, TurnRecord {
  readonly file: string;
  /** No prompt is open: none recorded yet, or the last one's turn ended. */
  private ended = true;
  /** The last read completed on a record that exists and is still the same file. */
  private trusted = false;
  /** Set once the record changed under this reader; it stays set for the reader's life. */
  private invalid = false;
  private offset = 0;
  private partial = '';
  private decoder = new StringDecoder('utf8');
  private ino: number | undefined;
  private count = 0;
  private users: { number: number; content: unknown }[] = [];
  private reading: Promise<void> | undefined;
  /** The one read queued behind `reading`, shared by every caller who asked while it ran. */
  private queued: Promise<void> | undefined;

  /** `onRow` is handed EVERY row of the record as it is read, before any of this reader's own filters: a helper
   *  agent's rows and the rows that carry no folder are exactly what a tool-list check needs (the conversation
   *  session's reader does the same). A fault in it is the caller's and never stops the read. */
  constructor(private cwd: string, private sessionId: string,
    root = join(process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'), 'projects'),
    private onRow?: (row: Record<string, any>) => void) {
    if (!/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(sessionId)) throw Error('Invalid native session identity');
    this.file = join(root, resolve(cwd).replace(/[^a-zA-Z0-9]/g, '-'), `${sessionId}.jsonl`);
  }

  async checkpoint(): Promise<number> { await this.poll(); this.users = []; return this.count; }
  async verify(after: number, expected: string): Promise<'pending' | 'match' | 'mismatch'> {
    await this.poll();
    const records = this.users.filter(user => user.number > after);
    if (!records.length) return 'pending';
    return records.length === 1 && matchesNativeInput(records[0]!.content, expected) ? 'match' : 'mismatch';
  }
  get turn(): RecordedTurn | undefined { return this.trusted ? { prompts: this.count, ended: this.ended } : undefined; }
  refresh(): Promise<void> { return this.poll().catch(() => undefined); }
  /**
   * Every caller gets a read that STARTS after it asked. A read already
   * in flight took the record's size before this call, so joining it could hand back a state from before the
   * caller's own append. A caller who arrives mid-read waits for that read and then shares ONE follow-up read with
   * everyone else who arrived meanwhile. Reads never overlap: the offset and the decoder belong to one reader.
   */
  private poll(): Promise<void> {
    if (this.queued) return this.queued;
    if (!this.reading) return this.start();
    const queued = this.reading.catch(() => undefined).then(() => { this.queued = undefined; return this.start(); });
    this.queued = queued;
    return queued;
  }
  private start(): Promise<void> {
    const reading: Promise<void> = this.read()
      .then(() => { this.trusted = this.ino !== undefined; }, (error) => { this.trusted = false; throw error; })
      .finally(() => { if (this.reading === reading) this.reading = undefined; });
    this.reading = reading;
    return reading;
  }
  private async read(): Promise<void> {
    // A record that changed under this reader (shrank, was replaced, could not be parsed) is never read again:
    // what was cached describes a file that no longer exists, and the part skipped can never be re-read in order.
    // A new start of the CLI gets a new reader.
    if (this.invalid) throw Error('persona_input_receipt_invalid: native transcript changed or unreadable');
    let fd;
    try { fd = await open(this.file, 'r'); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT' && !this.offset) return; throw error; }
    try { await this.readFrom(fd); }
    catch (error) { this.invalid = true; throw error; }
    finally { await fd.close(); }
  }
  private async readFrom(fd: FileHandle): Promise<void> {
    const stat = await fd.stat();
    if (stat.size < this.offset || this.ino !== undefined && stat.ino !== this.ino) throw Error('persona_input_receipt_invalid: native transcript changed');
    this.ino = stat.ino;
    if (stat.size - this.offset > MAX_READ) throw Error('persona_input_receipt_invalid: native transcript exceeded read limit');
    const bytes = Buffer.alloc(stat.size - this.offset);
    const { bytesRead } = await fd.read(bytes, 0, bytes.length, this.offset);
    this.offset += bytesRead;
    this.partial += this.decoder.write(bytes.subarray(0, bytesRead));
    let end: number;
    while ((end = this.partial.indexOf('\n')) >= 0) {
      const line = this.partial.slice(0, end); this.partial = this.partial.slice(end + 1);
      if (!line.trim()) continue;
      const r = JSON.parse(line);
      if (r && typeof r === 'object') { try { this.onRow?.(r); } catch { /* the listener's own fault */ } }
      if (r.sessionId !== this.sessionId || typeof r.cwd !== 'string' || resolve(r.cwd).toLowerCase() !== resolve(this.cwd).toLowerCase() || r.isSidechain || r.isMeta) continue;
      // Only the turn_duration line ends a turn (the conversation prototype's and the desktop shell's rule). An answer line's end_turn
      // does not: Claude Code 2.1.322 writes a thinking block as its own line, already carrying end_turn, before
      // the text line (read from a live session's record, 2026-11-11).
      if (r.type === 'system' && r.subtype === 'turn_duration') this.ended = true;
      if (r.type !== 'user') continue;
      let content: unknown = r.message?.content;
      if (Array.isArray(content) && content.length === 1 && content[0]?.type === 'text') content = content[0].text;
      this.users.push({ number: ++this.count, content });
      this.ended = false;
    }
    if (Buffer.byteLength(this.partial) > MAX_READ) throw Error('persona_input_receipt_invalid: native record exceeded read limit');
  }
}
