/**
 * The first-screenshot notice, app-wide: the first time a
 * screenshot exists, one info notice behind the bell says where it is saved, with the Screenshots panel as its fix.
 * Opening that panel marks it seen, for good (`noticeSeen` in the daemon), so it shows once, ever.
 *
 * It is mounted by ONE line in `shell/useSystemIssues.ts` (the shell places it):
 *   `return [...systemIssues({ … }), ...useScreenshotNotice(daemon === 'connected')];`
 */
import { useEffect, useState } from 'react';
import { SCREENSHOT_NOTICE } from '@nakama/contracts/obs';
import type { SystemIssue } from '../../../adapters/issues.ts';
import { getScreenshots, type ScreenshotsStatus } from '../../../api/screenshots.ts';

/** How often the app asks whether a first screenshot exists, until the notice has been seen. */
const SCREENSHOT_NOTICE_POLL_MS = 30_000;
export const SCREENSHOTS_PANEL_ROUTE = '/settings/more/screenshots';
const FIRST_SCREENSHOT_TITLE = 'Your companion took its first screenshot';

/** The notice for this status, or null when none is due. */
export function screenshotIssue(status: Pick<ScreenshotsStatus, 'noticeDue'> | null): SystemIssue | null {
  if (!status?.noticeDue) return null;
  return {
    id: 'first-screenshot',
    severity: 'info',
    title: FIRST_SCREENSHOT_TITLE,
    detail: `${SCREENSHOT_NOTICE} The folder is in Settings, under Screenshots.`,
    fix: { label: 'Show the folder', icon: 'video', to: SCREENSHOTS_PANEL_ROUTE },
  };
}

/** True when asking again can never change the answer: a screenshot exists and its notice was already seen. */
export const noticeSettled = (status: Pick<ScreenshotsStatus, 'count' | 'noticeDue'> | null): boolean =>
  status !== null && status.count > 0 && !status.noticeDue;

/** The notice as a list for the bell: read now, then every SCREENSHOT_NOTICE_POLL_MS until it is settled. */
export function useScreenshotNotice(connected: boolean): SystemIssue[] {
  const [status, setStatus] = useState<ScreenshotsStatus | null>(null);
  useEffect(() => {
    if (!connected || noticeSettled(status)) return;
    const abort = new AbortController();
    const ask = () => { getScreenshots(abort.signal).then((s) => { if (!abort.signal.aborted) setStatus(s); }, () => undefined); };
    if (status === null) ask();
    const timer = setInterval(ask, SCREENSHOT_NOTICE_POLL_MS);
    return () => { abort.abort(); clearInterval(timer); };
  }, [connected, status]);
  const issue = screenshotIssue(status);
  return issue ? [issue] : [];
}
