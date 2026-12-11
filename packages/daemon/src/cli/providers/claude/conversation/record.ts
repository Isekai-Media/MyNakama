/**
 * The reader of one Claude session's own record: the conversation prototype's `lib/claude-rollout.mjs` in Nakama's TypeScript.
 * It reads one exact file, `<Claude config>/projects/<the working folder, keyed>/<session id>.jsonl`, named by the
 * session id Nakama chose at launch: never a search, never the newest file. Bounded, read-only, and with no timer
 * of its own.
 *
 * One difference from the prototype's reader, on purpose: it hands over EVERY row of that file. The prototype drops the rows
 * that carry no working folder and a helper's rows, and those are exactly what the safety conditions read (the
 * tool list of each request, a helper agent's rows). The session decides what a row is.
 */
import { open } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { StringDecoder } from 'node:string_decoder';

export type ClaudeRow = Record<string, any>;

const MAX_BYTES = 2 * 1024 * 1024;
const SESSION_ID = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;

/** How Claude names a working folder's project folder: every character that is not a letter or a digit is a dash. */
export const claudeProjectKey = (cwd: string): string => resolve(cwd).replace(/[^a-zA-Z0-9]/g, '-');

/** Where the Claude a session launches keeps its records, from the environment that CLI is given. */
export function claudeRecordRoot(env: NodeJS.ProcessEnv): string {
  const value = (key: string) => Object.entries(env).find(([name]) => (process.platform === 'win32' ? name.toUpperCase() === key : name === key))?.[1];
  const home = value(process.platform === 'win32' ? 'USERPROFILE' : 'HOME') || homedir();
  return join(value('CLAUDE_CONFIG_DIR') || join(home, '.claude'), 'projects');
}

export class ClaudeConversationRecord {
  readonly file: string;
  private offset = 0;
  private partial = '';
  private readonly decoder = new StringDecoder('utf8');
  private ino: number | undefined;
  private reading: Promise<void> | undefined;

  constructor(cwd: string, id: string, private readonly onRow: (row: ClaudeRow) => void, root = claudeRecordRoot(process.env)) {
    if (!SESSION_ID.test(id)) throw Error('A Claude conversation session id must be a UUID.');
    this.file = join(root, claudeProjectKey(cwd), `${id}.jsonl`);
  }

  poll(): Promise<void> {
    return this.reading ??= this.read().finally(() => { this.reading = undefined; });
  }

  private async read(): Promise<void> {
    let fd;
    try { fd = await open(this.file, 'r'); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT' && !this.offset) return; throw error; }
    try {
      const stat = await fd.stat();
      if (stat.size < this.offset || (this.ino !== undefined && stat.ino !== this.ino)) throw Error('The Claude conversation record was replaced or truncated.');
      this.ino = stat.ino;
      const length = Math.min(stat.size - this.offset, MAX_BYTES);
      if (!length) return;
      const data = Buffer.alloc(length), { bytesRead } = await fd.read(data, 0, length, this.offset);
      this.offset += bytesRead;
      this.partial += this.decoder.write(data.subarray(0, bytesRead));
      let end: number;
      while ((end = this.partial.indexOf('\n')) >= 0) {
        const line = this.partial.slice(0, end); this.partial = this.partial.slice(end + 1);
        // The limit holds on every completed row, before it is parsed (the prototype's check). One read takes at most
        // the limit, so a longer row completes on a later read: without this it would be parsed and handed over.
        // It is refused, not skipped: a row nobody read could be the tool call, and the session must not go on
        // past it. The session stops as for any record it cannot read.
        if (Buffer.byteLength(line) > MAX_BYTES) throw Error('A Claude conversation record row exceeds the reader limit.');
        if (!line.trim()) continue;
        const row: unknown = JSON.parse(line);
        if (!row || typeof row !== 'object' || Array.isArray(row)) throw Error('Unrecognized Claude conversation record.');
        this.onRow(row as ClaudeRow);
      }
      if (Buffer.byteLength(this.partial) > MAX_BYTES) throw Error('A Claude conversation record row exceeds the reader limit.');
    } finally { await fd.close(); }
  }
}
