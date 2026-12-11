/**
 * Security pins: the notebook's write boundary (§ D8 / D9).
 * Moved here from the knowledge folder's boundary test with the notebook. The 10 red cases are RETARGETED from `ensureWritable` to `notebookPath` (security
 * § 6): the root is now the notebook root itself (`<dataDir>/notebook`), so the cases drop their `notebook/` prefix,
 * and a name never carries its extension (the door adds `.md`). The 9 green cases are kept as they were.
 * Fixtures only, in %TEMP%.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Fastify from 'fastify';
import { ensureWritable } from '../knowledge/paths.js';
import { notebookPath } from './path.js';
import { installLocalControlGuard } from '../../server/localControl.js';

let base: string;
let root: string;
beforeEach(async () => { base = await mkdtemp(join(tmpdir(), 'nakama-nbsec-')); root = join(base, 'root'); await mkdir(root); });
afterEach(async () => { await rm(base, { recursive: true, force: true }); });

const exists = (p: string) => stat(p).then(() => true, () => false);
const refused = async (rel: string) => notebookPath(root, rel).then(() => false, () => true);

describe('notebookPath on a brain-named path (the gap the widened door opened in ensureWritable)', () => {
  it('RED->green: a refused ../ path creates nothing outside the root', async () => {
    await refused('a/../../outside-made/z');
    expect(await exists(join(base, 'outside-made'))).toBe(false);
    expect(await exists(join(root, 'a'))).toBe(false);
  });
  it('green: a ../ path is refused', async () => { expect(await refused('../../x')).toBe(true); });
  it.each([
    ['backslash segments', 'a\\..\\..\\y'],
    ['a Windows device name', 'con'],
    ['an alternate data stream', 'a.md:evil'],
    ['a trailing dot', 'a.md.'],
    ['a non-.md/.txt extension', 'a.exe'],
    ['a dot-leading folder (.obsidian plugins)', '.obsidian/plugins/x'],
    ['a segment over the length cap', 'a'.repeat(200)],
    ['a path deeper than the depth cap', 'a/b/c/d/e/f/g/h/i/j'],
    ['an empty segment', 'a//x'],
    ['a drive letter', 'C:/x'],
  ])('RED->green: refuses %s (notebookPath parses before ensureWritable)', async (_l, rel) => {
    expect(await refused(rel)).toBe(true);
  });
  it('green: ensureWritable itself still refuses a pre-existing link in a middle folder (junction or symlink)', async () => {
    await mkdir(join(base, 'elsewhere'));
    try { await symlink(join(base, 'elsewhere'), join(root, 'notebook'), 'junction'); } catch { return; }
    expect(await ensureWritable(root, 'notebook/x.md').then(() => false, () => true)).toBe(true);
    expect(await refused('notebook/x')).toBe(true);
  });
  it('RED->green: a link planted AS the final file is refused (the last segment is lstat-ed)', async () => {
    await mkdir(join(root, 'notebook'));
    await writeFile(join(base, 'secret.txt'), 's');
    try { await symlink(join(base, 'secret.txt'), join(root, 'notebook', 'link.md'), 'file'); } catch { return; /* EPERM without developer mode: skip */ }
    expect(await refused('notebook/link')).toBe(true);
  });
});

describe('the local-control guard on a write route (open point 2)', () => {
  async function app() {
    const a = Fastify();
    installLocalControlGuard(a, { host: '127.0.0.1', port: 4000, panelPort: 1421 });
    for (const m of ['post', 'put', 'delete'] as const) a[m]('/api/notebook/x', async () => ({ wrote: true }));
    await a.ready();
    return a;
  }
  it.each(['POST', 'PUT', 'DELETE'] as const)('green: %s from a foreign page origin is 403', async (method) => {
    const a = await app();
    for (const origin of ['https://evil.example', 'null', 'file://', 'http://127.0.0.1:9999', 'http://localhost.evil.example']) {
      const r = await a.inject({ method, url: '/api/notebook/x', headers: { origin, host: '127.0.0.1:4000' } });
      expect(r.statusCode, `${method} ${origin}`).toBe(403);
    }
    await a.close();
  });
  it('green: a rebinding Host is 403', async () => {
    const a = await app();
    const r = await a.inject({ method: 'DELETE', url: '/api/notebook/x', headers: { host: 'evil.example:4000' } });
    expect(r.statusCode).toBe(403);
    await a.close();
  });
  it('pin: the daemon\'s own origin and a no-Origin caller pass (so anything running at the daemon\'s own origin, and any local process, can write: no token exists)', async () => {
    const a = await app();
    expect((await a.inject({ method: 'PUT', url: '/api/notebook/x', headers: { origin: 'http://127.0.0.1:4000', host: '127.0.0.1:4000' } })).statusCode).toBe(200);
    expect((await a.inject({ method: 'PUT', url: '/api/notebook/x', headers: { host: '127.0.0.1:4000' } })).statusCode).toBe(200);
    await a.close();
  });
});
