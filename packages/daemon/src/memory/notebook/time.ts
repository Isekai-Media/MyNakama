/** The notebook's clock words: local times with their offset, the minute stamp of a note's name, a dated line. */

const pad = (n: number, w = 2): string => String(Math.abs(Math.trunc(n))).padStart(w, '0');

/** `2026-11-14T18:03:00-08:00`: the machine's local time, with the offset kept so the instant never moves. */
export function localIso(d: Date): string {
  const off = -d.getTimezoneOffset();
  const sign = off >= 0 ? '+' : '-';
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}${sign}${pad(off / 60)}:${pad(off % 60)}`;
}

/** `2026-11-14 18:03`, the when of an appended line. */
export function localMinute(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** `2026-11-14 1803`, the name of a note kept without a path (a valid name segment). */
export function noteStamp(d: Date): string {
  return localMinute(d).replace(':', '');
}
