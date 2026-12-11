/**
 * The baked-flat light's time-of-day tint (WORLD_REQUIREMENTS row 12): the world's `lighting.tintKeys` blended by the
 * local hour into one colour that multiplies its unlit vertex-coloured materials (2026-10-16). White
 * without keys.
 */
export type Rgb = [number, number, number];

const rgb = (hex: string): Rgb => [parseInt(hex.slice(1, 3), 16) / 255, parseInt(hex.slice(3, 5), 16) / 255, parseInt(hex.slice(5, 7), 16) / 255];

export function tintAt(keys: Array<{ hour: number; color: string }> | undefined, hour: number): Rgb {
  if (!keys?.length) return [1, 1, 1];
  const h = ((hour % 24) + 24) % 24;
  const ks = keys.map((k) => ({ hour: k.hour, c: rgb(k.color) }));
  // The keys wrap round midnight: before the first, blend from the last (a day earlier); after the last, to the first.
  const first = ks[0]!, last = ks[ks.length - 1]!;
  let a = { hour: last.hour - 24, c: last.c }, b = first;
  for (let i = 0; i < ks.length; i++) {
    if (ks[i]!.hour <= h) { a = ks[i]!; b = ks[i + 1] ?? { hour: first.hour + 24, c: first.c }; }
  }
  const u = b.hour === a.hour ? 0 : (h - a.hour) / (b.hour - a.hour);
  return [0, 1, 2].map((i) => a.c[i]! + (b.c[i]! - a.c[i]!) * u) as Rgb;
}
