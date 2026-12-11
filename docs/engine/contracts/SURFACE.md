# Surface: what the companion can stand on

**Owner:** the engine. Module: `packages/ui/src/avatar/contracts/surface.ts` (`validateSurface`,
`validateSurfaceSet`, `EDGE_NORMALS`). Space: [README § Space](README.md#space-units-and-axes-the-same-in-every-contract-and-the-worlds-manifest).

## What a surface is

A surface is a **flat, horizontal top face**: a box top at height `y`, spanning `x: [min, max]` and `z: [min, max]`
in stage metres. V1 has no slopes. Three kinds:

| Kind | What it is | Examples |
|---|---|---|
| `ground` | The ground line, `y = 0`. Exactly one per stage, spanning the visible stage. The home surface. | grass strip, OBS bottom edge, the taskbar top |
| `ledge` | A raised edge, wide enough to walk along, with a drop on at least one side. | a window's top edge, a shelf, a long branch |
| `perch` | A small raised spot: stand, sit or perch, but too short to walk. | a rock top, a branch tip, a cup's rim |

**Edges.** Each of the four sides of the top face has an edge kind and a fixed outward normal (horizontal, unit):

| Side | Normal |
|---|---|
| `xMin` | `[-1, 0, 0]` |
| `xMax` | `[1, 0, 0]` |
| `zFar` | `[0, 0, -1]` |
| `zNear` | `[0, 0, 1]` |

Edge kinds: `drop` (open air below: the companion may hop down, fly off or edge-sit there), `wall` (blocked: it turns
back), `exit` (leads off stage: only on the ground at the stage's left and right ends).

**Affordances** (`allows`) say what the companion may do on it: `stand`, `walk`, `sit`, `lie`, `sleep`, `perch`,
`edge-sit`, `takeoff`, `land`. Rules:
- `ground` allows anything except `perch` and `edge-sit` (it has no drop).
- `perch` never allows `walk`.
- `edge-sit` needs at least one `drop` edge.
- At run time the engine further drops what the companion does not fit: `walk` needs a length of at least two body
  lengths, every other affordance needs the companion's footprint (from its creature card). A declared affordance
  is a permission, never a promise.

**Volatile surfaces.** A surface whose `source` is a desktop window or the taskbar can move or vanish. A companion on
a surface that vanishes falls to the nearest surface below with a drop landing, or flies if it is airborne-capable.

## Who fills the surface list

- **A world** fills it from its manifest ([WORLD_REQUIREMENTS.md](WORLD_REQUIREMENTS.md)): the ground from `ground`,
  ledges and perches from `perches`, and one perch per `sit` or `perch` contact on a prop. `source: "manifest"`.
- **The OBS presenter** with no world: the ground only (the bottom edge, or the strip's top). `source: "stage"`.
- **The desktop presenter** (planned): the ground is the taskbar's top (`source: "taskbar"`);
  each visible top-level window's top edge is a `ledge` (`source: "window"`), with these rules:
  - only the **visible** run of a top edge counts: a window above it splits it into separate ledges;
  - a top edge within one companion height of the stage's top is not a ledge (no headroom);
  - a maximised or fullscreen window contributes none (fullscreen puts the stage to sleep: the governor's job);
  - its `z` is the stage plane (`[0, 0]`): a desktop is flat;
  - side ends become `drop` edges, or `wall` where the run meets the stage's side.
  The window list (rect in stage pixels, z-order, maximised, fullscreen) comes from the desktop shell.

## Examples

```json example
{ "id": "ground", "kind": "ground", "source": "stage", "y": 0, "x": [-2, 2], "z": [-0.3, 0.3],
  "edges": { "xMin": "exit", "xMax": "exit", "zNear": "wall", "zFar": "wall" },
  "allows": ["stand", "walk", "sit", "lie", "sleep", "takeoff", "land"] }
```

```json example
{ "id": "window:4711", "kind": "ledge", "source": "window", "y": 1.12, "x": [-0.9, 0.6], "z": [0, 0],
  "edges": { "xMin": "drop", "xMax": "drop", "zNear": "drop", "zFar": "wall" },
  "allows": ["stand", "walk", "sit", "lie", "perch", "edge-sit", "takeoff", "land"] }
```

Refused: a perch cannot be walked.

```json invalid
{ "id": "rock", "kind": "perch", "source": "manifest", "y": 0.3, "x": [1.1, 1.4], "z": [-0.1, 0.1],
  "edges": { "xMin": "drop", "xMax": "drop", "zNear": "drop", "zFar": "drop" }, "allows": ["walk"] }
```

Refused: edge-sit with no drop.

```json invalid
{ "id": "shelf", "kind": "ledge", "source": "manifest", "y": 0.8, "x": [-1, 1], "z": [-0.2, 0],
  "edges": { "xMin": "wall", "xMax": "wall", "zNear": "wall", "zFar": "wall" }, "allows": ["edge-sit"] }
```

## Clip contact (additive, 2026-10-16)

Added for the perches and edge-sits of the animation set. A creature card's clip entry
may carry `contact`, **exactly as the authoring pipeline's `clipContact` schema defines it**; Promote carries it. The
space is the companion's model space (+Y up, +Z its forward, +X its own left, which are this page's axes at facing 0), in model
units; the contact plane is y = 0. Module: `packages/ui/src/avatar/contracts/clipContact.ts`.

- `edge` (affordance `edge-sit`): the edge line is `p . normal = offset`; the top is `p . normal < offset` and the drop
  lies beyond. `normal` is a unit horizontal vector pointing into the drop. `along` is the span the clip takes along the
  edge, measured on `normal x up`.
- `footprint` (affordance `perch`): `x` and `z` are the ranges the support needs; the engine fits them inside the perch's top.
- `hangs`: the clip's region names allowed below the plane, over the drop only (a tail over the edge). `basis`: how it
  was measured.

**How the engine places it:** for an edge it yaws the companion so the declared `normal` meets the surface edge's
outward normal (the table above), and puts the edge line on the edge. For a footprint it centres the ranges on the
perch's top. Run too short for `along`, or top too small for the footprint: the clip is not offered there.

```json contact-example
{ "kind": "edge", "affordance": "edge-sit", "normal": [0, 0, 1], "offset": 0.12, "along": [-0.2, 0.2], "hangs": ["tail"], "basis": "measured on the edge-sit loop's seam pose" }
```

```json contact-example
{ "kind": "footprint", "affordance": "perch", "x": [-0.12, 0.12], "z": [-0.22, 0.18], "hangs": [], "basis": "the perch loop's paws" }
```

Refused: an edge whose normal is not horizontal.

```json contact-invalid
{ "kind": "edge", "affordance": "edge-sit", "normal": [0, 1, 0], "offset": 0.12, "along": [-0.2, 0.2], "hangs": ["tail"], "basis": "x" }
```

## Pinned vocabulary

```json pin
{
  "contract": "surface",
  "version": 1,
  "kinds": ["ground", "ledge", "perch"],
  "sources": ["stage", "manifest", "taskbar", "window"],
  "sides": ["xMin", "xMax", "zFar", "zNear"],
  "edgeKinds": ["drop", "wall", "exit"],
  "affordances": ["stand", "walk", "sit", "lie", "sleep", "perch", "edge-sit", "takeoff", "land"],
  "normals": { "xMin": [-1, 0, 0], "xMax": [1, 0, 0], "zFar": [0, 0, -1], "zNear": [0, 0, 1] },
  "walkMinBodyLengths": 2,
  "clipContact": {
    "kinds": { "edge": ["edge-sit"], "footprint": ["perch"] },
    "edgeFields": ["normal", "offset", "along"],
    "footprintFields": ["x", "z"],
    "common": ["kind", "affordance", "hangs", "basis"],
    "space": "companion model space: +Y up, +Z its forward, +X its own left; model units; the contact plane is y = 0"
  }
}
```
