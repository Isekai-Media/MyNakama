/**
 * The streamer promotes and demotes a viewer: ONE daemon route, the
 * panel's alone (`STREAMER_ONLY_WRITES` in panelProof.ts), answering the viewer's new role; the viewers list carries
 * each viewer's role and kept strike count for the Memory screen.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ChatEvent } from '../../stream/chat/types.js';
import { MemoryDb } from '../../memory/record/store.js';
import { MemoryReader } from '../../memory/record/reader.js';
import type { ViewerRoles } from '../../memory/record/recorder.js';
import { recordRoutes } from './record.js';
import { PANEL_HEADER, STREAMER_ONLY_WRITES, derivePanelToken, installPanelProof, panelRouteClass } from '../panelProof.js';
import { VIEWER_ROLE_ROUTE, viewerRolePath } from '@nakama/contracts/memory';

const SECRET = new Uint8Array(32).fill(7);
const TOKEN = derivePanelToken(SECRET);
let dir: string, db: MemoryDb;
const apps: FastifyInstance[] = [];
let n = 0;
const chat = (over: Partial<ChatEvent> = {}): ChatEvent =>
  ({ id: `c-${++n}`, ts: 1_000 + n, platform: 'twitch', userId: 'u-1', username: 'sam', displayName: 'Sam', message: 'hello', ...over }) as ChatEvent;
const roles = (): ViewerRoles => ({ role: (c) => db.viewerRole(c), set: (id, role) => db.setViewerRole(id, role), standing: (ids) => db.viewerStanding(ids) });

async function serve(opts: { secret?: Uint8Array; withRoles?: boolean; roles?: ViewerRoles } = {}): Promise<FastifyInstance> {
  const app = Fastify();
  apps.push(app);
  installPanelProof(app, opts.secret);
  await recordRoutes(app, { recording: () => ({ reader: new MemoryReader(db.db), status: () => db.status(), ...(opts.withRoles === false ? {} : { viewerRoles: opts.roles ?? roles() }) }) });
  return app;
}
const put = (app: FastifyInstance, id: number | string, body: unknown, token?: string) => app.inject({
  method: 'PUT', url: `/api/record/viewers/${id}/role`, payload: body as object,
  headers: { 'content-type': 'application/json', ...(token ? { [PANEL_HEADER]: token } : {}) },
});
const samId = () => db.db.get<{ id: number }>("SELECT id FROM viewers WHERE user_key = 'id:u-1'")!.id;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'nakama-viewer-role-route-'));
  db = MemoryDb.open({ path: join(dir, 'nakama-memory.db') });
  db.chat(chat(), null);
  db.chat(chat({ userId: 'u-2', username: 'kai', displayName: 'Kai' }), null);
});
afterEach(async () => { for (const a of apps.splice(0)) await a.close(); db.close(); rmSync(dir, { recursive: true, force: true }); });

describe('the role route is the panel\'s alone', () => {
  it('is classed in panelProof.ts as a streamer-only write, closed whatever another list says', () => {
    expect(VIEWER_ROLE_ROUTE).toBe('/api/record/viewers/:id/role');
    expect(STREAMER_ONLY_WRITES).toEqual([`PUT ${VIEWER_ROLE_ROUTE}`]);
    expect(panelRouteClass('PUT', VIEWER_ROLE_ROUTE)).toBe('panel');
    expect(viewerRolePath(12)).toBe('/api/record/viewers/12/role');
  });

  it('proof ON: refused without the token (and with a wrong one), nothing changes; the window\'s token promotes', async () => {
    const app = await serve({ secret: SECRET });
    const id = samId();
    for (const token of [undefined, 'f'.repeat(64)]) {
      const res = await put(app, id, { role: 'moderator' }, token);
      expect(res.statusCode).toBe(403);
      expect(res.json()).toEqual({ error: 'panel_only' });
    }
    expect(db.viewerRole(chat())).toBe('viewer');
    const ok = await put(app, id, { role: 'moderator' }, TOKEN);
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toEqual({ id, role: 'moderator' });
    expect(db.viewerRole(chat())).toBe('moderator');
  });
});

describe('promote and demote', () => {
  it('answers the viewer\'s new role, both ways, and the viewers list shows it with the kept strikes', async () => {
    const app = await serve();
    const id = samId();
    db.addLinkStrike(chat({ userId: 'u-2', username: 'kai' }));
    expect((await put(app, id, { role: 'moderator' })).json()).toEqual({ id, role: 'moderator' });
    const list = (await app.inject('/api/record/viewers')).json() as { rows: Array<{ username: string; role: string; linkStrikes: number }> };
    expect(list.rows.map((r) => [r.username, r.role, r.linkStrikes]).sort()).toEqual([['kai', 'viewer', 1], ['sam', 'moderator', 0]]);
    const found = (await app.inject('/api/record/viewers?q=sam')).json() as { rows: Array<{ role: string }> };
    expect(found.rows.map((r) => r.role)).toEqual(['moderator']);
    expect((await put(app, id, { role: 'viewer' })).json()).toEqual({ id, role: 'viewer' });
    expect(db.viewerRole(chat())).toBe('viewer');
  });

  it('refuses a bad role, a bad id and a viewer that is not there, and changes nothing', async () => {
    const app = await serve();
    const id = samId();
    for (const body of [{ role: 'admin' }, { role: 'MODERATOR' }, { role: 1 }, {}, { role: ['moderator'] }]) {
      const res = await put(app, id, body);
      expect(res.statusCode, JSON.stringify(body)).toBe(400);
      expect(res.json().error).toBe('bad_role');
    }
    expect((await put(app, 'sam', { role: 'moderator' })).statusCode).toBe(400);
    expect((await put(app, '-1', { role: 'moderator' })).statusCode).toBe(400);
    const none = await put(app, 999_999, { role: 'moderator' });
    expect(none.statusCode).toBe(404);
    expect(none.json()).toEqual({ error: 'no_such_viewer' });
    expect(db.db.all("SELECT id FROM viewers WHERE role <> 'viewer'")).toEqual([]);
  });

  it('with no store behind it the route says the memory is off; the list still reads every viewer as a viewer at 0', async () => {
    const app = await serve({ withRoles: false });
    expect((await put(app, samId(), { role: 'moderator' })).statusCode).toBe(503);
    const list = (await app.inject('/api/record/viewers')).json() as { rows: Array<{ role: string; linkStrikes: number }> };
    expect(list.rows.every((r) => r.role === 'viewer' && r.linkStrikes === 0)).toBe(true);
  });

  it('a file that refuses the write answers why: read only is 409, a locked file is 503 memory_busy, and nothing changes', async () => {
    const throwing = (err: unknown): ViewerRoles => ({ ...roles(), set: () => { throw err; } });
    const readOnly = await serve({ roles: throwing(Object.assign(new Error('the memory file is read only'), { code: 'memory_read_only' })) });
    const ro = await put(readOnly, samId(), { role: 'moderator' });
    expect(ro.statusCode).toBe(409);
    expect(ro.json().error).toBe('memory_read_only');
    const locked = await serve({ roles: throwing(Object.assign(new Error('database is locked'), { errcode: 5 })) });
    const busy = await put(locked, samId(), { role: 'moderator' });
    expect(busy.statusCode).toBe(503);
    expect(busy.json()).toEqual({ error: 'memory_busy', message: 'the memory file is locked; try again' });
    expect(db.viewerRole(chat())).toBe('viewer');
  });
});
