// The import smoke test on the tracked dragon: the hand-off from the authoring pipeline, checked high level. The package goes
// through the real importer (scripts/companion/import-companion.mjs) from the library into a temp folder, then through the
// browser's loader (loadEngineV2) into a V2Engine: the model parses, every clip's tracks find their bones on the model,
// and every clip plays one tick. No motion is judged here: that is the authoring pipeline's. A missing dragon FAILS this file, never
// skips it: the setup runs inside each test, so its refusal fails every test by name. NAKAMA_SMOKE_LIBRARY names another
// library root (the absent-dragon proof runs on a temp copy). The library keeps the shared stage under companions/stage/;
// the authoring pipeline keeps it at its root, so the tracked files are laid out as its source library in the temp folder first.
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { afterAll, describe, expect, it } from 'vitest';
import type { CompanionManifest } from '@nakama/contracts/companion';
import { readFamily, readManifest } from '../../package/manifestV2.ts';
import { packageFromManifest } from '../../package/creaturePackage.ts';
import { seededRandom } from '../../machine.ts';
import { loadEngineV2, type LoadedGltf } from '../load.ts';
import type { V2Engine } from '../engine.ts';

const REF = 'winged-quadruped/dragon';
const LIBRARY = process.env.NAKAMA_SMOKE_LIBRARY?.trim() || fileURLToPath(new URL('../../../../../../../library', import.meta.url));
const IMPORTER = fileURLToPath(new URL('../../../../../../../scripts/companion/import-companion.mjs', import.meta.url));
const TICK_S = 1 / 60;
const LOAD_TIMEOUT_MS = 180_000;

interface Importer { importCompanion(o: { ref: string; source: string; out: string }): Promise<{ id: string; files: { rel: string }[] }> }

/** Every file under `dir`, as posix paths relative to it. */
function filesUnder(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const at = join(dir, e.name);
    return e.isDirectory() ? filesUnder(at).map((f) => `${e.name}/${f}`) : [e.name];
  }).sort();
}

/** A glTF parsed in node; a model's textures are stripped first (three's loader needs a DOM to decode images). */
async function parseGlb(path: string, stripTextures: boolean): Promise<LoadedGltf> {
  let b = readFileSync(path);
  if (stripTextures) {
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

const FAMILY = REF.split('/')[0]!;
let base = '';
let home = '';
let man: CompanionManifest;
let loaded: { engine: V2Engine; model: LoadedGltf } | null = null;
const parsed = new Map<string, LoadedGltf>();
const lines: string[] = [];

/** The tracked files as the authoring pipeline lays them out: companions/<family>/{family.json, <id>/}, and the shared stage at the root. */
function sourceFromLibrary(source: string): void {
  const from = join(LIBRARY, 'companions');
  if (!existsSync(join(from, ...REF.split('/'), 'companion.json'))) throw new Error(`the tracked companion ${REF} is missing from ${from}`);
  mkdirSync(join(source, 'companions', FAMILY), { recursive: true });
  cpSync(join(from, FAMILY, 'family.json'), join(source, 'companions', FAMILY, 'family.json'));
  cpSync(join(from, ...REF.split('/')), join(source, 'companions', ...REF.split('/')), { recursive: true });
  const stage = JSON.parse(readFileSync(join(from, ...REF.split('/'), 'companion.json'), 'utf8'))?.obstacles?.stage;
  if (typeof stage === 'string') { mkdirSync(dirname(join(source, stage)), { recursive: true }); cpSync(join(from, stage), join(source, stage)); }
}

async function setUp(): Promise<void> {
  const imp = (await import(/* @vite-ignore */ IMPORTER)) as Importer;
  base = mkdtempSync(join(tmpdir(), 'nakama-dragon-smoke-'));
  sourceFromLibrary(join(base, 'source'));
  await imp.importCompanion({ ref: REF, source: join(base, 'source'), out: join(base, 'companions') });
  home = join(base, 'companions', ...REF.split('/'));
  const m = readManifest(JSON.parse(readFileSync(join(home, 'companion.json'), 'utf8')));
  if (!m.value) throw new Error(`the imported manifest is refused: ${m.reasons.join('; ')}`);
  man = m.value;
  const fam = readFamily(JSON.parse(readFileSync(join(home, '..', 'family.json'), 'utf8')));
  if (!fam.value) throw new Error(`the imported family is refused: ${fam.reasons.join('; ')}`);
  const pkg = packageFromManifest(man, fam.value, (rel) => join(home, ...rel.split('/')));
  const load = async (path: string) => {
    const g = await parseGlb(path, path === join(home, ...man.model.file.split('/')));
    parsed.set(relative(home, path).split(sep).join('/'), g);
    return g;
  };
  loaded = await loadEngineV2(pkg, load, (level, msg) => lines.push(`${level}: ${msg}`), { random: seededRandom(5) });
}
/** Once for the file; every test awaits it, so a refusal fails each one by name (a beforeAll throw reads as skipped). */
let ready: Promise<void> | null = null;
const setUpOnce = () => (ready ??= setUp());
afterAll(() => { if (base) rmSync(base, { recursive: true, force: true }); });

describe('the tracked dragon through the real importer', () => {
  it('imports with no refusal, and the imported tree matches the tracked one byte for byte', async () => {
    await setUpOnce();
    const tracked = join(LIBRARY, 'companions', ...REF.split('/'));
    const want = filesUnder(tracked), got = filesUnder(home);
    expect(got).toEqual(want);
    for (const f of want) expect(readFileSync(join(home, f)).equals(readFileSync(join(tracked, f))), f).toBe(true);
    expect(readFileSync(join(home, '..', 'family.json')).equals(readFileSync(join(tracked, '..', 'family.json')))).toBe(true);
  }, LOAD_TIMEOUT_MS);
});

describe('the engine on what landed', () => {
  it('the model parses with GLTFLoader at its stated size and holds the skeleton root', async () => {
    await setUpOnce();
    expect(statSync(join(home, ...man.model.file.split('/'))).size).toBe(man.model.bytes);
    const model = parsed.get(man.model.file);
    expect(model, 'the model was parsed').toBeDefined();
    expect(model!.scene.getObjectByName(man.skeleton.root)).toBeDefined();
  }, LOAD_TIMEOUT_MS);

  it('every clip parses, and every track binds to a bone the model has', async () => {
    await setUpOnce();
    const model = parsed.get(man.model.file)!.scene, unbound: string[] = [];
    for (const c of man.clips) {
      const clip = parsed.get(c.file)?.animations[0];
      if (!clip) { unbound.push(`clip '${c.name}': no animation in ${c.file}`); continue; }
      for (const t of clip.tracks) {
        const bone = THREE.PropertyBinding.parseTrackName(t.name).nodeName;
        if (!model.getObjectByName(bone)) unbound.push(`clip '${c.name}': no bone '${bone}' on the model`);
      }
    }
    expect([...new Set(unbound)]).toEqual([]);
  }, LOAD_TIMEOUT_MS);

  it('loads through the browser loader into a V2Engine, with no warning', async () => {
    await setUpOnce();
    expect(lines.filter((l) => l.startsWith('warn')), lines.join('\n')).toEqual([]);
    expect(loaded, lines.join('\n')).not.toBeNull();
  }, LOAD_TIMEOUT_MS);

  it('every manifest clip plays one tick on the dragon\'s model', async () => {
    await setUpOnce();
    const e = loaded!.engine, failed: string[] = [];
    e.hold(true);
    for (const c of man.clips) {
      try {
        e.body.playClip(c.name, { fade: 0 });
        const action = e.body.animator.action;
        if (action?.getClip().name !== c.name) { failed.push(`clip '${c.name}': the engine plays '${action?.getClip().name ?? 'nothing'}'`); continue; }
        e.update(TICK_S);
        if (!(action.time > 0)) failed.push(`clip '${c.name}': it did not advance`);
      } catch (err) {
        failed.push(`clip '${c.name}': ${(err as Error).message}`);
      }
    }
    console.log(`[dragon-smoke] ${man.clips.length} clips imported, bound and played one tick; ${failed.length} failed`);
    expect(man.clips.length).toBe(filesUnder(join(home, 'clips')).length);
    expect(failed).toEqual([]);
  }, LOAD_TIMEOUT_MS);
});
