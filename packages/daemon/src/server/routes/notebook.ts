/**
 * The Notebook page's routes (§ D6): the owner sees, edits and deletes the companion's notebook here, the one
 * way it is seen now that it lives in the app's data folder. Every `path` passes the notebook's safe-name rule, and a
 * read or delete must match an entry of the listing (the store uses the listing's own spelling, never the request's
 * text joined onto the root). The server's `installLocalControlGuard` covers these like every route; every write
 * (`PUT`, `DELETE`, `POST`) ALSO needs `x-nakama-ui: 1` and a JSON body (security § 4). Nothing writes on a `GET`.
 * No route takes or makes the voice's turn token: owner writes are the app's, with the app's caps.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { spawn } from 'node:child_process';
import { logger } from '../../core/logger.js';
import type { Notebook } from '../../memory/notebook/index.js';
import { REVEAL_COMMAND } from './knowledge.js';

type Owner = Pick<Notebook, 'owner'>;

interface NotebookRouteOptions {
  /** Runs the file manager (tests inject one). Always an argv array, never a shell. */
  opener?: (command: string, args: string[]) => void;
}

/** The knowledge routes' detached opener, the same four lines (that one is module-private in `knowledge.ts`). */
function openDetached(command: string, args: string[]): void {
  const child = spawn(command, args, { shell: false, detached: true, stdio: 'ignore', windowsHide: false });
  child.on('error', (err) => logger.warn({ err: String(err) }, 'reveal could not start the file manager'));
  child.unref();
}
const UI_HEADER = 'x-nakama-ui';

const STATUS: Record<string, number> = { bad_name: 400, no_such_note: 404, exists: 409, full: 413, unavailable: 503 };

function refuse(reply: FastifyReply, err: unknown) {
  const why = (err as { why?: string }).why;
  if (why && STATUS[why]) return reply.status(STATUS[why]!).send({ error: why });
  throw err;
}

/** A write needs the panel's header and a JSON body: a cross-site form or simple request can set neither. */
function fromPanel(req: FastifyRequest, reply: FastifyReply): boolean {
  const json = String(req.headers['content-type'] ?? '').split(';')[0]!.trim().toLowerCase() === 'application/json';
  if (req.headers[UI_HEADER] === '1' && json) return true;
  void reply.status(403).send({ error: 'not_from_the_panel' });
  return false;
}

const body = (req: FastifyRequest): Record<string, unknown> =>
  (typeof req.body === 'object' && req.body !== null ? req.body : {}) as Record<string, unknown>;

export async function notebookRoutes(app: FastifyInstance, notebook: Owner, opts: NotebookRouteOptions = {}): Promise<void> {
  const { owner } = notebook;
  const opener = opts.opener ?? openDetached;

  /** "Show in the file manager": no path is read from the request; the root is the notebook's own. */
  app.post('/api/notebook/reveal', async (req, reply) => {
    if (!fromPanel(req, reply)) return reply;
    try {
      opener(REVEAL_COMMAND[process.platform] ?? REVEAL_COMMAND.linux, [await owner.root()]);
      return { ok: true };
    } catch (err) { return refuse(reply, err); }
  });

  app.get('/api/notebook', async () => owner.tree());

  app.get<{ Querystring: { path?: string } }>('/api/notebook/file', async (req, reply) => {
    try { return await owner.read(req.query.path ?? ''); } catch (err) { return refuse(reply, err); }
  });

  app.put('/api/notebook/file', async (req, reply) => {
    if (!fromPanel(req, reply)) return reply;
    const { path, text, ext } = body(req);
    if (typeof text !== 'string') return reply.status(400).send({ error: 'bad_text' });
    if (ext !== undefined && ext !== 'md' && ext !== 'txt') return reply.status(400).send({ error: 'bad_ext' });
    try {
      await owner.write(path, text, ext ?? 'md');
      return { written: path };
    } catch (err) { return refuse(reply, err); }
  });

  app.delete('/api/notebook/file', async (req, reply) => {
    if (!fromPanel(req, reply)) return reply;
    const { path } = body(req);
    try {
      await owner.deleteFile(path);
      return { deleted: path };
    } catch (err) { return refuse(reply, err); }
  });

  // Ruling: a folder is never deleted here in one click any more. It goes
  // through the second brain's gate, behind the streamer's spoken yes AND the app's pop-up (`POST /api/second-brain/folder`).
  app.delete('/api/notebook/folder', async (req, reply) => {
    if (!fromPanel(req, reply)) return reply;
    return reply.status(409).send({ error: 'two_confirmations', message: 'a folder is deleted through POST /api/second-brain/folder, after a spoken yes and the pop-up' });
  });

  app.post('/api/notebook/active', async (req, reply) => {
    if (!fromPanel(req, reply)) return reply;
    try {
      return { active: await owner.setActive(body(req).path ?? null) };
    } catch (err) { return refuse(reply, err); }
  });

  app.post('/api/notebook/ask', async (req, reply) => {
    if (!fromPanel(req, reply)) return reply;
    const { on } = body(req);
    if (typeof on !== 'boolean') return reply.status(400).send({ error: 'bad_switch' });
    await owner.setAskBeforeKeeping(on);
    return { askBeforeKeeping: owner.askBeforeKeeping() };
  });

  app.post('/api/notebook/reminder/dismiss', async (req, reply) => {
    if (!fromPanel(req, reply)) return reply;
    const { path } = body(req);
    try {
      await owner.dismissReminder(path);
      return { dismissed: path };
    } catch (err) { return refuse(reply, err); }
  });
}
