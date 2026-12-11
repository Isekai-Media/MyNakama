/**
 * The pinned hour: the director's day and the world's light read the local clock, so every take runs at the same
 * local hour by a timezone (the browser's and the daemon's), never by faking time: frames and timers stay real.
 */

/** An IANA `Etc/GMT±N` zone whose local hour at `now` is `hour`. Etc signs are inverted: Etc/GMT-3 is UTC+3. */
export function timezoneForHour(hour, now = new Date()) {
  let offset = (((hour - now.getUTCHours()) % 24) + 24) % 24;
  if (offset > 14) offset -= 24; // Etc zones run from UTC-12 to UTC+14
  if (offset === 0) return 'Etc/GMT';
  return `Etc/GMT${offset > 0 ? '-' : '+'}${Math.abs(offset)}`;
}
