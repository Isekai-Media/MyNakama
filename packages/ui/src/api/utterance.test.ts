import { describe, expect, it } from 'vitest';
import * as daemon from '../../../daemon/src/voice/utterance.ts';
import * as ui from './utterance.ts';

/** Compile-time half of the pin: each side's event is assignable to the other's. */
const toUi = (e: daemon.SpokenUtterance): ui.SpokenUtterance => e;
const toDaemon = (e: ui.SpokenUtterance): daemon.SpokenUtterance => e;

const phrase: ui.SpokenUtterance = {
  type: 'spoken.utterance', personaId: 'tovar', replyId: 's12', phraseIndex: 0,
  text: 'Going great, chat is lively!', startedAt: 1_762_200_000_000, source: 'conversation',
};

describe('the spoken-utterance contract — daemon and ui sides are one contract', () => {
  it('the topic, the sources, the fields and the phrase cap are equal on both sides', () => {
    expect(ui.SPOKEN_UTTERANCE_TOPIC).toBe(daemon.SPOKEN_UTTERANCE_TOPIC);
    expect([...ui.SPOKEN_SOURCES]).toEqual([...daemon.SPOKEN_SOURCES]);
    expect([...ui.SPOKEN_UTTERANCE_FIELDS]).toEqual([...daemon.SPOKEN_UTTERANCE_FIELDS]);
    expect(ui.SPOKEN_PHRASE_MAX_CHARS).toBe(daemon.SPOKEN_PHRASE_MAX_CHARS);
    expect(toDaemon(toUi({ ...phrase }))).toEqual(phrase);
  });

  it('the history cap, the read route and the end-time constants are equal on both sides', () => {
    expect(ui.SPOKEN_HISTORY_MAX).toBe(daemon.SPOKEN_HISTORY_MAX);
    expect(ui.SPOKEN_UTTERANCES_ROUTE).toBe(daemon.SPOKEN_UTTERANCES_ROUTE);
    expect(ui.SPOKEN_ESTIMATE_MS_PER_CHAR).toBe(daemon.SPOKEN_ESTIMATE_MS_PER_CHAR);
    expect(ui.SPOKEN_ESTIMATE_MIN_MS).toBe(daemon.SPOKEN_ESTIMATE_MIN_MS);
    expect(ui.SPOKEN_ESTIMATE_MAX_MS).toBe(daemon.SPOKEN_ESTIMATE_MAX_MS);
  });

  it('the end-time rule answers the same on both sides, in every branch', () => {
    const t = phrase.startedAt;
    const cases: [Partial<ui.SpokenUtterance>, number | undefined][] = [
      [{ endedAt: t + 1800 }, undefined], [{ endedAt: t + 1800 }, t + 900], [{ endedAt: t }, undefined], [{ endedAt: t - 5 }, undefined],
      [{}, t + 900], [{}, t], [{}, t - 5], [{}, Number.NaN], [{}, Number.POSITIVE_INFINITY], [{}, undefined],
      [{ text: 'Hi' }, undefined], [{ text: 'a'.repeat(700) }, undefined], [{ text: 'a'.repeat(5000) }, undefined],
    ];
    for (const [over, next] of cases) {
      const u = { ...phrase, ...over };
      expect(ui.spokenEndsAt(u, next)).toBe(daemon.spokenEndsAt(u, next));
    }
  });

  it('the fields name every key of the event', () => {
    const full: Required<ui.SpokenUtterance> = { ...phrase, endedAt: phrase.startedAt + 1800 };
    expect(Object.keys(full).sort()).toEqual([...ui.SPOKEN_UTTERANCE_FIELDS].sort());
  });
});

describe('spokenEndsAt — one rule for when a phrase ends', () => {
  const t = phrase.startedAt;

  it('its own end first, whatever comes next', () => {
    expect(ui.spokenEndsAt({ ...phrase, endedAt: t + 1800 })).toBe(t + 1800);
    expect(ui.spokenEndsAt({ ...phrase, endedAt: t + 1800 }, t + 900)).toBe(t + 1800);
  });

  it('then the next phrase\'s start', () => {
    expect(ui.spokenEndsAt(phrase, t + 900)).toBe(t + 900);
  });

  it('then an estimate from the text\'s length', () => {
    expect(ui.spokenEndsAt(phrase)).toBe(t + phrase.text.length * ui.SPOKEN_ESTIMATE_MS_PER_CHAR);
  });

  it('the estimate is bounded at both ends', () => {
    expect(ui.spokenEndsAt({ ...phrase, text: 'Hi' })).toBe(t + ui.SPOKEN_ESTIMATE_MIN_MS);
    expect(ui.spokenEndsAt({ ...phrase, text: 'a'.repeat(5000) })).toBe(t + ui.SPOKEN_ESTIMATE_MAX_MS);
  });

  it('the longest phrase the contract allows fits under the estimate\'s ceiling', () => {
    expect(ui.spokenEndsAt({ ...phrase, text: 'a'.repeat(ui.SPOKEN_PHRASE_MAX_CHARS) })).toBe(t + ui.SPOKEN_ESTIMATE_MAX_MS);
  });

  it.each([
    ['an end before the start', { endedAt: t - 5 }, undefined],
    ['a non-finite end', { endedAt: Number.NaN }, undefined],
    ['a next phrase before the start', {}, t - 5],
    ['a next phrase at the start', {}, t],
    ['a non-finite next phrase', {}, Number.NaN],
    ['an infinite next phrase', {}, Number.POSITIVE_INFINITY],
  ])('%s falls through, and the answer is never before the start', (_label, over, next) => {
    const ends = ui.spokenEndsAt({ ...phrase, ...over }, next);
    expect(ends).toBe(t + phrase.text.length * ui.SPOKEN_ESTIMATE_MS_PER_CHAR);
    expect(ends).toBeGreaterThan(t);
  });

  it('an end exactly at the start is kept: it is the phrase\'s own, and not before it', () => {
    expect(ui.spokenEndsAt({ ...phrase, endedAt: t })).toBe(t);
  });
});

describe('isSpokenUtterance — a consumer reads the stream as data', () => {
  it('accepts a well-formed phrase, with or without its end', () => {
    expect(ui.isSpokenUtterance(phrase)).toBe(true);
    expect(ui.isSpokenUtterance({ ...phrase, endedAt: phrase.startedAt + 1800 })).toBe(true);
  });

  it.each([
    ['another event type', { ...phrase, type: 'reply.draft' }],
    ['an unknown source', { ...phrase, source: 'audition' }],
    ['empty text', { ...phrase, text: '' }],
    ['text past the phrase cap', { ...phrase, text: 'a'.repeat(701) }],
    ['a negative or fractional index', { ...phrase, phraseIndex: -1 }],
    ['a fractional index', { ...phrase, phraseIndex: 0.5 }],
    ['no reply id', { ...phrase, replyId: '' }],
    ['no persona', { ...phrase, personaId: '' }],
    ['a non-finite start', { ...phrase, startedAt: Number.NaN }],
    ['an end before its start', { ...phrase, endedAt: phrase.startedAt - 1 }],
    ['not an object', 'spoken.utterance'],
  ])('refuses %s', (_label, value) => {
    expect(ui.isSpokenUtterance(value)).toBe(false);
  });
});
