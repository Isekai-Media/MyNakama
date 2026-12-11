/**
 * Pure utility scheduler for AutoAI mode (no three.js / DOM) — unit-testable headlessly.
 * AutoAI is the toggleable "Sims-style autonomous living" layer: the engine repeatedly
 * picks an ACTIVITY (sit on the sofa, examine a prop, visit a POI, roam, fidget) via a
 * lightweight weighted + cooldown + anti-repeat heuristic — NO LLM, NO events, NO TTS.
 * The renderer builds the activity list from the scene + executes the chosen one. (s-autoai-mode)
 */

export interface Activity {
  /** stable id (e.g. `prop:sofa:seat` / `poi:window` / `roam` / `fidget`) — also the cooldown key. */
  id: string;
  /** relative likelihood (≥0). Bias purposeful activities (props/POIs) above roam/fidget. */
  weight: number;
  /** minimum gap (ms) before this exact activity may repeat; omitted = no cooldown. */
  cooldownMs?: number;
}

/**
 * Pick the next activity: keep only those OFF cooldown (`now - lastUsed[id] >= cooldownMs`),
 * skip the immediately-previous one when an alternative exists (variety), then weighted-random.
 * If everything is on cooldown it relaxes the cooldown filter (always does *something*). Pure —
 * rng injected for deterministic tests; the renderer passes `Math.random`.
 */
export function pickActivity<T extends Activity>(
  activities: T[],
  lastUsed: Record<string, number>,
  now: number,
  lastId: string | undefined,
  rng: () => number,
): T | null {
  if (!activities.length) return null;

  let pool = activities.filter((a) => {
    const cd = a.cooldownMs ?? 0;
    const last = lastUsed[a.id];
    return last == null || now - last >= cd;
  });
  if (!pool.length) pool = activities; // all on cooldown → relax so it still acts

  if (lastId != null && pool.length > 1) {
    const alt = pool.filter((a) => a.id !== lastId);
    if (alt.length) pool = alt;
  }

  const weightOf = (a: T) => Math.max(0, a.weight);
  const total = pool.reduce((s, a) => s + weightOf(a), 0);
  if (total <= 0) return pool[0] ?? null;
  let roll = rng() * total;
  for (const a of pool) {
    roll -= weightOf(a);
    if (roll <= 0) return a;
  }
  return pool[pool.length - 1] ?? null;
}
