/** The Movement section's words and rules: the five events, a seconds field that empties back to the engine's data, the
 *  test buttons' events, and the variant a pressed button shows once the engine reports it. */
import { describe, expect, it } from 'vitest';
import { EVENT_CHOICES, alertEvent, parseSeconds, pressedReaction, variantLabel } from './companionBehaviour.ts';
import { COMPANION_EVENTS, EVENT_COOLDOWN_SECONDS, IDLE_SECONDS } from '@nakama/contracts/settings';

describe('EVENT_CHOICES', () => {
  it('names every event the daemon knows, in its order, each with a label and a sentence', () => {
    expect(EVENT_CHOICES.map((c) => c.id)).toEqual([...COMPANION_EVENTS]);
    for (const c of EVENT_CHOICES) {
      expect(c.label.length).toBeGreaterThan(0);
      expect(c.sentence.length).toBeGreaterThan(0);
    }
  });
});

describe('parseSeconds', () => {
  it('empty is the default (null); a whole or decimal number inside the bounds is kept', () => {
    expect(parseSeconds('', EVENT_COOLDOWN_SECONDS)).toEqual({ ok: true, value: null });
    expect(parseSeconds('   ', IDLE_SECONDS)).toEqual({ ok: true, value: null });
    expect(parseSeconds('90', EVENT_COOLDOWN_SECONDS)).toEqual({ ok: true, value: 90 });
    expect(parseSeconds(' 2.5 ', IDLE_SECONDS)).toEqual({ ok: true, value: 2.5 });
    expect(parseSeconds('0', EVENT_COOLDOWN_SECONDS)).toEqual({ ok: true, value: 0 });
  });

  it('refuses words, negatives and anything out of bounds, with the bounds in the message', () => {
    for (const bad of ['soon', '-3', '1e9', '12s', 'NaN']) {
      const r = parseSeconds(bad, EVENT_COOLDOWN_SECONDS);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error).toContain(String(EVENT_COOLDOWN_SECONDS.max));
    }
    expect(parseSeconds('0', IDLE_SECONDS).ok).toBe(false);
    expect(parseSeconds(String(IDLE_SECONDS.max + 1), IDLE_SECONDS).ok).toBe(false);
  });
});

describe('alertEvent', () => {
  it('maps each test alert to the event its reaction plays; one with no event maps to null', () => {
    expect(alertEvent('follow')).toBe('follow');
    for (const k of ['sub', 'resub', 'giftsub']) expect(alertEvent(k)).toBe('sub_or_gift');
    expect(alertEvent('raid')).toBe('raid');
    expect(alertEvent('cheer')).toBe('cheer');
    expect(alertEvent('mention')).toBe('mention');
    for (const k of ['member', 'superchat', 'host', 'nonsense']) expect(alertEvent(k)).toBeNull();
    // The First-time chatter alert plays an ASSIGNED dance: its button names no variant rather than a wrong one.
    expect(alertEvent('first_chatter')).toBeNull();
  });
});

describe('variantLabel', () => {
  it('reads a clip id or a bare variant as plain words', () => {
    expect(variantLabel('follow', 'event_follow_curious_welcome')).toBe('Curious welcome');
    expect(variantLabel('raid', 'greet_the_room')).toBe('Greet the room');
    expect(variantLabel('sub_or_gift', 'event_sub_or_gift_stretch_welcome')).toBe('Stretch welcome');
  });
});

describe('pressedReaction', () => {
  const at = (event: string, variant: string, seq: number) => ({ event, variant, seq });
  it('an unpressed button shows nothing; pressed, it shows a dash until a reaction for its event arrives after the press', () => {
    expect(pressedReaction('follow', undefined, null)).toBeNull();
    expect(pressedReaction('follow', 3, null)).toBe('—');
    expect(pressedReaction('follow', 3, at('follow', 'event_follow_peek', 3))).toBe('—');
    expect(pressedReaction('follow', 3, at('raid', 'event_raid_greet', 4))).toBe('—');
    expect(pressedReaction('follow', 3, at('follow', 'event_follow_peek', 4))).toBe('Peek');
  });

  it('a button with no event (a Host) has nothing to show', () => {
    expect(pressedReaction(null, 3, at('follow', 'event_follow_peek', 4))).toBeNull();
  });
});
