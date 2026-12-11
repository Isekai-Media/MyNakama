// Swap part 1, the prepare half: the base set's two clip labels (`set`, `role`) and `canFly` survive the reader, and a
// word outside the lists or a `canFly` that disagrees with `locomotion.flight` refuses the manifest with its reason.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CLIP_ROLES, CLIP_SETS, companionCanFly } from '@nakama/contracts/companion';
import { readManifest } from './manifestV2.ts';

const FIX = new URL('../fixtures/', import.meta.url);
const json = (rel: string): Record<string, any> => JSON.parse(readFileSync(new URL(rel, FIX), 'utf8'));
const labelled = () => json('winged-quadruped/labelled/companion.json');
const fox = () => json('ground-quadruped/darkfox/companion.json');

describe('the labelled package (the shape part 2 arrives in)', () => {
  it('reads clean, and every clip keeps its set and role', () => {
    const r = readManifest(labelled());
    expect(r.reasons).toEqual([]);
    const raw = labelled().clips as { name: string; set: string; role: string }[];
    expect(r.value!.clips.map((c) => [c.name, c.set, c.role])).toEqual(raw.map((c) => [c.name, c.set, c.role]));
  });

  it('keeps canFly, and it agrees with locomotion.flight', () => {
    const m = readManifest(labelled()).value!;
    expect(m.canFly).toBe(true);
    expect(companionCanFly(m)).toBe(true);
  });

  it('keeps the spring profile as written', () => {
    expect(readManifest(labelled()).value!.springs).toEqual(labelled().springs.chains ? { floor: 0, follow: 0.9, chains: labelled().springs.chains } : undefined);
  });
});

describe('can it fly: one rule (F5), for the ui and the daemon', () => {
  it('flies only with a flight block; false, absent, null, a list or a word stays on the ground; read or raw alike', () => {
    expect(companionCanFly(labelled())).toBe(true);
    expect(companionCanFly(readManifest(labelled()).value)).toBe(true);
    for (const flight of [false, undefined, null, [], 'yes', 1]) expect(companionCanFly({ locomotion: { flight } }), String(flight)).toBe(false);
    for (const m of [null, undefined, {}, { locomotion: null }, 'x']) expect(companionCanFly(m)).toBe(false);
  });
});

describe('a manifest without the labels reads exactly as before', () => {
  it('the fox: no set, no role, no canFly, and it does not fly', () => {
    const m = readManifest(fox()).value!;
    expect(m.clips.every((c) => c.set === undefined && c.role === undefined)).toBe(true);
    expect(m).not.toHaveProperty('canFly');
    expect(companionCanFly(m)).toBe(false);
  });
});

describe('a label outside the base set is no label, never a refusal (labels are words, not play data)', () => {
  it.each(CLIP_SETS)('set %s reads', (set) => {
    const m = labelled();
    m.clips[0].set = set;
    expect(readManifest(m).reasons).toEqual([]);
  });
  it.each(CLIP_ROLES)('role %s reads', (role) => {
    const m = labelled();
    m.clips[0].role = role;
    expect(readManifest(m).reasons).toEqual([]);
  });
  it('an unknown set reads as no set; the clip and the manifest stay', () => {
    const m = labelled();
    m.clips[0].set = 'sleepy';
    const r = readManifest(m);
    expect(r.reasons).toEqual([]);
    expect(r.value!.clips[0]).not.toHaveProperty('set');
    expect(r.value!.clips[0]!.role).toBe('idle');
  });
  it('an unknown role (the authoring pipeline\'s older words) reads as no role', () => {
    const m = labelled();
    m.clips[2].role = 'locomotion loop';
    const r = readManifest(m);
    expect(r.reasons).toEqual([]);
    expect(r.value!.clips[2]).not.toHaveProperty('role');
  });
  // Swap part 2: the shipped packages carry the base set's words on every clip (a fox package's older role
  // words and missing sets are gone in 1.2.0), so the reader keeps every set and every role, none dropped.
  it.each(['ground-quadruped/fox', 'winged-quadruped/dragon'])('the shipped %s reads clean, keeping a base-set set and role on every clip', (dir) => {
    const raw = JSON.parse(readFileSync(new URL(`../../../../../../library/companions/${dir}/companion.json`, import.meta.url), 'utf8'));
    const r = readManifest(raw);
    expect(r.reasons).toEqual([]);
    expect(r.value!.clips.length).toBe((raw.clips as unknown[]).length);
    expect(r.value!.clips.filter((c) => !(CLIP_ROLES as readonly string[]).includes(c.role ?? '')).map((c) => c.name)).toEqual([]);
    expect(r.value!.clips.filter((c) => !(CLIP_SETS as readonly string[]).includes(c.set ?? '')).map((c) => c.name)).toEqual([]);
  });
});

describe('canFly against locomotion.flight: flight wins, a disagreement is refused', () => {
  it('canFly false on a body with flight clips is refused', () => {
    const m = labelled();
    m.canFly = false;
    const r = readManifest(m);
    expect(r.value).toBeNull();
    expect(r.reasons.join('; ')).toContain('canFly');
  });
  it('canFly true on a ground body is refused', () => {
    const m = fox();
    m.canFly = true;
    expect(readManifest(m).value).toBeNull();
  });
  it('canFly false on a ground body agrees and reads', () => {
    const m = fox();
    m.canFly = false;
    const r = readManifest(m);
    expect(r.reasons).toEqual([]);
    expect(r.value!.canFly).toBe(false);
  });
  it('canFly that is not a boolean is a reason', () => {
    const m = labelled();
    m.canFly = 'yes';
    expect(readManifest(m).value).toBeNull();
  });
});
