/**
 * The OBS screenshots' routes, behind the local-control guard
 * every route has (server/http.ts). A write ALSO needs `x-nakama-ui: 1` and a JSON body, as the notebook's do.
 * - `GET /api/screenshots`: the folder, its count and size, the keep setting, and whether the first-shot notice is due;
 * - `PUT /api/screenshots {keepDays}`: null keeps everything, a whole number of days keeps that many (and prunes now);
 * - `PUT /api/screenshots {lookWidth}`: the Look's picture width, one of `LOOK_WIDTHS`;
 * - `POST /api/screenshots/notice-seen`: the first-shot notice was shown, and is never shown again;
 * - `POST /api/screenshots/reveal`: opens the folder in the file manager. No path is read from the request.
 */
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { spawn } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import { isKeepDays, isLookWidth, LOOK_WIDTHS, SCREENSHOT_KEEP_DAYS, type ScreenshotsStatus } from '@nakama/contracts/obs';
import { pruneDays, screenshotStats } from '../../stream/obs/screenshotHome.js';
import type { ScreenshotPrefsStore } from '../../stream/obs/screenshotPrefs.js';
import { logger } from '../../core/logger.js';
import { REVEAL_COMMAND } from './knowledge.js';

const UI_HEADER = 'x-nakama-ui';

export interface ScreenshotRouteDeps {
  /** `<dataDir>/screenshots/obs`. */
  root: string;
  prefs: Pick<ScreenshotPrefsStore, 'get' | 'update'>;
  now?: () => number;
  /** Runs the file manager (tests inject one). Always an argv array, never a shell. */
  opener?: (command: string, args: string[]) => void;
}

/** The knowledge and notebook routes each keep the same three lines (not exported there); this file keeps its own copy. */
function openDetached(command: string, args: string[]): void {
  const child = spawn(command, args, { shell: false, detached: true, stdio: 'ignore', windowsHide: false });
  child.on('error', (err) => logger.warn({ err: String(err) }, 'reveal could not start the file manager'));
  child.unref();
}

function fromPanel(req: FastifyRequest): boolean {
  const json = String(req.headers['content-type'] ?? '').split(';')[0]!.trim().toLowerCase() === 'application/json';
  return req.headers[UI_HEADER] === '1' && json;
}

export async function screenshotRoutes(app: FastifyInstance, deps: ScreenshotRouteDeps): Promise<void> {
  const { root, prefs } = deps;
  const now = deps.now ?? Date.now;
  const opener = deps.opener ?? openDetached;

  const status = async (): Promise<ScreenshotsStatus> => {
    const stats = await screenshotStats(root);
    const p = prefs.get();
    return { path: root, ...stats, keepDays: p.keepDays, lookWidth: p.lookWidth, noticeDue: !p.noticeSeen && stats.count > 0 };
  };

  app.get('/api/screenshots', status);

  app.put<{ Body: { keepDays?: unknown; lookWidth?: unknown } }>('/api/screenshots', async (req, reply) => {
    if (!fromPanel(req)) return reply.status(403).send({ error: 'ui_only' });
    // The Look's width alone: one of the offered widths, nothing else changes.
    if (req.body && 'lookWidth' in req.body && !('keepDays' in req.body)) {
      const lookWidth = req.body.lookWidth;
      if (!isLookWidth(lookWidth)) return reply.status(400).send({ error: 'invalid_look_width', message: `lookWidth is one of ${LOOK_WIDTHS.join(', ')}` });
      await prefs.update({ lookWidth });
      return status();
    }
    const keepDays = req.body?.keepDays;
    if (!isKeepDays(keepDays)) {
      return reply.status(400).send({ error: 'invalid_keep_days', message: `keepDays is null or a whole number from ${SCREENSHOT_KEEP_DAYS.min} to ${SCREENSHOT_KEEP_DAYS.max}` });
    }
    await prefs.update({ keepDays });
    await pruneDays(root, keepDays, now());
    return status();
  });

  app.post('/api/screenshots/notice-seen', async (req, reply) => {
    if (!fromPanel(req)) return reply.status(403).send({ error: 'ui_only' });
    await prefs.update({ noticeSeen: true });
    return { ok: true };
  });

  app.post('/api/screenshots/reveal', async (req, reply) => {
    if (!fromPanel(req)) return reply.status(403).send({ error: 'ui_only' });
    await mkdir(root, { recursive: true });
    opener(REVEAL_COMMAND[process.platform] ?? REVEAL_COMMAND.linux, [root]);
    return { ok: true };
  });
}
