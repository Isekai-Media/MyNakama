import { spawn as spawnPty, type IPty } from 'node-pty';
import { logger } from '../../core/logger.js';
import { DEFAULT_PTY_COLS } from './viewport.js';

export interface PtySpawnOptions {
  command: string;
  args: string[];
  cwd: string;
  env: NodeJS.ProcessEnv;
  cols?: number;
  rows?: number;
}

export interface PtyHandle {
  readonly pid: number;
  readonly pty: IPty;
  resize(cols: number, rows: number): void;
  write(data: string): void;
  kill(): void;
  onData(listener: (chunk: string) => void): () => void;
  onExit(listener: (info: { exitCode: number; signal?: number }) => void): () => void;
}

export function spawnPtyProcess(opts: PtySpawnOptions): PtyHandle {
  // Default to a generous viewport. Claude's first-run trust prompt draws
  // content at row 18; if we spawn smaller it falls off-screen on a narrow
  // xterm. Bigger PTY just gets cropped by xterm visually — content still
  // arrives intact.
  const cols = opts.cols ?? DEFAULT_PTY_COLS;
  const rows = opts.rows ?? 40;
  logger.info(
    { command: opts.command, args: opts.args, cwd: opts.cwd, cols, rows },
    'spawning pty',
  );

  const pty = spawnPty(opts.command, opts.args, {
    name: 'xterm-256color',
    cols,
    rows,
    cwd: opts.cwd,
    env: opts.env as { [key: string]: string },
    // Windows: ConPTY is on by default in node-pty 1.x. macOS/Linux: ignored.
    useConpty: process.platform === 'win32',
  });

  const dataListeners = new Set<(chunk: string) => void>();
  const exitListeners = new Set<(info: { exitCode: number; signal?: number }) => void>();

  pty.onData((chunk) => {
    for (const l of dataListeners) {
      try {
        l(chunk);
      } catch (err) {
        logger.warn({ err }, 'pty data listener threw');
      }
    }
  });

  pty.onExit(({ exitCode, signal }) => {
    for (const l of exitListeners) {
      try {
        l({ exitCode, signal });
      } catch (err) {
        logger.warn({ err }, 'pty exit listener threw');
      }
    }
  });

  return {
    get pid() {
      return pty.pid;
    },
    pty,
    resize(cols, rows) {
      const safeCols = Math.max(1, cols | 0);
      const safeRows = Math.max(1, rows | 0);
      try {
        pty.resize(safeCols, safeRows);
        logger.info({ pid: pty.pid, cols: safeCols, rows: safeRows }, 'pty resized');
      } catch (err) {
        logger.debug({ err }, 'pty resize failed (likely already exited)');
      }
    },
    write(data) {
      pty.write(data);
    },
    kill() {
      try {
        pty.kill();
      } catch (err) {
        logger.debug({ err }, 'pty kill failed (likely already exited)');
      }
    },
    onData(listener) {
      dataListeners.add(listener);
      return () => dataListeners.delete(listener);
    },
    onExit(listener) {
      exitListeners.add(listener);
      return () => exitListeners.delete(listener);
    },
  };
}
