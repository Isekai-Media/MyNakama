import type { AlertEvent } from '@nakama/contracts/events';
import { panelRead } from './panelReads.ts';
import { PLATFORM_NAMES } from '../../../adapters/streamer.ts';

export const ALERT_LIMIT = 200;
const ALERT_WORDS: Readonly<Record<string, string>> = {
  follow: 'followed', sub: 'subscribed', member: 'subscribed', resub: 'resubscribed',
  giftsub: 'gifted', cheer: 'cheered', superchat: 'tipped', kicks: 'tipped', raid: 'raid',
};
export { PLATFORM_NAMES } from '../../../adapters/streamer.ts';
const UNNAMED_ALERT_WORD = 'alert';

/** The word for a kind; a kind with no word is still a row. `hasOwn`, so a name on Object is never a word. */
export function alertWord(kind: string): string {
  return Object.hasOwn(ALERT_WORDS, kind) ? ALERT_WORDS[kind]! : UNNAMED_ALERT_WORD;
}

/** The daemon's retained alerts, oldest first, unvalidated (`appendAlert` validates). A malformed reply throws. */
export async function readAlertHistory(signal: AbortSignal): Promise<readonly unknown[]> {
  const alerts = (await panelRead(`/api/alerts?limit=${ALERT_LIMIT}`, signal) as { alerts?: unknown } | null)?.alerts;
  if (!Array.isArray(alerts)) throw new Error('invalid alert history');
  return alerts;
}

/**
 * The history read of a live alert feed. Call it at mount and at EVERY socket open, the first included: an alert
 * published between a snapshot and the socket's attach is in neither, so only a read after the open closes the gap.
 * Rows from any valid read are handed on (the caller's merge dedupes); only the latest read settles `settled`.
 */
export function alertHistoryReader(
  signal: AbortSignal, rows: (alerts: readonly unknown[]) => void, settled: (available: boolean) => void,
): () => void {
  let latest = 0;
  return () => {
    const read = ++latest;
    void readAlertHistory(signal).then(alerts => {
      if (signal.aborted) return;
      rows(alerts);
      if (read === latest) settled(true);
    }, () => { if (!signal.aborted && read === latest) settled(false); });
  };
}

function isAlert(raw: unknown): raw is AlertEvent {
  if (!raw || typeof raw !== 'object') return false;
  const e = raw as Record<string, unknown>;
  return e.type === 'alert' && typeof e.kind === 'string' && typeof e.user === 'string'
    && typeof e.platform === 'string' && Object.hasOwn(PLATFORM_NAMES, e.platform)
    && typeof e.ts === 'number' && Number.isFinite(e.ts)
    && (e.test === undefined || typeof e.test === 'boolean');
}

/** The bus has no event id. Equal timestamp/payload copies from history and live are one row. */
export function alertKey(e: AlertEvent): string {
  return JSON.stringify([e.ts, e.platform, e.kind, e.user, e.test === true, e.params?.amount, e.params?.tier]);
}
export function appendAlert(rows: readonly AlertEvent[], raw: unknown): readonly AlertEvent[] {
  if (!isAlert(raw) || rows.some(e => alertKey(e) === alertKey(raw))) return rows;
  return [...rows, raw].sort((a, b) => a.ts - b.ts).slice(-ALERT_LIMIT);
}
