/** `.tmp/`, the agent's scratch under the knowledge root (the contract's .tmp section; review 7c): a job's scratch is a
 *  uuid folder disposed in a finally; the start sweep empties only the real `.tmp` of a marked root, refuses a link,
 *  never goes through one, and logs one line. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mkdir, mkdtemp, readdir, rm, stat, symlink, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { writeMarker } from './root.js';
import { sweepTmp, withScratch } from './tmp.js';

let root: string;
let outside: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'nakama-ktmp-'));
  outside = await mkdtemp(join(tmpdir(), 'nakama-ktmp-out-'));
  await writeFile(join(outside, 'keep.txt'), 'must survive');
});
afterEach(async () => { await rm(root, { recursive: true, force: true }); await rm(outside, { recursive: true, force: true }); });

const exists = (p: string) => stat(p).then(() => true, () => false);

it('a job scratch is a uuid folder under .tmp, gone after the job, even when the job throws; its name is never the job text', async () => {
  let seen = '';
  await withScratch(root, '../../evil job', async (dir) => { seen = dir; await writeFile(join(dir, 'x.json'), '{}'); });
  expect(basename(seen)).toMatch(/^[0-9a-f-]{36}$/);
  expect(seen.startsWith(join(root, '.tmp'))).toBe(true);
  expect(await exists(seen)).toBe(false);
  await expect(withScratch(root, 'job', async (dir) => { seen = dir; throw new Error('boom'); })).rejects.toThrow('boom');
  expect(await exists(seen)).toBe(false);
});

it('the start sweep empties .tmp of a marked root, with one log line', async () => {
  await writeMarker(root);
  await mkdir(join(root, '.tmp', 'old-job', 'deep'), { recursive: true });
  await writeFile(join(root, '.tmp', 'old-job', 'deep', 'a.txt'), 'x');
  await writeFile(join(root, '.tmp', 'loose.txt'), 'x');
  const log = { info: vi.fn(), warn: vi.fn() };
  expect(await sweepTmp(root, log)).toBe(2);
  expect(await readdir(join(root, '.tmp'))).toEqual([]);
  expect(log.info).toHaveBeenCalledTimes(1);
  expect(log.info).toHaveBeenCalledWith({ root, entries: 2 }, 'knowledge .tmp swept: 2 entries');
});

it('an unmarked root is never swept', async () => {
  await mkdir(join(root, '.tmp'), { recursive: true });
  await writeFile(join(root, '.tmp', 'x.txt'), 'x');
  const log = { info: vi.fn(), warn: vi.fn() };
  expect(await sweepTmp(root, log)).toBe(0);
  expect(await readdir(join(root, '.tmp'))).toEqual(['x.txt']);
  expect(log.warn).toHaveBeenCalled();
});

it('F-SEC-7c: a .tmp that is itself a junction is refused, and nothing it points at is touched', async () => {
  await writeMarker(root);
  await symlink(outside, join(root, '.tmp'), 'junction');
  try {
    const log = { info: vi.fn(), warn: vi.fn() };
    expect(await sweepTmp(root, log)).toBe(0);
    expect(log.warn).toHaveBeenCalledWith(expect.objectContaining({ root }), 'knowledge .tmp is a link: not swept');
    expect(await readdir(outside)).toEqual(['keep.txt']);
  } finally {
    await unlink(join(root, '.tmp'));
  }
});

it('F-SEC-7c: a junction INSIDE .tmp is removed as a link, never recursed through', async () => {
  await writeMarker(root);
  await mkdir(join(root, '.tmp'), { recursive: true });
  await symlink(outside, join(root, '.tmp', 'trap'), 'junction');
  const log = { info: vi.fn(), warn: vi.fn() };
  expect(await sweepTmp(root, log)).toBe(1);
  expect(await readdir(join(root, '.tmp'))).toEqual([]);
  expect(await readdir(outside)).toEqual(['keep.txt']);
});
