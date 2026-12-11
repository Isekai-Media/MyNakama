/**
 * The OBS screenshots' client: the folder's status, the
 * keep-the-last-N-days setting, the once-only notice, and Open folder. Every write sends `x-nakama-ui: 1` and a JSON
 * body, as the daemon's route asks; nothing writes on a GET. Open folder sends no path.
 */
import type { ScreenshotsStatus } from '@nakama/contracts/obs';
import { daemonHttpUrl } from '../lib/daemon.ts';

export type { ScreenshotsStatus };

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(daemonHttpUrl(path), init);
  if (!res.ok) {
    let why = `screenshots ${res.status}`;
    try { why = ((await res.json()) as { message?: string; error?: string }).message ?? why; } catch { /* keep the status */ }
    throw new Error(why);
  }
  return (await res.json()) as T;
}
const write = <T>(method: 'PUT' | 'POST', path: string, body: unknown): Promise<T> =>
  call(path, { method, headers: { 'content-type': 'application/json', 'x-nakama-ui': '1' }, body: JSON.stringify(body) });

export const getScreenshots = (signal?: AbortSignal): Promise<ScreenshotsStatus> => call('/api/screenshots', { signal });
/** null keeps everything; a whole number of days keeps that many, and older day folders are removed now. */
export const setKeepDays = (keepDays: number | null): Promise<ScreenshotsStatus> => write('PUT', '/api/screenshots', { keepDays });
/** The Look's picture width: one of `LOOK_WIDTHS`. */
export const setLookWidth = (lookWidth: number): Promise<ScreenshotsStatus> => write('PUT', '/api/screenshots', { lookWidth });
export const markScreenshotNoticeSeen = (): Promise<{ ok: true }> => write('POST', '/api/screenshots/notice-seen', {});
export const revealScreenshots = (): Promise<{ ok: true }> => write('POST', '/api/screenshots/reveal', {});
