/**
 * The reader of one Codex session's own transcript: the conversation prototype's `lib/native-rollout.mjs` in Nakama's TypeScript.
 * Taken unchanged from the parked prototype's `cli/conversationRollout.ts` (hash-matched).
 */
import { open, readdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { StringDecoder } from 'node:string_decoder';

export interface ConversationRecord { type: string; payload: Record<string, any> }
const normalized = (p: string) => process.platform === 'win32' ? resolve(p).toLowerCase() : resolve(p);
/** Bounded read-only evidence for one unique working directory and pinned native thread. */
export class ConversationRollout {
  private file?: string;
  private offset = 0;
  private partial = '';
  private decoder = new StringDecoder('utf8');
  private ino?: number;
  private reading?: Promise<void>;
  private nextScan = 0;
  private born = Date.now();
  id?: string;
  constructor(private cwd: string, private onRecord: (record: ConversationRecord) => void,
    private root = join(homedir(), '.codex', 'sessions')) {}

  poll(): Promise<void> {
    return this.reading ??= this.read().finally(() => { this.reading = undefined; });
  }
  private async discover(): Promise<void> {
    if (Date.now() < this.nextScan) return;
    this.nextScan = Date.now() + 500;
    const matches: Array<{ file: string; id: string }> = [];
    for (const delta of [0, -86_400_000, 86_400_000]) {
      const dir = join(this.root, ...new Date(this.born + delta).toISOString().slice(0, 10).split('-'));
      const names = await readdir(dir).catch((e: NodeJS.ErrnoException) => { if (e.code === 'ENOENT') return []; throw e; });
      for (const name of names.filter(n => /^rollout-.*\.jsonl$/.test(n)).sort().reverse().slice(0, 256)) {
        const file = join(dir, name), fd = await open(file, 'r');
        try {
          const buffer = Buffer.alloc(65_536);
          const { bytesRead } = await fd.read(buffer, 0, buffer.length, 0);
          const end = buffer.subarray(0, bytesRead).indexOf(10);
          if (end < 0) continue;
          let first: ConversationRecord;
          try { first = JSON.parse(buffer.subarray(0, end).toString('utf8')); } catch { continue; }
          if (first.type === 'session_meta' && typeof first.payload?.cwd === 'string' &&
            normalized(first.payload.cwd) === normalized(this.cwd) && typeof first.payload.id === 'string') {
            matches.push({ file, id: first.payload.id });
          }
        } finally { await fd.close(); }
      }
    }
    if (matches.length > 1) throw Error('More than one native transcript owns this conversation directory.');
    if (matches[0]) { this.file = matches[0].file; this.id = matches[0].id; }
  }
  private async read(): Promise<void> {
    if (!this.file) await this.discover();
    if (!this.file) return;
    const fd = await open(this.file, 'r');
    try {
      const stat = await fd.stat();
      if (stat.size < this.offset || (this.ino !== undefined && stat.ino !== this.ino)) throw Error('Native conversation transcript changed.');
      this.ino = stat.ino;
      const length = Math.min(stat.size - this.offset, 2 * 1024 * 1024);
      if (!length) return;
      const data = Buffer.alloc(length), { bytesRead } = await fd.read(data, 0, length, this.offset);
      this.offset += bytesRead;
      this.partial += this.decoder.write(data.subarray(0, bytesRead));
      let boundary: number;
      while ((boundary = this.partial.indexOf('\n')) >= 0) {
        const line = this.partial.slice(0, boundary); this.partial = this.partial.slice(boundary + 1);
        if (!line.trim()) continue;
        const record: ConversationRecord = JSON.parse(line);
        if (!record || typeof record.type !== 'string' || !record.payload) throw Error('Unrecognized native conversation record.');
        if (record.type === 'session_meta' && (record.payload.id !== this.id || normalized(record.payload.cwd) !== normalized(this.cwd))) {
          throw Error('Native conversation identity changed.');
        }
        this.onRecord(record);
      }
      if (this.partial.length > 2 * 1024 * 1024) throw Error('Native conversation record too large.');
    } finally { await fd.close(); }
  }
}
