import { describe, it, expect } from 'vitest';
import { chunkForSynthesis } from './ttsChunker.js';

describe('chunkForSynthesis', () => {
  it('returns [] for empty / whitespace', () => {
    expect(chunkForSynthesis('')).toEqual([]);
    expect(chunkForSynthesis('   \n ')).toEqual([]);
  });

  it('keeps a short single sentence as one chunk', () => {
    expect(chunkForSynthesis('Hello chat!')).toEqual(['Hello chat!']);
  });

  it('splits multiple sentences into separate chunks (keeping end punctuation)', () => {
    const out = chunkForSynthesis('Hi there. How are you? Welcome in!', { firstChunkChars: 20, maxChars: 30 });
    expect(out.length).toBeGreaterThanOrEqual(2);
    expect(out.join(' ')).toBe('Hi there. How are you? Welcome in!');
    expect(out[0]).toBe('Hi there.'); // first chunk is the first sentence (small)
  });

  it('keeps the FIRST chunk within firstChunkChars for fast first audio', () => {
    const text = 'This is a reasonably long opening sentence that should be split. Then more follows here too.';
    const out = chunkForSynthesis(text, { firstChunkChars: 40, maxChars: 120 });
    expect(out[0]!.length).toBeLessThanOrEqual(40);
  });

  it('splits a very long single sentence on clause punctuation', () => {
    const text = 'I love gaming, and I love chatting, and I really love hanging out with all of you here today.';
    const out = chunkForSynthesis(text, { firstChunkChars: 30, maxChars: 30 });
    expect(out.every((c) => c.length <= 30)).toBe(true);
    expect(out.join(' ').replace(/\s+/g, ' ')).toContain('I love gaming');
  });

  it('hard-splits on word boundaries when a clause still exceeds the cap (never mid-word)', () => {
    const text = 'supercalifragilistic words keep coming and coming and coming without much punctuation at all here';
    const out = chunkForSynthesis(text, { firstChunkChars: 25, maxChars: 25 });
    expect(out.every((c) => c.length <= 25)).toBe(true);
    // every original word survives intact somewhere
    for (const w of text.split(' ')) expect(out.join(' ')).toContain(w);
  });

  it('normalises whitespace', () => {
    expect(chunkForSynthesis('  Hello    world  ')).toEqual(['Hello world']);
  });

  it('preserves the full text across chunks (no dropped content)', () => {
    const text = 'First sentence here. Second one, with a clause, keeps going. Third!';
    const out = chunkForSynthesis(text, { firstChunkChars: 20, maxChars: 35 });
    const recombined = out.join(' ').replace(/\s+/g, ' ').trim();
    expect(recombined).toBe(text);
  });
});

/** Small enough to force a split at every break the chunker is willing to make. */
const TIGHT = { firstChunkChars: 20, maxChars: 20 };

describe('chunkForSynthesis — a break only ever falls on whitespace', () => {
  it.each([
    ['see twitch.tv/host now'],
    ['version v1.2 ok'],
    ['window.__x'],
    ['it costs 3.5 today'],
    ['from .5 up to 3.5'],
    ['what?no and wow!cool'],
    ['wait…what and wait...what'],
    ['1,000 at 12:30 on well-known'],
    ['it was great—really'],
  ])('%s stays one chunk', (line) => {
    expect(chunkForSynthesis(line)).toEqual([line]);
  });

  it('a dot-bearing word survives a split around it, in speech as well as in the report', () => {
    expect(chunkForSynthesis('come over and see me at twitch.tv/host right now', TIGHT))
      .toEqual(['come over and see me', 'at twitch.tv/host', 'right now']);
  });

  it.each([
    ['clause', 'a well-known map, at 12:30, for 1,000 viewers, on twitch.tv/host'],
    ['sentence', 'Hi there. See v1.2 at twitch.tv/host! It costs 3.5? Sure… Come on.'],
    ['a leading run of dots', '...hello there, friends. And more'],
    ['a leading dash', '-foo, bar baz'],
    ['stray punctuation', 'a . b ! c ? d , e - f'],
    ['a closing quote', 'She said "go." Then we left. "Why?" I asked (twice.) Done.'],
    ['a curly closing quote', 'She said “go.” Then we left.'],
    ['extra whitespace', '  one.\n\ntwo   three.\tfour  '],
  ])('the chunks rejoined with a space are the line, with nothing dropped: %s', (_label, line) => {
    const clean = line.replace(/\s+/g, ' ').trim();
    for (const opts of [TIGHT, { firstChunkChars: 40, maxChars: 40 }, { maxChars: 600 }]) {
      const out = chunkForSynthesis(line, opts);
      expect(out.join(' ')).toBe(clean);
      for (const chunk of out) expect(clean).toContain(chunk);
    }
  });
});

describe('chunkForSynthesis — a real sentence still splits', () => {
  it('splits at the end punctuation exactly as it always did', () => {
    expect(chunkForSynthesis('Hi there. How are you? Welcome in!', TIGHT))
      .toEqual(['Hi there.', 'How are you?', 'Welcome in!']);
    expect(chunkForSynthesis('Wait... What now!? Really…', { firstChunkChars: 20, maxChars: 20 }).join('|'))
      .toBe('Wait... What now!?|Really…');
  });

  it('the line voicePhrase.test.ts pins still makes two phrases at the sentence', () => {
    expect(chunkForSynthesis('The first sentence is long enough to stand alone here. And the second one follows it closely!', { maxChars: 600 }))
      .toEqual(['The first sentence is long enough to stand alone here.', 'And the second one follows it closely!']);
  });

  it('a closing quote or bracket stays with its sentence', () => {
    expect(chunkForSynthesis('She said "go." Then we left now.', TIGHT)).toEqual(['She said "go."', 'Then we left now.']);
    expect(chunkForSynthesis('She said “go.” Then we left now.', TIGHT)).toEqual(['She said “go.”', 'Then we left now.']);
    expect(chunkForSynthesis('We left (at once.) Then it rained.', TIGHT)).toEqual(['We left (at once.)', 'Then it rained.']);
  });

  it('a spaced clause mark still breaks a long sentence', () => {
    expect(chunkForSynthesis('I love gaming, and I love chatting: and more - always', TIGHT))
      .toEqual(['I love gaming,', 'and I love chatting:', 'and more - always']);
  });

  it('the first chunk stays within its cap when the line carries dotted words', () => {
    const line = 'Come over and say hello at twitch.tv/host because version v1.2 costs 3.5 and that is a very good price today. And then more.';
    const out = chunkForSynthesis(line, { maxChars: 600 });
    expect(out[0]!.length).toBeLessThanOrEqual(90);
    expect(out[0]).toBe('Come over and say hello at twitch.tv/host because version v1.2 costs 3.5 and that is a');
    expect(out.join(' ')).toBe(line);
  });
});

describe('chunkForSynthesis — the ruling on abbreviations and numbers', () => {
  // With a sentence before it, a false end here would merge up to the abbreviation and break right after it.
  it.each([['e.g.'], ['i.e.'], ['vs.'], ['Dr.'], ['Mr.'], ['Mrs.'], ['Ms.'], ['E.G.']])('%s is no sentence end', (abbreviation) => {
    const line = `Hi there. Ask ${abbreviation} Stone about it now.`;
    const out = chunkForSynthesis(line, TIGHT);
    expect(out.join(' ')).toBe(line);
    for (const chunk of out) expect(chunk.endsWith(abbreviation)).toBe(false);
  });

  it('etc. can end a sentence, so it splits', () => {
    expect(chunkForSynthesis('Bring snacks, etc. Then stop here.', TIGHT)).toEqual(['Bring snacks, etc.', 'Then stop here.']);
  });

  it('a decimal is one word; a number that ends a sentence still ends it', () => {
    expect(chunkForSynthesis('It costs 3.5 today. Then stop here.', TIGHT)).toEqual(['It costs 3.5 today.', 'Then stop here.']);
    expect(chunkForSynthesis('We came in at 3. Next one now.', TIGHT)).toEqual(['We came in at 3.', 'Next one now.']);
    expect(chunkForSynthesis('We reached v3.5. Next one now.', TIGHT)).toEqual(['We reached v3.5.', 'Next one now.']);
  });
});
