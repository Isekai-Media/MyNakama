# Stage: where the companion lives on screen

**Owner:** the engine. Module: `packages/ui/src/avatar/contracts/stage.ts` (`validateStage`, `resolveStageSize`,
`canMoveOffstage`). Space: [README § Space](README.md#space-units-and-axes-the-same-in-every-contract-and-the-worlds-manifest).

## One engine, three presenters

The engine is one; a **presenter** shows it somewhere and says what that somewhere is.

| Presenter | What it shows | Its ground line | Its open edges (default) |
|---|---|---|---|
| `desktop` | a transparent, click-through window over one monitor's work area (the desktop shell's window) | the taskbar's top | none: the companion stays on the user's screen |
| `obs` | the OBS browser source, at the stage size the streamer sets | the bottom edge, or the top of the world's ground strip | left, right, top |

## The stage size contains everything

- The user sets the **stage size**: a preset (`720p` 1280×720, `1080p` 1920×1080, `1440p` 2560×1440, `2160p`
  3840×2160) or a custom `{ widthPx, heightPx }` between 320×180 and 7680×4320. Any aspect, portrait included.
  On `desktop` it is the presenter window's size (default: the monitor's work area).
- A presenter only ever **shrinks** what the stage size gives: `groundLinePx` (stage pixels from the bottom edge up
  to the ground line) and `ceilingPx` (pixels from the top edge down that the companion may not enter). The
  companion's standing height must fit between them.
- **The companion's size is set once** (the overlay is the world): `companionHeightPx` is
  its standing height in stage pixels on the stage plane. It never follows the bounds. A bigger or smaller stage
  changes the space, never the companion. Allowed: 24 px up to half the stage height. The default is set against
  the size D3 had before the walk bounds shrank it; until then 120 px.

## Bounds come from what the presenter shows

- **Scale:** `pxPerMetre = companionHeightPx / standingHeightM`, where `standingHeightM` is the companion's
  standing height (its model's base-loop bounding box, through `size.scaleMPerUnit`).
- **Camera:** perspective, vertical field of view from the world's `camera.fovDeg` (default 28°). Its distance
  is whatever makes `pxPerMetre` true on the stage plane, and it sits so that `y = 0` on the stage plane lands on the
  ground line. The world never sets the distance.
- **Bounds:** the visible frustum at the companion's depth, minus a **margin** of the companion's swept half-extent
  on every side (so no pose is ever clipped), from `y = 0` up to the ceiling, with `z` clamped to the world's depth
  band. Recomputed on every resize.
- The fixed `behaviour.walk.bounds` and `behaviour.flight.bounds` in a creature card become optional extra clamps
  on top of these; the stage presenter states which.

## Out of bounds is a state, with a scripted return

| State | Meaning |
|---|---|
| `onstage` | the companion's swept box is fully inside the bounds |
| `leaving` | it is crossing an **open** edge (on purpose: a script, a thrown prop, a chase) |
| `offstage` | it is fully outside; it knows it is out, and where it left |
| `returning` | its return script is playing |

Moves: `onstage → leaving → offstage → returning → onstage`, plus `leaving → onstage` (it turned back) and
`onstage → offstage` (a resize put it outside: reason `resize`, return at once). Nothing else. A **closed** edge is
never crossed: the engine clamps at it.

**The return script** comes back in through the edge it left by (`edge`, default) after an off-stage dwell drawn
from `[min, max]` seconds (data; default 2 to 6 s, 0 for a `resize`), `via` one of `walk-in` (it left along the
ground through a side), `fly-in` (it left through the top or in the air) or `peek-in` (a head-first look, then in).
It may `carry` a prop back: the OBS gag, the ball leaves the scene and the companion returns with it in its mouth.

## Examples

```json example
{ "presenter": "obs", "size": "1080p", "companionHeightPx": 120, "groundLinePx": 0, "ceilingPx": 0,
  "edges": { "left": "open", "right": "open", "top": "open" } }
```

```json example
{ "presenter": "desktop", "size": { "widthPx": 2560, "heightPx": 1392 }, "companionHeightPx": 96,
  "groundLinePx": 0, "ceilingPx": 40, "edges": { "left": "closed", "right": "closed", "top": "closed" } }
```

```json example
{ "presenter": "obs", "size": "720p", "companionHeightPx": 120, "groundLinePx": 72, "ceilingPx": 0,
  "edges": { "left": "open", "right": "open", "top": "open" } }
```

Refused: the companion does not fit between the ground line and the ceiling.

```json invalid
{ "presenter": "obs", "size": "720p", "companionHeightPx": 300, "groundLinePx": 300, "ceilingPx": 200,
  "edges": { "left": "open", "right": "open", "top": "open" } }
```

Refused: an unknown presenter.

```json invalid
{ "presenter": "phone", "size": "720p", "companionHeightPx": 120, "groundLinePx": 0, "ceilingPx": 0,
  "edges": { "left": "open", "right": "open", "top": "open" } }
```

## Pinned vocabulary

```json pin
{
  "contract": "stage",
  "version": 1,
  "presenters": ["desktop", "obs"],
  "presets": { "720p": [1280, 720], "1080p": [1920, 1080], "1440p": [2560, 1440], "2160p": [3840, 2160] },
  "minSizePx": [320, 180],
  "maxSizePx": [7680, 4320],
  "companionHeightPx": { "min": 24, "maxFractionOfHeight": 0.5, "provisionalDefault": 120 },
  "edges": ["left", "right", "top"],
  "edgePolicies": ["open", "closed"],
  "offstageStates": ["onstage", "leaving", "offstage", "returning"],
  "offstageMoves": [["onstage", "leaving"], ["leaving", "offstage"], ["leaving", "onstage"], ["offstage", "returning"], ["returning", "onstage"], ["onstage", "offstage"]],
  "returnVia": ["walk-in", "fly-in", "peek-in"],
  "defaultFovDeg": 28,
  "defaultOffstageSeconds": [2, 6]
}
```
