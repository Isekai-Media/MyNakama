/**
 * The bug report file: what it holds, what it never holds, and its cap. A scratch logs folder per test; nothing real.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { BUG_REPORT_KEEP, BUG_REPORT_WORDS, redactLine, writeBugReport, type BugReportInput } from './bugReport.js';
import { LOG_REDACT_PATHS } from '../core/logger.js';
import { SB_PASSWORD_ENV, SB_PASSWORD_KEY, SbPassword } from '../settings/sbPassword.js';
import { dayKey, logFileName, STDERR_LOG_FILE } from '../core/logFileName.js';

const NOW = new Date(2026, 11, 7, 10, 30, 0);
const TODAY = dayKey(NOW);
const SB_PASSWORD = 'sb-pass-PLANTED-8c1e';
const TOKEN = 'tok-PLANTED-55aa';

let root: string;
let logsDir: string;
let reportsDir: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'nakama-bug-report-'));
  logsDir = join(root, 'logs');
  reportsDir = join(root, 'bug-reports');
  await mkdir(logsDir, { recursive: true });
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

const line = (o: object) => JSON.stringify(o);
function input(over: Partial<BugReportInput> = {}): BugReportInput {
  return {
    logsDir, reportsDir, now: NOW, security: false, privacy: { home: 'C:\\Users\\Nobody Here', userName: 'nobodyhere', hostName: 'NO-PC-0' }, timeline: null, secretValues: [SB_PASSWORD],
    app: { version: '0.1.0', commit: 'a'.repeat(40), os: 'win32 10.0 x64, node v24' },
    ...over,
  };
}

describe('what the report holds', () => {
  it('today\'s log parts in order, the app facts, the timeline, and a plain contents list saying it may hold conversation', async () => {
    await writeFile(join(logsDir, logFileName(TODAY, 0)), `${line({ msg: 'first today' })}\n`);
    await writeFile(join(logsDir, logFileName(TODAY, 1)), `${line({ msg: 'second today' })}\n`);
    await writeFile(join(logsDir, logFileName('2026-12-06', 0)), `${line({ msg: 'yesterday' })}\n`);
    const report = await writeBugReport(input({ timeline: { v: 1, sources: { shell: [] } } }));
    const text = await readFile(report.path, 'utf8');
    expect(text.indexOf('first today')).toBeGreaterThan(0);
    expect(text.indexOf('second today')).toBeGreaterThan(text.indexOf('first today'));
    expect(text).not.toContain('yesterday');
    expect(text).toContain('Nakama version: 0.1.0');
    expect(text).toContain(`Commit: ${'a'.repeat(40)}`);
    expect(text).toContain('OS: win32');
    expect(text).toContain('"sources":{"shell":[]}');
    expect(report.contents.join('\n')).toMatch(/conversation text/);
    expect(report.contents.some((c) => c.includes('load timeline'))).toBe(true);
    expect(report.path.startsWith(reportsDir)).toBe(true);
    expect(report.cut).toBe(false);
  });

  it('no timeline and no logs: the file still writes and says so', async () => {
    const report = await writeBugReport(input());
    const text = await readFile(report.path, 'utf8');
    expect(text).toContain('(none recorded)');
    expect(text).toContain('(no log lines today)');
    expect(report.contents.some((c) => c.includes('load timeline'))).toBe(false);
  });

  it('the shell\'s crash text joins the report when it exists', async () => {
    await writeFile(join(logsDir, STDERR_LOG_FILE), 'thread panicked at sidecar\n');
    const report = await writeBugReport(input());
    expect(await readFile(report.path, 'utf8')).toContain('thread panicked at sidecar');
    expect(report.contents.some((c) => c.includes('crash text'))).toBe(true);
  });
});

describe('nothing secret is in the file', () => {
  it('the Streamer.bot password, now read from the key store (and the env and an unfinished move\'s plain copy), is still cut', async () => {
    const STORED = 'made-up-stored-9a1c';
    const FROM_ENV = 'made-up-env-41dd';
    const CARRIED = 'made-up-carried-07fe';
    const keys = { get: (p: string) => (p === SB_PASSWORD_KEY ? STORED : null), state: () => 'set' as const, set: async () => {}, delete: async () => {} };
    const cuts = new SbPassword(keys, { [SB_PASSWORD_ENV]: FROM_ENV }, CARRIED).secretValues();
    expect(cuts).toEqual(expect.arrayContaining([FROM_ENV, CARRIED]));
    const stored = new SbPassword(keys, {}).secretValues();
    expect(stored).toEqual([STORED]);
    await writeFile(join(logsDir, logFileName(TODAY, 0)), `${line({ msg: `auth with ${STORED} / ${FROM_ENV} / ${CARRIED}` })}\n`);
    const report = await writeBugReport(input({ secretValues: [...new Set([...cuts, ...stored])] }));
    const text = await readFile(report.path, 'utf8');
    for (const value of [STORED, FROM_ENV, CARRIED]) expect(text).not.toContain(value);
  });


  it('a planted token, a nested authorization and the Streamer.bot password are all absent', async () => {
    const lines = [
      line({ msg: 'login', hostname: 'MY-PC-NAME', token: TOKEN }),
      line({ msg: 'req', req: { headers: { authorization: `Bearer ${TOKEN}` } } }),
      line({ msg: 'deep', a: { b: { c: { secret: TOKEN, password: TOKEN } } } }),
      line({ msg: `connecting with ${SB_PASSWORD} to streamer.bot` }),
      `plain text line carrying ${SB_PASSWORD}`,
    ];
    await writeFile(join(logsDir, logFileName(TODAY, 0)), `${lines.join('\n')}\n`);
    await writeFile(join(logsDir, STDERR_LOG_FILE), `crash: ${SB_PASSWORD}\n`);
    const report = await writeBugReport(input({ timeline: { note: SB_PASSWORD } }));
    const text = await readFile(report.path, 'utf8');
    expect(text).not.toContain(TOKEN);
    expect(text).not.toContain(SB_PASSWORD);
    expect(text).toContain('[Redacted]');
    expect(text).toContain('"msg":"login"');
    expect(text).not.toContain('MY-PC-NAME');
  });

  it('every key the logger redacts is censored by the report too (one list, read from the logger)', () => {
    for (const path of LOG_REDACT_PATHS) {
      const key = path.slice(path.lastIndexOf('.') + 1);
      expect(redactLine(line({ [key]: TOKEN, nested: { [key]: TOKEN } }), [])).not.toContain(TOKEN);
    }
  });

  it('an empty secret value is ignored, not used to censor every gap', () => {
    expect(redactLine('hello', [''])).toBe('hello');
  });
});

describe('nothing names the user or the PC', () => {
  const who = { home: 'C:\\Users\\Mirabel Q', userName: 'mirabelq', hostName: 'MIRA-RIG-7' };
  const clean = (l: string) => redactLine(l, [], who);
  const forms: [string, string][] = [
    ['back slashes, plain text', 'opened C:\\Users\\Mirabel Q\\.nakama\\settings.json'],
    ['forward slashes', 'opened C:/Users/Mirabel Q/.nakama/settings.json'],
    ['other letter case', 'opened c:\\users\\MIRABEL q\\.nakama'],
    ['mixed slashes', 'opened C:\\Users/Mirabel Q\\.nakama'],
    ['Git Bash form', 'opened /c/Users/Mirabel Q/.nakama'],
    ['the home itself, at the end', 'home is C:\\Users\\Mirabel Q'],
  ];
  it.each(forms)('the home folder is written as ~ (%s)', (_form, text) => {
    const out = clean(text);
    expect(out.toLowerCase()).not.toContain('mirabel');
    expect(out).toContain('~');
  });

  it('a JSON line with JSON-escaped double backslashes keeps its path as ~ and stays JSON', () => {
    const out = clean(JSON.stringify({ msg: 'loaded', file: 'C:\\Users\\Mirabel Q\\.nakama\\x.json' }));
    expect(out.toLowerCase()).not.toContain('mirabel');
    expect(JSON.parse(out).file).toBe('~\\.nakama\\x.json');
  });

  it('a JSON-escaped path inside a plain text line (crash text) is cut too', () => {
    expect(clean('panicked: "C:\\\\Users\\\\Mirabel Q\\\\AppData"').toLowerCase()).not.toContain('mirabel');
  });

  it('the Windows user name and the PC name are cut where they stand alone, in any case', () => {
    const out = clean('user MirabelQ on mira-rig-7 (D:\\profiles\\mirabelq\\x); host=MIRA-RIG-7.');
    expect(out.toLowerCase()).not.toMatch(/mirabelq|mira-rig-7/);
    expect(out).toContain('[user]');
    expect(out).toContain('[pc]');
  });

  it('a name inside a longer word is left alone; a name too short to be safe to cut is not used', () => {
    expect(clean('mirabelqs and xmirabelq')).toBe('mirabelqs and xmirabelq');
    expect(redactLine('a cat at a mat', [], { home: '', userName: 'a', hostName: '' })).toBe('a cat at a mat');
  });

  it('the whole file holds no form of them: logs, crash text and timeline', async () => {
    const lines = [
      JSON.stringify({ msg: 'boot', dataDir: 'C:\\Users\\Mirabel Q\\.nakama', hostname: 'MIRA-RIG-7' }),
      'plain C:/Users/Mirabel Q/x and c:\\USERS\\mirabel q\\y',
      'user mirabelq on MIRA-RIG-7',
    ];
    await writeFile(join(logsDir, logFileName(TODAY, 0)), `${lines.join('\n')}\n`);
    await writeFile(join(logsDir, STDERR_LOG_FILE), 'at /c/Users/Mirabel Q/app.exe on mira-rig-7\n');
    const report = await writeBugReport(input({ privacy: who, timeline: { dir: 'C:\\Users\\Mirabel Q\\t' } }));
    const text = (await readFile(report.path, 'utf8')).toLowerCase();
    for (const bad of ['mirabel', 'mira-rig-7']) expect(text).not.toContain(bad);
    expect(report.contents.join(' ')).toMatch(/user name/);
  });
});

describe('the cap', () => {
  it('an oversized log is cut from the oldest end, the newest line kept, and the file says so', async () => {
    const many = Array.from({ length: 400 }, (_, i) => line({ msg: `line-${String(i).padStart(4, '0')}`, pad: 'x'.repeat(80) }));
    await writeFile(join(logsDir, logFileName(TODAY, 0)), `${many.join('\n')}\n`);
    const maxBytes = 8 * 1024;
    const report = await writeBugReport(input({ maxBytes }));
    const text = await readFile(report.path, 'utf8');
    expect(report.cut).toBe(true);
    expect(report.bytes).toBeLessThanOrEqual(maxBytes);
    expect(Buffer.byteLength(text)).toBe(report.bytes);
    expect(text).toContain('line-0399');
    expect(text).not.toContain('line-0000');
    expect(text).toMatch(/older lines cut: the report is capped at 8192 bytes/);
  });

  it('the folder keeps the newest reports only', async () => {
    const paths: string[] = [];
    for (let i = 0; i < BUG_REPORT_KEEP + 2; i++) paths.push((await writeBugReport(input({ now: new Date(NOW.getTime() + i * 1000) }))).path);
    const names = await readdir(reportsDir);
    expect(names).toHaveLength(BUG_REPORT_KEEP);
    expect(names).toContain(basename(paths.at(-1)!));
    expect(names).not.toContain(basename(paths[0]!));
  });
});

describe('where to take it', () => {
  it('a security problem points to the private route and never to public issues', async () => {
    const report = await writeBugReport(input({ security: true }));
    expect(report.share.kind).toBe('private-security');
    expect(report.share.text).toContain('SECURITY.md');
    expect(report.share.text).toMatch(/do not post it in public issues/);
  });

  it('an ordinary problem points to a public issue', async () => {
    const report = await writeBugReport(input());
    expect(report.share).toEqual({ kind: 'public-issue', text: BUG_REPORT_WORDS.publicIssue });
  });
});
