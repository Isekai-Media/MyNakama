# Engine contracts: what the engine requires from the world and the animations

The engine is the spec authority (2026-10-15). These documents say what the world and animation lanes must
deliver so their pieces fit the engine. Each one is a document here **and** a typed module under
`packages/ui/src/avatar/contracts/` (types plus validators), with a test that pins the two together.

| Contract | Document | Module | Who builds against it |
|---|---|---|---|
| Units and axes | this page, § Space | `contracts/space.ts` | everyone |
| Stage | [STAGE.md](STAGE.md) | `contracts/stage.ts` | engine (presenters), app (stage size setting, desktop window, OBS URL) |
| Surface | [SURFACE.md](SURFACE.md) | `contracts/surface.ts` | engine (desktop ledges), world (perches) |
| Look-at | [LOOK_AT.md](LOOK_AT.md) | `contracts/lookAt.ts` | animation (rig roles, limits, `owns`) |
| Jaw | [JAW.md](JAW.md) | `face/jaw.ts`, `voiceEnvelope.ts` | animation and families (the jaw bone, the optional `behaviour.jaw` numbers) |
| Variation | [VARIATION.md](VARIATION.md) | `contracts/variation.ts` | animation (the per-clip tolerances file) |
| World requirements | [WORLD_REQUIREMENTS.md](WORLD_REQUIREMENTS.md) | `contracts/world.ts` | world (the scene manifest) |

## How the pin works

Every contract document carries one ```` ```json pin ```` block: the contract's name, version and closed
vocabularies (presenter kinds, surface kinds, affordances, bone roles, knobs). The module exports the same object,
and its test reads this folder and fails if the two differ. Each ```` ```json example ```` block must pass the
module's validator with no errors, and each ```` ```json invalid ```` block must fail it. So a document cannot drift
from the code, and an example here is always a legal one.

## Freezing and change

A contract is frozen once it is published. After that, a change is proposed to the engine (an issue or a pull
request against this folder), never edited from another part of the code. A version bump in a pin block means the engine reads both
the old and the new shape, or says in the change which one it drops.

## Space (units and axes, the same in every contract and the world's manifest)

- **Units: metres.** A companion's own model units convert through its creature card's `size.scaleMPerUnit`
  (D3: 0.7117 m per unit); the engine does the conversion, nobody else.
- **Axes:** right-handed, **+Y up**, **+Z toward the camera** (out of the screen, toward the viewer), **+X to the
  viewer's right**.
- **Origin:** on the ground line, at the stage's horizontal centre, on the **stage plane** (`z = 0`, the depth at
  which the companion's on-screen size is defined).
- **Yaw (`facing`, `turnDegrees`):** degrees about +Y; **0 = facing +Z** (toward the viewer); **positive is
  counter-clockwise seen from above** (three.js `rotation.y`), so +90 faces +X, the companion's own left when it
  faces the viewer. This matches `renderer.ts` (`rotation.y = degToRad(facing)`) and the creature card's
  `turnDegrees` (+ = left).
- **Screen pixels:** origin at the stage's top-left, +y down, in the stage's own pixels (the user-set stage size),
  never device pixels.

```json pin
{
  "contract": "space",
  "version": 1,
  "units": "metres",
  "up": "+Y",
  "towardCamera": "+Z",
  "right": "+X",
  "origin": "ground line, stage centre, stage plane z=0",
  "yaw": "degrees about +Y, 0 faces +Z, positive counter-clockwise from above",
  "screen": "stage pixels, origin top-left, +y down"
}
```
