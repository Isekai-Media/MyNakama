# World requirements: what the engine needs from a scene manifest

**Owner:** the engine (the requirements, 2026-10-16). **The manifest format itself is the world's**
(`docs/world/SCENE_MANIFEST.md`, extending today's `scene.json`). This page is the list their format must satisfy;
the field names below match the world's final format (its doc is the source of truth for names; `manifestVersion` is theirs, adopted 2026-10-15).
A rename is fine as long as every requirement here maps to one field; a gap is an issue for the engine.

Module: `packages/ui/src/avatar/contracts/world.ts` (`validateWorldForEngine`), the check the engine runs on a
manifest before it uses it. Space, units and axes: [README § Space](README.md#space-units-and-axes-the-same-in-every-contract-and-the-worlds-manifest).

## What the engine needs, field by field

| # | Need | Field (proposed) | Rule |
|---|---|---|---|
| 1 | A version | `manifestVersion` | `2` for a companion stage. A world with no `manifestVersion` (or `1`) is an old avatar world: the engine draws nothing for it, since that path left Nakama (2026-12-10). |
| – | Optional fields | `name`, `tier`, `atmosphere`, `notes`, `backdrop` | Tolerated and ignored by the engine (the picker and the world tools read them; `backdrop` belonged to the retired test world and is now refused by the world's schema). The engine's check never refuses an unknown field. |
| 2 | Which stage it is for | `stage` | `obs` or `desktop` (the presenter kinds of [STAGE.md](STAGE.md)). The test world left with its page in V1 (2026-12-10). |
| 3 | The authored frame | `extent` | `{ "x": [min, max], "yMax": m }`: the world's width on the stage plane and its height above the ground line, as authored. The visible area at run time depends on the user's stage size; anything outside it is off stage, never an error. |
| 4 | The ground line | `ground` | **Required.** The ground is `y = 0` by definition. `style`: `grass`, `stone`, `cloud`, `snow`, `wood`, `autumn` (approved additive, 2026-10-16) or `none`. `screenFraction`: where the ground line sits on screen, as a fraction of the stage height from the bottom (`0.1` = the test world's grass strip; `0` = the bottom edge). On `desktop` the taskbar sets it and the field is ignored. |
| 5 | The depth band | `depthBand` | `{ "near": z, "far": z }` with `near > far` (+Z is toward the camera), and both inside ±2 m of the stage plane. Optional `lanes`: named depths inside the band (`front`, `back`) the navigator may use as preferred tracks. |
| 6 | Where the companion starts | `spawn` | `{ "pos": [x, y, z], "facing": deg, "posture"? }`. Inside the extent and the depth band, on the ground (`y = 0`) or on a declared perch's top. `posture` (optional, round 8): the posture it starts in, placed with no edge played (`sleep`: asleep); on a perch, one the perch `allows`. |
| 7 | Places to stand above the ground | `perches` | A list of surfaces in [SURFACE.md](SURFACE.md)'s shape, kind `ledge` or `perch` (the ground is item 4, never listed here). Each inside the extent and the depth band, with `y > 0`. |
| 8 | Props the companion can use | `props` | `{ id, ref, pos, facing?, affordances, physics? }` (`facing` defaults to 0). `ref` names a prop folder in the library's `props/` (the shipped library has none today). Each affordance is `{ "kind", "contact": [x, y, z] }` with `kind` one of `sit`, `perch`, `carry`, `push`; `contact` is in the prop's local space (metres, before `facing`). `sit` and `perch` contacts become perch surfaces at run time; a prop with `carry` or `push` must carry `physics`. |
| 9 | Prop physics | `props[].physics` | `{ "massKg", "radiusM", "bounce", "friction", "rollingResistance"? }`: mass and radius > 0; bounce and friction in [0, 1]; `rollingResistance` (optional, additive, 2026-10-16) >= 0, a constant deceleration of that times g while it rolls (absent: 0). **The sphere is centred on the prop's origin** (`pos`, as its `prop.json` defines it), so a resting prop sits at `pos.y >= radiusM` (the library ball: r 0.12 m at `pos.y` 0.12). The engine's physics is a sphere against the ground and the perches; nothing more in V1. |
| 10 | Things in the air | `airObjects` | Optional `{ id, center, radiusM }` spheres the flight path avoids. An air object that can be perched on is a `perches` entry instead. |
| 10a | Solid things (C6, phase D) | `obstacles` | Optional. Solid volumes the companion never shares space with, in metres: a box `{ "id", "kind": "box", "center": [x, y, z], "size": [w, h, d], "yawDeg"? }` (`size` is the full width, height and depth before the yaw; `yawDeg` turns it about +Y like `facing`, default 0) or an upright cylinder `{ "id", "kind": "cylinder", "base": [x, y, z], "radiusM", "heightM" }` (`base` is the centre of its bottom). Sizes > 0; the centre (`base` for a cylinder) inside the extent and the depth band; its top above the ground; ids unique with every other list. The spawn may not lie inside one. A perch may sit on an obstacle's top: standing on a top is not inside it. Declare the rock under its perch tops, the trunk and the branch: anything the dragon would otherwise walk, sit, hover or land inside. |
| 11 | The camera rig | `camera` | `{ "fovDeg", "pitchDeg", "parallax"? }`: vertical field of view in (10, 90), pitch in [-30, 30] (positive looks down). **No distance or radius:** the engine derives the camera distance from the companion's size setting (the overlay-is-the-world ruling, [STAGE.md](STAGE.md)). `parallax`: `{ "maxOffsetM", "follows": "mouse" or "companion" }`, `maxOffsetM` in [0, 0.5]. |
| 12 | Light | `lighting` | `{ "kind": "baked-flat", "tintKeys"? }`. Baked flat is the only V1 kind. `tintKeys` are `{ "hour": 0..24, "color": "#rrggbb" }`, at least two, hours rising; the engine interpolates them by the local time of day into one tint uniform. |
| 13 | The contact shadow | `contactShadow` | `{ "opacity", "softness" }`, both in [0, 1]. The engine draws the disc under the companion on whatever surface it stands on (every stage, desktop included); the world sets only its look. |
| 14 | The sky | `sky` | `transparent` for every companion stage in V1 (the overlay composites over the game or desktop). |

## What the engine may assume once a manifest passes

- The ground is a full-width line at `y = 0` (it spans the visible stage, whatever its size).
- Every perch, prop and spawn sits inside the authored frame and the depth band.
- Every affordance kind is one the engine knows; every carried or pushed prop has physics.
- The camera's distance is the engine's to choose; the world never fixes the companion's on-screen size.
- **Obstacles (C6) are honoured by every move:** walk goals and paths, the pivot's body, flight legs, drifts and glides, hover points, landing points, and the navigator's walks and flights. A goal inside a solid, or whose body would be hidden behind one from the camera, is refused or moved, with a log line. A world without `obstacles` behaves as before.

## Examples

An OBS stage (a stone strip, a rock, a low branch, a cloud and the ball):

```json example
{
  "manifestVersion": 2,
  "stage": "obs",
  "extent": { "x": [-2, 2], "yMax": 2.2 },
  "ground": { "style": "stone", "screenFraction": 0.1 },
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
  "obstacles": [
    { "id": "rock_body", "kind": "box", "center": [1.275, 0.15, -0.05], "size": [0.35, 0.3, 0.3], "yawDeg": 0 },
    { "id": "trunk", "kind": "cylinder", "base": [-1.9, 0, -0.3], "radiusM": 0.08, "heightM": 1.0 }
  ],
  "camera": { "fovDeg": 28, "pitchDeg": 0, "parallax": { "maxOffsetM": 0.05, "follows": "mouse" } },
  "lighting": { "kind": "baked-flat", "tintKeys": [ { "hour": 6, "color": "#ffd9b0" }, { "hour": 12, "color": "#ffffff" }, { "hour": 20, "color": "#9fb0ff" } ] },
  "contactShadow": { "opacity": 0.35, "softness": 0.5 },
  "sky": "transparent"
}
```

A desktop stage (no props; the taskbar is the ground and window tops become ledges at run time):

```json example
{
  "manifestVersion": 2,
  "stage": "desktop",
  "extent": { "x": [-2, 2], "yMax": 2.2 },
  "ground": { "style": "none", "screenFraction": 0 },
  "depthBand": { "near": 0.1, "far": -0.1 },
  "spawn": { "pos": [0, 0, 0], "facing": 0 },
  "perches": [],
  "props": [],
  "camera": { "fovDeg": 28, "pitchDeg": 0 },
  "lighting": { "kind": "baked-flat" },
  "contactShadow": { "opacity": 0.25, "softness": 0.6 },
  "sky": "transparent"
}
```

Refused: no ground line.

```json invalid
{ "manifestVersion": 2, "stage": "obs", "extent": { "x": [-2, 2], "yMax": 2 },
  "depthBand": { "near": 0.4, "far": -0.6 }, "spawn": { "pos": [0, 0, 0], "facing": 0 },
  "perches": [], "props": [], "camera": { "fovDeg": 28, "pitchDeg": 0 },
  "lighting": { "kind": "baked-flat" }, "contactShadow": { "opacity": 0.3, "softness": 0.5 }, "sky": "transparent" }
```

Refused: an affordance the engine does not know.

```json invalid
{ "manifestVersion": 2, "stage": "obs", "extent": { "x": [-2, 2], "yMax": 2 },
  "ground": { "style": "grass", "screenFraction": 0.1 }, "depthBand": { "near": 0.4, "far": -0.6 },
  "spawn": { "pos": [0, 0, 0], "facing": 0 }, "perches": [],
  "props": [ { "id": "ball", "ref": "ball", "pos": [0.6, 0.12, 0], "facing": 0, "affordances": [ { "kind": "juggle", "contact": [0, 0, 0] } ] } ],
  "camera": { "fovDeg": 28, "pitchDeg": 0 }, "lighting": { "kind": "baked-flat" },
  "contactShadow": { "opacity": 0.3, "softness": 0.5 }, "sky": "transparent" }
```

Refused: a spawn inside an obstacle.

```json invalid
{ "manifestVersion": 2, "stage": "obs", "extent": { "x": [-2, 2], "yMax": 2 },
  "ground": { "style": "grass", "screenFraction": 0.1 }, "depthBand": { "near": 0.4, "far": -0.6 },
  "spawn": { "pos": [0.5, 0, 0], "facing": 0 }, "perches": [], "props": [],
  "obstacles": [ { "id": "boulder", "kind": "box", "center": [0.5, 0.2, 0], "size": [0.4, 0.4, 0.4] } ],
  "camera": { "fovDeg": 28, "pitchDeg": 0 }, "lighting": { "kind": "baked-flat" },
  "contactShadow": { "opacity": 0.3, "softness": 0.5 }, "sky": "transparent" }
```

Refused: a perch outside the authored frame.

```json invalid
{ "manifestVersion": 2, "stage": "obs", "extent": { "x": [-2, 2], "yMax": 2 },
  "ground": { "style": "grass", "screenFraction": 0.1 }, "depthBand": { "near": 0.4, "far": -0.6 },
  "spawn": { "pos": [0, 0, 0], "facing": 0 },
  "perches": [ { "id": "far_rock", "kind": "perch", "y": 0.3, "x": [2.5, 2.8], "z": [-0.1, 0.1],
    "edges": { "xMin": "drop", "xMax": "drop", "zNear": "drop", "zFar": "drop" }, "allows": ["perch"] } ],
  "props": [], "camera": { "fovDeg": 28, "pitchDeg": 0 }, "lighting": { "kind": "baked-flat" },
  "contactShadow": { "opacity": 0.3, "softness": 0.5 }, "sky": "transparent" }
```

## Pinned vocabulary

```json pin
{
  "contract": "world-requirements",
  "version": 2,
  "manifestVersion": 2,
  "stages": ["desktop", "obs"],
  "groundStyles": ["grass", "stone", "cloud", "snow", "wood", "autumn", "none"],
  "propAffordances": ["sit", "perch", "carry", "push"],
  "physicsAffordances": ["carry", "push"],
  "obstacleKinds": ["box", "cylinder"],
  "parallaxFollows": ["mouse", "companion"],
  "lightingKinds": ["baked-flat"],
  "skies": ["transparent"]
}
```
