import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { join } from 'node:path';

/**
 * One request line for a worker's stdin, pure ASCII. A worker runs under `python -I`, which reads a piped stdin
 * in the console code page (cp1252, surrogateescape) whatever the env says: raw UTF-8 arrived as mojibake, and
 * U+201D's byte 0x9D as a lone surrogate that failed the synth and dropped the listen player.
 * Every non-ASCII UTF-16 unit is a JSON `\uXXXX` escape, which Python's json decodes exactly (pairs included).
 */
export function workerLine(message: object): string {
  return JSON.stringify(message).replace(/[\u0080-￿]/g, c => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`) + '\n';
}
export interface WorkerTransport {
  request(method: string, params?: object, audio?: (packet: unknown) => void): Promise<unknown>;
  stop(): Promise<void>;
}
/** Own only the supervised JSON transport; executable workers belong to the published library. */
/** How a request that ran out of time ends its message (`load timed out`, `synth timed out`); the dev events read it. */
export const WORKER_TIMED_OUT = ' timed out';
export class VoiceWorker implements WorkerTransport {
  private child: ChildProcessWithoutNullStreams;
  private pending = new Map<number, { resolve(value: unknown): void; reject(error: Error): void;
    timer: ReturnType<typeof setTimeout>; audio?: (packet: unknown) => void }>();
  private next = 0;
  private buffer = '';
  private closed = false;
  private stopping: Promise<void> | null = null;
  private exit: Promise<void>;
  get pid(): number | undefined { return this.child.pid; }
  constructor(workers: string, runtime: { python: string; guardianPython: string; config: object }, script: string) {
    if (process.platform !== 'win32') throw new Error('Voice Library workers require Windows supervision');
    this.child = spawn(runtime.guardianPython, ['-I', '-B', '-u', join(workers, 'guardian.py'), String(process.pid),
      runtime.python, '-I', '-B', '-u', join(workers, script), JSON.stringify(runtime.config)], {
      windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env, HF_HUB_OFFLINE: '1', TRANSFORMERS_OFFLINE: '1', HF_HUB_DISABLE_TELEMETRY: '1', DO_NOT_TRACK: '1' },
    });
    this.exit = new Promise(resolve => {
      this.child.once('close', () => { this.closed = true; this.fail(new Error('Voice worker closed')); resolve(); });
      this.child.once('error', error => { this.closed = true; this.fail(error); resolve(); });
    });
    this.child.stderr.resume();
    this.child.stdin.on('error', error => this.broken(error));
    this.child.stdout.setEncoding('utf8');
    this.child.stdout.on('data', (text: string) => {
      this.buffer += text;
      if (this.buffer.length > 2_000_000) { this.broken(new Error('Voice worker packet too large')); return; }
      for (;;) {
        const end = this.buffer.indexOf('\n'); if (end < 0) break;
        const line = this.buffer.slice(0, end); this.buffer = this.buffer.slice(end + 1);
        try {
          const message = JSON.parse(line);
          const request = this.pending.get(message.id);
          if (!request) continue;
          if (message.event === 'audio') request.audio?.(message.data);
          else {
            this.pending.delete(message.id); clearTimeout(request.timer);
            if (message.error) request.reject(new Error(message.error.message || 'Voice worker failed'));
            else if ('result' in message) request.resolve(message.result);
            else request.reject(new Error('Invalid worker reply'));
          }
        } catch (error) { this.broken(error instanceof Error ? error : new Error(String(error))); }
      }
    });
  }
  request(method: string, params: object = {}, audio?: (packet: unknown) => void): Promise<unknown> {
    if (this.closed || this.stopping) return Promise.reject(new Error('Voice worker is closed'));
    const id = ++this.next;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => this.broken(new Error(`${method}${WORKER_TIMED_OUT}`)), method === 'load' ? 180000 : 120000);
      this.pending.set(id, { resolve, reject, timer, audio });
      this.child.stdin.write(workerLine({ id, method, params }), error => { if (error) this.broken(error); });
    });
  }
  stop(): Promise<void> {
    if (this.stopping) return this.stopping;
    this.fail(new Error('Voice worker stopped'));
    this.stopping = (async () => {
      if (this.closed) return;
      this.child.kill(); // Guardian owns the kill-on-close Job and all inference descendants.
      let timer: ReturnType<typeof setTimeout> | undefined;
      try { await Promise.race([this.exit, new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('Voice worker did not exit')), 8000);
      })]); } finally { clearTimeout(timer); }
    })();
    return this.stopping;
  }
  private fail(error: Error): void {
    for (const request of this.pending.values()) { clearTimeout(request.timer); request.reject(error); }
    this.pending.clear();
  }
  private broken(error: Error): void { this.fail(error); void this.stop().catch(() => {}); }
}
