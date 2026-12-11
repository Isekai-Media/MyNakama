/**
 * The logs folder and the bug report (the daemon half is `server/routes/logs.ts`). Nothing is
 * sent anywhere: the daemon writes one file, and the user shares it themselves. Opening a folder names it (`logs` or
 * `bug-reports`), never a path, and carries the panel header.
 */
import { daemonHttpUrl } from '../lib/daemon.ts';
import type { BugReportWritten, LogsFolderView } from '@nakama/contracts/logs';

export type { BugReportWritten, LogsFolderView };
type LogsFolder = 'logs' | 'bug-reports';

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(daemonHttpUrl(path), init);
  if (!res.ok) {
    let detail = res.statusText;
    try {
      const body = (await res.json()) as { message?: string; error?: string };
      detail = body.message ?? body.error ?? detail;
    } catch {
      /* keep the status text */
    }
    throw new Error(detail);
  }
  return (await res.json()) as T;
}

const post = (body: unknown): RequestInit => ({ method: 'POST', headers: { 'content-type': 'application/json', 'x-nakama-ui': '1' }, body: JSON.stringify(body) });

export function getLogsFolder(signal?: AbortSignal): Promise<LogsFolderView> {
  return request('/api/logs/folder', { signal });
}

/** Write one bug report; `security` is the user's answer to "Is this a security problem?", asked first. */
export function saveBugReport(security: boolean): Promise<BugReportWritten> {
  return request('/api/logs/bug-report', post({ security }));
}

/** Open the logs folder, or the bug reports folder, in the file manager. */
export async function revealLogs(folder: LogsFolder): Promise<void> {
  await request('/api/logs/reveal', post({ folder }));
}
