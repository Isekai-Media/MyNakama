/** ConPTY worker under the published kill-on-close Job guardian. JSON only on stdout.
 * The conversation prototype's `workers/terminal.mjs`; taken unchanged from the parked prototype (hash-matched). */
import { createRequire } from 'node:module';
import { createInterface } from 'node:readline';
import type * as NodePty from 'node-pty';
const pty = createRequire(import.meta.url)('node-pty') as typeof NodePty;
const config = JSON.parse(process.argv[2]!);
/** The grids the terminal takes: `CONVERSATION_GRID` in `terminal.ts`, held here too because the worker runs alone. */
const GRID = { minCols: 20, maxCols: 400, minRows: 5, maxRows: 200 } as const;
const terminal = pty.spawn(config.command, config.args, {
  cwd: config.cwd, env: process.env as Record<string, string>, name: 'xterm-256color', cols: 120, rows: 24,
});
const emit = (message: object) => process.stdout.write(JSON.stringify(message) + '\n');
emit({ type: 'ready', pid: terminal.pid });
terminal.onData(data => emit({ type: 'data', data }));
terminal.onExit(() => process.exit(0));
for await (const line of createInterface({ input: process.stdin })) {
  try {
    const message = JSON.parse(line);
    if (message.type === 'input' && typeof message.data === 'string' && message.data.length <= 512_000) terminal.write(message.data);
    else if (message.type === 'resize' && Number.isInteger(message.cols) && Number.isInteger(message.rows) &&
      message.cols >= GRID.minCols && message.cols <= GRID.maxCols && message.rows >= GRID.minRows && message.rows <= GRID.maxRows) terminal.resize(message.cols, message.rows);
    else process.exit(1);
  } catch { process.exit(1); }
}
process.exit(0);
