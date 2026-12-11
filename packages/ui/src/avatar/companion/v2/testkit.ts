/**
 * The fox for headless tests: its manifest read through the v2 reader, its real clip GLBs parsed by three's
 * GLTFLoader in node. The model stands in as the first clip GLB's skeleton (the model's textures need a DOM), exactly
 * as the authoring pipeline's headless run that made the golden (fixtures/kitrun/gltfstub.mjs) did.
 */
import { readFileSync, readdirSync } from 'node:fs';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { clone } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { readManifest } from '../package/manifestV2.ts';
import type { CompanionManifest } from '@nakama/contracts/companion';

export const FOX_DIR = new URL('../../../../../../library/companions/ground-quadruped/fox/', import.meta.url);

async function parse(url: URL): Promise<{ scene: THREE.Object3D; animations: THREE.AnimationClip[] }> {
  const b = readFileSync(url);
  const g = await new GLTFLoader().parseAsync(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer, '');
  return { scene: g.scene, animations: g.animations };
}

let cache: Promise<{ man: CompanionManifest; clips: Map<string, THREE.AnimationClip> }> | null = null;

/** The fox's manifest and its clips by name (parsed once per test file). */
export function foxClips(): Promise<{ man: CompanionManifest; clips: Map<string, THREE.AnimationClip> }> {
  cache ??= (async () => {
    const r = readManifest(JSON.parse(readFileSync(new URL('companion.json', FOX_DIR), 'utf8')));
    if (!r.value) throw new Error(`the fox manifest is refused: ${r.reasons.join('; ')}`);
    const man = r.value, clips = new Map<string, THREE.AnimationClip>();
    await Promise.all(man.clips.map(async (c) => { const g = await parse(new URL(c.file, FOX_DIR)); const clip = g.animations[0]!; clip.name = c.name; clips.set(c.name, clip); }));
    return { man, clips };
  })();
  return cache;
}

/**
 * The fox's real model (its skin, its skeleton), its textures stripped first: three's loader needs a DOM to decode them,
 * and the face patches need only the geometry. Every file read is tracked in git.
 */
export async function foxModel(): Promise<THREE.Object3D> {
  const man = JSON.parse(readFileSync(new URL('companion.json', FOX_DIR), 'utf8')) as { model: { file: string } };
  const b = readFileSync(new URL(man.model.file, FOX_DIR));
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
  const glb = Buffer.concat([head, json, bin]);
  const g = await new GLTFLoader().parseAsync(glb.buffer.slice(glb.byteOffset, glb.byteOffset + glb.byteLength) as ArrayBuffer, '');
  return g.scene;
}

/** A fresh skeleton to animate (the first clip GLB's scene, by file name). */
export async function foxSkeleton(): Promise<THREE.Object3D> {
  const first = readdirSync(new URL('clips/', FOX_DIR)).sort()[0]!;
  return (await parse(new URL(`clips/${first}`, FOX_DIR))).scene;
}

/** The fox's four contacts (its toes), as the slide meter reads them (turn/slide.ts, the World Lab's slide.js). */
export const FOX_FEET = ['FrontToe_L', 'FrontToe_R', 'RearToe_L', 'RearToe_R'];

/** Each contact's mean height over a clip (the stand), in the model's own metres: the planted height StepTurn reads. */
export function standOf(model: THREE.Object3D, clip: THREE.AnimationClip, feet: string[] = FOX_FEET): number[] {
  const m = clone(model), mx = new THREE.AnimationMixer(m), a = mx.clipAction(clip), p = new THREE.Vector3(), out = feet.map(() => 0);
  a.play();
  for (let i = 0; i < 96; i++) {
    a.time = Math.min((clip.duration * i) / 96, clip.duration - 1e-5); mx.update(0); m.updateMatrixWorld(true);
    feet.forEach((n, j) => { m.getObjectByName(n)!.getWorldPosition(p); m.worldToLocal(p); out[j]! += p.y / 96; });
  }
  return out;
}
