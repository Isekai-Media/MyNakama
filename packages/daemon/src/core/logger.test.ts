/** The daemon's logger with its file sink: the same lines go to the console and to the
 *  rotating file, and the secret fields are redacted before EITHER sees them, so no secret reaches the file. */
import { afterEach, beforeEach, expect, it } from 'vitest';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Writable } from 'node:stream';
import { createLogger, LOG_REDACT_PATHS, logFileEnabled } from './logger.js';
import { RotatingLogFile } from './logFile.js';

let base: string;
beforeEach(async () => { base = await mkdtemp(join(tmpdir(), 'nakama-logger-')); });
afterEach(async () => { await rm(base, { recursive: true, force: true }); });

function setup(level = 'info') {
  const dir = join(base, 'logs');
  const consoleLines: string[] = [];
  const console = new Writable({ write(chunk, _enc, done) { consoleLines.push(String(chunk)); done(); } });
  const log = createLogger({ level, console, file: new RotatingLogFile({ dir }) });
  const fileText = async () => {
    const [name] = await readdir(dir);
    return readFile(join(dir, name!), 'utf8');
  };
  return { log, consoleLines, fileText };
}

it('the file gets the same line as the console, as JSON with its message and fields', async () => {
  const { log, consoleLines, fileText } = setup();
  log.info({ root: 'C:\\x', notes: 8 }, 'knowledge migrated: 8 notes');
  const text = await fileText();
  const entry = JSON.parse(text.trim());
  expect(entry).toMatchObject({ level: 30, msg: 'knowledge migrated: 8 notes', root: 'C:\\x', notes: 8 });
  expect(consoleLines.join('')).toBe(text);
});

it('a secret field never lands in the file (nor on the console): each redact path reads [Redacted]', async () => {
  const { log, consoleLines, fileText } = setup();
  log.info({ password: 'hunter2', token: 'tok-123', authorization: 'Bearer abc', streamerBot: { password: 'sb-pass', url: 'ws://127.0.0.1:8080/' }, obs: { password: 'obs-pass' } }, 'connect');
  const text = await fileText();
  for (const secret of ['hunter2', 'tok-123', 'Bearer abc', 'sb-pass', 'obs-pass']) {
    expect(text).not.toContain(secret);
    expect(consoleLines.join('')).not.toContain(secret);
  }
  const entry = JSON.parse(text.trim());
  expect(entry).toMatchObject({ password: '[Redacted]', token: '[Redacted]', authorization: '[Redacted]', streamerBot: { password: '[Redacted]', url: 'ws://127.0.0.1:8080/' }, obs: { password: '[Redacted]' } });
  expect(LOG_REDACT_PATHS).toEqual(expect.arrayContaining(['password', 'token', '*.password', 'streamerBot.password', 'authorization']));
});

it('the level is unchanged: below it, nothing is written anywhere', async () => {
  const { log, consoleLines } = setup('info');
  log.debug({ username: 'viewer' }, 'security layer: line dropped before the personas');
  expect(consoleLines).toEqual([]);
});

it('the file is on for a real daemon and off under the test runner or when switched off', () => {
  expect(logFileEnabled({})).toBe(true);
  expect(logFileEnabled({ VITEST: 'true' })).toBe(false);
  expect(logFileEnabled({ NAKAMA_LOG_FILE: 'off' })).toBe(false);
});
