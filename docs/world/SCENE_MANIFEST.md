# Scene manifest: the world format the engine reads

**Frozen 2026-10-16; changes are asks.**

*Wording fix 2026-10-16: § Fields, `ground` now says the streamer's ground pick is the choice of OBS stage world, matching the shipped one-world-per-style design. Not a format change.*

*Wording fix 2026-10-16: § What the engine may assume now says `ground.style` (the streamer picks by choosing the OBS stage world), the last phrase that still implied a style override. Not a format change.*

*Additive field 2026-10-16: `props[].physics.rollingResistance`, optional, 0..1, a constant deceleration of that times g while rolling. Old manifests stay valid. No shipped world carries a prop today.*

*Additive field 2026-10-16: `spots`, optional, `[{ id, kind: peek | lookout | nap | play, pos, facing? }]`, each on the ground or a perch top, ids in the shared namespace. Old manifests stay valid.*

*Additive field 2026-10-16: `camera.parallax.maxAngleDeg`, optional, 0..5 degrees. The engine prefers the angle when present (the slide then looks the same relative to the companion at any size); `maxOffsetM` stays required for older readers. Set: the OBS strips carry 1.45.*
*Additive value 2026-10-16: `ground.style` may be `autumn` (the OBS family's sixth style; the autumn meadow). Old manifests stay valid. The autumn strip was retired on 2026-11-17 and the season worlds left the library on 2026-12-10; a season world was always an ordinary world, so the format has no season field.*
*Additive convention 2026-10-16: **the glow mark**. `world.glb` may carry a `_GLOW` vertex attribute, and `scene.json` may declare `lighting.glow: { lamp, night }`, optional. See § The glow mark. A renderer that ignores both draws exactly as before. Old manifests and glbs stay valid.*
*Additive fields 2026-10-28: `spawn.posture`, optional (`stand`, `sit`, `lie`, `sleep`, `perch`; the surface it starts on must allow it), and a box obstacle's `screen`, optional (`{ canvasPx, companionPx, rectPx: { x, y }, debugOutline }`: the stage-pixel rectangle it covers, for a harness to outline). See § The face-cam box. The engine's check ignores both, so the live overlay reads the world as before. Old manifests stay valid.*

*Additive fields 2026-11-02 (F1, the adjustable face cam): a box obstacle's `adjustable`, optional (`"facecamRect"`: the box follows the streamer's setting), and a perch's `follows`, optional (the id of the adjustable box whose whole top it is). The authored numbers are the default. See § The adjustable face-cam. The engine's check ignores both today, so the stage is unchanged until its slice reads them.*

**Since 2026-10-15.** A world is a folder `library/worlds/<id>/` holding `scene.json` (this manifest), plus
`world.glb` when the stage has geometry and `thumb.png` for the picker. The engine reads a world only as data: where
the ground is, where the companion may perch, how deep the stage is, where it starts, which props it can sit on,
carry or push, how the camera is rigged and how the light is tinted. Every world after this page is built to it.

The engine's requirements are [`docs/engine/contracts/WORLD_REQUIREMENTS.md`](../engine/contracts/WORLD_REQUIREMENTS.md)
(the engine's); this page is the final format that satisfies them. The table in § Fields maps every requirement to
its field.

| File | What it is |
|---|---|
| [`scene.schema.json`](../../library/worlds/scene.schema.json) | The JSON Schema (2020-12): the shape of v1 and v2. |
| [`validate.mjs`](../../tools/world/manifest/validate.mjs) | `validateManifest(doc, { knownProps })`: the schema plus the relational laws below. CLI: `node tools/world/manifest/validate.mjs [scene.json …]` (no arguments = every shipped world, checked against the library's props). |
| [`jsonSchemaLite.mjs`](../../tools/world/manifest/jsonSchemaLite.mjs) | The small schema interpreter (plain Node, no install). It refuses any keyword it does not implement. |
| [`validate.test.mjs`](../../tools/world/manifest/validate.test.mjs) | `node --test "tools/world/manifest/*.test.mjs"`: the red cases, the shipped worlds, and this page's examples. |
| [`facecam.test.mjs`](../../tools/world/manifest/facecam.test.mjs) | The face-cam stage's pins (§ The face-cam box). |
| [`placesProbe.mjs`](../../tools/world/manifest/placesProbe.mjs) | Not a test: runs the engine's stage and navigator with the real D3 on a world (§ Obstacles, Places; `--rects` for a box's screen rectangle). |
| [`glowMark.mjs`](../../tools/world/manifest/glowMark.mjs) | `glowTriangles(glb)`, `validateGlow(manifest, glb)`: the glow mark's check (§ The glow mark); the CLI runs it on every world with a `world.glb`, and `glowMark.test.mjs` is its test. |

The checker lives in `tools/world/manifest/`, not under `library/worlds/`, because the daemon discovers **every** folder in
`library/worlds/` as a world (`listAssetDirs`), and that folder ships as the user's library. The format is
documentation plus its own checker; the checker ships nowhere. `scene.schema.json` sits at the top of `library/worlds/`, a file and not a folder, so it is never read as a world.

## Versions

- **`"manifestVersion": 2`**: a **companion stage** (this page). Strict: an unknown field is refused.
- **No `manifestVersion`** (or `1`): an **avatar world**, today's `scene.json` (the first avatar worlds, none of which ships since 2026-12-10, and any
  user world in the wild). The engine reads it as WORLD_REQUIREMENTS row 1 says: ground at `y = 0` across
  `navBounds`, no perches, no companion props; its `camera.radius`, `pointsOfInterest` and `propSlots` keep driving
  the avatar renderer exactly as before. The schema checks its known fields' shapes and lets everything else pass.

v2 is the same file in the same folder, found by the same discovery, keeping v1's `name`, `tier`, `atmosphere`,
`notes` and `spawn`. It drops what a companion stage derives instead of authoring: `navBounds` (the surfaces say
where it can go), `camera.radius`/`target`/`mode` (the engine sets the distance from the companion's size), and
`pointsOfInterest`/`propSlots` (props are placed by the world, with affordances). The two shipped worlds stay v1:
their 3.8 m depth and fixed 29 m camera are an avatar room's, not a companion stage's.

## Space

The engine's ([contracts README § Space](../engine/contracts/README.md#space-units-and-axes-the-same-in-every-contract-and-the-worlds-manifest)):
metres; **+Y up**, **+Z toward the camera**, **+X to the viewer's right**; the origin on the ground line, at the
stage's horizontal centre, on the stage plane (`z = 0`). **`facing`** is degrees about +Y, `0` faces the viewer,
**positive is counter-clockwise seen from above** (three.js `rotation.y`), so `+90` faces +X. Author in Blender with
the world origin on the ground at the stage centre; the glTF exporter's "+Y up" does the axis swap.

## Fields (manifest v2)

| Field | Req. # | Required | Meaning |
|---|---|---|---|
| `manifestVersion` | 1 | yes | `2`. (WORLD_REQUIREMENTS proposes `version`; `manifestVersion` avoids the asset `version` the registry already uses.) |
| `stage` | 2 | yes | `obs` or `desktop`: the presenter it is built for ([STAGE.md](../engine/contracts/STAGE.md)). |
| `extent` | 3 | yes | `{ "x": [min, max], "yMax": m }`: the authored frame. Off-screen at run time is off stage, never an error. |
| `ground` | 4 | yes | `{ "style", "screenFraction" }`. The ground line is `y = 0` by definition. `style`: `grass`, `stone`, `cloud`, `snow`, `wood`, `autumn`, `none`. `screenFraction`: the line's height on screen from the bottom, `0` to `0.5` (both shipped OBS worlds use `0.05`; ignored on desktop, where the taskbar sets it). The streamer's ground pick is the choice of OBS stage world (`obs_stage_facecam` or `obs_stage_stone`). |
| `depthBand` | 5 | yes | `{ "near", "far", "lanes"? }`, `near > far`, both in `[-2, 2]`. `lanes`: named preferred depths inside the band, `{ "front": 0.25, "back": -0.4 }`. |
| `spawn` | 6 | yes | `{ "pos": [x, y, z], "facing", "posture"? }`, on the ground (`y = 0`) or on a perch's top, inside the frame. `posture` (additive field): `stand`, `sit`, `lie`, `sleep` or `perch`, how it starts; the surface under it must allow it. |
| `perches` | 7 | no | Raised surfaces in [SURFACE.md](../engine/contracts/SURFACE.md)'s shape: `{ id, kind: ledge or perch, y > 0, x: [min, max], z: [min, max], edges: { xMin, xMax, zNear, zFar }: drop or wall, allows: [...] }`. The ground is never listed; `exit` edges are the ground's alone. `follows`? (additive field): the id of an adjustable obstacle whose whole top this perch is (§ The adjustable face-cam). |
| `props` | 8, 9 | no | `{ id, ref, pos, facing?, affordances, physics? }`. `ref` is a prop folder (`props/<ref>/` in the library; the shipped library has none today). `pos` is where the prop's origin sits (as its `prop.json` defines it: the library ball's origin is its centre). `affordances`: `{ "kind": sit, perch, carry or push, "contact": [x, y, z] }`, contact in prop-local metres before `facing`. `physics`: `{ massKg, radiusM, bounce, friction, rollingResistance? }`, required for carry or push (`rollingResistance`, optional: a coefficient, the ball slows by that times g while rolling); the sphere is **centred on the prop's origin** (so a physics prop's origin is its centre, as the ball's is). |
| `airObjects` | 10 | no | `{ id, center, radiusM }` spheres the flight path avoids. One the companion lands on is a perch instead. |
| `obstacles` | 10a (C6) | no | The solids the companion never shares space with, in metres. A box is `{ id, kind: "box", center, size: [w, h, d], yawDeg? }`. An upright cylinder is `{ id, kind: "cylinder", base, radiusM, heightM }`, where `base` is the centre of its bottom. A perch may sit on a top. A box may carry `screen` (approved additive field, § The face-cam box) and `adjustable` (approved additive field, § The adjustable face-cam). See § Obstacles. |
| `spots` | (world) | no | `{ id, kind, pos, facing? }`: the companion's named places for its director (additive field). `kind`: `peek` (where it peeks in from when it returns on stage), `lookout` (where it looks out from), `nap` (where it sleeps), `play` (where it plays). Each stands on the ground or a perch top. |
| `camera` | 11 | yes | `{ "fovDeg": (10, 90), "pitchDeg": [-30, 30], "parallax"?: { "maxOffsetM": [0, 0.5], "follows": mouse or companion } }`. No distance. |
| `lighting` | 12 | yes | `{ "kind": "baked-flat", "tintKeys"?: [{ "hour": 0–24, "color": "#rrggbb" }, …], "glow"?: { "lamp", "night" } }`: at least two keys, hours rising; the engine blends them by local time into the tint uniform. `glow` (additive field): how many triangles of `world.glb` carry each glow mark (§ The glow mark); absent means nothing glows. |
| `contactShadow` | 13 | yes | `{ "opacity", "softness" }`, each `[0, 1]`. The engine sizes the disc from the companion; every stage has one. |
| `sky` | 14 | yes | `"transparent"`: every V1 companion stage composites over the game or desktop. |
| `backdrop` | (retired) | no | Not a field. It belonged to the retired test stage (2026-12-10); the schema refuses it on every stage as an unknown field, so no plate ever rides in a world. |
| `name`, `tier`, `atmosphere`, `notes` | (v1) | no | Kept from v1: the picker's label (falls back to the folder id), `lite`/`ultra`, the default atmosphere that lights the companion, free notes. |

## The glow mark

A world marks what glows, so the engine can keep it lit while the tint darkens the rest.

- **The mark** is `_GLOW` in `world.glb`. It is a glTF application attribute (the underscore prefix is the spec's rule for custom attributes): one float per vertex, `SCALAR` `FLOAT`, and only on a mesh that has marked faces. A mark is per face, so a triangle's three corners carry the same value.
  - `1.0` is **lamp**: lit at every hour. These are the desk lamp's bulb and shade.
  - `0.5` is **night**: it comes up as the tint darkens. These are the window stars and the summer fireflies.
  - `0`, or no attribute at all, is an ordinary face.
- **The declaration** is `lighting.glow: { "lamp": n, "night": n }` in `scene.json`: the count of triangles carrying each mark. The engine can skip glow handling for a world without it.
- **The check:** `tools/world/manifest/glowMark.mjs` reads the glb. The CLI and `glowMark.test.mjs` require the counts to match, and fail on a marked glb with no declaration, a triangle that mixes marks, or any other value.
- **Not marked:** a window's sky is unshaded in the bake, but it is sky, so it follows the tint like any sky.
- **Why this mark:** Blender's glTF exporter writes `COLOR_0` as `VEC3` and drops vertex alpha, so an alpha mark would change every world's file. `_GLOW` is written by the same exporter (`export_attributes`), costs 4 bytes per vertex only on the meshes that glow, and three.js's `GLTFLoader` loads it as the geometry attribute `_glow`. A material patch can read it in one line. Worlds without glow rebuild byte-identical.
- **Authoring:** `MeshBuilder.face(..., mark=GLOW_LAMP | GLOW_NIGHT)` and `absorb(..., lamp_materials=('bulb', 'shade'))` in `blender/meadow_common.py`., and `with_glow()` there writes the manifest's declaration from the marks.

## Obstacles (C6)

C6 is frozen by the engine ([WORLD_REQUIREMENTS.md](../engine/contracts/WORLD_REQUIREMENTS.md) row 10a). Every move honours it: walks, pivots, flight legs, hover and landing points. A world declares every solid the companion could walk, sit, hover or land inside.

- **What is declared** (2026-10-26): rocks under their perch tops, trunks, branches, a leaf tip past a ledge, canopies, and room props (a lamp, a cushion, a mug, books, a plant). The shipped library declares one: the face-cam box. Each obstacle's top sits at or under the perch it carries, because standing on a top is not inside it.
- **What is not declared:**
  - Pebbles under 5 cm (a paw steps over them).
  - Grass clumps (passable).
  - Clouds (their `airObjects` sphere is enough).
  - A wall or shelf behind the depth band's `far` edge (the band already keeps the companion off it).
  - A canopy's limbs inside its `airObjects` sphere.
- **How it is measured:** from the world's own `world.glb` (`tools/world/manifest/glb.mjs` `meshPositions`), taking each part's vertices by the ring heights its builder lofts. The shapes:
  - An oval rock is a stadium (a box between two end cylinders) or a set of x-strips (a box per strip, as deep as the rock is there). A strip that cuts a lower perch top is halved until it clears. A mesa (a rounded-rectangle tier, `meadow_common.rrect_ring`) is one box.
  - A trunk is one cylinder per pair of its rings (it leans and tapers).
  - A branch tube is two boxes split at a ring, each with its top on the ledge's `y`. A diagonal limb is two boxes split at its middle ring.
  - Leaves and props are a box or the smallest enclosing cylinder.
  - Every box spans whole even millimetres, so its centre and top are exact.
- **The check** is `tools/world/manifest/obstacles.test.mjs`. Every vertex a shipped `world.glb` draws above a paw's step (5 cm) lies inside an obstacle or an air object; the stone strip's cobbles stay under it. The geometry is `manifest/obstacles.mjs`, with the engine's meaning (`contracts/obstacle.ts`).
- **Places are sized by the companion's measured bodies** (2026-10-27): a perch top holds the perch clip's footprint, an edge-sit's drop edge runs longer than its contact, a top it stands on is longer than its body, and a place it flies to keeps every solid and air object a flight radius off the take-off column, the leg across and the landing column. The engine is the judge: run its navigator on the world (`manifest/placesProbe.mjs`), never a guess.
- **A rebuild keeps them:** `build_obs_stages.py` copies the face-cam box into the stone world from `obs_stage_facecam/scene.json`. If geometry changes, re-measure, and the cover test fails until you do.

## The face-cam box

`library/worlds/obs_stage_facecam` (2026-10-28) is an empty OBS stage plus the streamer's face-cam: the streamer plays over this scene, so every test runs on it.

- **The box** is one C6 `box`, `facecam`, in the bottom-right corner. It fills the depth band and runs from 4.6 cm under the ground to its top, so the companion never walks, flies or lands inside it, under it, or behind or in front of it.
- **Its top** is the perch `facecam_top`, flush on the box (`y` 0.51 m). It allows `perch`, `sit`, `lie`, `sleep`, `stand`, `edge-sit`, `takeoff` and `land`. Its left side and front drop; its right side (the screen edge) and back (the band's end) are walls. `facecam_perch` is the nap spot, `facecam_lookout` the lookout, and the spawn is the nap spot with `posture: sleep`.
- **Nothing draws it.** The world has no `world.glb`, so a live OBS source shows the real face-cam under the companion.
- **`screen`** is the box's rectangle on screen: `{ canvasPx: [1920, 1080], companionPx: 240, rectPx: { x: [1408, 1888], y: [778, 1048] }, debugOutline: true }`. That is 480 x 270 px, 16:9 and a quarter of the width. A film or review harness may outline `rectPx` when `debugOutline` is true. A live source never does.
- **How the rectangle is measured:** the box's stage plane (`z = 0`, where the companion's feet meet the top) is projected through the engine's frame at `companionPx` on `canvasPx` (486.97 px/m for D3 at 240 px). `placesProbe.mjs --rects` prints it, and the whole projected box (x 1380..1955, y 763..1085 px), and checks it against `rectPx`.
- **It holds at that size only.** The world is in metres and the camera fits the companion, so at another companion size or canvas the box no longer lines up with the cam. The follow-up is § The adjustable face-cam: the streamer sets their own rectangle and the stage derives the box from it.

## The adjustable face-cam

F1 (2026-11-02): a predefined rectangle the user adjusts to frame their actual face cam, so the dragon treats it as a boundary and as a perch. The world slice is data only; the engine and the studio build on it.

- **The setting** (the app's, served by the daemon on the same path as `overlayWorld`): `streamerSetup.facecamRect`, `{ x, y, w, h }` in canvas pixels at the streamer's OBS canvas, origin top-left, +y down (stage pixels, as in [STAGE.md](../engine/contracts/STAGE.md)), or `null`. The daemon keeps it inside the canvas with `w` and `h` at least 40 px.
- **The box** declares `"adjustable": "facecamRect"`. Its `screen.rectPx` on `screen.canvasPx` is the default, so `null` means `x = rectPx.x[0] · k`, `w = (rectPx.x[1] − rectPx.x[0]) · k` (and the same in y), with `k` = the streamer's canvas over `canvasPx`. Today's default is `{ 1408, 778, 480, 270 }` on 1920x1080, which is `{ 1877.33, 1037.33, 640, 360 }` on a 2560x1440 canvas (unrounded; rounding is the daemon's call). The authored `center` and `size` are that default's solid.
- **The engine** rebuilds the box from the rectangle live: its x and y spans are the rectangle projected onto the stage plane (`z = 0`), and its depth stays the whole band. That is why an adjustable box must stand square (`yawDeg` 0) and fill the band.
- **The top** is the perch with `"follows": "facecam"`: the box's whole top face, so `y` is the box's top and `x`, `z` its spans. It moves with the box. Its authored `edges` are the default box's; which sides of a moved top are walls is the engine slice's to choose (the default has its right side a wall at 32 px from the canvas edge, less than D3's body).
- **What stands on the top rides it:** the spawn and any spot on a following perch keep their place as a fraction of the top (the nap spot at the middle, the lookout at 0.385 across and 0.75 toward the viewer).
- **The dragon is never left inside:** if a change moves the box over him, the stage's push-out rule puts him on the ground or back on the top (the engine's).
- **Pinned** by `facecam.test.mjs` (the F1 tests): the default to the digit, the scaled default on 2560x1440, the top covering the box, and every law below.
- **The stone world carries it too** (C, 2026-11-30; a hand test in `obs_stage_stone`: "Can you sit on top of the face cam?"). `obs_stage_stone` has the same box, the same following top and the same two spots, to the digit. Its spawn and look stay its own: it wakes in the middle of the strip, and the box stands on the strip with nothing drawn. `build_obs_stages.py` (`WITH_FACECAM`) copies the pieces from `obs_stage_facecam/scene.json`, so that file is the one source. `facecam.test.mjs` fails any world whose face-cam pieces differ from it.
- **No glb marker for a riding spot:** a spot on a following top moves with the streamer's rectangle, so `world.glb` carries no `spot_<kind>` marker for it (`validate.test.mjs`). Every other spot still needs its marker.

## The laws (what `validate.mjs` adds to the schema)

- **In the frame:** every perch box, prop origin, air-object centre, spot and the spawn lies within `extent.x`, between the
  ground and `yMax`, and inside the depth band; every lane lies inside the band.
- **Spawn and spots** stand on the ground (`y = 0`) or on a perch's top (its `y`, inside its `x` and `z`).
- **Perches:** `x` and `z` run min < max; a `perch` is never walked (that is a `ledge`); `edge-sit` needs a `drop` edge.
- **Props:** each affordance kind once; carry and push need `physics`; `ref` names a library folder (when the caller
  passes `knownProps`, as the CLI and the test do).
- **Ids** are unique across perches, props, air objects, spots and obstacles.
- **Obstacles:** the centre (a cylinder's base) lies inside `extent.x` and the band, and the top lies above the ground. The spawn, a spot or a prop origin never lies inside one. No obstacle swallows a perch top: a top may sit on an obstacle, never under its top.
- **Per stage:** `desktop` carries no props, perches or air objects and has `ground.style` `none` (the presenter makes
  the taskbar the ground and window tops the ledges). No stage carries a `backdrop`.
- **Spawn posture:** the surface under the spawn allows it (the ground: `stand`, `sit`, `lie`, `sleep`).
- **A box's `screen`:** `rectPx` runs min < max and lies on `canvasPx`. Only a box carries one.
- **An adjustable box** (only a box): on an `obs` stage, with a `screen`, `yawDeg` 0, filling the depth band; one box per setting.
- **A following perch:** `follows` names an adjustable obstacle, and the perch is that box's whole top face; one perch per box.
- **Light:** tint-key hours rise.

## Examples

An OBS stage: a thin stone strip, a rock with its solid under the top, a low branch, a cloud and the ball; the rest
transparent over the streamer's game. (The shipped OBS worlds are plainer: a strip or nothing, and the face-cam box.)

```json example
{
  "manifestVersion": 2,
  "name": "OBS Stone Meadow",
  "tier": "lite",
  "stage": "obs",
  "extent": { "x": [-2, 2], "yMax": 2.2 },
  "ground": { "style": "stone", "screenFraction": 0.05 },
  "depthBand": { "near": 0.4, "far": -0.6, "lanes": { "front": 0.25, "back": -0.4 } },
  "spawn": { "pos": [0, 0, 0], "facing": 0 },
  "perches": [
    { "id": "rock", "kind": "perch", "y": 0.3, "x": [1.1, 1.45], "z": [-0.2, 0.1],
      "edges": { "xMin": "drop", "xMax": "drop", "zNear": "drop", "zFar": "drop" },
      "allows": ["stand", "sit", "lie", "perch", "edge-sit", "takeoff", "land"] },
    { "id": "branch", "kind": "ledge", "y": 0.9, "x": [-1.8, -1.1], "z": [-0.3, -0.25],
      "edges": { "xMin": "wall", "xMax": "drop", "zNear": "drop", "zFar": "drop" },
      "allows": ["perch", "edge-sit", "takeoff", "land"] }
  ],
  "props": [
    { "id": "ball", "ref": "ball", "pos": [0.6, 0.12, 0.1], "facing": 0,
      "affordances": [ { "kind": "carry", "contact": [0, 0, 0] }, { "kind": "push", "contact": [0, 0, 0.12] } ],
      "physics": { "massKg": 0.1, "radiusM": 0.12, "bounce": 0.6, "friction": 0.4 } }
  ],
  "airObjects": [ { "id": "cloud", "center": [-0.8, 1.7, -0.4], "radiusM": 0.25 } ],
  "obstacles": [ { "id": "rock_body", "kind": "box", "center": [1.275, 0.15, -0.05], "size": [0.4, 0.3, 0.34] } ],
  "camera": { "fovDeg": 28, "pitchDeg": 0, "parallax": { "maxOffsetM": 0.05, "follows": "mouse" } },
  "lighting": { "kind": "baked-flat", "tintKeys": [ { "hour": 6, "color": "#ffd9b0" }, { "hour": 12, "color": "#ffffff" }, { "hour": 20, "color": "#9fb0ff" } ] },
  "contactShadow": { "opacity": 0.35, "softness": 0.5 },
  "sky": "transparent"
}
```

A desktop stage: no props, no ground style; the taskbar is the ground and window tops become ledges at run time.

```json example
{
  "manifestVersion": 2,
  "name": "Desktop",
  "stage": "desktop",
  "extent": { "x": [-2, 2], "yMax": 2.2 },
  "ground": { "style": "none", "screenFraction": 0 },
  "depthBand": { "near": 0.1, "far": -0.1 },
  "spawn": { "pos": [0, 0, 0], "facing": 0 },
  "camera": { "fovDeg": 28, "pitchDeg": 0 },
  "lighting": { "kind": "baked-flat", "tintKeys": [ { "hour": 7, "color": "#fff1e0" }, { "hour": 13, "color": "#ffffff" }, { "hour": 22, "color": "#c8d0ff" } ] },
  "contactShadow": { "opacity": 0.25, "softness": 0.6 },
  "sky": "transparent"
}
```

Refused: no ground line.

```json invalid
{ "manifestVersion": 2, "name": "No Ground", "stage": "obs", "extent": { "x": [-2, 2], "yMax": 2 },
  "depthBand": { "near": 0.4, "far": -0.6 }, "spawn": { "pos": [0, 0, 0], "facing": 0 },
  "camera": { "fovDeg": 28, "pitchDeg": 0 }, "lighting": { "kind": "baked-flat" },
  "contactShadow": { "opacity": 0.3, "softness": 0.5 }, "sky": "transparent" }
```

Refused: an affordance the engine does not know.

```json invalid
{ "manifestVersion": 2, "name": "Juggler", "stage": "obs", "extent": { "x": [-2, 2], "yMax": 2 },
  "ground": { "style": "grass", "screenFraction": 0.1 }, "depthBand": { "near": 0.4, "far": -0.6 },
  "spawn": { "pos": [0, 0, 0], "facing": 0 },
  "props": [ { "id": "ball", "ref": "ball", "pos": [0.6, 0.12, 0], "affordances": [ { "kind": "juggle", "contact": [0, 0, 0] } ] } ],
  "camera": { "fovDeg": 28, "pitchDeg": 0 }, "lighting": { "kind": "baked-flat" },
  "contactShadow": { "opacity": 0.3, "softness": 0.5 }, "sky": "transparent" }
```

Refused: a perch outside the authored frame.

```json invalid
{ "manifestVersion": 2, "name": "Far Rock", "stage": "obs", "extent": { "x": [-2, 2], "yMax": 2 },
  "ground": { "style": "grass", "screenFraction": 0.1 }, "depthBand": { "near": 0.4, "far": -0.6 },
  "spawn": { "pos": [0, 0, 0], "facing": 0 },
  "perches": [ { "id": "far_rock", "kind": "perch", "y": 0.3, "x": [2.5, 2.8], "z": [-0.1, 0.1],
    "edges": { "xMin": "drop", "xMax": "drop", "zNear": "drop", "zFar": "drop" }, "allows": ["perch"] } ],
  "camera": { "fovDeg": 28, "pitchDeg": 0 }, "lighting": { "kind": "baked-flat" },
  "contactShadow": { "opacity": 0.3, "softness": 0.5 }, "sky": "transparent" }
```

## What the engine may assume once a v2 manifest passes

- The ground is a full-width line at `y = 0`; it spans the visible stage, whatever its size. Its look is
  `ground.style` (the streamer picks by choosing the OBS stage world) and its on-screen height is `ground.screenFraction`.
- Every perch, prop, air object, spot and the spawn sit inside `extent` and the depth band; every lane is inside the band; spots stand on the ground or a perch top.
- Every perch is a SURFACE.md surface of kind `ledge` or `perch`, above the ground, with legal edges and affordances.
- Every affordance kind is one of sit, perch, carry, push; every carried or pushed prop has sphere physics; every
  `ref` names a prop folder that holds a `prop.json`.
- Ids are unique, so a perch, prop, air object or spot can be addressed by id alone.
- The sky is transparent and the lighting is baked flat: no scene lights; one tint uniform, white when there are no keys.
- The camera's distance is the engine's; the world never fixes the companion's on-screen size.
- A desktop stage carries nothing authored besides its look; no world carries a backdrop.
- A `scene.json` without `manifestVersion` is an avatar world (v1) and is read the v1 way.

## Authoring in Blender

Model in metres with the world origin on the ground at the stage centre, ground top at `y = 0`. Place an Empty per
perch top (`perch_<id>`), air object (`air_<id>`) and prop origin (`prop_<id>`) and copy the transforms into the
manifest. One draw call per prop, baked flat light, the lite budget in [`library/worlds/README.txt`](../../library/worlds/README.txt).
Then run the CLI: a world ships only when it validates.
