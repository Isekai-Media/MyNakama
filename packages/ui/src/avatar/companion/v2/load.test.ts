/**
 * The v2 loader's failure line: when the model or one clip
 * does not load, the one warn names WHICH file failed and why, never a bare "Failed to fetch".
 */
import { describe, expect, it } from 'vitest';
import type { CompanionPackageV2 } from '../package/creaturePackage.ts';
import * as THREE from 'three';
import { foxClips, foxSkeleton } from './testkit.ts';
import { loadEngineV2, RETRY_PAUSE_MS, type LoadedGltf } from './load.ts';

const CLIPS = ['stand', 'walk', 'sit'];
/** Only what the loader reads before the engine: the model, the clips, the files beside the manifest. */
const pkg = (missing: string[] = []): CompanionPackageV2 => ({
  companion: { id: 'test-dragon', model: { file: 'model/body.glb' }, clips: CLIPS.map((name) => ({ name, file: `clips/${name}.glb` })), skeleton: { root: 'root' } },
  file: (rel: string) => (missing.includes(rel) ? null : `/api/species/asset?rel=${encodeURIComponent(`dir/${rel}`)}`),
}) as unknown as CompanionPackageV2;

/** A loader whose fetch of the named files fails as Chromium's does: a TypeError "Failed to fetch". */
const failing = (bad: string[]) => async (url: string): Promise<LoadedGltf> => {
  if (bad.some((rel) => decodeURIComponent(url).endsWith(rel))) throw new TypeError('Failed to fetch');
  return new Promise<LoadedGltf>(() => undefined); // the rest never settle: the failure alone decides
};

function run(bad: string[], missing: string[] = []) {
  const lines: string[] = [];
  return loadEngineV2(pkg(missing), failing(bad), (level, msg) => { if (level === 'warn') lines.push(msg); }).then((r) => ({ r, lines }));
}

describe('a failed load names the file that failed', () => {
  it('a clip whose fetch fails: null, and the one warn names the clip, its file and the browser`s reason', async () => {
    const { r, lines } = await run(['clips/walk.glb']);
    expect(r).toBeNull();
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain("companion 'test-dragon' did not load");
    expect(lines[0]).toContain("clip 'walk'");
    expect(lines[0]).toContain('clips/walk.glb');
    expect(lines[0]).toContain('Failed to fetch');
  });

  it('the model whose fetch fails is named as the model, with its file', async () => {
    const { r, lines } = await run(['model/body.glb']);
    expect(r).toBeNull();
    expect(lines).toEqual([expect.stringContaining('the model (model/body.glb): Failed to fetch')]);
  });

  it('a clip with no file beside the manifest still says so by name', async () => {
    const { r, lines } = await run([], ['clips/sit.glb']);
    expect(r).toBeNull();
    expect(lines).toEqual([expect.stringContaining("clip 'sit' has no file here")]);
  });

  it('a non-Error rejection is still named, never "[object Object]"', async () => {
    const lines: string[] = [];
    const r = await loadEngineV2(pkg(), async (url) => { if (url.includes('stand')) throw { status: 0 }; return new Promise<LoadedGltf>(() => undefined); }, (l, m) => { if (l === 'warn') lines.push(m); });
    expect(r).toBeNull();
    expect(lines[0]).toContain("clip 'stand' (clips/stand.glb)");
    expect(lines[0]).not.toContain('[object Object]');
  });
});

/** The fox as a served package: the testkit's real clips, the skeleton standing in for the model (no DOM here). */
async function foxServed() {
  const { man, clips } = await foxClips();
  const byFile = new Map(man.clips.map((c) => [c.file, c.name]));
  const pkgFox = { companion: man, file: (rel: string) => `/asset?rel=${encodeURIComponent(rel)}` } as unknown as CompanionPackageV2;
  const relOf = (url: string) => decodeURIComponent(url.split('rel=')[1]!);
  const serve = async (url: string): Promise<LoadedGltf> => {
    const rel = relOf(url);
    if (rel === man.model.file) return { scene: await foxSkeleton(), animations: [] };
    return { scene: new THREE.Object3D(), animations: [clips.get(byFile.get(rel)!)!.clone()] };
  };
  return { man, pkgFox, relOf, serve };
}

describe('each file is fetched once more after a short pause before it counts as failed', () => {
  it('the pause is one named constant, short', () => {
    expect(RETRY_PAUSE_MS).toBeGreaterThan(0);
    expect(RETRY_PAUSE_MS).toBeLessThanOrEqual(1000);
  });

  it('a clip that fails once and then loads still gives a body, with no warn', async () => {
    const { man, pkgFox, relOf, serve } = await foxServed();
    const victim = man.clips.find((c) => c.name === 'walk')!.file;
    const asked = new Map<string, number>(), warns: string[] = [], infos: string[] = [];
    const r = await loadEngineV2(pkgFox, async (url) => {
      const rel = relOf(url), n = (asked.get(rel) ?? 0) + 1; asked.set(rel, n);
      if (rel === victim && n === 1) throw new TypeError('Failed to fetch');
      return serve(url);
    }, (l, m) => (l === 'warn' ? warns : infos).push(m));
    expect(r).not.toBeNull();
    expect(r!.engine.state.clip).toBe(man.base);
    expect(warns).toEqual([]);
    expect(asked.get(victim)).toBe(2);
    expect([...asked.entries()].filter(([rel]) => rel !== victim).every(([, n]) => n === 1)).toBe(true); // the success path: one fetch each
    expect(infos.some((m) => m.includes(`clip 'walk' (${victim}) failed once`))).toBe(true);
  }, 30_000);

  it('the model that fails once and then loads still gives a body', async () => {
    const { man, pkgFox, relOf, serve } = await foxServed();
    let modelAsks = 0;
    const r = await loadEngineV2(pkgFox, async (url) => {
      if (relOf(url) === man.model.file && ++modelAsks === 1) throw new TypeError('Failed to fetch');
      return serve(url);
    });
    expect(r).not.toBeNull();
    expect(modelAsks).toBe(2);
  }, 30_000);

  it('a file that fails twice: the named warn and null, after exactly two fetches of it', async () => {
    const { man, pkgFox, relOf, serve } = await foxServed();
    const victim = man.clips.find((c) => c.name === 'walk')!.file;
    let n = 0;
    const warns: string[] = [];
    const t0 = Date.now();
    const r = await loadEngineV2(pkgFox, async (url) => {
      if (relOf(url) === victim) { n++; throw new TypeError('Failed to fetch'); }
      return serve(url);
    }, (l, m) => { if (l === 'warn') warns.push(m); });
    expect(r).toBeNull();
    expect(n).toBe(2);
    expect(Date.now() - t0).toBeGreaterThanOrEqual(RETRY_PAUSE_MS - 20); // the second fetch waited the pause
    expect(warns).toEqual([expect.stringContaining(`companion 'fox' did not load: clip 'walk' (${victim}): Failed to fetch`)]);
  }, 30_000);
});
