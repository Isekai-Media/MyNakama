/**
 * A v2 companion loaded: its model and every clip (one GLB each, beside the manifest: `pkg.file`), then the engine.
 * The loader is the caller's (the renderer's GLTFLoader; a test's parser). Null, with one warn line, when the model or
 * a clip does not load twice (one retry after RETRY_PAUSE_MS), or the model lacks the skeleton's root.
 */
import * as THREE from 'three';
import type { CompanionPackageV2 } from '../package/creaturePackage.ts';
import { V2Engine, type EngineOptions } from './engine.ts';

type Log = (level: 'debug' | 'info' | 'warn', msg: string) => void;
export interface LoadedGltf { scene: THREE.Object3D; animations: THREE.AnimationClip[] }
/** The pause before a failed file's one retry (the ruling, 2026-12-07): long enough for a burst to drain, short to a viewer. */
export const RETRY_PAUSE_MS = 400;

export async function loadEngineV2(
  pkg: CompanionPackageV2,
  load: (url: string) => Promise<LoadedGltf>,
  log: Log = () => undefined,
  opts: EngineOptions & { place?: (object: THREE.Object3D) => void; loadTexture?: (url: string) => Promise<THREE.Texture> } = {},
): Promise<{ engine: V2Engine; model: LoadedGltf } | null> {
  const man = pkg.companion, at = (rel: string) => pkg.file(rel);
  const modelUrl = at(man.model.file);
  if (!modelUrl) { log('warn', `companion '${man.id}': its model has no file here`); return null; }
  // Each file gets one more fetch, after RETRY_PAUSE_MS, before it counts as failed (a transient "Failed to fetch" in
  // the burst of ~200 requests costs a retry, not the body). A file that fails twice is named in the one warn: which
  // one, its file beside the manifest, and the loader's own reason.
  const named = (what: string, rel: string, url: string) => load(url).catch((first: unknown) => {
    log('info', `companion '${man.id}': ${what} (${rel}) failed once (${reasonOf(first)}); fetching it again`);
    return new Promise<void>((r) => setTimeout(r, RETRY_PAUSE_MS)).then(() => load(url));
  }).catch((e: unknown) => {
    throw new Error(`${what} (${rel}): ${reasonOf(e)}`);
  });
  try {
    const [model, ...clipGltfs] = await Promise.all([named('the model', man.model.file, modelUrl), ...man.clips.map((c) => {
      const url = at(c.file);
      return url ? named(`clip '${c.name}'`, c.file, url) : Promise.reject(new Error(`clip '${c.name}' has no file here`));
    })]);
    const clips = new Map<string, THREE.AnimationClip>();
    man.clips.forEach((c, i) => {
      const clip = clipGltfs[i]!.animations[0];
      if (!clip) throw new Error(`clip '${c.name}' holds no animation`);
      clip.name = c.name;
      clips.set(c.name, clip);
    });
    if (!model!.scene.getObjectByName(man.skeleton.root)) { log('warn', `companion '${man.id}': the model has no root '${man.skeleton.root}'`); return null; }
    opts.place?.(model!.scene);
    const engine = new V2Engine(man, clips, model!.scene, { warn: (msg) => log('warn', `companion '${man.id}': ${msg}`), ...opts });
    const atlasUrl = man.face ? at(man.face.atlas.file) : null;
    const atlas = atlasUrl && opts.loadTexture ? await opts.loadTexture(atlasUrl).catch((e: unknown) => {
      log('warn', `companion '${man.id}': its face atlas did not load (${e instanceof Error ? e.message : String(e)}); no face patches`);
      return null;
    }) : null;
    const patches = engine.dress(atlas); // still in the rest pose: no frame has run
    log('info', `companion '${man.id}' (v2) alive on '${man.base}' with ${clips.size} clips; its tour has ${man.cycle.tour.length} steps; ${patches} face patches, ${engine.springs?.count ?? 0} spring joints`);
    return { engine, model: model! };
  } catch (e) {
    log('warn', `companion '${man.id}' did not load: ${reasonOf(e)}`);
    return null;
  }
}

/** A rejection's words: an Error's message, else the value as JSON (never "[object Object]"), bounded. */
function reasonOf(e: unknown): string {
  if (e instanceof Error) return e.message;
  if (typeof e === 'string') return e;
  try { return (JSON.stringify(e) ?? String(e)).slice(0, 200); } catch { return String(e); }
}

/**
 * Whether a creature URL names a v2 manifest (`…/companion.json`, also inside the library's encoded `rel=`). The
 * renderer routes only these through v2, so a v1 card's load (its order and its steps) is untouched.
 */
export function isManifestV2Url(url: string): boolean {
  const q = /[?&]rel=([^&#]*)/.exec(url);
  let path = q ? q[1]! : url.split(/[?#]/)[0]!;
  try { path = decodeURIComponent(path); } catch { return false; }
  return path === 'companion.json' || path.endsWith('/companion.json');
}
