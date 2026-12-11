// Images decide, the engine judges: does a world fit the companion at its places? Read-only on the engine: runs its own
// stage and navigator (packages/ui) with the real D3 on a scene.json, 1920x1080 at 240 px (the film).
//   node --experimental-transform-types --no-warnings tools/world/manifest/placesProbe.mjs <scene.json> [--trip]
//        [--places=<spot or surface>[:<perch|edge_sit>][><next leg>...],...] [--spawn=x,y,z] [--rects]
// Prints where the spawn lands (and any solid nudge), then for each place: taken, or the navigator's reason. With
// --trip a taken place is run to the end: the clips played, the surface and posture it settled into. --spawn starts
// it elsewhere (metres; on the ground or a perch top). --rects prints the frame (px per metre, the landing area in
// metres) and each box obstacle's stage-pixel rectangle (its stage plane z = 0, and the whole projected box), checked
// against the box's `screen.rectPx` (SCENE_MANIFEST.md § The face-cam box). It runs an obs world on the OBS presenter;
// a desktop world authors no places (the presenter makes them from the windows), so it is refused.
// Not a test (it needs D3's prop.glb and Node's type transform); SCENE_MANIFEST.md § Obstacles, "Places".
import { readFileSync } from 'node:fs';
const ROOT = new URL('../../../', import.meta.url), UI = new URL('packages/ui/src/avatar/', ROOT).href;
const imp = (p) => import(UI + p);
const THREE = await import(new URL('packages/ui/node_modules/three/build/three.module.js', ROOT).href);
const { StageHost } = await imp('stage/host/stageHost.ts');
const { obsPresenter } = await imp('stage/presenters/obsPresenter.ts');
const { project } = await imp('stage/space/frame.ts');
const { companionFromCard } = await imp('companion/actor.ts');
const { seededRandom } = await imp('companion/machine.ts');
const { d3Card, loadD3 } = await imp('stage/testkit/d3.ts');

const [file, ...flags] = process.argv.slice(2);
const trip = flags.includes('--trip');
const flag = (name) => flags.find((f) => f.startsWith(`--${name}=`))?.slice(name.length + 3);
const world = JSON.parse(readFileSync(file, 'utf8'));
if (flag('spawn')) world.spawn = { pos: flag('spawn').split(',').map(Number), facing: 0 };
if (world.stage !== 'obs') { console.error(`placesProbe: ${file} is a ${world.stage} stage; only an obs world has authored places`); process.exit(2); }
const presenter = () => obsPresenter(world);
const S1080 = { widthPx: 1920, heightPx: 1080 }, PX = 240, DT = 1 / 30;
let now = 1_000_000;
performance.now = () => now;

async function stage(seed) {
  let t = 0;
  const logs = [];
  const log = (_l, m) => { logs.push(m); };
  const { scene: obj, animations } = await loadD3();
  const actor = companionFromCard(d3Card(), new THREE.AnimationMixer(obj), animations, log, seededRandom(seed), { object: obj });
  const host = new StageHost(presenter(), new THREE.Object3D(), { heightPx: PX, clock: () => new Date(new Date(2026, 9, 27, 14, 0).getTime() + t * 1000), random: seededRandom(seed), log });
  host.attach(actor); host.layout(S1080); host.presence({ active: true });
  const step = () => { now += DT * 1000; t += DT; actor.update(DT); host.update(DT); };
  const run = (max, after = 2) => {
    const clips = [];
    const add = () => { if (clips[clips.length - 1] !== actor.state.clip) clips.push(actor.state.clip); };
    for (let s = 0; s < max && host.travelling; s += DT) { step(); add(); }
    for (let s = 0; s < after; s += DT) { step(); add(); }
    return clips;
  };
  run(0, 1);
  return { actor, host, run, logs };
}

/** The frame in metres, and every box's stage-pixel rectangle against the one it declares. */
function rects(s) {
  const f = s.host.companion.view.frame, mpu = s.actor.data.metresPerUnit ?? 1, feet = s.actor.metrics().feetY;
  const at = ([x, y, z]) => project(f, { x: x / mpu, y: feet + y / mpu, z: z / mpu });
  const m = (v) => (v * mpu).toFixed(3);
  console.log(`FRAME ${PX} px on 1920x1080: ${(f.pxPerUnit / mpu).toFixed(2)} px/m on the stage plane; ground line ${f.groundLinePx} px; land x ±${f.flight ? m(f.flight.landBounds.x[1]) : '-'} m, hover y ${f.flight ? m(f.flight.bounds.y[0]) + '..' + m(f.flight.bounds.y[1]) : '-'} m, walk x ±${f.walk ? m(f.walk.x[1]) : '-'} m`);
  for (const o of world.obstacles ?? []) {
    if (o.kind !== 'box' || (o.yawDeg ?? 0) !== 0) continue;
    const lo = o.center.map((c, i) => c - o.size[i] / 2), hi = o.center.map((c, i) => c + o.size[i] / 2);
    const rectAt = (zs) => {
      const ps = zs.flatMap((z) => [lo[0], hi[0]].flatMap((x) => [lo[1], hi[1]].map((y) => at([x, y, z]))));
      return { x: [Math.min(...ps.map((p) => p.x)), Math.max(...ps.map((p) => p.x))], y: [Math.min(...ps.map((p) => p.y)), Math.max(...ps.map((p) => p.y))] };
    };
    const r = (q) => `x ${q.x.map((v) => v.toFixed(1)).join('..')}, y ${q.y.map((v) => v.toFixed(1)).join('..')}`;
    const plane = rectAt([0]), whole = rectAt([lo[2], hi[2]]), want = o.screen?.rectPx;
    const off = want ? Math.max(...[0, 1].flatMap((i) => [Math.abs(plane.x[i] - want.x[i]), Math.abs(plane.y[i] - want.y[i])])) : null;
    console.log(`RECT ${o.id}: stage plane ${r(plane)} px; whole box ${r(whole)} px${want ? `; declared ${r(want)}: ${off <= 1 ? 'MATCH' : 'OFF'} (${off.toFixed(2)} px)` : ''}`);
  }
}

const first = await stage(4);
const p0 = first.actor.swept();
console.log(`SPAWN at x ${p0.x.toFixed(3)} z ${p0.z.toFixed(3)} (u); on '${first.host.standingOn}'`);
for (const l of first.logs) if (/spawn|placed|moved out|take-off|takes off|solid/i.test(l)) console.log('  LOG', l);
if (flags.includes('--rects')) rects(first);
const placesArg = flag('places');
const places = (placesArg ?? 'lookout_rock:perch,lookout_rock:edge_sit,branch:perch,branch:edge_sit,rock_step:perch,rock_top:edge_sit')
  .split(',').map((c) => c.split('>').map((leg) => leg.split(':')));
for (const chain of places) {
  // One stage per entry; 'a:perch>ground>b:perch' runs its legs in turn (a leg without a settle goes as near as it can).
  const s = await stage(4);
  for (const [spot, settle] of chain) {
    const r = s.host.goToSpot(spot, settle);
    console.log(`PLACE ${spot} ${settle ?? '(near)'}: ${r.ok ? 'TAKEN ' + r.reason : 'refused: ' + r.reason}`);
    if (!r.ok) break;
    if (!trip) continue;
    s.logs.length = 0;
    const clips = s.run(180, 3);
    const p = s.actor.swept();
    console.log(`  END travelling=${s.host.travelling} on='${s.host.standingOn}' posture=${s.actor.state.posture} at x ${p.x.toFixed(3)} z ${p.z.toFixed(3)} (u)`);
    console.log(`  CLIPS ${clips.join(' > ')}`);
    for (const l of s.logs) if (/navigator|solid|refus|blocked|did not/i.test(l)) console.log('  LOG', l);
  }
}
process.exit(0);
