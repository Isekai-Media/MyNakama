import { describe, expect, it } from 'vitest';
import { MIC_EVENT_BURST, MIC_EVENT_REFILL_MS, MIC_EVENTS, MIC_SENTENCE, micEventBudget, parseMicEvent } from './micEvents.js';

describe('the mic event vocabulary', () => {
  it('is the frozen four, each with one plain sentence', () => {
    expect(MIC_EVENTS).toEqual(['mic.opened', 'mic.closed', 'speech.lost', 'speech.back']);
    for (const evt of MIC_EVENTS) expect(MIC_SENTENCE[evt]).toMatch(/^[A-Z].*\.$/);
  });
  it('keeps a known event, a fixed reason word, a persona id and a whole-ms duration', () => {
    expect(parseMicEvent({ evt: 'mic.closed', why: 'speech-lost', persona: 'tovar', ms: 1234.6 }))
      .toEqual({ evt: 'mic.closed', why: 'speech-lost', persona: 'tovar', ms: 1235 });
    expect(parseMicEvent({ evt: 'speech.lost', why: 'playback' })).toEqual({ evt: 'speech.lost', why: 'playback' });
  });
  it('refuses an unknown event or a free-text reason, so no words can ride the log', () => {
    expect(parseMicEvent({ evt: 'mic.toggled', why: 'streamer' })).toBeNull();
    expect(parseMicEvent({ evt: 'mic.closed', why: 'delete system32' })).toBeNull();
    expect(parseMicEvent({ evt: 'mic.closed' })).toBeNull();
    expect(parseMicEvent(null)).toBeNull();
  });
  it('drops a persona or a duration that is not a plain id or a sane number, and never copies other fields', () => {
    expect(parseMicEvent({ evt: 'mic.opened', why: 'streamer', persona: 'hi there, I said things', ms: -1, text: 'secret' }))
      .toEqual({ evt: 'mic.opened', why: 'streamer' });
    expect(parseMicEvent({ evt: 'mic.opened', why: 'streamer', ms: Number.POSITIVE_INFINITY })).toEqual({ evt: 'mic.opened', why: 'streamer' });
  });
});

// A looping caller could flood the session log with mic lines.
describe('the mic event burst cap', () => {
  it('passes a normal burst, refuses sustained repetition, and refills at one line per refill step', () => {
    let now = 1_000_000; const admit = micEventBudget(() => now);
    for (let i = 0; i < MIC_EVENT_BURST; i++) expect(admit()).toBe(true);
    for (let i = 0; i < 500; i++) expect(admit()).toBe(false);
    now += MIC_EVENT_REFILL_MS; expect(admit()).toBe(true); expect(admit()).toBe(false);
    now += MIC_EVENT_REFILL_MS * 10_000; let passed = 0; while (admit()) passed++;
    expect(passed).toBe(MIC_EVENT_BURST);
    now -= 60_000; expect(admit()).toBe(false); // a clock step back never mints lines
  });
  it('lets a player that flaps every 5 s log every lost and back line', () => {
    let now = 0; const admit = micEventBudget(() => now);
    for (let i = 0; i < 200; i++) { now += 5000; expect(admit()).toBe(true); expect(admit()).toBe(true); }
  });
});
