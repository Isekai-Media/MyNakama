# Avatar render quality — fixing "washed out" (engine-side, not the clips)

> **Historical.** A punch-list from an earlier renderer pass, kept for its reasoning. The current renderer is described in [the engine pillar](./README.md).

> Punch-list for the renderer engineer. The reported "washed-out" look is an
> **engine rendering / color-management** matter (primary) and the **model's MToon
> materials** (secondary). It is **NOT** in the animation clips.

## 0. Why this is decoupled from motion (important)
A `.vrma` clip carries **only** bone rotation + humanoid mapping + (optional)
expression tracks — **no mesh, materials, textures, lighting, or shading.** So:
- Appearance = **the `.vrm` model** (its MToon materials/textures) **+ the engine's
  lighting & color pipeline**. Nothing in the Blender clip-authoring affects it.
- You can fix washout **without touching a single clip**, and the motion pipeline
  can be locked in independently. They never block each other.

A VRoid/MToon avatar that looks pale/flat is almost always: **(1)** wrong color
space / tone-mapping, **(2)** flat over-bright ambient with no rim/key contrast,
or **(3)** the MToon plugin not actually active (silent fallback to lit PBR/unlit).

---

## 1. Lite tier (three-vrm) — check in this order

1. **Color space** — `renderer.outputColorSpace = THREE.SRGBColorSpace`. Linear
   output is the #1 cause of pale/washed color. Ensure textures load as sRGB.
2. **Tone mapping + exposure** — try `THREE.NeutralToneMapping` or
   `ACESFilmicToneMapping` with `renderer.toneMappingExposure ≈ 1.0`. No tonemap +
   bright lights washes highlights; over-exposure washes everything. Tune exposure.
3. **MToon plugin actually registered** — the model must load through
   `MToonMaterialLoaderPlugin` (`@pixiv/three-vrm-materials-mtoon`). If MToon
   silently fell back to `MeshStandardMaterial`/unlit, shading flattens. Verify the
   loaded materials are `MToonMaterial`.
4. **Lighting rig (biggest visual lever)** — don't light flat:
   - One **directional key** (intensity ~1.0–1.5) at a 30–45° angle.
   - A **rim/back light** (lower intensity, opposite side) → edge separation = "pop"
     against the game/desktop behind the OBS overlay.
   - **Low ambient/hemisphere** (~0.2–0.4). High uniform ambient = washed toon.
   - Avoid a bright `environment`/IBL map on MToon (it equalizes the shading).
5. **Transparent compositing** — `renderer.setClearAlpha(0)` (or transparent canvas)
   and confirm **premultiplied-alpha** handling matches the OBS source (Browser
   Source, or Spout2 premultiplied mode). Wrong alpha math washes/halos edges.
6. **Optional polish** — a subtle rim/fill, mild contrast/saturation in a post pass,
   gentle vignette. Keep it tasteful; MToon is meant to read crisp, not graded.

## 2. Ultra tier (Unity + UniVRM) — equivalents
- **Project color space = Linear** (Edit ▸ Project Settings ▸ Player). Gamma washes.
- **URP volume:** Tonemapping (ACES/Neutral) + Color Adjustments (post-exposure,
  contrast, saturation). Tune post-exposure rather than light intensity.
- **Lighting:** one directional key + a rim/fill; keep ambient (Environment
  Lighting) modest. MToon via UniVRM's `VRM10/MToon10` shader (confirm materials use
  it, not URP/Lit).
- Magica Cloth / spring bones don't affect washout, but a rim light makes hair read.

## 3. Model-side (secondary lever) — MToon material params
Adjust on the **`.vrm` model** (re-export the *model*, not a clip). Editable in
**VRoid Studio** (then re-export `.vrm`) or **Blender/UniVRM**:
- **`giEqualizationFactor`** ↓ (e.g. 0.9 → ~0.5): the single best anti-flat-lighting
  knob — less ambient equalization → more visible shading.
- **`shadingToonyFactor`** ↑ (→ ~0.95) and **`shadingShiftFactor`** to tune the
  lit/shadow split.
- **Outlines** (`outlineWidthFactor`, world-coordinate mode) — crisp toon edges read
  as "defined," not washed. (Hair-thin defaults barely show.)
- **Rim** (`parametricRimColorFactor`, `rimLightingMixFactor`, fresnel) + optional
  **matcap** for light-independent pop.
- `shadeColorFactor` darker than base for richer self-shadow.

### Ready-made A/B model
An A/B copy of the original model (no longer shipped) was the original with **`giEqualizationFactor 0.9→0.5` +
~2.4× thicker outlines on skin/hair/cloth**. It shared the clip folder with the
original, so to compare: point the persona's `modelPath` at `Rum1.0B.vrm` vs
`Rum1.0.vrm` and **Reload** — same idle clip, different look. (Throwaway experiment;
keep whichever wins, or neither if the §1 lighting pass alone fixes it.)
**No add-on / special setup needed on the user side** — both are standard `.vrm`
files that load in three-vrm/UniVRM directly.

---

## 4. Recommended order
1. Do the **§1 lite-tier lighting + color-space + tonemap pass first** — it's the
   most likely root cause and improves *every* model uniformly.
2. Then A/B `Rum1.0.vrm` vs `Rum1.0B.vrm` to see if the model-side MToon tweaks add
   anything on top.
3. Only if still lacking, iterate MToon params (or richer authoring in VRoid Studio).

Appearance work here is fully independent of the motion-clip pipeline — clips
already shipping (idle, then gestures) need no changes regardless of the outcome.
