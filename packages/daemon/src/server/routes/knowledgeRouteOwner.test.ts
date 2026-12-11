/** The knowledge-root route claims the folder it switches to (the Nakama Knowledge Root contract, the owner
 *  rule): a path change writes the marker's owner by the same rule the start path uses (`markerOwner`), so the
 *  standard data dir's switch claims the new folder at once, and a scratch daemon's switch onto a foreign unowned folder
 *  never claims it. Every folder here is under this suite's own temp base: no run touches a real Documents folder. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
const log = vi.hoisted(() => ({ info: vi.fn(), warn: vi.fn(), debug: vi.fn(), error: vi.fn() }));
vi.mock('../../core/logger.js', () => ({ logger: { ...log, child: () => log } }));
import Fastify, { type FastifyInstance } from 'fastify';
import { mkdir, mkdtemp, realpath, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { knowledgeRoutes } from './knowledge.js';
import { KnowledgeRoot } from '../../memory/knowledge/open.js';
import { readMarker, writeMarker, type RootContext } from '../../memory/knowledge/root.js';
import type { KnowledgeSetting } from '../../settings/types.js';

let app: FastifyInstance | undefined;
let base: string;
const exists = (p: string) => stat(p).then(() => true, () => false);
const home = () => join(base, 'home');
const docs = () => join(base, 'Docs');
/** The streamer's own app: the standard data dir `<home>/.nakama`. */
const STANDARD = () => join(home(), '.nakama');
/** A dev or scratch daemon: any other data dir. */
const SCRATCH = () => join(base, 'scratch-1');
const ctxOf = (dataDir: string): RootContext => ({ platform: process.platform, env: {}, homedir: home(), installDir: join(base, 'install'), dataDir, documentsDir: async () => docs(), driveKind: async () => 'fixed' });

beforeEach(async () => { base = await mkdtemp(join(tmpdir(), 'nakama-kroute-owner-')); });
afterEach(async () => { await app?.close(); app = undefined; await rm(base, { recursive: true, force: true }); });

/** A daemon on `dataDir` whose session root is its own `<dataDir>/knowledge`, with the knowledge routes mounted. */
async function daemonOn(dataDir: string) {
  const from = join(dataDir, 'knowledge');
  await mkdir(from, { recursive: true });
  await writeMarker(from);
  const holder = new KnowledgeRoot({ root: from, configured: null, isDefault: true, valid: true, flags: [], fallback: false }, ctxOf(dataDir));
  let saved: KnowledgeSetting | undefined = { root: null, migratedAt: '2026-11-04T00:00:00.000Z' };
  const settings = { get: () => ({ knowledge: saved }) as never, setKnowledge: vi.fn(async (k: KnowledgeSetting) => { saved = k; return {} as never; }) };
  const memory = { exclusive: vi.fn(async <T,>(op: () => Promise<T>) => op()), reopen: vi.fn(async () => undefined) };
  app = Fastify();
  await knowledgeRoutes(app, { holder, settings: settings as never, memory: memory as never, opener: vi.fn() });
  await app.ready();
  return { holder };
}

const switchTo = (path: string) => app!.inject({ method: 'POST', url: '/api/knowledge/root', payload: { path, mode: 'fresh' } });

it("the standard data dir's path change claims the new folder: the marker's owner is that data dir", async () => {
  await daemonOn(STANDARD());
  const picked = join(base, 'Picked');
  await mkdir(picked);
  const res = await switchTo(picked);
  expect(res.statusCode).toBe(200);
  const marker = await readMarker(picked);
  expect(marker?.owner).toBe(await realpath(STANDARD()));
  expect(typeof marker?.createdAt).toBe('string');
  // The default Documents root is never created by a path change elsewhere.
  expect(await exists(join(docs(), 'Nakama'))).toBe(false);
  expect(await exists(docs())).toBe(false);
});

it("a scratch daemon's path change onto a foreign unowned folder uses it but leaves it unowned (the claim rule unchanged)", async () => {
  await daemonOn(SCRATCH());
  const foreign = join(base, 'foreign');
  await mkdir(foreign);
  await writeMarker(foreign, undefined, new Date('2026-11-01T00:00:00.000Z'));
  const res = await switchTo(foreign);
  expect(res.statusCode).toBe(200);
  expect(res.json()).toMatchObject({ ok: true });
  const marker = await readMarker(foreign);
  expect(marker).toEqual({ version: 1, createdAt: '2026-11-01T00:00:00.000Z' });
  expect(marker?.owner).toBeUndefined();
  expect(await exists(join(docs(), 'Nakama'))).toBe(false);
  expect(await exists(docs())).toBe(false);
});
