export { LOG_DIR_NAME } from '@nakama/contracts/diagnostics';

export const STDERR_LOG_FILE = 'daemon-stderr.log';

const PART = /^daemon-(\d{4}-\d{2}-\d{2})(?:\.(\d+))?\.log$/;

/** The local calendar day, `YYYY-MM-DD`: the streamer's day, not UTC's. */
export function dayKey(at: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`;
}

export function logFileName(at: Date | string, part: number): string {
  const day = typeof at === 'string' ? at : dayKey(at);
  return part === 0 ? `daemon-${day}.log` : `daemon-${day}.${part}.log`;
}

/** A log part's day and number, or null for anything else (the stderr file, a note, a path). */
export function parseLogFileName(name: string): { day: string; part: number } | null {
  const m = PART.exec(name);
  return m ? { day: m[1]!, part: m[2] ? Number(m[2]) : 0 } : null;
}
