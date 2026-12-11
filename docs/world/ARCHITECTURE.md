# 🟩 Worlds — Architecture & Engine Specs

> **What this is:** how the Nakama engine **loads and drives** the assets world authors build
> (worlds, props, atmospheres, animated companions), and the exact specs you must author to. The
> canonical, always-current spine is [`../ENGINE_ASSET_CONTRACT.md`](../ENGINE_ASSET_CONTRACT.md)
> (kept in sync with `packages/ui/src/avatar/renderer/renderer.ts`). **This doc is the
> world-focused synthesis**; when they disagree, the contract wins, and this doc is the one to fix.
>
> Sibling docs in this folder: [`PIPELINE.md`](./PIPELINE.md) (the Blender → glTF recipes) ·
> [`SCENE_MANIFEST.md`](./SCENE_MANIFEST.md) (the scene.json format) ·
> [`AVATAR_ENVIRONMENT.md`](./AVATAR_ENVIRONMENT.md).

---

## 1. The engine's mental model (read first)

The **lite** engine is **three.js** rendering a **transparent** canvas (clear-color
alpha 0) that composites over the user's game/desktop in an **OBS Browser Source**. It LOADS what World
makes and DRIVES it from a tiny command stream:

```
chat/alert event ─▶ daemon "brain" ─▶ intent (kind + intensity 0..5) ─▶ renderer picks a CLIP ─▶ plays + MOVES the actor
TTS audio ───────────────────────────────────────────────────────────▶ renderer drives the mouth viseme
```

Three rules fall out of this and govern everything World builds:

1. **The engine moves the actor; your animation moves the body IN PLACE.** Walk/fly cycles must NOT
   translate the root — the engine translates it (and decides how fast). A clip that travels foot-skates.
2. **The engine picks clips by `intensity` (0..5)** — author ladders, not single takes (Animation's job;
   World just names POI/anchor `clip`s that resolve to real action names).
3. **The engine reads DECLARED metadata, not filenames or intent.** If a capability isn't in the JSON
   sidecar (or the agreed name), the engine can't use it.

Tiers: **LITE** (free, web/OBS, no sidecar) · **PRO** (still web, richer) · **ULTRA** (Unity sidecar).
Contract capability tags: **🟢 TODAY** (consumed now) · **🟡 FORWARD** (author the hook now, lights up
when the seam lands, zero rework) · **🔵 ULTRA** (Unity-only; design the lite fallback).

---

## 2. What World authors (the four asset types)

| Asset | Files | What it is |
|---|---|---|
| **World** | `worlds/<id>/world.glb` + `scene.json` (+ `thumb.png`) | A 3D scene the avatar inhabits — floor + nav + POIs + propSlots + camera + sky. |
| **Prop** | `props/<id>/prop.glb` + `prop.json` (+ thumb) | A standalone object with collision footprint + sit/use/hold anchors; the engine places it in worlds via propSlots, the avatar interacts. |
| **Atmosphere** | `atmospheres/<id>/atmosphere.json` + `sky.hdr` (+ thumb) | A lighting MOOD — IBL HDRI + a suggested light rig + fog + additive FX hints (`flicker`/`precip`/`wind`). Re-lights any world. The shipped library carries none since 2026-12-10. |
| **Companion** | `props/<id>/<id>.glb` + `prop.json` | A creature (dragon/bird/orb) with its OWN embedded skeletal clips, played as a scene actor. |

All under `Nakama/library/`. **Real-world metres, Y-up, +Z toward camera, transforms applied/baked.**

---

## 3. WORLD contract (`scene.json`) — where the avatar walks

The engine needs **explicit nav data**; it does NOT infer walkable area from geometry.

```jsonc
{
  "spawn":   { "pos": [0,0,0], "facing": 0 },
  "camera":  { "mode": "full", "radius": 32, "target": [0,1,0] },  // engine restores 1:1 in OBS (WYSIWYG)
  "navBounds": { "min": [-13.9,-3.5], "max": [13.9,0.3] },         // 🟢 the XZ rect the avatar may walk; engine CLAMPS to it
  "pointsOfInterest": [
    { "id":"sofa", "type":"sit", "anchor":[0,0,-3], "facing":0, "clip":"sit_down" }
  ],
  "propSlots": [
    { "id":"slot_center", "pos":[0,0,-2.4], "facing":0, "accepts":["seat","use","decor"] }
  ],
  "sky": "transparent"   // or an atmosphere/HDRI
}
```

- **navBounds is the answer to "where can the AI walk."** The true floor rectangle, **inset from walls
  by ~0.3 m** (avatar shoulder). Per-axis + asymmetric (a narrow path = shallow Z). Default `[-3.2..3.2]`.
- **Collision in lite = the nav rectangle + per-prop footprints.** There is **NO general mesh collision
  or rigid-body physics** in lite (🔵 ULTRA only). Model rooms as a clean convex-ish walkable rect; put
  obstacles in as **PROPS** (which carry footprints), not as world-mesh collision.
- **POIs** give the avatar reasons to move (wander/AutoAI send it there). `clip` must be a real action name.
- **Ship worlds lit NEUTRALLY** — the **atmosphere** command re-lights them. Don't bake a single hard mood.
- **Furniture = PROPS via `propSlots`, NOT baked into `world.glb`.** The prop-system drops a chair→sit,
  low_table→use, plant/lamp into slots. Baked furniture has no collision/anchors, isn't swappable, and
  collides with engine-dropped props. Keep built-in geometry to **architecture** (floor, walls, fixtures, a stage-zone rug).

### 3.1 The 16:9 WIDE-ROOM template (contract §4.1)

The engine camera is a **fixed 28° vertical FOV on 16:9**, pulling back to `camMaxDist` = 40 m. In OBS the
avatar is a small **"mini-me"** (~**1/8–1/10 of canvas height**). For the L/R walls to land at the canvas
edges at that scale, the room must be **WIDE + SHALLOW**:

| avatar scale | visible height | room width (walls ±) | camera radius |
|---|---|---|---|
| 1/9 | 14.4 m | ~25.6 m (±12.8) | ~29 |
| **1/10** (current flagship) | **16.0 m** | **~28.4 m (±14.2)** | **~32** |

- Floor `y=0`, spawn `[0,0,0]`, **shallow ~4–6 m deep** (back wall `z≈−4`, open front toward camera).
- **A normal 4 m room fills only ~28% of the visible height → it reads as a WIDE SHALLOW BAND with
  transparency above** (the overlay aesthetic). Build wide, not tall.
- **"Disabled-stub" walls (user-directed variant):** wall height = ~1/10 of real (~0.4 m stubs) — a Sims
  "walls-down" outline so the room boundary reads but **never obstructs** the overlay (the avatar stands
  taller than the walls). `scene.json` records intent via `"wallHeight"` + `"wallsStyle":"disabled-stub"`.
- Engine **already honors** `camera.radius` + `navBounds` (no renderer change) — author to the numbers.

---

## 4. PROP contract (`prop.json`)

```jsonc
{
  "name":"Chair", "category":"seating", "tier":"lite",
  "footprint":[0.45,0.45],
  "collision": { "solid":true, "radius":0.225 },   // 🟢 engine slides the avatar around it; bbox-inferred if absent
  "anchors": [ { "id":"seat", "type":"sit", "pos":[0,0,0.15], "facing":0, "clip":"sit_down" } ]
}
```

- **`anchors[].type` → AFFORDANCE** the engine classifies: `sit/seat`→sit · `use/read/work`→use ·
  `hold/grab/pickup`→grab · `lean` · `look`. Author `type` + `clip` + local `pos`.
- **`collision`:** `radius = min(max(footprintX, footprintZ)/2, 1.2)` m. **≥0.18 m blocks** avatar nav,
  **<0.18 passes through**. `solid:false` for tabletop decor, wall-mounted, flat mats, held/throwable,
  airborne, and "big-but-passable hero" props. `solid:true` for floor-standing obstacles.
- **Tier split:** PRO/ULTRA variants under a `_pro/` subfolder (the free loader skips `_pro/`).

---

## 5. COMPANION contract (a `.glb`)

A companion (dragon/cat/orb/bird) is a glTF-binary with its **own embedded skeletal
clips**, loaded as a scene actor (the same path that plays the shipped `bird`'s `fly` loop).

- **Self-animation TODAY (🟢):** the engine auto-plays **exactly ONE** embedded clip, chosen by name
  regex `/fly|loop|idle|anim/i` (else clip 0). Name the rest loop `fly`/`idle`/`loop`, seamless.
- **Multi-clip action set + crossfade + intensity = 🟡** net-new `CompanionActor` (`s-companions`) —
  author the full named clip set now (`fly_hover`/`fly_forward`/`takeoff`/`land`/`react_*`…) so it lights up.
- **Airborne rule (🟢):** the engine treats an actor as airborne / non-blocking **only when its bbox
  bottom > 0.4 m** (`box.min.y > 0.4`). A flyer must rest with its lowest point > 0.4 m.
- **Secondary motion:** a plain `.glb` gets no runtime spring bones on lite. **BAKE**
  wing/tail/ear sway into the looping clip (lite). Runtime `.glb` bone-sway = PRO; real cloth = 🔵 ULTRA.
- **Gaze (🟢):** the avatar's head+eyes auto-track an animated companion at its **bbox centre** — free,
  any animated `.glb`. (`prop watch <id>` / `prop unwatch` drive it; fires a `look` "spot-something" one-shot.)

---

## 6. LOCOMOTION / FLIGHT speed contract

The clip plays **in place**; the **engine translates the root** at `navSpeed = 0.9 + 0.5 × intensity` m/s
(direct walk-to = 1.1 m/s). Declare `groundSpeed`/`airSpeed`/`strideLength`/`cycleFrames` in the sidecar so
the engine time-scales the clip to kill foot-skate. *(World's shipped `bird` is the deliberate exception —
its `fly` clip BAKES the circular path into the root as a passive FX flyer the engine just plays +
gaze-tracks; a true engine-DRIVEN companion must be IN-PLACE.)*

---

## 7. ATMOSPHERE contract (`atmosphere.json` + `sky.hdr`)

*The shipped library carries no atmosphere since 2026-12-10; this is the format a future one follows. The engine's built-in presets live in code.*

A mood that re-lights any world: an **IBL HDRI** (`sky.hdr`, equirect, Raw/linear) + a **suggested light
rig** (dir/hemi/point + rimLight) + **fog** + **additive engine hints** the engine wires like `flicker:true`:
`precip:{type,intensity,wind}` (rain particles), `wind:{strength,gust}` (sway). HDRs are rendered in Cycles
with a PANO/EQUIRECTANGULAR camera, `view_transform='Raw'`, file_format `HDR`.

---

## 8. FX seam (🟡 — author hooks now, engine wires VFX once)

The engine has no particle system yet, but it's a defined seam: add named **EMPTY sockets `FX_<name>`**
(`FX_muzzle` dragon mouth, `FX_tearL/R` eyelids, `FX_nose`, `FX_handL/R`) parented to the right bone — the
engine spawns the effect at the socket's live world transform. Bind by **clip-name→FX** or a clip event
marker. Optionally ship a hidden low-poly flame-cone/teardrop mesh + an emissive "throat-glow" material the
engine ramps. **Any FX = a clip + an `FX_*` socket + a sidecar binding.**

---

## 9. The Blender → glTF pipeline (how World builds)

- **Context-free building:** `bmesh` + `bpy.data.*.new` + `collection.objects.link` (operators /
  `context.active_object` are flaky over MCP, especially after a fresh file). Re-define helpers every call
  (the MCP namespace doesn't persist).
- **Export:** `export_scene.gltf(export_format='GLB', export_apply=True, export_yup=True,
  export_all_vertex_colors=True, use_selection=True, draco off)`. Select the meshes + `spawn/poi_*/slot_*`
  empties; leave the thumbnail cam/light out. **Gotcha:** do NOT combine `read_homefile` + the glTF export
  in one MCP call (the exporter's `active_object` stays `None`) — split build and export into separate calls.
- **Coordinate map (`export_yup=True`):** glTF `(x,y,z) = Blender (x, z, −y)`. So glTF walls `x=±14.2`
  → Blender `x=±14.2`; glTF floor `y=0` → Blender `z=0`; glTF back wall `z=−4` → Blender `y=+4`; glTF
  front-camera `z=+29` → Blender `y=−29`. `facing 0°` = +Z (toward camera).
- **Lite "baked lighting":** per-vertex `Col` color attribute (gradient + AO-ish darkening) →
  `ShaderNodeVertexColor` → Base Color → ships as `COLOR_0`, reads lit with no runtime lights. Bake
  **SOFT/neutral** (low key contrast) so the engine's atmosphere drives the mood. Reserve real Cycles
  bakes / PBR for ULTRA hero pieces.
- **Animated `.glb`:** bake object-transform keyframes; merge a multi-object clip into one named animation
  via the **NLA same-track trick** (`export_animation_mode='NLA_TRACKS'`). Seamless multi-cycle loops
  require N to be an integer multiple of every sub-cycle period.

---

## 10. Verification & the metadata cheat-sheet

**An asset is "done" only when it passes in the real lite engine** (a Playwright headless
snapshot → `engineVerdict: pass | revise`). A `revise` comes back with specifics to fix before the asset ships.

```jsonc
// world  (scene.json)
{ "spawn":{...}, "camera":{...}, "navBounds":{...}, "pointsOfInterest":[...], "propSlots":[...], "sky":"..." }
// prop / companion  (prop.json)
{ "name","category","tier", "footprint":[x,z], "collision":{"solid","radius"},
  "anchors":[{"id","type","pos","facing","clip"}],
  "kind":"companion", "airborne":true, "defaultClip":"fly", "sockets":["FX_muzzle"] }
// clip metadata the engine reads (for animated props/companions)
{ "action","level":0..5,"loop","ambient","groundSpeed","airSpeed","strideLength","cycleFrames","fx":[],"sfx":[],"tier" }
// atmosphere  (atmosphere.json)
{ "sky":"hdri","hdri":"sky.hdr","exposure", "lights":[...], "fog":{...}, "rimLight":true, "flicker|precip|wind":{...}, "pro":true }
```

**Cross-refs:** [`../ENGINE_ASSET_CONTRACT.md`](../ENGINE_ASSET_CONTRACT.md) (the spine) ·
[`../engine/AVATAR_ARCHITECTURE.md`](../engine/AVATAR_ARCHITECTURE.md) (avatar runtime) ·
[`PIPELINE.md`](./PIPELINE.md) (the build recipes).
