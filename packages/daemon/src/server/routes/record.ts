/**
 * The Memory section's routes, behind the same local-control guard as every route (server/http.ts).
 * Read only: they show what was SAVED, so every answer is a read of the memory file, never the event bus.
 * - `GET /api/record/status`: the file's path, size, rows, the newest saved line, the lines waiting;
 * - `GET /api/record/sessions`: streams, newest first;
 * - `GET /api/record/sessions/:id/lines`: one stream's lines in time order (`0` reads the lines said outside any stream);
 * - `GET /api/record/viewers`: viewers, most recently seen first, `RECORD_VIEWERS_PAGE` (fifty) a page unless `limit`
 *   asks another size (`q` finds by name in the whole store, never only in the page shown);
 * - `GET /api/record/viewers/:id/lines`: one viewer's lines across streams, newest first;
 * - `GET /api/record/since?after=<row id>`: the rows saved after that one (the page's live refresh);
 * - `GET HEARD_AFTER_WAKE_ROUTE`: the heard words near each row's persona name in the newest heard rows, counted
 *   ("Heard near its name", `memory/record/heardAfterWake.ts`). Read only: the panel shows it, and it adds nothing to any list.
 * - `PUT VIEWER_ROLE_ROUTE {role}`: the streamer promotes a viewer to moderator or demotes them; answers `{ id, role
 *   }`, the role the file now holds. The panel's alone (`STREAMER_ONLY_WRITES`
 *   in panelProof.ts); nothing typed in chat and no model reaches it. The viewers list carries each one's role and
 *   kept strike count.
 * Settings, the other writes: `PUT /api/record/saving {on}` turns the saving of what is said off or on (hide
 * marks are kept either way); `POST /api/record/move` moves the file to Nakama's private folder and takes NO path.
 *
 * Every id and cursor is Nakama's own number, never text from a line. Every list is one page of at most
 * `RECORD_PAGE_MAX`, continued from the last row seen. A hidden line's words and name are left out unless the caller
 * opts in (`detail=1`, the hidden-chat rule). What comes back is saved text: data, which the page draws as text nodes.
 */
import type { FastifyInstance, FastifyReply } from 'fastify';
import { statSync } from 'node:fs';
import { PAGE_MAX, type MemoryReader, type MemorySession, type MemoryViewer } from '../../memory/record/reader.js';
import { STREAMER_NAME, recordLine as line, type RecordLine, type RecordLineKind } from '../../memory/record/lines.js';
import type { MemoryDbStatus } from '../../memory/record/store.js';
import type { RecordStoreDeps } from '../../memory/record/location.js';
import type { RecordPage, RecordSession, RecordStatus, RecordViewer } from '@nakama/contracts/memory';
import { HEARD_AFTER_WAKE_ROUTE, RECORD_VIEWERS_PAGE, VIEWER_ROLES, VIEWER_ROLE_ROUTE, type HeardAfterWake, type ViewerRole, type ViewerRoleAnswer } from '@nakama/contracts/memory';
import type { ViewerRoles } from '../../memory/record/recorder.js';
import { VIEWER_PLATFORMS, isViewerPlatform } from '@nakama/contracts/chatRecord';
import { isBusy } from '../../memory/record/engine.js';
import { heardAfterWake, type WakeNames } from '../../memory/record/heardAfterWake.js';

/** The most rows any list returns. */
export const RECORD_PAGE_MAX = PAGE_MAX;
/** The session number that reads the lines said outside any stream. No real session has it. */
const NO_SESSION = 0;
export { STREAMER_NAME };
export type { RecordLine, RecordLineKind };
/** An id or a cursor: digits only, short enough to be an exact number. */
const NUMBER = /^\d{1,15}$/;

export interface RecordRouteDeps {
  /** The memory store, or null when it could not start. Asked on every request: the file can be moved while Nakama runs. */
  recording: () => { reader: MemoryReader; status(): MemoryDbStatus; viewerRoles?: ViewerRoles } | null;
  /** The switch and the move; omitted = no writes are registered. */
  store?: RecordStoreDeps;
  /** Write one stream's page, by the stream's own number; null when there is no such stream. Omitted = no page route. */
  page?: (sessionIndex: number) => Promise<{ path: string; lines: number } | null>;
  /** Each persona's name and heard-as names, for the "heard near its name" read;
   *  omitted = nothing is listed. */
  wakeNames?: () => Promise<WakeNames>;
}

/** The move's refusals a streamer can do something about, by their code. */
const MOVE_REFUSALS = new Set(['already_private', 'memory_file_exists', 'memory_move_running', 'memory_read_only', 'memory_off']);

const session = (s: MemorySession): RecordSession => ({ id: s.index, startedAt: s.startedAt, endedAt: s.endedAt, source: s.source, platforms: s.platforms, title: s.title, game: s.game });
type Standing = ReturnType<ViewerRoles['standing']>;
/** A viewer as the list shows it, with the role and the kept strike count read from the same row (none read: a viewer, 0). */
const viewer = (v: MemoryViewer, standing: Standing): RecordViewer => {
  const s = standing.get(v.id);
  return { id: v.id, platform: v.platform, username: v.username, displayName: v.displayName, firstSeen: v.firstSeen, lastSeen: v.lastSeen, lineCount: v.lineCount, sessionCount: v.sessionCount, role: s?.role ?? 'viewer', linkStrikes: s?.linkStrikes ?? 0 };
};
const isRole = (raw: unknown): raw is ViewerRole => typeof raw === 'string' && (VIEWER_ROLES as readonly string[]).includes(raw);
const pageOf = <T>(rows: T[], size = RECORD_PAGE_MAX): RecordPage<T> => ({ rows, more: rows.length === size });

/** A number from the request, `undefined` when absent, `null` when it is not a number. */
function num(raw: unknown): number | undefined | null {
  if (raw === undefined) return undefined;
  return typeof raw === 'string' && NUMBER.test(raw) ? Number(raw) : null;
}

const badId = (reply: FastifyReply, what: string) => reply.status(400).send({ error: 'bad_id', message: `${what} is one of Nakama's own numbers` });
const off = (reply: FastifyReply) => reply.status(503).send({ error: 'memory_off', message: 'The memory store is not running.' });

function fileBytes(path: string): number {
  try { return statSync(path).size; } catch { return 0; }
}

type Cursor = { Querystring: { after?: string; before?: string; q?: string; detail?: string; limit?: string; platform?: string }; Params: { id?: string } };

export async function recordRoutes(app: FastifyInstance, deps: RecordRouteDeps): Promise<void> {
  /** The user's own lines carry the name they asked to be called, read on every request through the settings. */
  const userName = (): string | null => deps.store?.userName?.() ?? null;
  app.get('/api/record/status', async (): Promise<RecordStatus> => {
    const rec = deps.recording();
    if (!rec) return { on: false };
    const s = rec.status();
    const newest = rec.reader.newest();
    return {
      on: true, path: s.path, bytes: fileBytes(s.path), rows: newest?.id ?? 0, lastSavedAt: newest?.ts ?? null,
      waiting: s.waiting, failed: s.failed, dropped: s.dropped, state: s.state, ...(s.notice ? { notice: s.notice } : {}),
      ...(deps.store ? { saving: deps.store.saving(), location: deps.store.location(), cloud: deps.store.cloud(), privatePath: deps.store.privatePath } : {}),
    };
  });

  const page = deps.page;
  if (page) {
    // The page's path is Nakama's own rule (memory/knowledge/paths.ts): nothing in the request names a file.
    app.post<Cursor>('/api/record/sessions/:id/page', async (req, reply) => {
      const id = num(req.params.id);
      if (id === null || id === undefined) return badId(reply, 'the stream');
      const written = id === NO_SESSION ? null : await page(id);
      if (!written) return reply.status(404).send({ error: 'no_such_stream' });
      return { ok: true, path: written.path, lines: written.lines };
    });
  }

  const store = deps.store;
  if (store) {
    app.put<{ Body: { on?: unknown } }>('/api/record/saving', async (req, reply) => {
      const on = req.body?.on;
      if (typeof on !== 'boolean') return reply.status(400).send({ error: 'bad_value', message: 'on is true or false' });
      await store.setSaving(on);
      return { saving: store.saving() };
    });

    // No path is read from the request: the one target is Nakama's own private folder.
    app.post('/api/record/move', async (_req, reply) => {
      try {
        return { ok: true, path: await store.move() };
      } catch (err) {
        const code = (err as { code?: unknown }).code;
        if (typeof code === 'string' && MOVE_REFUSALS.has(code)) return reply.status(409).send({ error: code, message: (err as Error).message });
        throw err;
      }
    });
  }

  app.get<Cursor>('/api/record/sessions', async (req, reply) => {
    const rec = deps.recording();
    if (!rec) return off(reply);
    const before = num(req.query.before);
    if (before === null) return badId(reply, 'before');
    return pageOf(rec.reader.sessionsPage({ beforeIndex: before }).map(session));
  });

  app.get<Cursor>('/api/record/sessions/:id/lines', async (req, reply) => {
    const rec = deps.recording();
    const id = num(req.params.id), after = num(req.query.after);
    if (id === null || id === undefined) return badId(reply, 'the stream');
    if (after === null) return badId(reply, 'after');
    if (!rec) return off(reply);
    const found = id === NO_SESSION ? null : rec.reader.sessionByIndex(id);
    if (id !== NO_SESSION && !found) return reply.status(404).send({ error: 'no_such_stream' });
    const cursor = after === undefined ? undefined : rec.reader.cursorOf(after) ?? undefined;
    return pageOf(rec.reader.sessionEntries(found?.id ?? null, { after: cursor }).map((e) => line(e, req.query.detail === '1', userName())));
  });

  app.get<Cursor>('/api/record/viewers', async (req, reply) => {
    const rec = deps.recording();
    if (!rec) return off(reply);
    const before = num(req.query.before);
    if (before === null) return badId(reply, 'before');
    const last = before === undefined ? null : rec.reader.viewerById(before);
    const cursor = last ? { lastSeen: last.lastSeen, id: last.id } : undefined;
    const asked = num(req.query.limit);
    if (asked === null || asked === 0) return badId(reply, 'limit');
    const limit = Math.min(RECORD_PAGE_MAX, asked ?? RECORD_VIEWERS_PAGE);
    // One platform's viewers: a name a list shows once. Only a platform Nakama knows is asked.
    const platform = req.query.platform;
    if (platform !== undefined && !isViewerPlatform(platform)) return reply.status(400).send({ error: 'bad_platform', message: `platform is one of ${VIEWER_PLATFORMS.join(', ')}` });
    const name = (req.query.q ?? '').trim();
    const rows = name ? rec.reader.findViewers(name, { before: cursor, limit, platform }) : rec.reader.viewers({ before: cursor, limit, platform });
    const standing: Standing = rec.viewerRoles?.standing(rows.map((r) => r.id)) ?? new Map();
    return pageOf(rows.map((r) => viewer(r, standing)), limit);
  });

  // The streamer's hand, through the panel only: no chat line, no model and no other route sets a role.
  app.put<{ Params: { id?: string }; Body: { role?: unknown } }>(VIEWER_ROLE_ROUTE, async (req, reply): Promise<ViewerRoleAnswer | FastifyReply> => {
    const id = num(req.params.id);
    if (id === null || id === undefined) return badId(reply, 'the viewer');
    const role = req.body?.role;
    if (!isRole(role)) return reply.status(400).send({ error: 'bad_role', message: 'role is viewer or moderator' });
    const rec = deps.recording();
    if (!rec?.viewerRoles) return off(reply);
    try {
      const now = rec.viewerRoles.set(id, role);
      if (!now) return reply.status(404).send({ error: 'no_such_viewer' });
      return { id, role: now };
    } catch (err) {
      if ((err as { code?: unknown }).code === 'memory_read_only') return reply.status(409).send({ error: 'memory_read_only', message: (err as Error).message });
      if (isBusy(err)) return reply.status(503).send({ error: 'memory_busy', message: 'the memory file is locked; try again' });
      throw err;
    }
  });

  app.get<Cursor>('/api/record/viewers/:id/lines', async (req, reply) => {
    const rec = deps.recording();
    const id = num(req.params.id), before = num(req.query.before);
    if (id === null || id === undefined) return badId(reply, 'the viewer');
    if (before === null) return badId(reply, 'before');
    if (!rec) return off(reply);
    if (!rec.reader.viewerById(id)) return reply.status(404).send({ error: 'no_such_viewer' });
    const cursor = before === undefined ? undefined : rec.reader.cursorOf(before) ?? undefined;
    return pageOf(rec.reader.viewerEntries(id, { before: cursor }).map((e) => line(e, req.query.detail === '1', userName())));
  });

  app.get<Cursor>('/api/record/since', async (req, reply) => {
    const rec = deps.recording();
    const after = num(req.query.after);
    if (after === null || after === undefined) return badId(reply, 'after');
    if (!rec) return off(reply);
    return pageOf(rec.reader.since(after).map((e) => line(e, req.query.detail === '1', userName())));
  });

  app.get(HEARD_AFTER_WAKE_ROUTE, async (_req, reply) => {
    const rec = deps.recording();
    if (!rec) return off(reply);
    const result: HeardAfterWake = heardAfterWake(rec.reader, (await deps.wakeNames?.()) ?? {});
    return result;
  });
}
