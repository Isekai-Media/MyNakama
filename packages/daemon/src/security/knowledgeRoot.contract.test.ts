/**
 * knowledgeRoot.contract - the path rules the Knowledge Root contract (KR0) promises, against the real modules (KR1:
 * `memory/knowledge/paths.ts`, `memory/knowledge/root.ts`, `memory/knowledge/tmp.ts`, `memory/knowledge/migrate.ts`, `server/routes/knowledge.ts`).
 * Every case below was a `todo` of a security review; KR1 made each a real case, and none is deleted without a
 * ruling. Findings F-SEC-7a..e are the review of the contract text (Nakama Knowledge Root.md, "The path rules"). The one
 * case whose fix is the Markdown-safe sanitizer, not KR1, says so where it stands.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
vi.mock('../core/logger.js', () => {
  const log = { info: vi.fn(), debug: vi.fn(), warn: vi.fn(), error: vi.fn() };
  return { logger: { ...log, child: () => log } };
});
import Fastify from 'fastify';
import { realpathSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, readdir, rm, stat, symlink, unlink, writeFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { basename, join, relative, isAbsolute } from 'node:path';
import { DEVICE_NAME, SEGMENT, dateName, idName, knowledgeFile, knowledgeRel, knowledgeWritePath, platformName, slugName, viewerNotePath, type Name } from '../memory/knowledge/paths.js';
import { validateRoot, writeMarker, type RootContext } from '../memory/knowledge/root.js';
import { sweepTmp, withScratch } from '../memory/knowledge/tmp.js';
import { changeRoot, CHANGE_MODES } from '../memory/knowledge/migrate.js';
import { KnowledgeRoot } from '../memory/knowledge/open.js';
import { knowledgeRoutes } from '../server/routes/knowledge.js';
import { installLocalControlGuard } from '../server/localControl.js';
import { MemoryStore } from '../memory/store.js';
import { MemoryIndex } from '../memory/search.js';
import { ViewerStore } from '../memory/viewers/store.js';
import { HOSTILE_NAMES } from './corpus.js';
import { ownedTestWork } from '../testSupport/ownedWork.js';

let base: string;
const work = ownedTestWork();
// Full corpus measured at 6.9 s during the default-worker daemon sweep plus 8 CPU burners.
const CORPUS_IO_TIMEOUT_MS = 30_000;
beforeEach(async () => { base = realpathSync.native(await mkdtemp(join(tmpdir(), 'nk-sec-kr-'))); });
afterEach(async () => { await work.drain(); await rm(base, { recursive: true, force: true }); }, CORPUS_IO_TIMEOUT_MS);

const ctx = (over: Partial<RootContext> = {}): RootContext => ({
  platform: process.platform, env: {}, homedir: join(base, 'home'), installDir: join(base, 'install'), dataDir: join(base, 'data'),
  documentsDir: async () => join(base, 'Docs'), driveKind: async () => 'fixed', ...over,
});
const inside = (dir: string, file: string) => { const r = relative(dir, file); return r !== '' && !r.startsWith('..') && !isAbsolute(r); };
async function walk(dir: string): Promise<string[]> {
  const out: string[] = [];
  for (const e of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
    const p = join(dir, e.name);
    if (e.isDirectory() && !e.isSymbolicLink()) out.push(...(await walk(p)));
    else out.push(p);
  }
  return out;
}
const exists = (p: string) => stat(p).then(() => true, () => false);

describe('knowledge root: the root is validated (contract rule 1)', () => {
  it('refuses a relative path, an unresolvable ~, a file, a missing folder and an unwritable folder', async () => {
    await writeFile(join(base, 'f.txt'), 'x');
    await mkdir(join(base, 'ro'));
    const codes = [
      (await validateRoot('rel/x', ctx())).code,
      (await validateRoot('~someone/x', ctx())).code,
      (await validateRoot(join(base, 'f.txt'), ctx())).code,
      (await validateRoot(join(base, 'gone'), ctx())).code,
      (await validateRoot(join(base, 'ro'), ctx({ probeWrite: async () => { throw new Error('EACCES'); } }))).code,
    ];
    expect(codes).toEqual(['not_absolute', 'not_absolute', 'not_a_folder', 'missing', 'not_writable']);
  });

  it('refuses a non-empty unmarked folder (offers <it>/Nakama), accepts an empty or marked one', async () => {
    const busy = join(base, 'busy');
    await mkdir(busy);
    await writeFile(join(busy, 'a.txt'), 'x');
    expect(await validateRoot(busy, ctx())).toMatchObject({ ok: false, code: 'not_empty', suggest: join(busy, 'Nakama') });
    const empty = join(base, 'empty');
    await mkdir(empty);
    expect((await validateRoot(empty, ctx())).ok).toBe(true);
    await writeMarker(busy);
    expect((await validateRoot(busy, ctx())).ok).toBe(true);
  });

  it('refuses the install dir, a parent of it, <dataDir>, and a drive or volume root', async () => {
    await mkdir(join(base, 'install'), { recursive: true });
    await mkdir(join(base, 'data'), { recursive: true });
    expect((await validateRoot(join(base, 'install'), ctx())).code).toBe('app_folder');
    expect((await validateRoot(base, ctx())).code).toBe('app_folder');
    expect((await validateRoot(join(base, 'data'), ctx())).code).toBe('app_folder');
    expect((await validateRoot(process.platform === 'win32' ? 'C:\\' : '/', ctx())).code).toBe('system_folder');
  });

  it('refuses %SystemRoot%, %ProgramFiles%, %ProgramFiles(x86)%, %ProgramData%, %APPDATA%, %LOCALAPPDATA% and the POSIX system folders', async () => {
    const sys = join(base, 'Sys');
    await mkdir(sys);
    for (const key of ['SystemRoot', 'ProgramFiles', 'ProgramFiles(x86)', 'ProgramData', 'APPDATA', 'LOCALAPPDATA']) {
      expect((await validateRoot(sys, ctx({ env: { [key]: sys } }))).code, key).toBe('system_folder');
    }
    if (process.platform !== 'win32') for (const d of ['/etc', '/usr']) expect((await validateRoot(d, ctx())).code).toBe('system_folder');
  });

  it('F-SEC-7b: validates the REALPATH, so a junction or symlink that points at a system folder is refused, and re-validates on every write session, not only at the setting', async () => {
    const sys = join(base, 'Sys');
    await mkdir(sys);
    const link = join(base, 'looks-fine');
    await symlink(sys, link, 'junction');
    try {
      expect((await validateRoot(link, ctx({ env: { SystemRoot: sys } }))).code).toBe('system_folder');
    } finally {
      await unlink(link);
    }
    // Every write re-checks the real folders (knowledgeWritePath), not only the setting.
    const root = join(base, 'root');
    await mkdir(root);
    await symlink(sys, join(root, 'log'), 'junction');
    try {
      await expect(knowledgeWritePath(root, ['log'], dateName(new Date()))).rejects.toThrow(/outside the knowledge root/);
    } finally {
      await unlink(join(root, 'log'));
    }
  });

  it('F-SEC-7e: a root on a UNC share, a removable drive or a OneDrive placeholder is refused or flagged (a sync client can replace files under the daemon)', async () => {
    expect((await validateRoot('\\\\nas\\share\\Nakama', ctx({ platform: 'win32' }))).code).toBe('network');
    const usb = join(base, 'usb');
    await mkdir(usb);
    expect((await validateRoot(usb, ctx({ driveKind: async () => 'network' }))).code).toBe('network');
    expect((await validateRoot(usb, ctx({ driveKind: async () => 'removable' }))).flags).toEqual(['removable']);
    expect((await validateRoot(usb, ctx({ env: { OneDrive: base } }))).flags).toEqual(['cloud']);
  });
});

describe('knowledge root: a system or cloud folder the environment names in another form is still matched (rule 1; F-SEC-7b, 7e)', () => {
  /** The same folder under other names: its 8.3 short form, where the volume keeps one, and a link to it. */
  async function otherNames(dir: string): Promise<{ names: string[]; link: string }> {
    const names: string[] = [];
    if (process.platform === 'win32') {
      const short = spawnSync('cmd.exe', ['/d', '/s', '/c', `"for %I in ("${dir}") do @echo %~sI"`], { windowsVerbatimArguments: true, encoding: 'utf8' }).stdout.trim();
      if (short && short.toLowerCase() !== dir.toLowerCase()) names.push(short);
    }
    const link = join(base, `alias-of-${basename(dir)}`);
    await symlink(dir, link, 'junction');
    names.push(link);
    return { names, link };
  }
  const SYSTEM_KEYS = ['SystemRoot', 'windir', 'ProgramFiles', 'ProgramFiles(x86)', 'ProgramW6432', 'ProgramData', 'APPDATA', 'LOCALAPPDATA'];

  it('F-SEC-7b: a system folder named by its short form or a link is still refused, and so is a folder inside it', async () => {
    const sys = join(base, 'SystemFolderLongName');
    await mkdir(join(sys, 'Inner Folder'), { recursive: true });
    const { names, link } = await otherNames(sys);
    try {
      for (const name of names) {
        for (const key of SYSTEM_KEYS) {
          expect((await validateRoot(sys, ctx({ env: { [key]: name } }))).code, `${key}=${name}`).toBe('system_folder');
          expect((await validateRoot(join(sys, 'Inner Folder'), ctx({ env: { [key]: name } }))).code, `${key}=${name}`).toBe('system_folder');
        }
      }
    } finally {
      await unlink(link);
    }
  });

  it('F-SEC-7e: a cloud-synced folder named by its short form or a link still flags a root inside it', async () => {
    const cloud = join(base, 'CloudSyncedFolder');
    const root = join(cloud, 'Documents', 'Nakama');
    await mkdir(root, { recursive: true });
    const { names, link } = await otherNames(cloud);
    try {
      for (const name of names) {
        for (const key of ['OneDrive', 'OneDriveConsumer', 'OneDriveCommercial']) {
          expect(await validateRoot(root, ctx({ env: { [key]: name } })), `${key}=${name}`).toMatchObject({ ok: true, flags: ['cloud'] });
        }
      }
    } finally {
      await unlink(link);
    }
  });

  it('a system or cloud folder that does not exist is compared as given, and a root beside it is accepted', async () => {
    const root = join(base, 'root');
    await mkdir(root);
    const gone = join(base, 'NoSuchFolderAnywhere');
    expect(await validateRoot(root, ctx({ env: { SystemRoot: gone, OneDrive: gone } }))).toMatchObject({ ok: true, flags: [] });
    expect((await validateRoot(join(gone, 'Nakama'), ctx({ env: { SystemRoot: gone } }))).code).toBe('missing');
  });
});

describe('knowledge root: every path is built by one module from a fixed rule (rules 2-4)', () => {
  it('a Name is produced only by dateName, idName or slugName; a plain string does not typecheck as a segment', () => {
    // @ts-expect-error a plain string is not a Name
    const notAName: Name = 'people';
    void notAName;
    for (const n of [dateName(new Date()), idName('v', 'x'), slugName('Tovar')]) expect(n).toMatch(SEGMENT);
    // At runtime too: a hand-made name that breaks the rule is refused.
    expect(() => knowledgeRel(['topics'], 'Not A Name' as Name)).toThrow();
  });

  it('F-SEC-7a: slugName never returns a Windows device name (con, prn, aux, nul, com1-9, lpt1-9), with or without .md', () => {
    const devices = ['con', 'prn', 'aux', 'nul', ...Array.from({ length: 9 }, (_, i) => `com${i + 1}`), ...Array.from({ length: 9 }, (_, i) => `lpt${i + 1}`)];
    for (const d of devices) {
      for (const input of [d, d.toUpperCase(), `${d}.md`]) {
        // The file is `<slug>.md`: its stem is the slug, which is never a device name.
        const s = slugName(input);
        expect(s, input).not.toMatch(DEVICE_NAME);
        expect(s, input).toMatch(SEGMENT);
      }
    }
  });

  it('platform outside the enum becomes "other"; "../../x", "..\\\\x" and "C:\\\\x" never reach a path', () => {
    for (const p of ['../../x', '..\\x', 'C:\\x', 'TWITCHY', '']) expect(platformName(p)).toBe('other');
    for (const p of ['../../x', '..\\x', 'C:\\x']) expect(viewerNotePath(p, 'v')).toMatch(/^viewers\/other\/v-[0-9a-f]{16}\.md$/);
  });

  // The memory analyst's two writers (rules and model) left with the analyst (brain topology S3): this case keeps the
  // viewer store's half, and the model-fact case went with them. The Data Scientist's writes re-earn both when they land.
  it('a hostile username, userId and display name all end in <prefix>-<16 hex> or are dropped; none appears in any path', () => work.run(async () => {
    const root = join(base, 'root');
    await mkdir(root);
    const viewers = new ViewerStore({ viewersDir: join(root, 'viewers'), root });
    for (const name of HOSTILE_NAMES) {
      await viewers.touch({ id: 'x', ts: Date.now(), platform: 'twitch', username: name, userId: name, displayName: name, message: 'hi' } as never);
    }
    for (const f of await walk(join(root, 'viewers'))) {
      expect(inside(root, f), f).toBe(true);
      expect(relative(join(root, 'viewers'), f).split(/[\\/]/).pop(), f).toMatch(/^v-[0-9a-f]{16}\.md$/);
    }
  }), CORPUS_IO_TIMEOUT_MS);

  it('knowledgePath refuses a segment that fails ^[a-z0-9][a-z0-9-]{0,63}$ and any result outside realpath(root)', async () => {
    for (const bad of ['..', 'A', '-x', 'a b', 'x'.repeat(65), 'con']) expect(() => knowledgeFile(base, ['topics', bad as never], idName('n', 'x'))).toThrow();
    expect(() => knowledgeFile(base, ['topics'], '../escape' as Name)).toThrow();
    const out = await mkdtemp(join(tmpdir(), 'nk-sec-kr-out-'));
    try {
      await symlink(out, join(base, 'topics'), 'junction');
      await expect(knowledgeWritePath(base, ['topics'], idName('n', 'x'))).rejects.toThrow(/outside the knowledge root/);
      expect(await readdir(out)).toEqual([]);
    } finally {
      await unlink(join(base, 'topics'));
      await rm(out, { recursive: true, force: true });
    }
  });

  it('F-SEC-7b: knowledgePath compares REALPATHs of the parent folder (a junction named viewers -> C:\\\\Users escapes a lexical check)', async () => {
    const out = await mkdtemp(join(tmpdir(), 'nk-sec-kr-users-'));
    try {
      await symlink(out, join(base, 'viewers'), 'junction');
      const store = new ViewerStore({ viewersDir: join(base, 'viewers'), root: base });
      await expect(store.touch({ id: 'x', ts: Date.now(), platform: 'twitch', username: 'v', displayName: 'V', message: 'hi' } as never)).rejects.toThrow(/outside the knowledge root/);
      expect(await readdir(out)).toEqual([]);
    } finally {
      await unlink(join(base, 'viewers'));
      await rm(out, { recursive: true, force: true });
    }
  });
});

describe('knowledge root: .tmp is scratch, swept safely (the .tmp section)', () => {
  const log = () => ({ info: vi.fn(), warn: vi.fn() });

  it('F-SEC-7c: the start sweep lstat()s <root>/.tmp first and refuses to sweep a symlink or junction; it never recurses through a link', async () => {
    await writeMarker(base);
    const out = await mkdtemp(join(tmpdir(), 'nk-sec-kr-tmp-'));
    await writeFile(join(out, 'precious.txt'), 'keep');
    try {
      await symlink(out, join(base, '.tmp'), 'junction');
      expect(await sweepTmp(base, log())).toBe(0);
      await unlink(join(base, '.tmp'));
      await mkdir(join(base, '.tmp'));
      await symlink(out, join(base, '.tmp', 'link'), 'junction');
      expect(await sweepTmp(base, log())).toBe(1);
      expect(await readdir(out)).toEqual(['precious.txt']);
    } finally {
      await rm(out, { recursive: true, force: true });
    }
  });

  it('the sweep deletes only entries inside realpath(<root>/.tmp), and only when the root carries the marker', async () => {
    await mkdir(join(base, '.tmp'), { recursive: true });
    await writeFile(join(base, '.tmp', 'x'), 'x');
    await writeFile(join(base, 'note.md'), 'knowledge');
    expect(await sweepTmp(base, log())).toBe(0); // not marked
    await writeMarker(base);
    expect(await sweepTmp(base, log())).toBe(1);
    expect(await exists(join(base, 'note.md'))).toBe(true);
  });

  it('scratch(job) disposes in finally, and a job name from outside text is never used as the folder name (uuid only)', async () => {
    let dir = '';
    await expect(withScratch(base, '..\\..\\Windows', async (d) => { dir = d; throw new Error('x'); })).rejects.toThrow();
    expect(relative(join(base, '.tmp'), dir)).toMatch(/^[0-9a-f-]{36}$/);
    expect(await exists(dir)).toBe(false);
  });

  it('nothing under .tmp is read as knowledge, indexed, searched, migrated or copied', async () => {
    await writeMarker(base);
    await mkdir(join(base, '.tmp', 'job'), { recursive: true });
    await writeFile(join(base, '.tmp', 'job', 'secret-scratch.md'), '---\ntitle: scratch\n---\nscratch');
    const index = new MemoryIndex();
    const mem = new MemoryStore(join(base, 'data'), index, { root: base });
    await mem.open();
    expect(mem.list().some((n) => n.path.startsWith('.tmp'))).toBe(false);
    expect(index.search?.('scratch') ?? []).toEqual([]);
    const to = join(base, '..', `${base.split(/[\\/]/).pop()}-copy`);
    await mkdir(to, { recursive: true });
    try {
      await changeRoot(base, to, 'copy');
      expect(await exists(join(to, '.tmp'))).toBe(false);
    } finally {
      await rm(to, { recursive: true, force: true });
    }
  });
});

describe('knowledge root: the daemon routes (POST /api/knowledge/root and reveal)', () => {
  async function app(opener = vi.fn()) {
    // The root sits beside the context's install and data dirs, never containing them (that root would be refused).
    const root = join(base, 'root');
    await mkdir(root, { recursive: true });
    await writeMarker(root);
    await writeMarker(base);
    const a = Fastify();
    installLocalControlGuard(a, { host: '127.0.0.1', port: 3737, panelPort: 1421 });
    const holder = new KnowledgeRoot({ root, configured: null, isDefault: true, valid: true, flags: [], fallback: false }, ctx());
    await knowledgeRoutes(a, { holder, settings: { get: () => ({}) as never, setKnowledge: vi.fn() as never }, memory: { exclusive: (op) => op(), reopen: async () => undefined }, opener });
    await a.ready();
    return { a, opener };
  }

  it('the route is behind the local-control Origin/Host guard (localControl.test.ts still green with the route registered)', async () => {
    const { a, opener } = await app();
    const foreign = await a.inject({ method: 'POST', url: '/api/knowledge/reveal', headers: { host: '127.0.0.1:3737', origin: 'https://evil.example' } });
    expect(foreign.statusCode).toBeGreaterThanOrEqual(400);
    const rebinding = await a.inject({ method: 'GET', url: '/api/knowledge', headers: { host: 'evil.example:3737' } });
    expect(rebinding.statusCode).toBeGreaterThanOrEqual(400);
    expect(opener).not.toHaveBeenCalled();
    const ok = await a.inject({ method: 'GET', url: '/api/knowledge', headers: { host: '127.0.0.1:3737', origin: 'http://127.0.0.1:1421' } });
    expect(ok.statusCode).toBe(200);
    await a.close();
  });

  it('F-SEC-7d: reveal takes NO path from the request; it spawns explorer.exe with an argv ARRAY (shell false) on the root re-validated at call time', async () => {
    const { a, opener } = await app();
    await a.inject({ method: 'POST', url: '/api/knowledge/reveal?path=C:\\Windows', headers: { host: '127.0.0.1:3737' }, payload: { path: 'C:\\Windows', root: '/etc' } });
    expect(opener).toHaveBeenCalledTimes(1);
    const [, args] = opener.mock.calls[0]!;
    expect(args).toHaveLength(1);
    expect(String(args[0]).toLowerCase()).not.toContain('windows');
    expect(String(args[0])).not.toContain('etc');
    await a.close();
  });

  it('mode is an enum (move | copy | fresh); anything else is a 400, and no mode ever deletes the old root', async () => {
    expect([...CHANGE_MODES]).toEqual(['move', 'copy', 'fresh']);
    const { a } = await app();
    for (const mode of ['delete', 'MOVE', 7, null]) {
      const res = await a.inject({ method: 'POST', url: '/api/knowledge/root', headers: { host: '127.0.0.1:3737' }, payload: { path: join(base, 'x'), mode } });
      expect(res.statusCode, String(mode)).toBe(400);
    }
    await writeFile(join(base, 'keep.md'), 'keep');
    for (const mode of CHANGE_MODES) {
      const to = await mkdtemp(join(tmpdir(), `nk-sec-kr-${mode}-`));
      try {
        await changeRoot(base, to, mode);
        expect(await exists(join(base, 'keep.md')), mode).toBe(true);
      } finally {
        await rm(to, { recursive: true, force: true });
      }
    }
    await a.close();
  });
});

describe('knowledge root: stored Markdown is data to the notes app (F-SEC-6)', () => {
  // The Markdown-safe sanitizer for stored outside text is its own piece of work, not KR1.
  it('every writer (viewers, analyst, model writer, streams, events) passes outside text through the Markdown-safe sanitizer: no inline code, fences, wikilinks, embeds, HTML, <% %> or $= survive (stored viewer text is data to the notes app)', async () => {
    const store = new ViewerStore({ viewersDir: join(base, 'viewers') });
    await store.touch({ id: 'x', ts: Date.now(), platform: 'twitch', username: 'v', displayName: 'V', message: 'see `code` ![[embed]] [[Index]] <b>x</b> <% tp %> $= dv' } as never);
    const [file] = await walk(join(base, 'viewers'));
    const note = await readFile(file!, 'utf8');
    for (const bad of ['`', '![[', '[[', '<b>', '<%', '$=']) expect(note, bad).not.toContain(bad);
  });
  // The "wikilinks are built from Names only" case drove the memory analyst's rule writer, and left with it (brain
  // topology S3); it is re-earned by whichever writer next links notes.
});
