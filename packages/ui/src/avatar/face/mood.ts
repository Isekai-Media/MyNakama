/**
 * Pure procedural MOOD layer for the avatar's FACE (no three.js / DOM) — unit-testable headlessly.
 *
 * Clips ship NEUTRAL-faced ([FLAG-A]) so the engine owns the face: procedural blink + TTS visemes already run
 * every frame on a separate channel from the body bones. This adds a slow, eased EMOTION drift so the avatar
 * reads as *feeling something* while she lives in AutoAI, instead of a blank stare — and lets the chosen emotion
 * follow what she's DOING (relaxed on the sofa, curious examining a prop). The renderer applies the result via
 * `setExpression(<emotion>, weight)`; authored hero emotes (a real laugh, joy->tears) PREEMPT this layer (the
 * renderer gates it to the idle / AutoAI state, the same idle-gate the wander + autoai directors use). Weights
 * stay modest so blink + visemes still read through.
 *
 * Pattern mirrors autoai.ts: pure functions + injected rng/now; the RENDERER holds the MoodState. (mood layer)
 */

export type MoodEmotion = 'neutral' | 'happy' | 'relaxed' | 'sad' | 'angry' | 'surprised';

export interface MoodChoice {
  /** an emotion expression name the model exposes (happy/angry/sad/relaxed/surprised); 'neutral' = blank face. */
  emotion: MoodEmotion;
  /** relative likelihood (>=0) of drifting into this mood. */
  weight: number;
  /** target expression weight 0..1 — keep modest (<=~0.5) so blink/visemes still read. */
  intensity: number;
  /** [min,max] ms to hold this mood before re-picking. */
  holdMs: [number, number];
}

/**
 * Default ambient palette for a friendly co-host idle: mostly calm/content, occasionally bright, a rare flicker
 * of surprise. NO sad/angry by default — those belong to events/activities, not aimless drift. Tune per persona.
 */
export const DEFAULT_MOOD_PALETTE: MoodChoice[] = [
  // Neutral is now RARE + short (was the dominant, long blank stretch) so an expressive mood shows
  // far more often; the emotions HOLD longer so each one lingers instead of flashing past.
  { emotion: 'neutral', weight: 1, intensity: 0.0, holdMs: [2000, 4000] },
  { emotion: 'relaxed', weight: 3, intensity: 0.45, holdMs: [9000, 15000] },
  { emotion: 'happy', weight: 3, intensity: 0.4, holdMs: [8000, 13000] },
  { emotion: 'surprised', weight: 1, intensity: 0.3, holdMs: [4500, 7500] },
];

export interface MoodState {
  /** the emotion currently applied (or easing out toward a pending swap). */
  current: MoodEmotion;
  /** current applied weight 0..1 (eased). */
  weight: number;
  /** target weight for `current`. */
  target: number;
  /** now-ms timestamp at which to re-pick. */
  holdUntil: number;
  /** a newly-picked mood waiting for `weight` to fade to ~0 before the emotion swaps (so two emotions never cross-blend). */
  pending: MoodChoice | null;
}

export function initMood(now: number): MoodState {
  return { current: 'neutral', weight: 0, target: 0, holdUntil: now, pending: null };
}

/** Weighted-random mood pick; skips the immediately-previous emotion when an alternative exists (variety). Pure. */
export function pickMood(
  palette: MoodChoice[],
  lastEmotion: MoodEmotion | undefined,
  rng: () => number,
): MoodChoice | null {
  if (!palette.length) return null;

  let pool = palette;
  if (lastEmotion != null && palette.length > 1) {
    const alt = palette.filter((c) => c.emotion !== lastEmotion);
    if (alt.length) pool = alt;
  }

  const weightOf = (c: MoodChoice) => Math.max(0, c.weight);
  const total = pool.reduce((s, c) => s + weightOf(c), 0);
  if (total <= 0) return pool[0] ?? null;

  let roll = rng() * total;
  for (const c of pool) {
    roll -= weightOf(c);
    if (roll <= 0) return c;
  }
  return pool[pool.length - 1] ?? null;
}

/** Ease `current` toward `target` at `perSec` units/second, never overshooting; clamped 0..1. Pure. */
export function approach(current: number, target: number, dtSec: number, perSec: number): number {
  const step = perSec * Math.max(0, dtSec);
  const next = current < target ? Math.min(target, current + step) : Math.max(target, current - step);
  return Math.min(1, Math.max(0, next));
}

function randRange(range: [number, number], rng: () => number): number {
  const [lo, hi] = range;
  return lo + (hi - lo) * rng();
}

/**
 * Advance the mood one tick. When `holdUntil` passes it picks a new mood; a change of emotion fades the old one
 * OUT (target 0) and swaps once faded (so two emotions never cross-blend); the same emotion just retargets its
 * weight. Returns the emotion + eased weight the renderer should apply (the renderer zeroes any *other* emotion
 * expression). Mutates `s`. Pure aside from the passed rng. `easePerSec` 2.5 ≈ ~0.4 s to traverse 0..1.
 */
export function stepMood(
  s: MoodState,
  now: number,
  dtSec: number,
  palette: MoodChoice[],
  rng: () => number,
  easePerSec = 2.5,
): { emotion: MoodEmotion; weight: number } {
  if (s.pending == null && now >= s.holdUntil) {
    const choice = pickMood(palette, s.current, rng);
    if (choice) {
      s.holdUntil = now + randRange(choice.holdMs, rng);
      if (choice.emotion === s.current) {
        s.target = choice.intensity; // same mood — just retarget the weight
      } else {
        s.pending = choice; // different mood — fade the current one out first
        s.target = 0;
      }
    }
  }

  s.weight = approach(s.weight, s.target, dtSec, easePerSec);

  if (s.pending != null && s.weight <= 0.02) {
    s.current = s.pending.emotion;
    s.target = s.pending.intensity;
    s.pending = null;
  }

  return { emotion: s.current, weight: s.weight };
}

/**
 * Bias the palette toward an emotion that fits the current AutoAI activity, so the face matches what she's DOING
 * (relaxed on the sofa, curious examining a prop/POI, happy dancing). Returns a NEW palette with the matched
 * emotion's weight boosted (added if absent); an unknown / idle activity returns the SAME palette unchanged. Pure.
 */
export function biasForActivity(palette: MoodChoice[], activityId: string | undefined): MoodChoice[] {
  if (!activityId) return palette;
  const id = activityId.toLowerCase();

  let emotion: MoodEmotion | null = null;
  let intensity = 0.4;
  if (/sit|seat|relax|lean|rest|lounge/.test(id)) {
    emotion = 'relaxed';
    intensity = 0.5;
  } else if (/examine|crouch|inspect|look|poi|window/.test(id)) {
    emotion = 'surprised'; // reads as "curious"
    intensity = 0.35;
  } else if (/dance|celebrate|cheer|hop|jump|wave/.test(id)) {
    emotion = 'happy';
    intensity = 0.5;
  }
  if (!emotion) return palette;

  const BOOST = 3;
  const target = emotion;
  let found = false;
  const out = palette.map((c) => {
    if (c.emotion === target) {
      found = true;
      return { ...c, weight: c.weight + BOOST, intensity };
    }
    return c;
  });
  if (!found) out.push({ emotion: target, weight: BOOST, intensity, holdMs: [5000, 10000] });
  return out;
}
