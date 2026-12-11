/**
 * The logs folder and the bug report over HTTP (the daemon half; the UI wires it and draws the buttons).
 * `GET /api/logs/folder` answers the one `<dataDir>/logs` folder, from the logger's own `logDir()`, so the shell can
 * open it; `POST /api/logs/reveal` with `{ folder: 'logs' | 'bug-reports' }` opens one of the two in the file manager (the
 * panel only, never a path from the request). `POST /api/logs/bug-report` with `{ security: boolean }` writes ONE file into `<dataDir>/bug-reports` and
 * answers its path, a plain list of what it holds, and where to take it: a public issue, or for a security problem the
 * private route in SECURITY.md and never public issues. Nothing is sent anywhere. A failure is one plain sentence.
 */
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { spawn } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { logger } from '../../core/logger.js';
import { REVEAL_COMMAND } from './knowledge.js';
import { BUG_REPORT_DIR_NAME, type BugReportFailed, type BugReportRequest, type BugReportWritten, type LogsFolderView } from '@nakama/contracts/logs';
import { logDir } from '../../core/logFile.js';
import { DAEMON_COMMIT, DAEMON_VERSION } from '../../version.js';
import { BUG_REPORT_WORDS, osFacts, writeBugReport, type AppFacts } from '../../diagnostics/bugReport.js';

export interface LogsRouteDeps {
  /** Every secret setting's current value, read at the moment of the report (the Streamer.bot password). */
  secretValues: () => readonly string[];
  /** The live load timeline snapshot; omitted or null = none in the report. */
  timeline?: () => unknown;
  /** The environment `logDir()` reads; tests pass a scratch `NAKAMA_DATA_DIR`. */
  env?: NodeJS.ProcessEnv;
  app?: AppFacts;
  onError?: (err: unknown) => void;
  /** Runs the file manager for Open logs folder (tests inject one). Always an argv array, never a shell. */
  opener?: (command: string, args: string[]) => void;
}

/** The folders Open logs folder may show: named, never a path from the request. */
const REVEALABLE = ['logs', 'bug-reports'] as const;
type Revealable = (typeof REVEALABLE)[number];

function openDetached(command: string, args: string[]): void {
  const child = spawn(command, args, { shell: false, detached: true, stdio: 'ignore', windowsHide: false });
  child.on('error', (err) => logger.warn({ err: String(err) }, 'reveal could not start the file manager'));
  child.unref();
}

/** Only the panel may open a window on the PC: its header and a JSON body, which a plain cross-site form cannot send. */
function fromPanel(req: FastifyRequest): boolean {
  const json = String(req.headers['content-type'] ?? '').split(';')[0]!.trim().toLowerCase() === 'application/json';
  return req.headers['x-nakama-ui'] === '1' && json;
}

function isRequest(body: unknown): body is BugReportRequest {
  return typeof body === 'object' && body !== null && typeof (body as { security?: unknown }).security === 'boolean';
}

export async function logsRoutes(app: FastifyInstance, deps: LogsRouteDeps): Promise<void> {
  const logsDir = (): string => logDir(deps.env);

  app.get('/api/logs/folder', async (): Promise<LogsFolderView> => ({ path: logsDir() }));

  app.post('/api/logs/reveal', async (req, reply) => {
    if (!fromPanel(req)) return reply.status(403).send({ error: 'ui_only' });
    const folder = (req.body as { folder?: unknown } | null)?.folder;
    if (!REVEALABLE.includes(folder as Revealable)) return reply.status(400).send({ ok: false, message: 'Say which folder: logs or bug-reports.' });
    const dir = folder === 'logs' ? logsDir() : join(dirname(logsDir()), BUG_REPORT_DIR_NAME);
    await mkdir(dir, { recursive: true });
    (deps.opener ?? openDetached)(REVEAL_COMMAND[process.platform] ?? REVEAL_COMMAND.linux, [dir]);
    return { ok: true };
  });

  app.post('/api/logs/bug-report', async (req, reply) => {
    if (!isRequest(req.body)) {
      return reply.status(400).send({ ok: false, message: 'Say whether this is a security problem (security: true or false).' } satisfies BugReportFailed);
    }
    try {
      const dir = logsDir();
      const reportsDir = join(dirname(dir), BUG_REPORT_DIR_NAME);
      const file = await writeBugReport({
        logsDir: dir,
        reportsDir,
        app: deps.app ?? { version: DAEMON_VERSION, commit: DAEMON_COMMIT, os: osFacts() },
        timeline: deps.timeline?.() ?? null,
        secretValues: deps.secretValues(),
        security: req.body.security,
      });
      const written: BugReportWritten = {
        ok: true, path: file.path, folder: reportsDir, bytes: file.bytes, contents: file.contents,
        mayHoldConversation: true, cut: file.cut, share: file.share, wordingDraft: true,
      };
      return written;
    } catch (err) {
      deps.onError?.(err);
      return reply.status(500).send({ ok: false, message: BUG_REPORT_WORDS.failed } satisfies BugReportFailed);
    }
  });
}
