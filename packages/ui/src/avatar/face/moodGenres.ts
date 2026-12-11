/**
 * Alert EXPRESSION GENRES (s-mood-layer) — a streamer picks a GENRE per alert (e.g. "Happy /
 * Excited", "Sad", "Angry") instead of one rigid expression, and the engine ROTATES through the
 * genre's pool each time that alert fires, so a sub can read as happy one time and ecstatic the
 * next. A genre is a small weighted pool of candidate emotion expressions at varied intensities;
 * the engine filters the pool to whatever the loaded model actually exposes — both expression-name
 * sets (happy / angry / sad / relaxed / surprised, and joy / fun / sorrow) are listed, so either
 * face works — then picks one avoiding an immediate repeat. Pure (rng injected) → testable.
 */
import type { MoodEmotion } from './mood.ts';

interface AlertMoodChoice {
  /** An emotion expression name (filtered against the loaded model at pick time). */
  emotion: MoodEmotion | string;
  /** Base expression weight 0..1 (scaled by the event's 0..5 intensity when flashed). */
  intensity: number;
  /** Relative likelihood within the genre. */
  weight: number;
}

interface MoodGenre {
  id: string;
  /** Human label for the persona-editor dropdown. */
  label: string;
  pool: AlertMoodChoice[];
}

// Pools list BOTH expression-name sets (happy/angry/sad/relaxed/surprised, and joy/fun/sorrow); the
// unavailable ones are filtered out per model. The same emotion at two intensities gives a
// "happy" vs "ecstatic" spread even on a standard five-expression rig.
export const MOOD_GENRES: MoodGenre[] = [
  {
    id: 'happy',
    label: 'Happy / Excited',
    pool: [
      { emotion: 'happy', intensity: 0.7, weight: 3 },
      { emotion: 'happy', intensity: 1.0, weight: 2 }, // ecstatic
      { emotion: 'joy', intensity: 0.7, weight: 3 }, // the second name set
      { emotion: 'joy', intensity: 1.0, weight: 2 },
      { emotion: 'fun', intensity: 0.8, weight: 2 }, // the second name set
      { emotion: 'surprised', intensity: 0.6, weight: 1.5 }, // delighted / excited
    ],
  },
  {
    id: 'surprised',
    label: 'Surprised / Shocked',
    pool: [
      { emotion: 'surprised', intensity: 0.7, weight: 3 },
      { emotion: 'surprised', intensity: 1.0, weight: 2 },
      { emotion: 'happy', intensity: 0.5, weight: 1 },
      { emotion: 'joy', intensity: 0.5, weight: 1 },
    ],
  },
  {
    id: 'calm',
    label: 'Calm / Chill',
    pool: [
      { emotion: 'relaxed', intensity: 0.5, weight: 3 },
      { emotion: 'relaxed', intensity: 0.7, weight: 2 },
      { emotion: 'happy', intensity: 0.35, weight: 1 },
      { emotion: 'joy', intensity: 0.35, weight: 1 },
    ],
  },
  {
    id: 'sad',
    label: 'Sad',
    pool: [
      { emotion: 'sad', intensity: 0.6, weight: 3 },
      { emotion: 'sad', intensity: 1.0, weight: 2 },
      { emotion: 'sorrow', intensity: 0.6, weight: 3 }, // the second name set
      { emotion: 'sorrow', intensity: 1.0, weight: 2 },
      { emotion: 'relaxed', intensity: 0.4, weight: 1 }, // subdued
    ],
  },
  {
    id: 'angry',
    label: 'Angry',
    pool: [
      { emotion: 'angry', intensity: 0.7, weight: 3 },
      { emotion: 'angry', intensity: 1.0, weight: 2 },
      { emotion: 'surprised', intensity: 0.6, weight: 1 }, // indignant
    ],
  },
  {
    id: 'neutral',
    label: 'Neutral (no expression)',
    pool: [{ emotion: 'neutral', intensity: 0, weight: 1 }],
  },
];

export const DEFAULT_ALERT_GENRE = 'happy';

/** Per-alert-kind default genre when the persona hasn't set one. Most alerts are celebratory. */
export const DEFAULT_ALERT_GENRE_BY_KIND: Record<string, string> = {
  follow: 'happy', sub: 'happy', resub: 'happy', giftsub: 'happy', raid: 'happy',
  cheer: 'happy', member: 'happy', superchat: 'surprised', host: 'happy',
};

const byId = new Map(MOOD_GENRES.map((g) => [g.id, g]));

/**
 * Pick an expression from `genreId`, restricted to the emotions the model exposes (`available` =
 * lower-cased expression names; 'neutral' is always allowed = no face), avoiding an immediate
 * repeat of `lastEmotion` when an alternative exists. Pure — rng injected. null = nothing usable.
 */
export function pickGenreExpression(
  genreId: string | undefined,
  available: Set<string>,
  lastEmotion: string | undefined,
  rng: () => number,
): AlertMoodChoice | null {
  const genre = byId.get(genreId ?? DEFAULT_ALERT_GENRE) ?? byId.get(DEFAULT_ALERT_GENRE);
  if (!genre) return null;
  let pool = genre.pool.filter(
    (c) => c.emotion === 'neutral' || available.has(String(c.emotion).toLowerCase()),
  );
  if (!pool.length) return null;
  // Anti-repeat: drop the last emotion when other emotions remain (still allows intensity-only
  // variety when one emotion is all the model has for this genre).
  if (lastEmotion) {
    const alt = pool.filter((c) => c.emotion !== lastEmotion);
    if (alt.length) pool = alt;
  }
  const total = pool.reduce((s, c) => s + Math.max(0, c.weight), 0);
  if (total <= 0) return pool[0] ?? null;
  let roll = rng() * total;
  for (const c of pool) {
    roll -= Math.max(0, c.weight);
    if (roll <= 0) return c;
  }
  return pool[pool.length - 1] ?? null;
}

/**
 * A companion face's own words for the genre pools' expression names (a v2 manifest's `face.emotions` is the companion's own
 * vocabulary: a fox package once said `calm` where the pools say `relaxed`). Review finding 7 of
 * the manifest energies work: mood `calm` on happy, sad, angry, surprised, calm picked happy, and with calm alone picked nothing.
 */
const FACE_SYNONYMS: Readonly<Record<string, readonly string[]>> = {
  relaxed: ['calm'], joy: ['happy'], fun: ['happy'], sorrow: ['sad'],
};

/**
 * One of a companion face's own emotions for `genreId` (the genre's pool read through FACE_SYNONYMS), as the face names
 * it; null when the face has none of the genre's emotions, or the pick is neutral. Pure: rng injected.
 */
export function pickFaceEmotion(genreId: string | undefined, declared: readonly string[], rng: () => number): string | null {
  const own = new Map(declared.map((n) => [n.toLowerCase(), n] as const));
  const said = (e: string): string | undefined => own.get(e) ?? (FACE_SYNONYMS[e] ?? []).map((s) => own.get(s)).find((n) => n !== undefined);
  const genre = byId.get(genreId ?? DEFAULT_ALERT_GENRE) ?? byId.get(DEFAULT_ALERT_GENRE);
  const usable = new Set((genre?.pool ?? []).map((c) => String(c.emotion).toLowerCase()).filter((e) => said(e) !== undefined));
  const pick = pickGenreExpression(genreId, usable, undefined, rng);
  return pick && pick.emotion !== 'neutral' ? said(String(pick.emotion).toLowerCase()) ?? null : null;
}
