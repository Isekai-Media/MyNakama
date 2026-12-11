// The speech bubble rides above the companion's head on OBS and follows it (finding 1 of the first
// companion test): a v2 body gives the bubble its head (the manifest's look-at head joint, raised to its crown), the
// stage places it above that crown each update, inside the frame, and hides it while the body is out of the scene.
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { obsPresenter } from '../presenters/obsPresenter.ts';
import { StageHost } from './stageHost.ts';
import { project } from '../space/frame.ts';
import { BUBBLE_MARGIN_PX } from '../look/bubble.ts';
import { V2Engine } from '../../companion/v2/engine.ts';
import { foxClips, foxSkeleton } from '../../companion/v2/testkit.ts';
import { companionFromCard } from '../../companion/actor.ts';
import { seededRandom } from '../../companion/machine.ts';
import { flyerCard } from '../../companion/testkit/flyer.ts';

/** A small v1 body (the flyer fixture's card, no model file): a box with a `Head` bone, the card naming it as its bubble anchor. */
function v1Stage(anchored = true) {
  const scene = new THREE.Object3D(), head = new THREE.Object3D();
  head.name = 'Head'; head.position.set(0, 0.5, 0.2);
  const body = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.6, 0.6)); body.position.y = 0.3;
  scene.add(body, head);
  const card = structuredClone(flyerCard) as typeof flyerCard & { behaviour: Record<string, unknown> };
  delete (card.behaviour as Record<string, unknown>).flight; delete (card.behaviour as Record<string, unknown>).walk;
  if (anchored) card.behaviour.anchors = { bubble: { bone: 'Head', offset: [0, 0.2, 0], gap: 0.08, width: 0.8 } };
  const hold = (name: string, s: number) => new THREE.AnimationClip(name, s, [new THREE.VectorKeyframeTrack('Head.position', [0, s], [0, 0.5, 0.2, 0, 0.5, 0.2])]);
  const clips = [hold('stand_idle', 4), hold('curious_tilt', 4), hold('look_around', 4)];
  const actor = companionFromCard(card, new THREE.AnimationMixer(scene), clips, () => undefined, seededRandom(1), { object: scene })!;
  expect(actor).toBeTruthy();
  const host = new StageHost(obsPresenter(), new THREE.Object3D(), { heightPx: 240 });
  host.attach(actor); host.layout({ widthPx: W, heightPx: H }); actor.setLife(false);
  for (let i = 0; i < 3; i++) { actor.update(1 / 30); host.update(1 / 30); }
  return { host, actor };
}

const W = 1920, H = 1080;
async function stage() {
  const { man, clips } = await foxClips();
  const host = new StageHost(obsPresenter(), new THREE.Object3D()), e = new V2Engine(man, clips, await foxSkeleton());
  host.attachEngine(e);
  host.layout({ widthPx: W, heightPx: H });
  host.update(1 / 60);
  const crownPx = () => project(host.v2Frame!, e.crownAt(new THREE.Vector3())!);
  return { host, e, crownPx };
}
const run = (host: StageHost, s: number) => { for (let i = 0; i < s * 60; i++) host.update(1 / 60); };

describe('StageHost: a v2 companion\'s speech bubble', () => {
  it('rides above the head\'s crown, not the bottom of the scene, and follows it as it walks', async () => {
    const { host, e, crownPx } = await stage();
    const at = () => { const b = host.bubble('hello there')!, c = crownPx(); return { b, c, cx: (b.rectPx.minX + b.rectPx.maxX) / 2 }; };
    const first = at();
    expect(first.b).not.toBeNull();
    expect(first.b.visible).toBe(true);
    expect(first.b.rectPx.maxY).toBeLessThan(first.c.y); // the whole cloud is above the crown
    expect(first.cx).toBeCloseTo(first.c.x, 0); // words centre over the head
    expect(first.c.y).toBeLessThan(H * 0.9); // the crown is the head's, well above the scene's floor
    e.goTo({ x: host.v2Frame!.walk!.x[0] * 0.5, z: e.state.z });
    run(host, 4);
    const later = at();
    expect(Math.abs(later.c.x - first.c.x)).toBeGreaterThan(50); // it walked
    expect(later.cx).toBeCloseTo(later.c.x, 0); // and the bubble came with it
    expect(later.b.rectPx.maxY).toBeLessThan(later.c.y);
  });

  it('keeps inside the frame at an edge: crossing out, the cloud flips to the inner side of the head and slides in, its tail at the head', async () => {
    const { host, crownPx } = await stage();
    expect(host.leaveStage('right').ok).toBe(true);
    for (let i = 0; i < 60 * 20 && crownPx().x < W - 40; i++) host.update(1 / 60);
    const c = crownPx();
    expect(c.x).toBeGreaterThanOrEqual(W - 40); // the head is at the right edge
    for (const text of [null, 'hello there']) {
      const b = host.bubble(text)!, w = b.rectPx.maxX - b.rectPx.minX;
      expect(b.visible).toBe(true); // crossing, not yet out
      expect(b.rectPx.maxX).toBeLessThanOrEqual(W - BUBBLE_MARGIN_PX + 1e-6);
      expect(b.rectPx.minY).toBeGreaterThanOrEqual(BUBBLE_MARGIN_PX - 1e-6);
      expect((b.rectPx.minX + b.rectPx.maxX) / 2).toBeLessThan(c.x); // the inner side of the head
      expect(b.tail).toBeGreaterThan(0.5); // its tail leans toward the head, to the right
      expect(b.rectPx.minX + b.tail * w).toBeGreaterThan(b.rectPx.minX + w / 2);
    }
  });

  it('hides while the body is out of the scene on purpose', async () => {
    const { host } = await stage();
    expect(host.leaveStage('right').ok).toBe(true);
    run(host, 20);
    expect(host.v2Presence?.away).toBe('out');
    expect(host.bubble(null)!.visible).toBe(false);
  });
});

// The talk box: one engine read gives the page where the head is, and whether the
// body is on stage, for a v2 body (the real dragon's engine) and a v1 body (the bubble anchor's crown).
describe('StageHost.talkAnchor', () => {
  it('RED: a v2 body: the crown in stage pixels, the same point the bubble rides, and on stage', async () => {
    const { host, crownPx } = await stage();
    const a = host.talkAnchor()!;
    expect(a).not.toBeNull();
    const c = crownPx();
    expect(a.x).toBeCloseTo(c.x, 6);
    expect(a.y).toBeCloseTo(c.y, 6);
    expect(a.onStage).toBe(true);
    expect(a.y).toBeLessThan(H);
    expect(a.y).toBeGreaterThan(0);
  });

  it('RED: a v2 body that left the scene on purpose is off stage', async () => {
    const { host } = await stage();
    expect(host.leaveStage('right').ok).toBe(true);
    run(host, 20);
    expect(host.talkAnchor()!.onStage).toBe(false);
  });

  it('RED: no body, no anchor', () => {
    const host = new StageHost(obsPresenter(), new THREE.Object3D());
    host.layout({ widthPx: W, heightPx: H });
    expect(host.talkAnchor()).toBeNull();
  });

  it('RED: a v1 body: the crown of its bubble anchor, the same point the v1 bubble rides, and on stage', () => {
    const { host } = v1Stage();
    const a = host.talkAnchor()!, c = host.bubbleCrownPx()!;
    expect(a).not.toBeNull();
    expect(c).not.toBeNull();
    expect(a.x).toBeCloseTo(c.x, 6);
    expect(a.y).toBeCloseTo(c.y, 6);
    expect(host.bubble(null)!.rectPx.maxY).toBeLessThan(a.y); // the v1 bubble rides above that same crown
    expect(a.onStage).toBe(true);
  });

  it('RED: a v1 body without a bubble anchor has no anchor', () => {
    expect(v1Stage(false).host.talkAnchor()).toBeNull();
  });
});
