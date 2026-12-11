// Each energy's tempo as data (phase D, slice D-B; contract C5), pure:
// - an energy entry carries its turn rate (`turnDegPerSecond`, deg/s) and its walk and flight-leg distances
//   (`walkDistance`, `legDistance`, [min, max] u); the spec refuses a bad one and still refuses an unknown field;
// - an energy may mean an intent its own way (`intents`): Calm's "play" is not Lively's;
// - the shipped card writes all three for every energy, each with its reason.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { Director, type Action, type CompanionView } from './director.ts';
import { energyEntry, resolveDirector, validateDirector, ENERGIES, type DirectorSpec } from './directorSpec.ts';
import { seededRandom } from '../companion/machine.ts';

const card = JSON.parse(readFileSync(new URL('../../../../../packages/ui/src/avatar/companion/fixtures/legacy-d3/creature.json', import.meta.url), 'utf8'));
const SPEC: DirectorSpec = resolveDirector({
  intents: {
    idle: { life: true }, look_around: { clip: 'look_around' }, stretch: { clip: 'stretch_yawn' }, settle: { posture: 'lie' },
    play: { walk: true }, sit: { posture: 'sit' }, lie: { posture: 'lie' }, sleep: { posture: 'sleep' }, wake: { posture: 'stand' },
  },
});
const view = (): CompanionView => ({ idle: true, posture: 'stand', navigating: false, spots: [], ledges: [] });
const PLAY = { version: 1 as const, id: 'play-1', createdAt: '2026-10-26T14:13:00Z', source: 'rules' as const, steps: [{ atSeconds: 0, mood: 'playful' as const, intent: 'play' as const, holdSeconds: 15 }] };
function firstTick(d: Director): Action[] { d.input(0); d.script(PLAY, 0); return d.tick(0, 14, view()); }

describe('C5: an energy entry carries its turn rate and its distances', () => {
  it('accepts turnDegPerSecond > 0 and [min, max] distances with min > 0', () => {
    expect(validateDirector({ energy: { calm: { turnDegPerSecond: 70, walkDistance: [0.3, 0.6], legDistance: [0.4, 0.8] } } })).toEqual([]);
  });

  it('refuses a turn rate that is not > 0', () => {
    for (const v of [0, -10, 'fast', Infinity]) expect(validateDirector({ energy: { calm: { turnDegPerSecond: v } } }).join()).toMatch(/calm\.turnDegPerSecond must be > 0/);
  });

  it('refuses a distance that is not [min, max] u with min > 0 and max >= min', () => {
    for (const k of ['walkDistance', 'legDistance']) {
      for (const v of [[0, 1], [-0.2, 1], [0.8, 0.4], [0.5], 0.5, ['a', 'b']]) {
        expect(validateDirector({ energy: { lively: { [k]: v } } }).join(), `${k} ${JSON.stringify(v)}`).toMatch(new RegExp(`lively\\.${k} must be \\[min, max\\] u`));
      }
    }
  });

  it('round 9: takes flightDepth as [far, near] world z units (far <= near), and refuses anything else', () => {
    expect(validateDirector({ energy: { hyper: { flightDepth: [-0.25, 0.25] } } })).toEqual([]);
    for (const v of [[0.25, -0.25], [0.1], 0.2, ['a', 'b']]) {
      expect(validateDirector({ energy: { hyper: { flightDepth: v } } }).join(), JSON.stringify(v)).toMatch(/hyper\.flightDepth must be \[far, near\]/);
    }
  });

  it('still refuses an unknown field', () => {
    expect(validateDirector({ energy: { hyper: { turnDegsPerSecond: 150 } } }).join()).toMatch(/hyper\.turnDegsPerSecond is not an energy field/);
  });
});

describe('an energy may mean an intent its own way', () => {
  it('validates an energy\'s intents like the director\'s own (a known intent, exactly one action)', () => {
    expect(validateDirector({ energy: { calm: { intents: { play: { life: true } } } } })).toEqual([]);
    expect(validateDirector({ energy: { calm: { intents: { dance: { life: true } } } } }).join()).toMatch(/calm\.intents\.dance is not an intent/);
    expect(validateDirector({ energy: { calm: { intents: { play: { life: true, walk: true } } } } }).join()).toMatch(/calm\.intents\.play must be exactly one of/);
    expect(validateDirector({ energy: { calm: { intents: 'none' } } }).join()).toMatch(/calm\.intents must map intents to actions/);
  });

  it('the director plays an energy\'s meaning of an intent, and its own again when cleared', () => {
    const d = new Director(SPEC, seededRandom(1));
    d.setIntents({ play: { clip: 'curious_tilt' } });
    expect(firstTick(d)).toContainEqual({ kind: 'clip', clip: 'curious_tilt' });
    const e = new Director(SPEC, seededRandom(1));
    e.setIntents({ play: { clip: 'curious_tilt' } });
    e.setIntents(null);
    expect(firstTick(e)).toContainEqual({ kind: 'walk' });
  });

  it('an intent may name several clips: the director draws one each time, never the same opening every take', () => {
    expect(validateDirector({ energy: { calm: { intents: { play: { clip: ['curious_tilt', 'look_around'] } } } } })).toEqual([]);
    expect(validateDirector({ energy: { calm: { intents: { play: { clip: [] } } } } }).join()).toMatch(/calm\.intents\.play has a bad value/);
    expect(validateDirector({ energy: { calm: { intents: { play: { clip: ['look_around', 3] } } } } }).join()).toMatch(/calm\.intents\.play has a bad value/);
    const list = ['curious_tilt', 'look_around', 'wing_settle'];
    const drawn = new Set<string>();
    for (let seed = 1; seed <= 12; seed++) {
      const d = new Director(SPEC, seededRandom(seed));
      d.setIntents({ play: { clip: list } });
      const clip = firstTick(d).find((a) => a.kind === 'clip');
      expect(clip?.kind === 'clip' && list.includes(clip.clip), `seed ${seed}`).toBe(true);
      if (clip?.kind === 'clip') drawn.add(clip.clip);
    }
    expect([...drawn].sort()).toEqual([...list].sort());
  });

  it('an energy\'s intents are not the life\'s tempo, and other intents keep the spec\'s meaning', () => {
    const spec = resolveDirector({ ...card.behaviour.director, energy: { calm: { intents: { play: { life: true } }, turnDegPerSecond: 70 } } });
    const e = energyEntry(spec, 'calm')!;
    expect(e.intents).toEqual({ play: { life: true } });
    expect(e.turnDegPerSecond).toBe(70);
    const d = new Director(spec, seededRandom(1));
    d.setIntents(e.intents ?? null);
    d.input(0);
    d.script({ ...PLAY, steps: [{ atSeconds: 0, intent: 'sit' as const }] }, 0);
    expect(d.tick(0, 14, view())).toContainEqual({ kind: 'posture', to: 'sit' });
  });
});

describe('the shipped card (D3): each energy\'s tempo, with its reason', () => {
  const spec = resolveDirector(card.behaviour.director);

  it('validates', () => {
    expect(validateDirector(card.behaviour.director)).toEqual([]);
  });

  it('turns at Calm 70, Lively 100, Hyper 150 deg/s (item 6)', () => {
    expect(ENERGIES.filter((e) => e !== 'idle').map((e) => energyEntry(spec, e)?.turnDegPerSecond)).toEqual([70, 100, 150]);
  });

  it('walks and flies further as the energy rises, every range inside the card\'s walk and flight room', () => {
    const moving = ENERGIES.filter((e) => e !== 'idle'); // Idle's occasional quick lap has its own cadence.
    const walk = moving.map((e) => energyEntry(spec, e)!.walkDistance!), leg = moving.map((e) => energyEntry(spec, e)!.legDistance!);
    for (const r of [walk, leg]) for (let i = 1; i < r.length; i++) { expect(r[i]![0]).toBeGreaterThan(r[i - 1]![0]); expect(r[i]![1]).toBeGreaterThan(r[i - 1]![1]); }
    const b = card.behaviour;
    for (const [lo, hi] of walk) { expect(lo).toBeGreaterThan(0); expect(hi).toBeLessThanOrEqual(b.walk.bounds.x[1] - b.walk.bounds.x[0]); }
    for (const [lo, hi] of leg) { expect(lo).toBeGreaterThan(0); expect(hi).toBeLessThanOrEqual(b.flight.bounds.x[1] - b.flight.bounds.x[0]); }
  });

  it('gives every entry a reason', () => {
    for (const e of ENERGIES) expect(typeof card.behaviour.director.energy[e].tempoBasis, e).toBe('string');
  });
});
