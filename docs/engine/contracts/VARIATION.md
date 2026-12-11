# Variation: how much the engine may change a clip

**Owner:** the engine (the knobs and the rules, 2026-10-16). Module: `packages/ui/src/avatar/contracts/variation.ts`
(`validateTolerances`, `resolveTolerance`). **Who builds against it:** animation, which publishes one
tolerances file per companion (`tolerances.json` in the companion's folder; the pin below names the first package's path), written by the clip author (never by Promote,
never by the engine).

"Never a patterned loop" (2026-10-15): the engine combines clips creatively and varies each one a little, but
only inside the ranges the clip author says the clip survives.

## The knobs

| Knob | What the engine changes | Range rule |
|---|---|---|
| `speed` | playback rate (`timeScale`) | `[min, max]` containing 1, inside [0.5, 2] |
| `amplitude` | weight of the clip against its rest pose (for an `additive` clip: the layer's weight) | `[min, max]` containing 1, inside [0, 1.5] |
| `mirror` | plays it left-right mirrored (`_L`/`_R` bones swapped, centre bones' yaw and roll negated) | `true` or `false` |
| `phase` | a loop starts at a random point in its cycle | `true` or `false`, loops and locomotion only |

## The tolerances file

```json example
{
  "version": 1,
  "companion": "d3",
  "clips": {
    "stand_idle": { "kind": "loop", "speed": [0.9, 1.1], "amplitude": [0.85, 1.1], "mirror": true, "phase": true },
    "walk_forward": { "kind": "locomotion", "speed": [0.85, 1.15], "phase": true },
    "tail_flick": { "kind": "oneshot", "speed": [0.8, 1.25], "amplitude": [0.7, 1.2], "mirror": true },
    "sit_down": { "kind": "edge", "speed": [0.9, 1.1] },
    "turn_in_place_left_90": { "kind": "turn", "vary": false }
  }
}
```

Each row names the clip's `kind`: `loop`, `oneshot`, `edge` (a `<from>_to_<to>` transition), `turn`, `locomotion`
or `additive`. Rules the validator enforces:

- `vary: false` refuses all variation; the row then carries no knobs.
- A knob left out is not varied (speed 1, amplitude 1, no mirror, phase 0).
- `edge`, `turn` and `locomotion` refuse `amplitude` (an edge must land on the next loop's seam pose; a turn's yaw is
  data; a scaled stride slips the feet).
- `turn` refuses `mirror` (its mirror is its own clip, with `turnDegrees` of the other sign). Mark any other clip
  `mirror: true` only if it, and for an edge both seams, read right mirrored.
- `phase` only on `loop` and `locomotion`.
- **A clip with no row is never varied.** The default is refusal.

## How the engine draws

- A one-shot draws its values once per play; a loop draws at each seam. A change between draws eases over 0.5 s,
  never a jump mid-cycle.
- A `locomotion` clip's speed scales the engine's travel speed by the same factor, so the feet stay planted.
- The engine never leaves a published range.
- Ownership and variation are independent: a clip that `owns` the head ([LOOK_AT.md](LOOK_AT.md)) may still vary
  its speed if its row allows it.

Refused: amplitude on an edge, and a speed range that leaves out 1.

```json invalid
{ "version": 1, "companion": "d3", "clips": { "sit_down": { "kind": "edge", "speed": [1.1, 1.3], "amplitude": [0.8, 1] } } }
```

Refused: a turn that mirrors.

```json invalid
{ "version": 1, "companion": "d3", "clips": { "turn_in_place_left_90": { "kind": "turn", "mirror": true } } }
```

## Pinned vocabulary

```json pin
{
  "contract": "variation",
  "version": 1,
  "file": "library/props/<id>/tolerances.json",
  "knobs": ["speed", "amplitude", "mirror", "phase"],
  "kinds": ["loop", "oneshot", "edge", "turn", "locomotion", "additive"],
  "speedLimits": [0.5, 2],
  "amplitudeLimits": [0, 1.5],
  "amplitudeRefusedFor": ["edge", "turn", "locomotion"],
  "mirrorRefusedFor": ["turn"],
  "phaseAllowedFor": ["loop", "locomotion"],
  "easeSeconds": 0.5
}
```
