/**
 * The re-film (harness only): the library assets a take's page asked for, and how each ended. The blink's atlases
 * (props/<id>/face/…) load in the page with no telemetry line when they succeed, and the takes showed no blink, so
 * the take records every library asset request (the model, its card, the atlases) with its HTTP status or the browser's
 * failure, as a log line in the sidecar: a companion that loaded with no atlas request says the atlases were never asked
 * for. Pure.
 */

/** The library path a daemon asset URL asks for (its `rel`, decoded), or null. */
function relOf(url) {
  try {
    const u = new URL(url);
    return u.pathname.endsWith('/api/avatar/library/asset') ? u.searchParams.get('rel') : null;
  } catch {
    return null;
  }
}

/** The sidecar line for a library asset's request (`status`: the HTTP status, or the failure text), or null when not one. */
export function libraryAssetLine(url, status) {
  const rel = relOf(url);
  if (!rel) return null;
  return `film: library asset ${rel} → ${typeof status === 'number' ? status : `failed (${status})`}`;
}
