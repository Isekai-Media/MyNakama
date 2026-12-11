/** A failed read in `rescan()` is logged once with its path and counts toward FILES_MAX; ENOENT is a true absence. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';

// The planted fault: a path ending in `end` throws `code` from lstat (or readdir, for a folder); `once` clears it
// after it fires one time (a passing hiccup).
type Fault = { end: string; code: string; once?: boolean };
const fault: { lstat?: Fault; readdir?: Fault } = {};
const firing = (kind: 'lstat' | 'readdir', p: string): Fault | undefined => {
  const f = fault[kind];
  if (!f || !String(p).endsWith(f.end)) return undefined;
  if (f.once) delete fault[kind];
  return f;
};
vi.mock('node:fs/promises', async (orig) => {
  const real = await orig<typeof import('node:fs/promises')>();
  const boom = (code: string) => Object.assign(new Error(`${code}: planted`), { code });
  return {
    ...real,
    lstat: (p: string, ...rest: unknown[]) => { const f = firing('lstat', p); return f ? Promise.reject(boom(f.code)) : (real.lstat as (...a: unknown[]) => unknown)(p, ...rest); },
    readdir: (p: string, ...rest: unknown[]) => { const f = firing('readdir', p); return f ? Promise.reject(boom(f.code)) : (real.readdir as (...a: unknown[]) => unknown)(p, ...rest); },
  };
});

const { NotebookStore, StoreError } = await import('./store.js');

let root = '';
const log = { info: vi.fn(), warn: vi.fn() };
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'nb-rescan-loud-'));
  log.info.mockReset(); log.warn.mockReset();
  delete fault.lstat; delete fault.readdir;
});
afterEach(async () => { await rm(root, { recursive: true, force: true }); });

/** 499 readable notes plus `bad.md`: 500 on disk, the cap. */
async function atCap() {
  for (let i = 0; i < 499; i++) await writeFile(join(root, `n${i}.md`), 'x');
  await writeFile(join(root, 'bad.md'), 'x');
  const store = new NotebookStore(root, log);
  await store.open();
  return store;
}
const putNew = (s: InstanceType<typeof NotebookStore>) => s.serial(() => s.put('fresh', 'md', 'hello'));

describe('rescan: a failed read is loud and counts toward the cap', () => {
  it('an EPERM lstat is logged once with its path, counted, and the next new file is full', async () => {
    fault.lstat = { end: `${sep}bad.md`, code: 'EPERM' };
    const store = await atCap();
    expect(store.usage().files).toBe(499); // the unreadable one is not a listed note
    expect(log.warn).toHaveBeenCalledTimes(1);
    expect(log.warn).toHaveBeenCalledWith({ event: 'notebook.unreadable', path: 'bad.md', code: 'EPERM' }, expect.any(String));
    expect(store.capsAllow('fresh', 5)).toBe(false);
    const rescan = vi.spyOn(store, 'rescan');
    await expect(putNew(store)).rejects.toEqual(new StoreError('full'));
    expect(rescan).toHaveBeenCalledTimes(1); // the refusal listed once more, and the read still failed
    expect(log.warn).toHaveBeenCalledTimes(1); // ...with nothing new logged across that retry
    await store.rescan(); await store.rescan();
    expect(log.warn).toHaveBeenCalledTimes(1); // a lasting failure is logged once, not per rescan
  });

  it('an ENOENT lstat (gone between listing and look) is neither logged nor counted', async () => {
    fault.lstat = { end: `${sep}bad.md`, code: 'ENOENT' };
    const store = await atCap();
    expect(log.warn).not.toHaveBeenCalled();
    expect(store.capsAllow('fresh', 5)).toBe(true);
    await putNew(store);
    expect(store.get('fresh')).toBeDefined();
  });

  it('a folder that cannot be listed is logged once and no new file is written until it lists', async () => {
    await mkdir(join(root, 'games'));
    await writeFile(join(root, 'games', 'a.md'), 'x');
    fault.readdir = { end: `${sep}games`, code: 'EBUSY' };
    const store = new NotebookStore(root, log);
    await store.open();
    expect(log.warn).toHaveBeenCalledWith({ event: 'notebook.unreadable', path: 'games', code: 'EBUSY' }, expect.any(String));
    await expect(putNew(store)).rejects.toEqual(new StoreError('full'));
    delete fault.readdir;
    await store.rescan();
    expect(store.capsAllow('fresh', 5)).toBe(true);
  });

  it('a readdir that fails once and clears does not stick: the next put lists again and is written', async () => {
    await mkdir(join(root, 'games'));
    await writeFile(join(root, 'games', 'a.md'), 'x');
    fault.readdir = { end: `${sep}games`, code: 'EBUSY', once: true };
    const store = new NotebookStore(root, log);
    await store.open();
    expect(log.warn).toHaveBeenCalledTimes(1);
    expect(store.capsAllow('fresh', 5)).toBe(false); // the open's listing still says unlisted
    await putNew(store); // no outside rescan between: the refusal itself lists again
    expect(store.get('fresh')).toBeDefined();
    expect(store.get('games/a')).toBeDefined();
  });

  it('a folder that does not exist (ENOENT readdir) is a true absence', async () => {
    fault.readdir = { end: root, code: 'ENOENT' };
    const store = new NotebookStore(root, log);
    await store.open();
    expect(log.warn).not.toHaveBeenCalled();
    delete fault.readdir;
    expect(store.capsAllow('fresh', 5)).toBe(true);
  });

  it('a failure that clears and comes back is logged again', async () => {
    fault.lstat = { end: `${sep}bad.md`, code: 'EIO' };
    const store = await atCap();
    delete fault.lstat;
    await store.rescan();
    expect(store.capsAllow('fresh', 5)).toBe(false); // 500 readable notes: the cap itself
    fault.lstat = { end: `${sep}bad.md`, code: 'EIO' };
    await store.rescan();
    expect(log.warn).toHaveBeenCalledTimes(2);
  });
});
