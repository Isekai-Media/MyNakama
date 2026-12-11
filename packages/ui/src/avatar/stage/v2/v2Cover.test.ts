// The desktop hit box hugs the body, so clicks beside it reach the apps behind it. Before, the desktop's hit test was the cover's box: the joints' box padded on every
// side by the skin's furthest reach. The truth here is the body itself: its posed skin triangles, projected through the
// stage frame and filled into a pixel mask, on a 3840x2160 screen at 125 % scaling (a 3072x1728 page).
import { readFileSync, existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { desktopPresenter, stubDesktopFeed } from '../presenters/desktopPresenter.ts';
import { obsPresenter } from '../presenters/obsPresenter.ts';
import { StageHost } from '../host/stageHost.ts';
import { V2Engine } from '../../companion/v2/engine.ts';
import { readManifest } from '../../companion/package/manifestV2.ts';
import { seededRandom } from '../../companion/machine.ts';
import { FOX_DIR } from '../../companion/v2/testkit.ts';
import { project, type StageFrame } from '../space/frame.ts';
import type { V2Cover } from './v2Cover.ts';
import { bodySpan } from '../../../presenter/walkIn.ts';
import { plainObsStage } from '../worlds.testkit.ts';
import type { CompanionManifest } from '@nakama/contracts/companion';

const PAGE = { widthPx: 3072, heightPx: 1728 };
const DRAGON_DIR = new URL('../../../../../../library/companions/winged-quadruped/dragon/', import.meta.url);
const dragonPresent = existsSync(new URL('companion.json', DRAGON_DIR));
/** "Just outside": a pixel this far from the body's own skin, which the old box took. */
const OUTSIDE_PX = 12;

/** A GLB parsed in node with its textures stripped (three's loader needs a DOM to decode them; the outline needs none). */
async function glb(url: URL, strip = false): Promise<{ scene: THREE.Object3D; animations: THREE.AnimationClip[] }> {
  let b = readFileSync(url);
  if (strip) {
    const jsonLen = b.readUInt32LE(12), j = JSON.parse(b.subarray(20, 20 + jsonLen).toString('utf8')) as Record<string, unknown> & { materials?: Record<string, unknown>[] };
    delete j.images; delete j.textures; delete j.samplers;
    for (const m of j.materials ?? []) {
      const pbr = m.pbrMetallicRoughness as Record<string, unknown> | undefined;
      if (pbr) { delete pbr.baseColorTexture; delete pbr.metallicRoughnessTexture; }
      for (const k of ['normalTexture', 'emissiveTexture', 'occlusionTexture']) delete m[k];
    }
    const raw = Buffer.from(JSON.stringify(j), 'utf8'), json = Buffer.concat([raw, Buffer.alloc((4 - (raw.length % 4)) % 4, 0x20)]), bin = b.subarray(20 + jsonLen);
    const head = Buffer.alloc(20);
    head.writeUInt32LE(0x46546c67, 0); head.writeUInt32LE(2, 4); head.writeUInt32LE(20 + json.length + bin.length, 8); head.writeUInt32LE(json.length, 12); head.writeUInt32LE(0x4e4f534a, 16);
    b = Buffer.concat([head, json, bin]);
  }
  const g = await new GLTFLoader().parseAsync(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer, '');
  return { scene: g.scene, animations: g.animations };
}

/** A companion as the app loads it (load.ts): its manifest, its clips, and its real model (skin and skeleton). */
async function companion(dir: URL): Promise<{ man: CompanionManifest; clips: Map<string, THREE.AnimationClip>; model: THREE.Object3D }> {
  const man = readManifest(JSON.parse(readFileSync(new URL('companion.json', dir), 'utf8'))).value!;
  const clips = new Map<string, THREE.AnimationClip>();
  await Promise.all(man.clips.map(async (c) => { const clip = (await glb(new URL(c.file, dir))).animations[0]!; clip.name = c.name; clips.set(c.name, clip); }));
  const model = (await glb(new URL((man as unknown as { model: { file: string } }).model.file, dir), true)).scene;
  return { man, clips, model };
}

async function placed(dir: URL, presenter: 'desktop' | 'obs') {
  const { man, clips, model } = await companion(dir);
  const p = presenter === 'desktop' ? desktopPresenter(stubDesktopFeed({ widthPx: 3840, heightPx: 2160 }, { bottom: 0 })) : obsPresenter(plainObsStage());
  const host = new StageHost(p, new THREE.Object3D(), { log: () => undefined, random: seededRandom(3), heightPx: 240 } as never);
  host.setEnergy('calm', 'everywhere');
  const e = new V2Engine(man, clips, model, { random: seededRandom(5) });
  host.attachEngine(e);
  host.layout(PAGE);
  e.hold(true);
  return { host, e, cover: (host as unknown as { cover: V2Cover }).cover };
}

function settle(host: StageHost, e: V2Engine, clip: string): void {
  expect(e.play(clip).ok).toBe(true);
  for (let i = 0; i < 60 * 12 && !(e.state.clip === clip && !e.underWay()); i++) host.update(1 / 60);
  for (let i = 0; i < 20; i++) host.update(1 / 60);
}

/** The body as drawn: its posed skin triangles projected onto the stage and filled, one byte a pixel. */
function bodyMask(object: THREE.Object3D, f: StageFrame): Uint8Array {
  const { widthPx: W, heightPx: H } = f.sizePx, mask = new Uint8Array(W * H), v = new THREE.Vector3();
  object.updateWorldMatrix(true, true);
  object.traverse((o) => {
    const m = o as THREE.SkinnedMesh;
    if (!m.isMesh || !m.visible) return;
    if (m.isSkinnedMesh) m.skeleton.update();
    const pos = m.geometry.attributes.position!, xy = new Float64Array(pos.count * 2);
    for (let i = 0; i < pos.count; i++) {
      if (m.isSkinnedMesh) m.getVertexPosition(i, v); else v.fromBufferAttribute(pos, i);
      v.applyMatrix4(m.matrixWorld);
      const p = project(f, v); xy[i * 2] = p.x; xy[i * 2 + 1] = p.y;
    }
    const idx = m.geometry.index, n = idx ? idx.count / 3 : pos.count / 3;
    for (let t = 0; t < n; t++) {
      const [a, b, c] = [0, 1, 2].map((k) => (idx ? idx.getX(t * 3 + k) : t * 3 + k)) as [number, number, number];
      const ax = xy[a * 2]!, ay = xy[a * 2 + 1]!, bx = xy[b * 2]!, by = xy[b * 2 + 1]!, cx = xy[c * 2]!, cy = xy[c * 2 + 1]!;
      const area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
      if (!area) continue;
      for (let y = Math.max(0, Math.floor(Math.min(ay, by, cy))); y <= Math.min(H - 1, Math.ceil(Math.max(ay, by, cy))); y++) {
        for (let x = Math.max(0, Math.floor(Math.min(ax, bx, cx))); x <= Math.min(W - 1, Math.ceil(Math.max(ax, bx, cx))); x++) {
          const px = x + 0.5, py = y + 0.5;
          const w0 = ((bx - px) * (cy - py) - (by - py) * (cx - px)) / area, w1 = ((cx - px) * (ay - py) - (cy - py) * (ax - px)) / area;
          if (w0 >= 0 && w1 >= 0 && w0 + w1 <= 1) mask[y * W + x] = 1;
        }
      }
    }
  });
  return mask;
}

/** Each pixel's distance to the body (chamfer 3-4, in pixels), over the stage. */
function distanceToBody(mask: Uint8Array, W: number, H: number): Float32Array {
  const d = new Float32Array(W * H).fill(1e9);
  for (let i = 0; i < mask.length; i++) if (mask[i]) d[i] = 0;
  const at = (x: number, y: number) => (x < 0 || y < 0 || x >= W || y >= H ? 1e9 : d[y * W + x]!);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const i = y * W + x; d[i] = Math.min(d[i]!, at(x - 1, y) + 3, at(x, y - 1) + 3, at(x - 1, y - 1) + 4, at(x + 1, y - 1) + 4); }
  for (let y = H - 1; y >= 0; y--) for (let x = W - 1; x >= 0; x--) { const i = y * W + x; d[i] = Math.min(d[i]!, at(x + 1, y) + 3, at(x, y + 1) + 3, at(x + 1, y + 1) + 4, at(x - 1, y + 1) + 4); }
  for (let i = 0; i < d.length; i++) d[i] = d[i]! / 3;
  return d;
}

interface Read { body: number; bodyHit: number; outside: number; outsideHit: number; oldOutside: number; inside: [number, number] | null; beside: [number, number] | null }
/** Over the old box, every other pixel: the body and how much of it the hit test takes; what lies beside it and how much the test takes. */
function read(host: StageHost, cover: V2Cover, f: StageFrame, object: THREE.Object3D): Read {
  const { widthPx: W, heightPx: H } = f.sizePx, mask = bodyMask(object, f), dist = distanceToBody(mask, W, H), box = cover.rect!;
  const r: Read = { body: 0, bodyHit: 0, outside: 0, outsideHit: 0, oldOutside: 0, inside: null, beside: null };
  for (let y = Math.max(1, Math.ceil(box.minY)); y < Math.min(H - 1, box.maxY - 1); y += 2) for (let x = Math.max(1, Math.ceil(box.minX)); x < Math.min(W - 1, box.maxX - 1); x += 2) {
    const hit = host.hitTest(x + 0.5, y + 0.5), i = y * W + x;
    if (mask[i]) { r.body++; if (hit) r.bodyHit++; if (!r.inside && dist[i]! === 0 && mask[i + 6] && mask[i - 6] && mask[i + 6 * W] && mask[i - 6 * W]) r.inside = [x + 0.5, y + 0.5]; continue; }
    if (dist[i]! < OUTSIDE_PX) continue;
    r.outside++; r.oldOutside++; if (hit) r.outsideHit++;
    if (!r.beside && dist[i]! < OUTSIDE_PX + 4) r.beside = [x + 0.5, y + 0.5];
  }
  return r;
}

describe('the desktop hit box hugs the companion\'s body', () => {
  for (const [name, dir, present, postures] of [
    ['fox', FOX_DIR, true, ['stand', 'sit', 'lie', 'walk']],
    ['dragon', DRAGON_DIR, dragonPresent, ['stand', 'sit', 'lie', 'wing_flap']],
  ] as const) {
    it.skipIf(!present)(`the ${name}: a point on its skin hits, a point ${OUTSIDE_PX} px beside it misses, though the old box took it`, { timeout: 240_000 }, async () => {
      const { host, e, cover } = await placed(dir, 'desktop');
      for (const posture of postures) {
        settle(host, e, posture);
        const f = host.v2Frame!, r = read(host, cover, f, e.object);
        console.log(`${name} ${posture}: body ${r.body}, hit on it ${(r.bodyHit / r.body * 100).toFixed(1)} %; beside it (>= ${OUTSIDE_PX} px, inside the old box) ${r.outside}, hit ${(r.outsideHit / Math.max(1, r.outside) * 100).toFixed(1)} %`);
        expect(r.inside, posture).not.toBeNull();
        expect(host.hitTest(...r.inside!), `${posture}: on the body`).toBe(true);
        expect(r.beside, posture).not.toBeNull();
        expect(cover.hit(...r.beside!), `${posture}: the old box took the point beside it`).toBe(true);
        expect(host.hitTest(...r.beside!), `${posture}: ${OUTSIDE_PX} px beside the body`).toBe(false);
        expect(r.bodyHit / r.body, `${posture}: the body is clickable`).toBeGreaterThanOrEqual(0.99);
        expect(r.outsideHit, `${posture}: what lies beside the body is not`).toBe(0);
      }
    });
  }

  it('the walk-in still finds the body by the hit test: both bodies, every posture, at the smallest size too', { timeout: 240_000 }, async () => {
    for (const [dir, present] of [[FOX_DIR, true], [DRAGON_DIR, dragonPresent]] as const) {
      if (!present) continue;
      const { host, e, cover } = await placed(dir, 'desktop');
      for (const size of [1, 0.5]) {
        host.setSize(size);
        host.layout(PAGE);
        for (const posture of ['stand', 'sit', 'lie']) {
          settle(host, e, posture);
          const t0 = performance.now(), span = bodySpan((x, y) => host.hitTest(x, y), PAGE.widthPx, PAGE.heightPx), ms = performance.now() - t0;
          const box = cover.rect!;
          console.log(`walk-in look, ${dir.pathname.split('/').at(-2)} x${size} ${posture}: body ${(box.maxX - box.minX).toFixed(0)}x${(box.maxY - box.minY).toFixed(0)} px boxed, span ${JSON.stringify(span)}, ${ms.toFixed(1)} ms`);
          expect(span, `x${size} ${posture}`).not.toBeNull();
          expect(span!.left * PAGE.widthPx, `x${size} ${posture}`).toBeLessThanOrEqual(box.maxX);
          expect(span!.right * PAGE.widthPx, `x${size} ${posture}`).toBeGreaterThanOrEqual(box.minX);
        }
      }
    }
  });

  it('the OBS stage keeps its box (the fix is the desktop\'s only)', { timeout: 120_000 }, async () => {
    const { host, e, cover } = await placed(FOX_DIR, 'obs');
    settle(host, e, 'sit');
    const box = cover.rect!;
    expect(host.hitTest(box.minX + 1, box.minY + 1)).toBe(true); // a corner of the box, nowhere near the fox
    expect(cover.hitBody(box.minX + 1, box.minY + 1)).toBe(false);
  });
});
