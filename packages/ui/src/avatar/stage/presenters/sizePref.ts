/**
 * The user's size setting, as the engine reads it: `companion.prefs.size` (the app, Settings → first screen), a
 * multiplier on the species' natural size (`behaviour.stage.heightPx`), 0.5 to 2. It arrives in `GET /api/settings`
 * (`settings.companion`) and live as a `{ type: 'companion.prefs', prefs }` event on `/ws`. Pure.
 */
const SIZE_RANGE = { min: 0.5, max: 2, natural: 1 } as const;

export const clampSize = (k: number): number => (Number.isFinite(k) ? Math.min(SIZE_RANGE.max, Math.max(SIZE_RANGE.min, k)) : SIZE_RANGE.natural);

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;
const sizeOf = (prefs: unknown): number | null => (isObj(prefs) && typeof prefs.size === 'number' && Number.isFinite(prefs.size) ? prefs.size : null);

/** The size from `GET /api/settings`' body, or null when it carries none. */
export function sizeFromSettings(body: unknown): number | null {
  return isObj(body) && isObj(body.settings) ? sizeOf(body.settings.companion) : null;
}

/** The size from one `/ws` message (parsed or raw text), or null when it is not a `companion.prefs` event. */
export function sizeFromEvent(msg: unknown): number | null {
  let m = msg;
  if (typeof m === 'string') { try { m = JSON.parse(m); } catch { return null; } }
  return isObj(m) && m.type === 'companion.prefs' ? sizeOf(m.prefs) : null;
}
