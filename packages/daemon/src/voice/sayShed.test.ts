import { describe, expect, it } from 'vitest';
import { SAY_KEPT_MAX, isWaitedForSay, sayToShed } from './sayShed.js';

const line = (sayId?: string) => ({ cmd: { cmd: 'say', ...(sayId ? { sayId } : {}) } });

describe('the say shed rule', () => {
  it('names a waited-for line by its reply id: c- (a mic-turn phrase) and r- (a chat reply)', () => {
    expect(isWaitedForSay({ cmd: 'say', sayId: 'c-1' })).toBe(true);
    expect(isWaitedForSay({ cmd: 'say', sayId: 'r-1' })).toBe(true);
    expect(isWaitedForSay({ cmd: 'say', sayId: 's-1' })).toBe(false); // hub-minted: filler, closer, greeting, alert, thought
    expect(isWaitedForSay({ cmd: 'say' })).toBe(false);
    expect(isWaitedForSay({ cmd: 'think', sayId: 'c-1' })).toBe(false);
  });
  it('sheds nothing within the bound, then the oldest sheddable line, wherever it sits', () => {
    expect(sayToShed([line('c-1'), line('s-1')], 2)).toBe(-1);
    expect(sayToShed([line('c-1'), line('r-2'), line('s-1'), line('s-2')], 3)).toBe(2);
    expect(sayToShed([line(), line('c-1'), line('s-2')], 2)).toBe(0);
  });
  it('keeps every waited-for line past the bound, until the flood guard', () => {
    const replies = Array.from({ length: 10 }, (_, i) => line(`c-${i}`));
    expect(sayToShed(replies, 4)).toBe(-1);
    const flood = Array.from({ length: SAY_KEPT_MAX + 1 }, (_, i) => line(`r-${i}`));
    expect(sayToShed(flood, 4)).toBe(0);
  });
});
