/** The daemon's log file: one rotating file under `<dataDir>/logs`, named by the local day,
 *  a new part when a file would pass the size cap, and at most the named count of files kept. A broken disk never
 *  takes logging down. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { RotatingLogFile, LOG_DIR_MAX_BYTES, LOG_FILE_MAX_BYTES, LOG_FILE_MAX_COUNT, logDir } from './logFile.js';
import { LOG_DIR_NAME, logFileName, parseLogFileName } from './logFileName.js';

let base: string;
beforeEach(async () => { base = await mkdtemp(join(tmpdir(), 'nakama-logfile-')); });
afterEach(async () => { await rm(base, { recursive: true, force: true }); });

const day = (d: string) => () => new Date(`${d}T12:00:00`);
const line = (n: number, width = 40) => `${String(n).padStart(4, '0')} ${'x'.repeat(width - 6)}\n`;

it('names: daemon-<local day>.log, then .1, .2 parts; anything else is not a log file', () => {
  expect(logFileName(new Date(2026, 10, 4, 23, 59), 0)).toBe('daemon-2026-11-04.log');
  expect(logFileName(new Date(2026, 10, 4), 2)).toBe('daemon-2026-11-04.2.log');
  expect(parseLogFileName('daemon-2026-11-04.2.log')).toEqual({ day: '2026-11-04', part: 2 });
  expect(parseLogFileName('daemon-2026-11-04.log')).toEqual({ day: '2026-11-04', part: 0 });
  for (const other of ['daemon-stderr.log', 'notes.md', 'daemon-2026-11-04.log.bak', '../daemon-2026-11-04.log']) expect(parseLogFileName(other)).toBeNull();
  expect(LOG_DIR_NAME).toBe('logs');
});

it('the folder is <NAKAMA_DATA_DIR or ~/.nakama>/logs, never a machine path', () => {
  expect(logDir({ NAKAMA_DATA_DIR: join(base, 'data') })).toBe(join(base, 'data', 'logs'));
  expect(logDir({})).toMatch(/[\\/]\.nakama[\\/]logs$/);
});

it('the caps are named: a few MB a file, a handful of files', () => {
  expect(LOG_FILE_MAX_BYTES).toBe(5 * 1024 * 1024);
  expect(LOG_FILE_MAX_COUNT).toBe(10);
  expect(LOG_DIR_MAX_BYTES).toBe(50 * 1024 * 1024);
});

it('the named caps are the ones a real log file runs on: at the cap a new part opens and the oldest part is dropped', async () => {
  const dir = join(base, 'logs');
  await mkdir(dir);
  // A full folder: LOG_FILE_MAX_COUNT parts of one day, the newest one line short of LOG_FILE_MAX_BYTES.
  const newest = LOG_FILE_MAX_COUNT - 1;
  for (let part = 0; part < newest; part++) await writeFile(join(dir, logFileName('2026-11-04', part)), line(part));
  await writeFile(join(dir, logFileName('2026-11-04', newest)), Buffer.alloc(LOG_FILE_MAX_BYTES - 40, 0x78));
  const file = new RotatingLogFile({ dir, now: day('2026-11-04') }); // no caps passed: the named ones
  file.write(line(1)); // exactly reaches the cap: it still fits
  expect((await stat(join(dir, logFileName('2026-11-04', newest)))).size).toBe(LOG_FILE_MAX_BYTES);
  expect((await readdir(dir)).filter((n) => parseLogFileName(n))).toHaveLength(LOG_FILE_MAX_COUNT);
  file.write(line(2)); // one line over: a new part, and the oldest goes
  const parts = (await readdir(dir)).flatMap((n) => parseLogFileName(n) ?? []).map((p) => p.part).sort((a, b) => a - b);
  expect(parts).toEqual(Array.from({ length: LOG_FILE_MAX_COUNT }, (_, i) => i + 1));
  expect(await readFile(join(dir, logFileName('2026-11-04', LOG_FILE_MAX_COUNT)), 'utf8')).toBe(line(2));
  let total = 0;
  for (const name of await readdir(dir)) total += (await stat(join(dir, name))).size;
  expect(total).toBeLessThanOrEqual(LOG_DIR_MAX_BYTES);
});

it('writes lines to today’s file, creating the folder', async () => {
  const dir = join(base, 'logs');
  const file = new RotatingLogFile({ dir, now: day('2026-11-04') });
  file.write(line(1));
  file.write(line(2));
  expect(await readFile(join(dir, 'daemon-2026-11-04.log'), 'utf8')).toBe(line(1) + line(2));
});

it('a file never passes the size cap: the next line starts a new part', async () => {
  const dir = join(base, 'logs');
  const file = new RotatingLogFile({ dir, maxBytes: 100, maxFiles: 10, now: day('2026-11-04') });
  for (let i = 0; i < 7; i++) file.write(line(i)); // 7 × 40 B, 2 lines per 100 B file
  const names = (await readdir(dir)).sort();
  expect(names).toEqual(['daemon-2026-11-04.1.log', 'daemon-2026-11-04.2.log', 'daemon-2026-11-04.3.log', 'daemon-2026-11-04.log']);
  for (const n of names) expect((await stat(join(dir, n))).size).toBeLessThanOrEqual(100);
  expect(await readFile(join(dir, 'daemon-2026-11-04.3.log'), 'utf8')).toBe(line(6));
});

it('rotation keeps at most N files, dropping the oldest day and part first, and never another file', async () => {
  const dir = join(base, 'logs');
  const old = new RotatingLogFile({ dir, maxBytes: 100, maxFiles: 3, now: day('2026-11-02') });
  for (let i = 0; i < 4; i++) old.write(line(i)); // 2026-11-02: .log and .1.log
  await writeFile(join(dir, 'daemon-stderr.log'), 'crash text');
  await writeFile(join(dir, 'keep-me.txt'), 'not a log');
  const today = new RotatingLogFile({ dir, maxBytes: 100, maxFiles: 3, now: day('2026-11-04') });
  for (let i = 0; i < 6; i++) today.write(line(i)); // 2026-11-04: .log, .1.log, .2.log
  const logs = (await readdir(dir)).filter((n) => parseLogFileName(n)).sort();
  expect(logs).toEqual(['daemon-2026-11-04.1.log', 'daemon-2026-11-04.2.log', 'daemon-2026-11-04.log']);
  expect(await readFile(join(dir, 'daemon-stderr.log'), 'utf8')).toBe('crash text');
  expect(await readFile(join(dir, 'keep-me.txt'), 'utf8')).toBe('not a log');
});

it('a restart appends to today’s latest part instead of starting over', async () => {
  const dir = join(base, 'logs');
  const first = new RotatingLogFile({ dir, maxBytes: 100, now: day('2026-11-04') });
  for (let i = 0; i < 3; i++) first.write(line(i)); // .log (2 lines), .1.log (1 line)
  const second = new RotatingLogFile({ dir, maxBytes: 100, now: day('2026-11-04') });
  second.write(line(9));
  expect(await readFile(join(dir, 'daemon-2026-11-04.1.log'), 'utf8')).toBe(line(2) + line(9));
});

it('the day turning over starts the new day’s file', async () => {
  const dir = join(base, 'logs');
  let now = new Date('2026-11-04T23:59:00');
  const file = new RotatingLogFile({ dir, now: () => now });
  file.write(line(1));
  now = new Date('2026-11-05T00:01:00');
  file.write(line(2));
  expect(await readFile(join(dir, 'daemon-2026-11-05.log'), 'utf8')).toBe(line(2));
});

it('a folder that cannot be written disables the file once, says so on stderr, and never throws', async () => {
  const blocker = join(base, 'not-a-dir');
  await writeFile(blocker, 'a file where the folder should be');
  const err = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
  const file = new RotatingLogFile({ dir: join(blocker, 'logs') });
  expect(() => { file.write(line(1)); file.write(line(2)); }).not.toThrow();
  expect(err).toHaveBeenCalledOnce();
  expect(String(err.mock.calls[0]![0])).toMatch(/log file disabled/);
  err.mockRestore();
});
