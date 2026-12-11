/** Logs and the bug report: the folder, the report with the security question asked first, and
 *  opening a folder, which carries the panel header and names the folder, never a path. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
vi.mock('../lib/daemon.ts', () => ({ daemonHttpUrl: (p: string) => `http://daemon${p}` }));
import { getLogsFolder, revealLogs, saveBugReport } from './logs.ts';

const calls: Array<{ url: string; init?: RequestInit }> = [];
let answer: { status: number; body: unknown } = { status: 200, body: {} };
beforeEach(() => {
  calls.length = 0;
  answer = { status: 200, body: { ok: true } };
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    return new Response(JSON.stringify(answer.body), { status: answer.status, headers: { 'content-type': 'application/json' } });
  }));
});
afterEach(() => { vi.unstubAllGlobals(); });

it('reads the logs folder', async () => {
  answer.body = { path: 'C:/data/logs' };
  expect(await getLogsFolder()).toEqual({ path: 'C:/data/logs' });
  expect(calls[0]!.url).toBe('http://daemon/api/logs/folder');
});

it('saves a bug report with the answer to the security question', async () => {
  answer.body = { ok: true, path: 'C:/data/bug-reports/r.txt', share: { kind: 'private-security', text: 'See SECURITY.md.' } };
  const written = await saveBugReport(true);
  expect(written.share.kind).toBe('private-security');
  expect(calls[0]!.url).toBe('http://daemon/api/logs/bug-report');
  expect(calls[0]!.init?.method).toBe('POST');
  expect(JSON.parse(String(calls[0]!.init?.body))).toEqual({ security: true });
});

it('a report that could not be written is the daemon plain sentence', async () => {
  answer = { status: 500, body: { ok: false, message: 'The bug report could not be saved.' } };
  await expect(saveBugReport(false)).rejects.toThrow('The bug report could not be saved.');
});

it('opening a folder names it and carries the panel header', async () => {
  await revealLogs('logs');
  await revealLogs('bug-reports');
  for (const [i, folder] of (['logs', 'bug-reports'] as const).entries()) {
    const c = calls[i]!;
    expect(c.url).toBe('http://daemon/api/logs/reveal');
    expect(c.init?.method).toBe('POST');
    expect(new Headers(c.init?.headers).get('x-nakama-ui')).toBe('1');
    expect(JSON.parse(String(c.init?.body))).toEqual({ folder });
  }
});
