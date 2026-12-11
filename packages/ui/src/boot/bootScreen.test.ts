/** The start-up logo's words and its hand-over. */
import { describe, expect, it } from 'vitest';
import { BOOT_WORDS, HANDOVER_MS, bootSay, handOver, type BootDocument } from './bootScreen.ts';

/** The three elements index.html draws, as far as these helpers touch them. */
function fakeDoc(present = true) {
  const make = () => {
    const classes = new Set<string>();
    return { textContent: '', removed: false, classList: { add: (c: string) => classes.add(c), contains: (c: string) => classes.has(c) }, remove() { this.removed = true; }, classes };
  };
  const els: Record<string, ReturnType<typeof make>> = present ? { 'nakama-boot': make(), 'nakama-boot__say': make(), 'nakama-boot__why': make() } : {};
  const doc: BootDocument = { getElementById: (id) => (els[id] as never) ?? null };
  return { doc, els };
}

describe('bootSay', () => {
  it('the stall: plain words, and the logo stops (no spinning for ever)', () => {
    const { doc, els } = fakeDoc();
    bootSay(doc, 'stall');
    expect(els['nakama-boot__say']!.textContent).toBe(BOOT_WORDS.stall);
    expect(els['nakama-boot']!.classes.has('is-still')).toBe(true);
  });

  it('a failure: plain words, the reason below them, the logo still', () => {
    const { doc, els } = fakeDoc();
    bootSay(doc, 'failed', 'Bundled daemon exited before becoming healthy');
    expect(els['nakama-boot__say']!.textContent).toBe(BOOT_WORDS.failed);
    expect(els['nakama-boot__why']!.textContent).toBe('Bundled daemon exited before becoming healthy');
    expect(els['nakama-boot']!.classes.has('is-still')).toBe(true);
  });

  it('the words are plain sentences, no jargon (daemon, sidecar, healthy)', () => {
    for (const w of Object.values(BOOT_WORDS)) {
      expect(w).toMatch(/^[A-Z].*\.$/);
      expect(w).not.toMatch(/daemon|sidecar|healthy|error code/i);
    }
  });

  it('a page with no logo (OBS, the presenter) is left alone', () => {
    const { doc } = fakeDoc(false);
    expect(() => bootSay(doc, 'stall')).not.toThrow();
  });
});

describe('handOver', () => {
  it('fades the logo out, then removes it after the fade', () => {
    const { doc, els } = fakeDoc();
    const timers: [() => void, number][] = [];
    handOver(doc, { frame: (f) => f(), later: (f, ms) => timers.push([f, ms]) });
    expect(els['nakama-boot']!.classes.has('is-leaving')).toBe(true);
    expect(els['nakama-boot']!.removed).toBe(false);
    expect(timers.map(([, ms]) => ms)).toEqual([HANDOVER_MS]);
    timers[0]![0]();
    expect(els['nakama-boot']!.removed).toBe(true);
  });

  it('waits two frames before the fade, so the app has painted under it', () => {
    const { doc, els } = fakeDoc();
    const frames: (() => void)[] = [];
    handOver(doc, { frame: (f) => frames.push(f), later: () => undefined });
    expect(els['nakama-boot']!.classes.has('is-leaving')).toBe(false);
    frames.shift()!();
    expect(els['nakama-boot']!.classes.has('is-leaving')).toBe(false);
    frames.shift()!();
    expect(els['nakama-boot']!.classes.has('is-leaving')).toBe(true);
  });

  it('twice (StrictMode) or with no logo: no throw', () => {
    const { doc } = fakeDoc();
    const t = { frame: (f: () => void) => f(), later: (f: () => void) => f() };
    handOver(doc, t);
    expect(() => handOver(doc, t)).not.toThrow();
    expect(() => handOver(fakeDoc(false).doc, t)).not.toThrow();
  });
});
