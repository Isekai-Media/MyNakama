import { describe, it, expect } from 'vitest';
import {
  MOOD_GENRES,
  DEFAULT_ALERT_GENRE,
  pickGenreExpression,
  pickFaceEmotion,
} from './moodGenres.ts';

// The first expression-name set (lower-cased).
const NAMES_A = new Set(['happy', 'angry', 'sad', 'relaxed', 'surprised', 'neutral']);
// The second set uses joy/fun/sorrow instead.
const NAMES_B = new Set(['joy', 'angry', 'sorrow', 'relaxed', 'surprised', 'neutral']);

const const0 = () => 0; // weighted-pick lands on the first eligible entry

describe('pickGenreExpression', () => {
  it('only returns expressions the model exposes (the first name set)', () => {
    for (let i = 0; i < 50; i++) {
      const pick = pickGenreExpression('happy', NAMES_A, undefined, () => i / 50);
      expect(pick).not.toBeNull();
      // 'joy'/'fun' are second-set only → must never be returned for a first-set face.
      expect(['happy', 'surprised']).toContain(pick!.emotion);
    }
  });

  it('uses the second set names when that is what the face has', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 50; i++) seen.add(String(pickGenreExpression('happy', NAMES_B, undefined, () => i / 50)!.emotion));
    expect(seen.has('joy') || seen.has('fun')).toBe(true);
    expect(seen.has('happy')).toBe(false); // a first-set name absent on a second-set face
  });

  it('avoids an immediate repeat of the last emotion when an alternative exists', () => {
    // happy genre on the first set has emotions {happy, surprised}; last=happy must yield surprised.
    const pick = pickGenreExpression('happy', NAMES_A, 'happy', const0);
    expect(pick!.emotion).toBe('surprised');
  });

  it('still returns the same emotion (intensity variety) when it is the only one available', () => {
    // angry genre on a rig that only has angry → must still pick angry, never null.
    const onlyAngry = new Set(['angry', 'neutral']);
    const pick = pickGenreExpression('angry', onlyAngry, 'angry', const0);
    expect(pick!.emotion).toBe('angry');
  });

  it('neutral genre returns a neutral (no-face) choice', () => {
    const pick = pickGenreExpression('neutral', NAMES_A, undefined, const0);
    expect(pick!.emotion).toBe('neutral');
    expect(pick!.intensity).toBe(0);
  });

  it('falls back to the default genre for an unknown id', () => {
    const pick = pickGenreExpression('does-not-exist', NAMES_A, undefined, const0);
    expect(pick).not.toBeNull();
    const defPool = MOOD_GENRES.find((g) => g.id === DEFAULT_ALERT_GENRE)!.pool.map((c) => c.emotion);
    expect(defPool).toContain(pick!.emotion);
  });

  it('varies intensity for the same emotion across picks (happy vs ecstatic)', () => {
    const intensities = new Set<number>();
    // Sweep rng so different weighted entries (happy@0.7 vs happy@1.0) are chosen.
    for (let i = 0; i < 100; i++) {
      const p = pickGenreExpression('happy', new Set(['happy', 'neutral']), undefined, () => i / 100);
      if (p && p.emotion === 'happy') intensities.add(p.intensity);
    }
    expect(intensities.size).toBeGreaterThan(1);
  });
});

describe('pickFaceEmotion: a companion face own emotion names (manifest moods fix round 1, finding 7)', () => {
  const FOX = ['happy', 'sad', 'angry', 'surprised', 'calm'];
  it('calm on a fox face set (happy, sad, angry, surprised, calm) is calm (relaxed is its calm); calm alone is calm', () => {
    expect(pickFaceEmotion('calm', FOX, const0)).toBe('calm');
    expect(pickFaceEmotion('calm', ['calm'], const0)).toBe('calm');
  });
  it('answers in the face own spelling; joy and sorrow read as happy and sad', () => {
    expect(pickFaceEmotion('sad', ['Sad'], const0)).toBe('Sad');
    expect(pickFaceEmotion('happy', ['happy'], () => 0.99)).toBe('happy');
    expect(pickFaceEmotion('angry', ['calm'], const0)).toBeNull();
    expect(pickFaceEmotion('neutral', FOX, const0)).toBeNull();
  });
});
