import { describe, it, expect } from 'vitest';
import { SpokenBudget, fitSpoken, sanitizeSpoken } from './spokenText.js';

describe('sanitizeSpoken — CLI reply → clean speakable text', () => {
  it('drops emphasis/stage-direction markers but keeps the words', () => {
    expect(sanitizeSpoken('*grins* That was **amazing**, chat!')).toBe('grins That was amazing, chat!');
  });

  it('strips emoji (TTS narrates their names otherwise)', () => {
    expect(sanitizeSpoken('great clutch 😂🔥 well played 🎉')).toBe('great clutch well played');
  });

  it('flattens markdown structure: bullets, headings, code', () => {
    expect(sanitizeSpoken('# Recap\n- got the win\n- `one` death')).toBe('Recap got the win one death');
  });

  it('speaks link labels, not URLs', () => {
    expect(sanitizeSpoken('check [the clip](https://x.tv/abc) or https://a.b/c')).toBe('check the clip or link');
  });

  it('leaves plain speech untouched', () => {
    const line = "Nice one! That boss had it coming. What's next?";
    expect(sanitizeSpoken(line)).toBe(line);
  });

  it('strips the leading "[Name] " reply prefix (the co-host must not announce its own tag)', () => {
    expect(sanitizeSpoken('[Tovar] hey chat, welcome in!')).toBe('hey chat, welcome in!');
    expect(sanitizeSpoken('[Tovar]: on it.')).toBe('on it.');
  });

  it('keeps mid-text brackets (game keys, cites) intact', () => {
    expect(sanitizeSpoken('press [E] to interact, then run')).toBe('press [E] to interact, then run');
  });
});

describe('sanitizeSpoken: typographic punctuation is folded for the voice (the same rules as the spoken-copy policy)', () => {
  it('curly quotes become plain ones, so the line reaches the voice whole', () => {
    expect(sanitizeSpoken('with a “that’s all” to end early.')).toBe('with a "that\'s all" to end early.');
    expect(sanitizeSpoken('say ‘hey’ first')).toBe("say 'hey' first");
  });

  it('a prose dash is a pause, a numeric range is read as a range', () => {
    expect(sanitizeSpoken('Not right now—I can talk with you.')).toBe('Not right now, I can talk with you.');
    expect(sanitizeSpoken('levels 3–5 are open')).toBe('levels 3 to 5 are open');
  });

  it('a dash that is a minus stays a minus: a negative number and a subtraction keep their meaning', () => {
    expect(sanitizeSpoken('The temperature is –5 degrees.')).toBe('The temperature is minus 5 degrees.');
    expect(sanitizeSpoken('10 – 3 equals 7.')).toBe('10 minus 3 equals 7.');
    expect(sanitizeSpoken('–5 is cold.')).toBe('minus 5 is cold.');
    // Only an unspaced number, dash, number is a range; a spaced dash between words is still a pause.
    expect(sanitizeSpoken('pages 10–12, then rest – you earned it.')).toBe('pages 10 to 12, then rest, you earned it.');
  });

  it('a second pass changes nothing: a line cleaned once is the line the hub speaks', () => {
    const lines = ['— [E] to interact.', '[Tovar] [E] to interact.', '[Tovar]: on it.', 'press [E] to interact, then run',
      'Not right now—I can talk with you.', 'The temperature is –5 degrees.', '*grins* “that’s all” 🎉', ', , hello'];
    for (const line of lines) {
      const once = sanitizeSpoken(line);
      expect(sanitizeSpoken(once)).toBe(once);
    }
    // The key survives a line that opens on a dash: only its brackets go, so a second pass has no tag to strip.
    expect(sanitizeSpoken('— [E] to interact.')).toBe('E to interact.');
  });

  it('invisible characters are removed, and the ellipsis character is left as it is', () => {
    expect(sanitizeSpoken('Well… o­kay​ then')).toBe('Well… okay then');
  });

  it('every character of the folded line is plain ASCII when the reply only added typography', () => {
    const line = sanitizeSpoken('I can see “fun adventure game” from chat—so it made it through.');
    expect(line).toMatch(/^[\x20-\x7e]+$/);
  });
});

describe('fitSpoken: a reply over its budget ends at a sentence end', () => {
  it('a reply inside its budget is left whole and is not marked cut', () => {
    expect(fitSpoken('Short and sweet. Done!', 300)).toEqual({ text: 'Short and sweet. Done!', cut: null });
  });

  it('a reply over its budget keeps only the whole sentences that fit', () => {
    const reply = 'One short sentence here. A second sentence that also fits in. A third, far longer sentence, that runs well past the budget.';
    expect(fitSpoken(reply, 70)).toEqual({ text: 'One short sentence here. A second sentence that also fits in.', cut: 'over-budget' });
  });

  it('never ends mid-clause: the slice that used to end on a comma ends on the sentence before it', () => {
    const reply = `${'A fine sentence. '.repeat(17)}Wake words, by default and with an optional conversation mode.`;
    const fitted = fitSpoken(reply, 300);
    expect(reply.slice(0, 300)).toMatch(/,$/); // the old cut: mid-clause
    expect(fitted.text).toMatch(/[.!?]$/);
    expect(fitted.text.length).toBeLessThanOrEqual(300);
    expect(fitted.cut).toBe('over-budget');
  });

  it('a first sentence longer than the budget is kept whole, up to twice the budget', () => {
    const first = `${'word '.repeat(20).trim()}.`; // 100 characters
    expect(fitSpoken(`${first} And more after it.`, 80)).toEqual({ text: first, cut: 'over-budget' });
  });

  it('with no sentence end in reach it ends on a whole word, inside the budget, and says so', () => {
    const fitted = fitSpoken('Hello '.repeat(60), 80);
    expect(fitted.text.length).toBeLessThanOrEqual(80);
    expect(fitted.text).toMatch(/Hello$/);
    expect(fitted.cut).toBe('no-sentence-end');
  });

  it('a title or an initial is not a sentence end', () => {
    const reply = 'Ask Dr. Stone about the plan. He knows the rest of it very well indeed.';
    expect(fitSpoken(reply, 40)).toEqual({ text: 'Ask Dr. Stone about the plan.', cut: 'over-budget' });
  });
});

describe('SpokenBudget: phrases handed over one at a time', () => {
  it('a sentence that has begun is finished, then nothing more is spoken', () => {
    const budget = new SpokenBudget(60);
    expect(budget.take('The first sentence is whole.')).toBe('The first sentence is whole.');
    expect(budget.take('Wake word by default,')).toBe('Wake word by default,');
    // Over the budget now, in the middle of a sentence: it is finished, and the next sentence is not begun.
    expect(budget.take('with an optional mode. And one more sentence.')).toBe('with an optional mode.');
    expect(budget.take('A last one.')).toBe('');
    expect(budget.cut).toBe('over-budget');
    expect(budget.said).toBe('The first sentence is whole. Wake word by default, with an optional mode.');
  });

  it('phrases inside the budget are all spoken and nothing is marked cut', () => {
    const budget = new SpokenBudget(300);
    expect(budget.take('Hello there.')).toBe('Hello there.');
    expect(budget.take('How are you?')).toBe('How are you?');
    expect(budget.cut).toBeNull();
  });
});
