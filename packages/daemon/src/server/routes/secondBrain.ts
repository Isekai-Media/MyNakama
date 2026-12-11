/**
 * The second brain's routes. The reads are the notes index's own named questions;
 * the two writes are the rebuild of the index from the Markdown files and the user's reset.
 *
 * The server's `installLocalControlGuard` covers these like every route. Each write ALSO needs `x-nakama-ui: 1` and a
 * JSON body, which a cross-site form or a simple request can set neither of. The reset is the only thing that
 * deletes protected data: `all` needs the confirmation words typed exactly (`RESET_CONFIRM`), checked in
 * `memory/secondBrain/reset.ts`, and is refused while a companion is On. No CLI can reach these routes: a helper has no
 * tools, and nothing here is a row of the skill book. The buttons that call the reset are not built yet.
 *
 * The folder routes. The Notebook tab asks for a folder rename or delete (`POST /folder`), which only parks it;
 * the app's pop-up reads what waits (`GET /pending`) and gives its half (`POST /pending/:id/confirm`) or drops it
 * (`.../cancel`). The spoken half is never a route: it is the Brain's `notes_confirm` row, from the streamer's voice.
 */
import { spawn } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import matter from 'gray-matter';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { ABOUT_WHICH, type AboutWhich, type FolderOpRequest, type NoteQuery, type OpRefusal, type ResetRequest } from '@nakama/contracts/secondBrain';
import { logger } from '../../core/logger.js';
import { REVEAL_COMMAND } from './knowledge.js';
import type { SecondBrain } from '../../memory/secondBrain/index.js';

export type SecondBrainRouteDeps = Pick<SecondBrain, 'status' | 'rebuild' | 'reset' | 'folders'> & {
  index: Pick<SecondBrain['index'], 'query' | 'tree' | 'get'>;
  gate: Pick<SecondBrain['gate'], 'noteText'>;
  /** The Second brain tab: General's view and the user's own edits of the two About notes. Absent: those routes 404. */
  general?: Pick<SecondBrain['general'], 'view' | 'edit' | 'clear'>;
  /** The learning loop: the button, "what I learned", and Forget. Absent: those routes 404. */
  scientist?: Pick<SecondBrain['scientist'], 'learn' | 'learned' | 'forgetLearned'>;
};

/** Runs the file manager on the notes folder (tests inject one). Always an argv array, never a shell. */
type Opener = (command: string, args: string[]) => void;
function openDetached(command: string, args: string[]): void {
  const child = spawn(command, args, { shell: false, detached: true, stdio: 'ignore', windowsHide: false });
  child.on('error', (err) => logger.warn({ err: String(err) }, 'reveal could not start the file manager'));
  child.unref();
}
const aboutWhich = (raw: string): AboutWhich | null => ((ABOUT_WHICH as readonly string[]).includes(raw) ? (raw as AboutWhich) : null);

/** A refusal's HTTP status: the companion is off (409), an id that is gone (404) or ran out (410), else 400. */
const STATUS: Partial<Record<OpRefusal, number>> = { needs_the_companion: 409, no_such_pending: 404, expired: 410, unavailable: 503 };
const ID = /^[0-9a-f]{8}$/;
/** The notes one list answers: 50 unless asked, never more than 100. */
const NOTES_LIST_DEFAULT = 50;
const NOTES_LIST_MAX = 100;

const UI_HEADER = 'x-nakama-ui';

function fromPanel(req: FastifyRequest, reply: FastifyReply): boolean {
  const json = String(req.headers['content-type'] ?? '').split(';')[0]!.trim().toLowerCase() === 'application/json';
  if (req.headers[UI_HEADER] === '1' && json) return true;
  void reply.status(403).send({ error: 'not_from_the_panel' });
  return false;
}

export async function secondBrainRoutes(app: FastifyInstance, brain: SecondBrainRouteDeps, opener: Opener = openDetached): Promise<void> {
  app.get('/api/second-brain/status', async () => brain.status());

  // ── The Second brain tab: General. The locked core is read here and written NOWHERE: no route below takes it. ──
  const general = brain.general;
  if (general) {
    app.get('/api/second-brain/general', async () => general.view());
    /** The user's own edit of an About note's living text. The system description is not in the file: it cannot be sent. */
    app.put<{ Params: { which: string } }>('/api/second-brain/about/:which', async (req, reply) => {
      if (!fromPanel(req, reply)) return reply;
      const which = aboutWhich(req.params.which);
      if (!which) return reply.status(404).send({ error: 'locked' });
      const text = (req.body as { text?: unknown } | null)?.text;
      if (typeof text !== 'string') return reply.status(400).send({ error: 'no_text' });
      return general.edit(which, text);
    });
    /** Clear: the note goes back to its fresh seed. */
    app.delete<{ Params: { which: string } }>('/api/second-brain/about/:which', async (req, reply) => {
      if (req.headers[UI_HEADER] !== '1') return reply.status(403).send({ error: 'not_from_the_panel' });
      const which = aboutWhich(req.params.which);
      if (!which) return reply.status(404).send({ error: 'locked' });
      return general.clear(which);
    });
    /** Open folder: the memories folder (the notes folder's parent) the daemon holds now. No path is read from the
     *  request. The Memories card opens straight to the memories folder. */
    app.post('/api/second-brain/reveal', async (req, reply) => {
      if (!fromPanel(req, reply)) return reply;
      const { home } = await general.view();
      await mkdir(home.notes, { recursive: true });
      opener(REVEAL_COMMAND[process.platform] ?? REVEAL_COMMAND.linux, [dirname(home.notes)]);
      return { ok: true };
    });
  }

  // ── The learning loop: the button starts a pass; "what I learned" reads what the passes filed; Forget deletes one
  // note a pass wrote, and only such a note (the list is the allow-list; the gate checks it again). ──
  const scientist = brain.scientist;
  if (scientist) {
    app.get('/api/second-brain/learned', async () => scientist.learned());
    app.post('/api/second-brain/learn', async (req, reply) => {
      if (!fromPanel(req, reply)) return reply;
      const r = scientist.learn('button');
      return r.ok ? r : reply.status(r.why === 'full' ? 429 : 503).send(r);
    });
    app.post('/api/second-brain/learned/forget', async (req, reply) => {
      if (!fromPanel(req, reply)) return reply;
      const path = (req.body as { path?: unknown } | null)?.path;
      if (typeof path !== 'string' || !path.trim()) return reply.status(400).send({ op: 'delete', ok: false, why: 'bad_path' });
      const r = await scientist.forgetLearned(path.slice(0, 240));
      return r.ok ? r : reply.status(r.why === 'not_learned' ? 404 : STATUS[r.why ?? 'unavailable'] ?? 400).send(r);
    });
  }

  app.get('/api/second-brain/tree', async () => brain.index.tree());

  /** `?q=words` searches; `?pillar=mind[&thread=games]` lists a pillar; neither lists the notes changed last. */
  app.get<{ Querystring: { q?: string; pillar?: string; thread?: string; limit?: string } }>('/api/second-brain/notes', async (req) => {
    const { q, pillar, thread } = req.query;
    const query: NoteQuery = typeof q === 'string' && q.trim() ? { q: 'search', words: q.slice(0, 200) }
      : typeof pillar === 'string' && pillar ? { q: 'pillar', pillar: pillar.slice(0, 40), ...(typeof thread === 'string' && thread ? { thread: thread.slice(0, 160) } : {}) }
      : { q: 'recent' };
    const limit = Math.min(NOTES_LIST_MAX, Math.max(1, Number(req.query.limit) || NOTES_LIST_DEFAULT));
    return { notes: brain.index.query(query, limit) };
  });

  /** One note of the notes folder, read for the Notes tab: its index row and its body without the header. */
  app.get<{ Querystring: { path?: string } }>('/api/second-brain/note', async (req, reply) => {
    const path = String(req.query.path ?? '').slice(0, 240).replace(/\.md$/i, '');
    const raw = path ? await brain.gate.noteText('notes', path) : null;
    if (raw === null) return reply.status(404).send({ error: 'no_such_note' });
    let body = raw;
    try { body = matter(raw).content; } catch { /* the whole file is body */ }
    return { note: brain.index.get('notes', `${path}.md`), body: body.replace(/^\n+/, '') };
  });

  app.get('/api/second-brain/pending', async () => ({ pending: brain.folders.pending() }));

  app.post('/api/second-brain/folder', async (req, reply) => {
    if (!fromPanel(req, reply)) return reply;
    const result = await brain.folders.request((typeof req.body === 'object' && req.body !== null ? req.body : {}) as FolderOpRequest);
    return result.ok ? result : reply.status(STATUS[result.why ?? 'unavailable'] ?? 400).send(result);
  });

  app.post<{ Params: { id: string } }>('/api/second-brain/pending/:id/confirm', async (req, reply) => {
    if (!fromPanel(req, reply)) return reply;
    if (!ID.test(req.params.id)) return reply.status(404).send({ ok: false, applied: false, why: 'no_such_pending' });
    const result = await brain.folders.confirmPopup(req.params.id);
    return result.ok ? result : reply.status(STATUS[result.why ?? 'unavailable'] ?? 400).send(result);
  });

  app.post<{ Params: { id: string } }>('/api/second-brain/pending/:id/cancel', async (req, reply) => {
    if (!fromPanel(req, reply)) return reply;
    return brain.folders.cancel(req.params.id) ? { cancelled: req.params.id } : reply.status(404).send({ error: 'no_such_pending' });
  });

  app.post('/api/second-brain/rebuild', async (req, reply) => {
    if (!fromPanel(req, reply)) return reply;
    const result = await brain.rebuild();
    return result ?? reply.status(503).send({ error: 'unavailable' });
  });

  app.post('/api/second-brain/reset', async (req, reply) => {
    if (!fromPanel(req, reply)) return reply;
    try {
      return await brain.reset((typeof req.body === 'object' && req.body !== null ? req.body : {}) as ResetRequest);
    } catch (err) {
      const e = err as { code?: string; statusCode?: number; message?: string };
      if (typeof e.code === 'string' && e.code.startsWith('reset_')) return reply.status(e.statusCode ?? 400).send({ error: e.code, message: e.message });
      throw err;
    }
  });
}
