// Manifest v2 read as data: what the reader keeps, and what refuses a manifest (a typed key of the wrong shape, a name
// that names no clip). The fox fixture is the authoring pipeline's own file (creaturePackage.test.ts reads it end to end).
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { readFamily, readManifest } from './manifestV2.ts';

const DIR = new URL('../fixtures/ground-quadruped/', import.meta.url);
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the tests bend the raw JSON on purpose
const fox = (): Record<string, any> => JSON.parse(readFileSync(new URL('darkfox/companion.json', DIR), 'utf8'));
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const family = (): Record<string, any> => JSON.parse(readFileSync(new URL('family.json', DIR), 'utf8'));

describe('readManifest', () => {
  it('reads the fox with no reasons', () => {
    const r = readManifest(fox());
    expect(r.reasons).toEqual([]);
    expect(r.value?.clips).toHaveLength(46);
  });

  it('an absent optional block stays absent; a present one must read', () => {
    const m = fox();
    delete m.face; delete m.lookAt; delete m.obstacles; delete m.ball;
    const r = readManifest(m);
    expect(r.reasons).toEqual([]);
    for (const k of ['face', 'lookAt', 'obstacles', 'ball']) expect(r.value, k).not.toHaveProperty(k);
    expect(readManifest({ ...fox(), face: { jaw: 'Jaw' } }).value).toBeNull();
  });

  it('refuses a name that names no clip, saying where', () => {
    const m = fox();
    m.alerts.reactions.raid = 'event_party';
    m.cycle.fidgets.push('moonwalk');
    m.clips.find((c: { name: string }) => c.name === 'sit_to_stand').to = 'stand_tall';
    expect(readManifest(m).reasons).toEqual([
      "clip 'sit_to_stand'.to names 'stand_tall', which is no clip",
      "cycle.fidgets names 'moonwalk', which is no clip",
      "alerts.reactions names 'event_party', which is no clip",
    ]);
  });

  it('refuses a clip whose fps is not above 0 (its per-frame travel and turn are read at that rate)', () => {
    for (const fps of [0, -30]) {
      const m = fox();
      m.clips.find((c: { name: string }) => c.name === 'walk').fps = fps;
      const r = readManifest(m);
      expect(r.value).toBeNull();
      expect(r.reasons).toEqual(["clip 'walk'.fps is not a number above 0"]);
    }
  });

  it('the tour may name the course and the ball; any other unknown step is refused', () => {
    expect(readManifest(fox()).value?.cycle.tour.map((s) => s[0])).toEqual(expect.arrayContaining(['@course', '@ball']));
    const m = fox();
    m.cycle.tour.push(['@dance', 0]);
    expect(readManifest(m).reasons).toEqual(["cycle.tour names '@dance', which is no clip"]);
  });

  it('refuses a clip of a kind it does not know, a duplicate clip, and a wrong shape, never guessing', () => {
    const m = fox();
    m.clips[0].kind = 'dance';
    expect(readManifest(m).reasons).toEqual(["clip 'stand'.kind is not one of posture, gait, transition, move, event, prop, obstacle, idle"]);
    const twice = fox();
    twice.clips.push({ ...twice.clips[1] });
    expect(readManifest(twice).reasons).toEqual(["clip 'sit' is listed twice"]);
    const shape = fox();
    shape.transitions.fade.default = 'slow';
    shape.scale.unit = 'inch';
    expect(readManifest(shape).reasons).toEqual(["scale.unit is not 'metre'", 'transitions.fade.default is not a number']);
  });

  it('a file that is not a v2 manifest is refused by its number', () => {
    expect(readManifest({ ...fox(), manifest: 1 }).reasons).toEqual(['manifest is 1, not 2']);
    expect(readManifest('text').reasons).toEqual(['companion.json is not an object']);
  });

  it("a flier's locomotion and air reactions read (the dragon's shape, as the authoring pipeline writes it)", () => {
    const m = fox();
    for (const n of ['hover', 'fly_forward', 'stand_to_fly', 'fly_to_stand', 'air_event_follow']) {
      m.clips.push({ name: n, frames: 30, fps: 30, loop: n === 'hover', kind: 'move', file: 'clips/' + n + '.glb', travel: 0, air: true, turn: 12 });
    }
    m.locomotion = { flight: { hover: 'hover', forward: 'fly_forward', takeOff: 'stand_to_fly', land: 'fly_to_stand', speed: 0.9 }, walk: null, run: null };
    m.alerts.air = { follow: 'air_event_follow' };
    m.alerts.return.resume = ['stand', 'glide']; // a filter: a loop it lacks is no refusal
    delete m.obstacles; delete m.ball;
    const r = readManifest(m);
    expect(r.reasons).toEqual([]);
    expect(r.value?.locomotion.flight).toEqual({ hover: 'hover', forward: 'fly_forward', takeOff: 'stand_to_fly', land: 'fly_to_stand', speed: 0.9 });
    expect(r.value?.locomotion.walk).toBeNull();
    expect(r.value?.alerts.air).toEqual({ follow: 'air_event_follow' });
    expect(r.value?.clips.find((c) => c.name === 'hover')?.turn).toBe(12);
  });


  it("the standing idle mix reads (the authoring pipeline's humanoid `idle` kind, cycle.idles and idleEvery)", () => {
    const m = fox();
    m.clips.push({ name: 'idle_hip', frames: 90, fps: 30, loop: false, kind: 'idle', file: 'clips/idle_hip.glb', travel: 0, from: 'stand', to: 'stand' });
    m.cycle.idles = ['idle_hip', 'look'];
    m.cycle.idleEvery = [1.5, 4.5];
    const r = readManifest(m);
    expect(r.reasons).toEqual([]);
    expect({ idles: r.value?.cycle.idles, every: r.value?.cycle.idleEvery }).toEqual({ idles: ['idle_hip', 'look'], every: [1.5, 4.5] });
    m.cycle.idles.push('idle_moon');
    expect(readManifest(m).reasons).toEqual(["cycle.idles names 'idle_moon', which is no clip"]);
  });

  it("every file stays inside the companion's own folder, and the family is exactly ../family.json", () => {
    const m = fox();
    m.clips.find((c: { name: string }) => c.name === 'walk').file = '../otherfox/clips/walk.glb';
    m.model.file = '../../props/d3/prop.glb';
    m.face.atlas.file = '/etc/atlas.png';
    expect(readManifest(m).reasons).toEqual([
      "model.file is not a path inside the companion's folder",
      "clip 'walk'.file is not a path inside the companion's folder",
      "face.atlas.file is not a path inside the companion's folder",
    ]);
    for (const family of ['../../family.json', './../family.json', 'family.json']) {
      expect(readManifest({ ...fox(), skeleton: { ...fox().skeleton, family } }).reasons, family).toEqual(["skeleton.family is not '../family.json'"]);
    }
  });

  it('alerts.return.resume: a wrong shape is refused; a name that is no clip is accepted (it is a filter)', () => {
    for (const resume of ['stand', [1], ['']]) {
      const m = fox();
      m.alerts.return.resume = resume;
      expect(readManifest(m).value, JSON.stringify(resume)).toBeNull();
    }
    const m = fox();
    m.alerts.return.resume = ['stand', 'no_such_clip'];
    const r = readManifest(m);
    expect(r.reasons).toEqual([]);
    expect(r.value?.alerts.return.resume).toEqual(['stand', 'no_such_clip']);
  });

  it('alerts.reactions and alerts.air take a name or a list of names (the variations), each checked; an empty list or a wrong element is refused', () => {
    const m = fox();
    m.alerts.reactions.follow = ['event_follow', 'event_cheer'];
    const r = readManifest(m);
    expect(r.reasons).toEqual([]);
    expect(r.value?.alerts.reactions.follow).toEqual(['event_follow', 'event_cheer']);
    expect(r.value?.alerts.reactions.sub).toBe('event_sub'); // today's single name reads as it always did
    const n = fox();
    n.alerts.reactions.follow = ['event_follow', 'no_such_dance'];
    expect(readManifest(n).reasons).toEqual(["alerts.reactions names 'no_such_dance', which is no clip"]);
    const o = fox();
    o.alerts.reactions.follow = [];
    expect(readManifest(o).value).toBeNull();
    const q = fox();
    q.alerts.reactions.follow = ['event_follow', 7];
    expect(readManifest(q).value).toBeNull();
  });

  it('a __proto__ key in a name map is a key like any other, so its clip is still checked', () => {
    const m = fox();
    m.alerts.reactions = JSON.parse('{"follow":"event_follow","__proto__":"ghost"}');
    expect(readManifest(m).reasons).toEqual(["alerts.reactions names 'ghost', which is no clip"]);
    const n = fox();
    n.alerts.reactions = JSON.parse('{"follow":"event_follow","__proto__":{"follow":"ghost"}}');
    expect(readManifest(n).reasons).toEqual(['alerts.reactions.__proto__ is not a name']);
    const o = fox();
    o.alerts.reactions = JSON.parse('{"follow":"event_follow","__proto__":"event_sub"}');
    const r = readManifest(o).value!.alerts.reactions;
    expect(Object.getPrototypeOf(r)).toBeNull();
    expect(Object.entries(r)).toEqual([['follow', 'event_follow'], ['__proto__', 'event_sub']]);
  });
});

describe('readFamily', () => {
  it('reads the ground quadruped: 33 joints rooted at Root, its chains, maps and abilities', () => {
    const r = readFamily(family());
    expect(r.reasons).toEqual([]);
    expect(r.value?.joints).toHaveLength(33);
    expect(r.value?.joints[0]).toEqual({ name: 'Root', parent: null });
    expect(r.value?.chains.tail).toEqual(['Tail1', 'Tail2', 'Tail3', 'Tail4']);
    expect(r.value?.maps.breath).toEqual(['Spine1', 'Spine2']);
    expect(r.value?.abilities).toEqual({ flight: false, walk: true, run: true, jump: true });
    expect(r.value).not.toHaveProperty('clipRules');
  });

  it('refuses a joint whose parent is no joint, and a root that is no joint', () => {
    const f = family();
    f.joints[5].parent = 'Neck9';
    f.root = 'Pelvis';
    expect(readFamily(f).reasons).toEqual(["root 'Pelvis' is no joint", "joint 'Head' has parent 'Neck9', which is no joint"]);
  });
});
