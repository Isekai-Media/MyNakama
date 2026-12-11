// Finding 11 (the first companion test, 2026-11-14): the fox was told "flies often". The energy words are each body's
// own (a v2 manifest's `energy`, the v1 card's `behaviour.energy`), and no line names a move the body does not declare to
// the stage. Each installed companion is loaded as shipped and checked against the abilities its own host reports:
// a v2 body through V2Commands' move host.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { CompanionEngine } from '../v2/engine.ts';
import { V2Engine } from '../v2/engine.ts';
import { foxClips, foxSkeleton } from '../v2/testkit.ts';
import { readManifest } from './manifestV2.ts';
import { seededRandom } from '../machine.ts';
import { ENERGIES } from '../../director/directorSpec.ts';
import { ENERGY_WORDS_MAX, energyWordsFit, readEnergyWords } from './energyWords.ts';
import { V2Commands, type V2CommandHost } from '../../stage/v2/v2Commands.ts';
import type { BodyAbilities } from '@nakama/contracts/body';
import type { CompanionManifest, EnergyWords } from '@nakama/contracts/companion';

const LIBRARY = new URL('../../../../../../library/', import.meta.url);
/** Every installed v2 companion, read from disk (`library/companions/<class>/<id>/companion.json`), so a future import is checked too. */
const V2_COMPANIONS = readdirSync(new URL('companions/', LIBRARY), { withFileTypes: true }).filter((c) => c.isDirectory())
  .flatMap((c) => readdirSync(new URL(`companions/${c.name}/`, LIBRARY), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => `${c.name}/${d.name}`))
  .filter((dir) => existsSync(new URL(`companions/${dir}/companion.json`, LIBRARY)));
const manifest = (dir: string): CompanionManifest => {
  const r = readManifest(JSON.parse(readFileSync(new URL(`companions/${dir}/companion.json`, LIBRARY), 'utf8')));
  if (!r.value) throw new Error(`${dir} is refused: ${r.reasons.join('; ')}`);
  return r.value;
};
/**
 * What the v2 stage declares for this body: V2Commands' own move host, over an engine that carries the manifest (`man`,
 * whose `locomotion.flight` makes it fly, hover and land, `V2Commands.body()`) and its clips. The live path over the real
 * package, StageHost → V2Engine → V2Commands, is pinned in `stage/stageHost.placesV2.test.ts` (`d3.body`).
 */
const v2Body = (man: CompanionManifest): BodyAbilities => {
  const engine = { man, clips: man.clips.map((c) => ({ name: c.name, kind: c.kind, loop: c.loop })) } as unknown as CompanionEngine;
  const host = { engine: () => engine, frame: () => null, presence: () => null, away: () => 'home', log: () => undefined } as unknown as V2CommandHost;
  return new V2Commands(host).moveHost().body();
};
const plain = (w: EnergyWords) => { for (const k of ENERGIES) { expect(w[k], k).not.toMatch(/["'`]|\bsay\b/i); expect(w[k].length, k).toBeLessThanOrEqual(ENERGY_WORDS_MAX); } };

describe('each installed companion has its own energy words, and they fit its body', () => {
  it('the v2 list is the folders on disk, and holds the two V1 companions, the dragon and the fox', () => {
    expect(V2_COMPANIONS).toEqual(expect.arrayContaining(['ground-quadruped/fox', 'winged-quadruped/dragon']));
  });
  it('each body is judged by what the stage gives it: a flier flies, hovers and lands, the fox walks only', () => {
    // The shipped library holds no flier until part 2; the labelled fixture package stands in for one.
    const flier = readManifest(JSON.parse(readFileSync(new URL('../fixtures/winged-quadruped/labelled/companion.json', import.meta.url), 'utf8'))).value!;
    expect(v2Body(flier)).toEqual({ walk: true, fly: true, hover: true, land: true });
    expect(v2Body(manifest('ground-quadruped/fox'))).toEqual({ walk: true, fly: false, hover: false, land: false });
  });
  for (const dir of V2_COMPANIONS) {
    it(`${dir}: four plain lines, none naming a move the v2 stage does not give it`, () => {
      const man = manifest(dir);
      expect(man.energy, 'its manifest has an energy block').toBeDefined();
      plain(man.energy!);
      expect(energyWordsFit(man.energy!, v2Body(man))).toEqual([]);
    });
  }

  it('the fox in particular: a ground animal, its words never fly, hover, land or perch', () => {
    const man = manifest('ground-quadruped/fox');
    expect(man.locomotion.flight).toBe(false);
    expect(energyWordsFit(man.energy!, { walk: true, fly: false, hover: false, land: false })).toEqual([]);
  });

  it('the v2 engine reads its manifest\'s words; a manifest without them reads null', async () => {
    const { man, clips } = await foxClips();
    const e = new V2Engine(man, clips, await foxSkeleton(), { random: seededRandom(1) });
    expect(e.energyWords()).toEqual(man.energy);
    const { energy: _drop, ...none } = man;
    expect(new V2Engine(none as CompanionManifest, clips, await foxSkeleton(), { random: seededRandom(1) }).energyWords()).toBeNull();
  });
});

describe('the class rule', () => {
  const winged: EnergyWords = { idle: 'sleeps on its perch', calm: 'hovers a while', lively: 'takes short flights', hyper: 'flies often and lands fast' };
  it('a winged line on a ground body is refused by line and ability', () => {
    const out = energyWordsFit(winged, { walk: true, fly: false, hover: false, land: false });
    expect(out).toEqual([
      "energy idle says 'perch', but the body does not land",
      "energy calm says 'hovers', but the body does not hover",
      "energy lively says 'flights', but the body does not fly",
      "energy hyper says 'flies', but the body does not fly",
      "energy hyper says 'lands', but the body does not land",
    ]);
  });
  it('the same lines fit a body that flies, hovers and lands', () => {
    expect(energyWordsFit(winged, { walk: true, fly: true, hover: true, land: true })).toEqual([]);
  });
});

describe('the block\'s shape (one rule for the v2 manifest and the v1 card)', () => {
  const good = { idle: 'rests', calm: 'walks slowly', lively: 'plays', hyper: 'runs about' };
  it('four lines read; a note is the package author\'s prose and is dropped', () => {
    expect(readEnergyWords({ ...good, note: 'prose' }, 'energy')).toEqual({ value: good, reasons: [] });
  });
  it.each([
    ['a missing energy', { idle: 'rests', calm: 'walks', lively: 'plays' }, 'energy.hyper is not a line of words'],
    ['an unknown key', { ...good, jet: 'zooms' }, 'energy.jet is no energy'],
    ['an empty line', { ...good, calm: '  ' }, 'energy.calm is not a line of words'],
    ['a quotation mark', { ...good, lively: 'plays "fetch"' }, 'energy.lively is not plain words'],
    ['a phrase to say', { ...good, lively: 'it can say hello' }, 'energy.lively is not plain words'],
    ['a line break', { ...good, idle: 'rests\nand sleeps' }, 'energy.idle is not plain words'],
    ['a line too long', { ...good, idle: 'x'.repeat(ENERGY_WORDS_MAX + 1) }, `energy.idle is longer than ${ENERGY_WORDS_MAX} characters`],
    ['not an object', ['rests'], 'energy is not an object'],
  ])('%s is refused, never defaulted', (_what, raw, reason) => {
    const r = readEnergyWords(raw, 'energy');
    expect(r.value).toBeNull();
    expect(r.reasons.join('; ')).toContain(reason);
  });
  it('a malformed block refuses the v2 manifest, with its reason', () => {
    const raw = JSON.parse(readFileSync(new URL('companions/ground-quadruped/fox/companion.json', LIBRARY), 'utf8'));
    const bad = readManifest({ ...raw, energy: { ...good, hyper: 'flies "often"' } });
    expect(bad.value).toBeNull();
    expect(bad.reasons.join('; ')).toContain('energy.hyper is not plain words');
  });
  it('absent stays absent: a manifest without the block reads, with no words', () => {
    const raw = JSON.parse(readFileSync(new URL('companions/ground-quadruped/fox/companion.json', LIBRARY), 'utf8'));
    delete raw.energy;
    expect(readManifest(raw).value?.energy).toBeUndefined();
  });
});
