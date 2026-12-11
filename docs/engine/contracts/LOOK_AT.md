# Look-at: what the engine requires of a rig for live gaze

**Owner:** the engine (2026-10-16). Module: `packages/ui/src/avatar/contracts/lookAt.ts` (`validateLookAtRig`, `validateOwns`).
**Who builds against it:** animation (the rig's bones, shapes and limits; each clip's `owns`). Species-agnostic:
this page names **roles**, never bones. A species maps roles to its bones as data in its own package (D3: the
`behaviour.lookAt` block of its first-package `creature.json`; the shipped companions carry it as `lookAt` in `companion.json`).

## Roles

| Role | Required | What it is | Its yield channel |
|---|---|---|---|
| `neck` | no (0 or more) | the neck chain, ordered from the body to the head | `head` |
| `head` | **yes** | the head bone | `head` |
| `eyeLeft`, `eyeRight` | no, both or neither | eye bones (the engine aims them) | `eyes` |
| `lidLeft`, `lidRight` | no, both or neither | eyelid bones (the engine blinks and closes them) | `lids` |
| `jaw` | no | the jaw (the engine's mouth with the voice) | `jaw` |

**Shapes** (morph targets, all optional; a name the mesh holds): `blink` (both lids), or `blinkLeft` and
`blinkRight`; `browRaise`, `browFurrow`. Blink shapes are channel `lids`, brow shapes channel `brows`. A species with
neither lid bones nor blink shapes simply never blinks; the engine logs it once.

## Limits

- Each `neck` joint and the `head` carry a **share** (its part of the turn; the shares of the neck and head sum to
  1) and **limits** in degrees, `yawDeg`, `pitchDeg`, `rollDeg`, each `[min, max]` with `min <= 0 <= max`. The
  limits bound the engine's **additive offset** on that joint, never the clip's own pose. The reach of the whole
  chain is the sum of its joints' limits.
- **Hard ceilings** (the validator refuses more): a neck or head joint at most 60° yaw, 45° pitch, 30° roll each
  way; eyes at most 45° yaw and 30° pitch.
- Eyes carry their own `yawDeg` and `pitchDeg`; they take whatever the head could not reach, then clamp.
- `maxDegPerSecond`: `{ "head", "eyes" }`, the fastest the engine turns each (eyes may saccade, the head never
  snaps). Optional; defaults 120 and 600.
- Positive yaw turns toward +X (the companion's left when it faces the viewer), positive pitch looks down, positive
  roll tilts the top of the head toward the companion's right. Same yaw sense as [README § Space](README.md#space-units-and-axes-the-same-in-every-contract-and-the-worlds-manifest).

## How the engine composes it

The clip plays; the turning layer adds its head lead; the look-at adds its offset, split over the chain by share; the
sum on each joint is clamped by that joint's limits; the eyes take the remainder. A target beyond the chain's reach is
never over-rotated: the director either turns the body or lets the gaze drop to rest. A head tilt (roll) when the
companion is spoken to rides the `head` role inside `rollDeg`.

## The yield rule

A clip's creature card row says what it `owns` (channels: `head`, `eyes`, `lids`, `brows`, `jaw`). While a clip
that owns a channel plays, the engine's additive layer on that channel fades to zero over `yieldFadeSeconds`
(default 0.2 s, at most 1 s) from the clip's start, and fades back over the same after its end. The clip wins. A clip
that owns `lids` freezes the blink; one that owns `jaw` silences the voice's mouth. The engine's breathing is on the
spine and is never yielded. Owning nothing leaves every channel to the engine.

## Targets

| Target | What it is |
|---|---|
| `mouse` | the cursor, on the stage plane at the cursor's stage pixel |
| `user` | the person in front of the screen: the render camera's position (eye contact) |
| `camera` | the streamer's physical webcam: a point in stage pixels (default the top edge's centre) at the render camera's distance; set per streamer |
| `point` | any world point: a prop, a perch, a chat bubble, an alert |
| `none` | no gaze: the clip's head motion alone |

Default priority, which the director may override: `point` (an event) over `camera` when spoken to on the streamer
profile (`user` on the desktop profile) over `mouse` while it has moved in the last 2 s, over `none`.

## Example: D3 (no eye, lid or shape hooks yet; a later rig pass adds them)

```json example
{
  "neck": [
    { "bone": "Neck1", "share": 0.3, "yawDeg": [-9, 9], "pitchDeg": [-4.5, 4.5], "rollDeg": [0, 0] },
    { "bone": "Neck2", "share": 0.3, "yawDeg": [-9, 9], "pitchDeg": [-4.5, 4.5], "rollDeg": [0, 0] }
  ],
  "head": { "bone": "Head", "share": 0.4, "yawDeg": [-12, 12], "pitchDeg": [-6, 6], "rollDeg": [-20, 20] },
  "jaw": "Jaw",
  "maxDegPerSecond": { "head": 120, "eyes": 600 },
  "yieldFadeSeconds": 0.2
}
```

The same with the planned rig pass (eye bones, lid bones, brow shapes):

```json example
{
  "neck": [
    { "bone": "Neck1", "share": 0.3, "yawDeg": [-9, 9], "pitchDeg": [-4.5, 4.5], "rollDeg": [0, 0] },
    { "bone": "Neck2", "share": 0.3, "yawDeg": [-9, 9], "pitchDeg": [-4.5, 4.5], "rollDeg": [0, 0] }
  ],
  "head": { "bone": "Head", "share": 0.4, "yawDeg": [-12, 12], "pitchDeg": [-6, 6], "rollDeg": [-20, 20] },
  "eyes": { "left": "Eye_L", "right": "Eye_R", "yawDeg": [-25, 25], "pitchDeg": [-15, 15] },
  "lids": { "left": "Lid_L", "right": "Lid_R" },
  "shapes": { "browRaise": "brow_raise", "browFurrow": "brow_furrow" },
  "jaw": "Jaw",
  "yieldFadeSeconds": 0.2
}
```

Refused: shares that do not sum to 1, and a head yaw past the ceiling.

```json invalid
{
  "neck": [ { "bone": "Neck1", "share": 0.5, "yawDeg": [-9, 9], "pitchDeg": [-4, 4], "rollDeg": [0, 0] } ],
  "head": { "bone": "Head", "share": 0.4, "yawDeg": [-75, 75], "pitchDeg": [-6, 6], "rollDeg": [-20, 20] }
}
```

Refused: one eye without the other.

```json invalid
{
  "head": { "bone": "Head", "share": 1, "yawDeg": [-30, 30], "pitchDeg": [-15, 15], "rollDeg": [-20, 20] },
  "eyes": { "left": "Eye_L", "yawDeg": [-25, 25], "pitchDeg": [-15, 15] }
}
```

## Pinned vocabulary

```json pin
{
  "contract": "look-at",
  "version": 1,
  "roles": ["neck", "head", "eyeLeft", "eyeRight", "lidLeft", "lidRight", "jaw"],
  "shapes": ["blink", "blinkLeft", "blinkRight", "browRaise", "browFurrow"],
  "channels": ["head", "eyes", "lids", "brows", "jaw"],
  "roleChannel": { "neck": "head", "head": "head", "eyeLeft": "eyes", "eyeRight": "eyes", "lidLeft": "lids", "lidRight": "lids", "jaw": "jaw" },
  "shapeChannel": { "blink": "lids", "blinkLeft": "lids", "blinkRight": "lids", "browRaise": "brows", "browFurrow": "brows" },
  "jointCeilingDeg": { "yaw": 60, "pitch": 45, "roll": 30 },
  "eyeCeilingDeg": { "yaw": 45, "pitch": 30 },
  "defaultMaxDegPerSecond": { "head": 120, "eyes": 600 },
  "yieldFadeSeconds": { "default": 0.2, "max": 1 },
  "targets": ["mouse", "user", "camera", "point", "none"],
  "mouseRecentSeconds": 2
}
```
