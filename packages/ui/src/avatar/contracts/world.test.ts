import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { readContractDoc } from './testkit/docBlocks.ts';
import { WORLD_PIN, validateWorldForEngine, manifestSurfaces } from './world.ts';
import { validateSurfaceSet } from './surface.ts';
import { libraryWorld } from '../stage/worlds.testkit.ts';

const doc = readContractDoc('WORLD_REQUIREMENTS.md');
const base = () => structuredClone(doc.examples[0]) as Record<string, any>;

describe('the world requirements pinned to docs/engine/contracts/WORLD_REQUIREMENTS.md', () => {
  it('the document pin equals the module', () => expect(doc.pin).toEqual(WORLD_PIN));
  it('has one example per stage kind, each legal', () => {
    const stages = doc.examples.map((ex) => (ex as { stage: string }).stage).sort();
    expect(stages).toEqual([...WORLD_PIN.stages].sort());
    for (const ex of doc.examples) expect(validateWorldForEngine(ex)).toEqual([]);
  });
  it('every refusal in the document is refused', () => {
    expect(doc.invalids.length).toBeGreaterThanOrEqual(3);
    for (const bad of doc.invalids) expect(validateWorldForEngine(bad).length).toBeGreaterThan(0);
  });
});

describe('validateWorldForEngine (the red list the world builds against)', () => {
  it('refuses a manifest with no ground line', () => {
    const m = base(); delete m.ground;
    expect(validateWorldForEngine(m).join()).toMatch(/ground/);
  });
  it('refuses an unknown ground style and stage kind', () => {
    const m = base(); m.ground.style = 'lava'; m.stage = 'phone';
    const errors = validateWorldForEngine(m).join();
    expect(errors).toMatch(/ground.style/);
    expect(errors).toMatch(/stage/);
  });
  it('refuses a prop with an unknown affordance or a carry/push prop with no physics', () => {
    const m = base(); m.props[0].affordances[0].kind = 'juggle';
    expect(validateWorldForEngine(m).join()).toMatch(/juggle/);
    const n = base(); delete n.props[0].physics;
    expect(validateWorldForEngine(n).join()).toMatch(/physics/);
  });
  it('refuses a perch outside the authored frame or the depth band, or listing the ground', () => {
    const m = base(); m.perches[0].x = [2.5, 2.8];
    expect(validateWorldForEngine(m).join()).toMatch(/perches\[0\].*frame/);
    const n = base(); n.perches[0].z = [-0.9, -0.7];
    expect(validateWorldForEngine(n).join()).toMatch(/perches\[0\].*depth band/);
    const o = base(); o.perches[0].kind = 'ground'; o.perches[0].y = 0;
    expect(validateWorldForEngine(o).join()).toMatch(/perches\[0\].*kind/);
  });
  it('refuses a reversed depth band and a spawn in the air', () => {
    const m = base(); m.depthBand = { near: -0.6, far: 0.4 };
    expect(validateWorldForEngine(m).join()).toMatch(/depthBand/);
    const n = base(); n.spawn.pos = [0, 0.5, 0];
    expect(validateWorldForEngine(n).join()).toMatch(/spawn/);
  });
  it('accepts a spawn standing on a perch', () => {
    const m = base(); m.spawn.pos = [1.3, 0.3, 0];
    expect(validateWorldForEngine(m)).toEqual([]);
  });
  it('a spawn posture (round 8): a name its perch allows; refused when the perch does not allow it or it is not a name', () => {
    const allows = (m: Record<string, any>) => (m.perches as Array<{ allows: string[] }>).find((p) => p.allows.includes('perch'))!.allows;
    const m = base(); m.spawn.pos = [1.3, 0.3, 0]; m.spawn.posture = allows(m)[0];
    expect(validateWorldForEngine(m)).toEqual([]);
    const n = base(); n.spawn.pos = [1.3, 0.3, 0]; n.spawn.posture = 'cartwheel';
    expect(validateWorldForEngine(n).join()).toMatch(/spawn.posture 'cartwheel' is not one its perch/);
    const o = base(); o.spawn.posture = 3;
    expect(validateWorldForEngine(o).join()).toMatch(/spawn.posture must be a posture name/);
  });
  it('refuses a camera that fixes the distance (the engine owns it) and a bad field of view', () => {
    const m = base(); m.camera.radius = 29; m.camera.fovDeg = 5;
    const errors = validateWorldForEngine(m).join();
    expect(errors).toMatch(/camera.radius/);
    expect(errors).toMatch(/camera.fovDeg/);
  });
  it('refuses tint keys out of order or with a bad colour, and a non-transparent sky', () => {
    const m = base(); m.lighting.tintKeys = [{ hour: 12, color: '#fff' }, { hour: 6, color: '#ffffff' }];
    expect(validateWorldForEngine(m).join()).toMatch(/tintKeys/);
    const n = base(); n.sky = 'skybox';
    expect(validateWorldForEngine(n).join()).toMatch(/sky/);
  });
  it('refuses a manifestVersion other than 2 (none, or 1, is today\'s avatar scene.json, read by the old path)', () => {
    const m = base(); m.manifestVersion = 1;
    expect(validateWorldForEngine(m).join()).toMatch(/manifestVersion/);
    delete m.manifestVersion;
    expect(validateWorldForEngine(m).join()).toMatch(/manifestVersion/);
  });
  it('refuses a physics prop whose sphere (centred on its origin) sinks below the ground', () => {
    const m = base(); m.props[0].pos = [0.6, 0.05, 0.1];
    expect(validateWorldForEngine(m).join()).toMatch(/props\[0\].*sinks/);
  });
  it('tolerates the world\'s optional fields (name, tier, atmosphere, notes, backdrop)', () => {
    const m = base();
    Object.assign(m, { name: 'Test Meadow', tier: 'lite', atmosphere: 'sunset', notes: 'n', backdrop: { image: 'backdrop.jpg', origin: 'generated' } });
    expect(validateWorldForEngine(m)).toEqual([]);
  });
  it('takes a prop with no facing as facing 0', () => {
    const m = base(); delete m.props[0].facing;
    expect(validateWorldForEngine(m)).toEqual([]);
  });
});

describe('C6, obstacles: solid volumes the companion never shares space with (phase D, item 14)', () => {
  it('the document\'s test world declares a box and a cylinder, and a world without obstacles is still legal', () => {
    const m = base();
    expect(m.obstacles.map((o: { kind: string }) => o.kind).sort()).toEqual(['box', 'cylinder']);
    expect(WORLD_PIN.obstacleKinds).toEqual(['box', 'cylinder']);
    delete m.obstacles;
    expect(validateWorldForEngine(m)).toEqual([]);
  });
  it('refuses an unknown kind, sizes that are not > 0, and a yaw that is not a number', () => {
    const m = base(); m.obstacles[0].kind = 'sphere';
    expect(validateWorldForEngine(m).join()).toMatch(/obstacles\[0\].*kind/);
    const n = base(); n.obstacles[0].size = [0.3, 0, 0.3]; n.obstacles[0].yawDeg = 'left';
    const errors = validateWorldForEngine(n).join();
    expect(errors).toMatch(/obstacles\[0\].*size/);
    expect(errors).toMatch(/obstacles\[0\].*yawDeg/);
    const o = base(); o.obstacles[1].radiusM = -0.1; o.obstacles[1].heightM = 0;
    expect(validateWorldForEngine(o).join()).toMatch(/obstacles\[1\].*radiusM.*heightM|obstacles\[1\].*heightM/);
  });
  it('refuses an obstacle outside the authored frame or the depth band, or wholly under the ground', () => {
    const m = base(); m.obstacles[0].center = [2.5, 0.15, -0.05];
    expect(validateWorldForEngine(m).join()).toMatch(/obstacles\[0\].*frame/);
    const n = base(); n.obstacles[1].base = [-1.9, -1.2, -0.3];
    expect(validateWorldForEngine(n).join()).toMatch(/obstacles\[1\].*ground/);
  });
  it('refuses an id another entry uses, and a spawn inside an obstacle', () => {
    const m = base(); m.obstacles[0].id = 'rock';
    expect(validateWorldForEngine(m).join()).toMatch(/id rock twice/);
    const n = base(); n.spawn.pos = [-1.9, 0, -0.3];
    expect(validateWorldForEngine(n).join()).toMatch(/spawn.*inside the obstacle 'trunk'/);
  });
  it('a perch may sit on an obstacle\'s top: the example\'s rock perch tops its rock box, and a spawn on it is legal', () => {
    const m = base(); m.spawn.pos = [1.3, 0.3, 0];
    expect(validateWorldForEngine(m)).toEqual([]);
  });
});

// The seam with the world format: its doc's examples must pass the engine's check, and its refusals must fail it.
// Read only (docs/world/ is the world format's); skipped until the doc exists.
const worldDoc = new URL('../../../../../docs/world/SCENE_MANIFEST.md', import.meta.url);
describe.skipIf(!existsSync(worldDoc))('the world\'s SCENE_MANIFEST.md against the engine\'s requirements', () => {
  const blocks = (tag: string) => [...readFileSync(worldDoc, 'utf8').matchAll(new RegExp('```json[ \\t]+' + tag + '[ \\t]*\\r?\\n([\\s\\S]*?)\\r?\\n```', 'g'))].map((m) => JSON.parse(m[1]!) as unknown);
  it('every example in the world format passes the engine\'s check', () => {
    const examples = blocks('example');
    expect(examples.length).toBeGreaterThan(0);
    for (const ex of examples) expect(validateWorldForEngine(ex)).toEqual([]);
  });
  it('every refusal in the world format fails the engine\'s check too', () => {
    for (const bad of blocks('invalid')) expect(validateWorldForEngine(bad).length).toBeGreaterThan(0);
  });
});

describe('manifestSurfaces', () => {
  it('yields the ground, the perches and one perch per sit or perch contact on a prop, as a legal set', () => {
    const m = base();
    m.props.push({ id: 'stump', ref: 'stump', pos: [-0.5, 0, -0.2], facing: 90, affordances: [{ kind: 'perch', contact: [0.1, 0.25, 0] }] });
    const surfaces = manifestSurfaces(m as never, 0.12);
    expect(validateSurfaceSet(surfaces)).toEqual([]);
    expect(surfaces.map((s) => s.id)).toEqual(['ground', 'rock', 'branch', 'stump:perch:0']);
    const stump = surfaces[3]!;
    // facing 90 turns local +X onto world -Z (counter-clockwise from above): the contact lands at x -0.5, z -0.3
    expect(stump.y).toBeCloseTo(0.25);
    expect((stump.x[0] + stump.x[1]) / 2).toBeCloseTo(-0.5);
    expect((stump.z[0] + stump.z[1]) / 2).toBeCloseTo(-0.3);
    expect(stump.x[1] - stump.x[0]).toBeCloseTo(0.12);
    expect(stump.source).toBe('manifest');
  });
});

describe('rollingResistance (the additive physics field, approved for the ball card)', () => {
  /** The Stone world plus a ball as the test meadow's scene placed it before the props left Nakama (2026-12-09): a fixture prop, so the rule stays pinned. */
  const BALL = { id: 'ball', ref: 'ball', pos: [0.5, 0.06, 0.15], facing: 90,
    affordances: [{ kind: 'carry', contact: [0, 0, 0] }, { kind: 'push', contact: [0, 0, -0.06] }],
    physics: { massKg: 0.06, radiusM: 0.06, bounce: 0.6, friction: 0.6, rollingResistance: 0.05 } };
  const stone = () => ({ ...libraryWorld('obs_stage_stone'), props: [structuredClone(BALL)] });
  it('the fixture ball carries it and passes; a negative one is refused; absent is still fine', () => {
    expect(validateWorldForEngine(stone())).toEqual([]);
    const bad = stone(); bad.props[0].physics.rollingResistance = -0.1;
    expect(validateWorldForEngine(bad).join()).toMatch(/rollingResistance/);
    const none = stone(); delete none.props[0].physics.rollingResistance;
    expect(validateWorldForEngine(none)).toEqual([]);
  });
});

