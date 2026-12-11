/** The knowledge root is validated (KR0 contract rule 1; review 7b, 7e): an existing writable folder, empty or marked,
 *  outside the install dir and the data dir, never a system folder, judged on its REAL path; a network share is refused,
 *  a removable drive or a cloud-synced folder is flagged. Nothing is written into a folder that is refused. */
import { afterEach, beforeEach, expect, it } from 'vitest';
import { mkdir, mkdtemp, readdir, rm, symlink, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MARKER_FILE, expandRoot, defaultRoot, validateRoot, writeMarker, type RootContext } from './root.js';

let base: string;
beforeEach(async () => { base = await mkdtemp(join(tmpdir(), 'nakama-kroot-')); });
afterEach(async () => { await rm(base, { recursive: true, force: true }); });

const ctx = (over: Partial<RootContext> = {}): RootContext => ({
  platform: process.platform,
  env: {},
  homedir: join(base, 'home'),
  installDir: join(base, 'install'),
  dataDir: join(base, 'data'),
  driveKind: async () => 'fixed',
  ...over,
});

it('the default root is <Documents>/Nakama for the standard data dir, from the documents folder the machine reports', async () => {
  const dataDir = join(base, 'home', '.nakama');
  expect(await defaultRoot(ctx({ dataDir, documentsDir: async () => join(base, 'Docs') }))).toBe(join(base, 'Docs', 'Nakama'));
  expect(await defaultRoot(ctx({ dataDir, documentsDir: async () => { throw new Error('no shell'); } }))).toBe(join(base, 'home', 'Documents', 'Nakama'));
});

it('~ expands to the home folder; ~user and a relative path do not resolve', () => {
  expect(expandRoot('~/Nakama', '/h')).toBe(join('/h', 'Nakama'));
  expect(expandRoot('~other/x', '/h')).toBeNull();
  expect(expandRoot('relative/x', '/h')).toBeNull();
});

it('refuses a relative path, an unresolvable ~, a file, a missing folder and an unwritable folder', async () => {
  expect((await validateRoot('relative', ctx())).code).toBe('not_absolute');
  expect((await validateRoot('~nobody/x', ctx())).code).toBe('not_absolute');
  await writeFile(join(base, 'file.txt'), 'x');
  expect((await validateRoot(join(base, 'file.txt'), ctx())).code).toBe('not_a_folder');
  expect((await validateRoot(join(base, 'missing'), ctx())).code).toBe('missing');
  await mkdir(join(base, 'ro'));
  expect((await validateRoot(join(base, 'ro'), ctx({ probeWrite: async () => { throw new Error('EACCES'); } }))).code).toBe('not_writable');
});

it('refuses a non-empty unmarked folder and offers <it>/Nakama; accepts an empty or a marked one, writing nothing into a refused one', async () => {
  const busy = join(base, 'busy');
  await mkdir(busy);
  await writeFile(join(busy, 'mine.docx'), 'x');
  const refused = await validateRoot(busy, ctx());
  expect(refused).toMatchObject({ ok: false, code: 'not_empty', suggest: join(busy, 'Nakama') });
  expect(await readdir(busy)).toEqual(['mine.docx']);
  const empty = join(base, 'empty');
  await mkdir(empty);
  expect(await validateRoot(empty, ctx())).toMatchObject({ ok: true, marked: false });
  await writeMarker(empty);
  await writeFile(join(empty, 'Index.md'), '# x');
  expect(await validateRoot(empty, ctx())).toMatchObject({ ok: true, marked: true });
  expect((await readdir(empty)).sort()).toEqual(['.tmp', MARKER_FILE, 'Index.md'].sort());
});

it('refuses the install dir, a parent of it, the data dir, and a drive or volume root', async () => {
  for (const d of ['install', 'data']) await mkdir(join(base, d), { recursive: true });
  expect((await validateRoot(join(base, 'install'), ctx())).code).toBe('app_folder');
  expect((await validateRoot(base, ctx())).code).toBe('app_folder'); // contains the install and data dirs
  expect((await validateRoot(join(base, 'data'), ctx())).code).toBe('app_folder');
  if (process.platform === 'win32') expect((await validateRoot('C:\\', ctx())).code).toBe('system_folder');
  else expect((await validateRoot('/', ctx())).code).toBe('system_folder');
});

it('refuses the system folders named by the environment, and the POSIX system folders', async () => {
  const sys = join(base, 'Windows');
  await mkdir(sys);
  for (const key of ['SystemRoot', 'ProgramFiles', 'ProgramFiles(x86)', 'ProgramData', 'APPDATA', 'LOCALAPPDATA']) {
    expect((await validateRoot(sys, ctx({ env: { [key]: sys } }))).code, key).toBe('system_folder');
  }
  if (process.platform !== 'win32') expect((await validateRoot('/etc', ctx())).code).toBe('system_folder');
});

it('F-SEC-7b: judged on the REAL path, so a junction that points at a system folder is refused', async () => {
  const sys = join(base, 'Windows');
  await mkdir(sys);
  const link = join(base, 'innocent');
  await symlink(sys, link, 'junction');
  try {
    expect((await validateRoot(link, ctx({ env: { SystemRoot: sys } }))).code).toBe('system_folder');
  } finally {
    await unlink(link);
  }
});

it('F-SEC-7e: a network share is refused; a removable drive or a cloud-synced folder is flagged', async () => {
  expect((await validateRoot('\\\\server\\share\\Nakama', ctx({ platform: 'win32' }))).code).toBe('network');
  const usb = join(base, 'usb');
  await mkdir(usb);
  expect(await validateRoot(usb, ctx({ driveKind: async () => 'network' }))).toMatchObject({ ok: false, code: 'network' });
  expect(await validateRoot(usb, ctx({ driveKind: async () => 'removable' }))).toMatchObject({ ok: true, flags: ['removable'] });
  const cloud = join(base, 'OneDrive');
  await mkdir(join(cloud, 'Documents', 'Nakama'), { recursive: true });
  expect(await validateRoot(join(cloud, 'Documents', 'Nakama'), ctx({ env: { OneDrive: cloud } }))).toMatchObject({ ok: true, flags: ['cloud'] });
});
