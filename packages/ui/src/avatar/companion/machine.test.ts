import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { readCompanion, validateBehaviour, type CompanionData } from './behaviour.ts';
import { CompanionMachine, seededRandom, type Play } from './machine.ts';

// A fixture companion shaped like D3's data (no D3 in the module): whole 4 s clips, one 8 s.
const behaviour = {
  version: 1,
  fidgets: [
    { clip: 'tail_flick', weight: 3 },
    { clip: 'curious_tilt', weight: 2 },
    { clip: 'look_around', weight: 2 },
    { clip: 'wing_settle', weight: 2 },
    { clip: 'stretch_yawn', weight: 1 },
  ],
  gapSeconds: [8, 20],
  fades: { fidget: 0.3, return: 0.3, interrupt: 0.25, interruptReturn: 0.4 },
  interrupts: { follow: 'curious_tilt', raid: 'curious_tilt', mention: 'curious_tilt' },
  interruptQueue: 1,
};
const card = {
  id: 'fixture', baseLoop: 'stand_idle', defaultClip: 'stand_idle', behaviour,
  clips: [{ name: 'stand_idle', owns: [] }, { name: 'curious_tilt', owns: ['head'] }, { name: 'stretch_yawn', owns: ['head', 'jaw'] }],
};
// tail_flick and wing_settle are not in the model yet (not promoted): they must be skipped.
const HELD = new Map([['stand_idle', 4], ['curious_tilt', 4], ['look_around', 8], ['stretch_yawn', 4], ['hover', 4]]);
const BASE = 4;
const FPS = 60;

const data = (): CompanionData => readCompanion(structuredClone(card)).data!;
const near = (a: number, b: number, eps = 1e-6) => Math.abs(a - b) < eps;
const onSeam = (t: number) => near(t / BASE, Math.round(t / BASE), 1e-6);

/** Step a machine at FPS for `seconds`, injecting interrupts at the given clock times. */
function run(machine: CompanionMachine, seconds: number, events: Array<{ at: number; kind: string }> = []) {
  const plays: Play[] = [machine.start()];
  const results: Array<{ at: number; kind: string; outcome: string }> = [];
  const dt = 1 / FPS;
  const pending = [...events].sort((a, b) => a.at - b.at);
  for (let f = 0; f < seconds * FPS; f++) {
    plays.push(...machine.step(dt));
    const now = (f + 1) * dt;
    while (pending.length && pending[0]!.at <= now + 1e-9) {
      const e = pending.shift()!;
      const r = machine.interrupt(e.kind);
      results.push({ at: now, kind: e.kind, outcome: r.outcome });
      if (r.outcome === 'playing') plays.push(r.play);
    }
  }
  return { plays, results };
}

describe('companion behaviour data', () => {
  it('accepts the fixture block, and reads the base loop from the card', () => {
    expect(validateBehaviour(behaviour)).toEqual([]);
    const d = data();
    expect(d.baseLoop).toBe('stand_idle');
    expect(d.owns.stretch_yawn).toEqual(['head', 'jaw']);
  });

  it('a card with no behaviour block plays as before (no data, no complaint)', () => {
    expect(readCompanion({ baseLoop: 'idle' })).toEqual({ data: null, reasons: [] });
  });

  it('refuses a bad block with every reason', () => {
    const bad = { ...behaviour, version: 2, fidgets: [{ clip: 'a', weight: 1 }, { clip: 'a', weight: 1 }, { clip: 'b', weight: 0 }],
      gapSeconds: [20, 8], fades: { ...behaviour.fades, interrupt: 0 }, interrupts: {}, interruptQueue: 2 };
    const errors = validateBehaviour(bad);
    for (const word of ['version', 'twice', 'weight', 'gapSeconds', 'hard cut', 'interrupts', 'interruptQueue']) {
      expect(errors.some((e) => e.includes(word)), word).toBe(true);
    }
    expect(readCompanion({ ...card, behaviour: bad }).data).toBeNull();
  });

  it('behaviour.baseLoop overrides the card; a card with neither is refused', () => {
    expect(readCompanion({ ...card, behaviour: { ...behaviour, baseLoop: 'hover' } }).data?.baseLoop).toBe('hover');
    const { baseLoop: _, ...noBase } = card;
    expect(readCompanion(noBase).reasons.some((r) => r.includes('baseLoop'))).toBe(true);
  });
});

// The shipped data (packages/ui/src/avatar/companion/fixtures/legacy-d3/creature.json): its block passes the schema and runs on the clips its card lists.
const shipped = new URL('../../../../../packages/ui/src/avatar/companion/fixtures/legacy-d3/creature.json', import.meta.url);
describe.skipIf(!existsSync(shipped))('the shipped D3 card', () => {
  it('has a valid behaviour block and lives on its base loop with the fidgets it holds', () => {
    const d3 = JSON.parse(readFileSync(shipped, 'utf8'));
    expect(validateBehaviour(d3.behaviour)).toEqual([]);
    const { data: d } = readCompanion(d3);
    const held = new Map<string, number>((d3.clips as Array<{ name: string }>).map((c) => [c.name, 4]));
    const m = new CompanionMachine(d!, held, seededRandom(1));
    expect(m.start().clip).toBe(d3.baseLoop);
    expect(m.availableFidgets.length).toBeGreaterThan(0);
  });
});

describe('CompanionMachine', () => {
  it('starts on the base loop and refuses a model without it', () => {
    const m = new CompanionMachine(data(), HELD, seededRandom(1));
    expect(m.start()).toMatchObject({ clip: 'stand_idle', loop: true, reason: 'start' });
    expect(() => new CompanionMachine(data(), new Map([['hover', 4]]))).toThrow(/stand_idle/);
  });

  it('skips fidgets the model does not hold yet', () => {
    const m = new CompanionMachine(data(), HELD, seededRandom(1));
    expect(m.availableFidgets).toEqual(['curious_tilt', 'look_around', 'stretch_yawn']);
    const { plays } = run(m, 600);
    expect(plays.some((p) => p.clip === 'tail_flick' || p.clip === 'wing_settle')).toBe(false);
  });

  it('a fidget starts on the base loop seam after a gap in range, plays once, and returns on its own end', () => {
    const { plays } = run(new CompanionMachine(data(), HELD, seededRandom(7)), 120);
    let baseSince = 0;
    for (let i = 1; i < plays.length; i++) {
      const p = plays[i]!;
      if (p.reason === 'fidget') {
        expect(p.loop).toBe(false);
        expect(p.atSeam).toBe(true);
        expect(onSeam(p.at - baseSince), `fidget at ${p.at} is off the base seam`).toBe(true);
        expect(p.at - baseSince).toBeGreaterThanOrEqual(8 - 1e-6);
        expect(p.at - baseSince).toBeLessThanOrEqual(20 + BASE + 1e-6);
      }
      if (p.reason === 'return') {
        const prev = plays[i - 1]!;
        expect(near(p.at - prev.at, HELD.get(prev.clip)!), `${prev.clip} returned early or late`).toBe(true);
        baseSince = p.at;
      }
    }
  });

  it('an interrupt cuts in mid-fidget with its stated fade; a second is queued, a third dropped', () => {
    const m = new CompanionMachine(data(), HELD, seededRandom(3));
    const { plays } = run(m, 40);
    const fidget = plays.find((p) => p.reason === 'fidget')!;
    const m2 = new CompanionMachine(data(), HELD, seededRandom(3));
    const at = fidget.at + 1.5;
    const { plays: p2, results } = run(m2, at + 20, [{ at, kind: 'follow' }, { at: at + 1, kind: 'mention' }, { at: at + 1.5, kind: 'raid' }, { at: at + 2, kind: 'sub' }]);
    expect(results.map((r) => r.outcome)).toEqual(['playing', 'queued', 'dropped', 'ignored']);
    const cut = p2.find((p) => p.reason === 'interrupt')!;
    expect(cut).toMatchObject({ clip: 'curious_tilt', fade: 0.25, atSeam: false, loop: false });
    const after = p2.slice(p2.indexOf(cut) + 1);
    expect(after[0]).toMatchObject({ clip: 'curious_tilt', reason: 'queued', atSeam: true });
    expect(near(after[0]!.at, cut.at + 4, 1 / FPS + 1e-9)).toBe(true);
    expect(after[1]).toMatchObject({ clip: 'stand_idle', reason: 'return', fade: 0.4, atSeam: true });
  });

  // THE SAME-CLIP RULE (interim): a queued interrupt that maps to the clip already
  // playing is NOT merged. It plays twice: the second starts on the first's end, whole, crossfading into itself.
  // Changing this to "merge" is a deliberate ruling; this test must change with it, never be softened to pass.
  it('the same-clip ruling: a queued interrupt on the clip already playing plays twice, back to back, never merged', () => {
    const m = new CompanionMachine(data(), HELD, seededRandom(1));
    const { plays, results } = run(m, 20, [{ at: 2, kind: 'follow' }, { at: 3, kind: 'mention' }]); // both map to curious_tilt
    expect(results.map((r) => r.outcome)).toEqual(['playing', 'queued']);
    const tilts = plays.filter((p) => p.clip === 'curious_tilt');
    expect(tilts.map((p) => p.reason)).toEqual(['interrupt', 'queued']);
    const [first, second] = tilts as [Play, Play];
    expect(first).toMatchObject({ fade: 0.25, loop: false, atSeam: false }); // cuts into the base loop at 2 s
    // The second is the whole clip again, from its own start: it begins exactly when the first ends, on that seam,
    // with the interrupt crossfade (a fade into itself, never a restart cut).
    expect(second).toMatchObject({ fade: 0.25, loop: false, atSeam: true });
    expect(near(second.at, first.at + 4, 1 / FPS + 1e-9), `second at ${second.at}`).toBe(true);
    const back = plays[plays.indexOf(second) + 1]!;
    expect(back).toMatchObject({ clip: 'stand_idle', reason: 'return', fade: 0.4, atSeam: true });
    expect(near(back.at, first.at + 8, 1 / FPS + 1e-9), `return at ${back.at}`).toBe(true);
  });

  it('a fidget or interrupt plays ONCE by its role, even when the card marks its clip loop: true (the DATA CORRECTION)', () => {
    const wrongFlags = { ...structuredClone(card), clips: [...HELD.keys()].map((name) => ({ name, loop: true, owns: [] })) };
    const m = new CompanionMachine(readCompanion(wrongFlags).data!, HELD, seededRandom(5));
    const { plays } = run(m, 120, [{ at: 60, kind: 'follow' }]);
    const oneShots = plays.filter((p) => p.reason === 'fidget' || p.reason === 'interrupt');
    expect(oneShots.length).toBeGreaterThan(3);
    for (const p of oneShots) {
      expect(p.loop, `${p.reason} ${p.clip}`).toBe(false);
      const back = plays[plays.indexOf(p) + 1]!;
      expect(back.reason === 'return' || back.reason === 'interrupt').toBe(true);
    }
  });

  it('an unmapped event or an unheld clip is ignored, never an error', () => {
    const m = new CompanionMachine(data(), new Map([['stand_idle', 4]]), seededRandom(1));
    m.start();
    expect(m.interrupt('follow').outcome).toBe('ignored');
    expect(m.interrupt('host').outcome).toBe('ignored');
  });

  it('owns follows the clip playing (card 4 yields to it later)', () => {
    const m = new CompanionMachine(data(), HELD, seededRandom(1));
    m.start();
    expect(m.owns).toEqual([]);
    m.interrupt('mention');
    expect(m.owns).toEqual(['head']);
  });

  it('HEADLESS: 10 simulated minutes, seeded, with an interrupt mid-fidget: varied, no repeats, no hard cut', () => {
    const probe = run(new CompanionMachine(data(), HELD, seededRandom(2026)), 600);
    const mid = probe.plays.filter((p) => p.reason === 'fidget')[4]!;
    const cutAt = mid.at + 1;
    const { plays, results } = run(new CompanionMachine(data(), HELD, seededRandom(2026)), 600, [{ at: cutAt, kind: 'follow' }]);
    const fidgets = plays.filter((p) => p.reason === 'fidget');
    const oneShots = plays.filter((p) => !p.loop);
    const line = plays.map((p) => `${p.at.toFixed(2)}s ${p.reason}:${p.clip}${p.fade ? ` fade ${p.fade}` : ''}${p.atSeam ? '' : ' CUT-IN'}`);
    console.log(`[companion-headless] seed 2026, 600 s at ${FPS} fps, ${fidgets.length} fidgets, interrupt at ${cutAt.toFixed(2)}s\n${line.join('\n')}`);

    expect(fidgets.length).toBeGreaterThanOrEqual(20);
    expect(new Set(fidgets.map((p) => p.clip)).size).toBe(3);
    for (let i = 1; i < oneShots.length; i++) expect(oneShots[i]!.clip === oneShots[i - 1]!.clip && oneShots[i]!.reason === 'fidget', `repeat at ${oneShots[i]!.at}`).toBe(false);
    // No hard cut: every change after the start crossfades, and only an interrupt changes off a seam.
    for (const p of plays.slice(1)) {
      expect(p.fade).toBeGreaterThan(0);
      if (!p.atSeam) expect(p.reason).toBe('interrupt');
    }
    expect(results).toEqual([{ at: expect.any(Number), kind: 'follow', outcome: 'playing' }]);
    const cut = plays.findIndex((p) => p.reason === 'interrupt');
    expect(plays[cut - 1]!.reason).toBe('fidget');
    expect(plays[cut]!.at).toBeGreaterThan(plays[cut - 1]!.at);
    expect(plays[cut + 1]).toMatchObject({ clip: 'stand_idle', reason: 'return', atSeam: true });
    // Every fidget after it still lands on the base seam.
    let baseSince = 0;
    for (const p of plays) {
      if (p.reason === 'return') baseSince = p.at;
      if (p.reason === 'fidget') expect(onSeam(p.at - baseSince)).toBe(true);
    }
  });
});
