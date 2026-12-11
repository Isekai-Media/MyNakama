// The glow mark (SCENE_MANIFEST.md § The glow mark): world.glb carries a _GLOW vertex attribute (float SCALAR) on the
// meshes that hold glow faces: 1 = lamp (lit at every hour), 0.5 = night (stars, fireflies: they come up as the tint
// darkens), 0 = an ordinary face. A mark is per face: a triangle's three corners carry the same value.
// scene.json's lighting.glow declares how many triangles carry each mark; this module checks the two agree.
//   import { glowTriangles, validateGlow } from './glowMark.mjs'
import { readGlb, accessorValues as values } from './glb.mjs';

const GLOW_MARKS = Object.freeze({ lamp: 1, night: 0.5 });

const round = (x) => Math.round(x * 1000) / 1000;

/** Count the triangles carrying each mark: { lamp, night, errors }. */
export function glowTriangles(buf) {
  const { json, bin } = readGlb(buf);
  const count = { lamp: 0, night: 0 }, errors = [];
  for (const mesh of json.meshes ?? []) {
    for (const prim of mesh.primitives) {
      if (prim.attributes._GLOW === undefined) continue;
      if ((prim.mode ?? 4) !== 4) { errors.push(`mesh "${mesh.name}" marks a primitive that is not triangles`); continue; }
      const glow = values(json, bin, prim.attributes._GLOW).map(round);
      const idx = prim.indices !== undefined ? values(json, bin, prim.indices) : glow.map((_, i) => i);
      const unknown = [...new Set(glow)].filter((g) => g !== 0 && !Object.values(GLOW_MARKS).includes(g));
      for (const g of unknown) errors.push(`mesh "${mesh.name}" carries an unknown glow mark ${g}`);
      for (let t = 0; t < idx.length / 3; t++) {
        const [a, b, c] = [idx[3 * t], idx[3 * t + 1], idx[3 * t + 2]].map((i) => glow[i]);
        if (a !== b || b !== c) { errors.push(`mesh "${mesh.name}" triangle ${t} mixes glow marks (${a}, ${b}, ${c})`); continue; }
        for (const [kind, mark] of Object.entries(GLOW_MARKS)) if (a === mark) count[kind]++;
      }
    }
  }
  return { ...count, errors };
}

/** A world's glow declaration (manifest.lighting.glow) against its world.glb. Returns error strings, [] when they agree. */
export function validateGlow(manifest, buf) {
  const got = glowTriangles(buf);
  const errors = [...got.errors];
  const declared = manifest.lighting?.glow;
  if (!declared) {
    const n = got.lamp + got.night;
    if (n > 0) errors.push(`world.glb marks ${n} glow triangles but scene.json declares no lighting.glow`);
    return errors;
  }
  for (const kind of Object.keys(GLOW_MARKS)) {
    if ((declared[kind] ?? 0) !== got[kind]) errors.push(`lighting.glow.${kind} declares ${declared[kind] ?? 0}, world.glb marks ${got[kind]}`);
  }
  return errors;
}
