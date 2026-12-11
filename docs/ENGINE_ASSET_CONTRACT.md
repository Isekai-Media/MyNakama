# Nakama Engine Asset Contract — the single source of truth for asset authors

> **Audience:** whoever authors assets the engine renders or drives: creature companions (`.glb` with embedded clips, authored in the clip studio and
> delivered by its Promote step), worlds and props (`.glb` + JSON), and voices/SFX. Lighting is the engine's built-in atmosphere presets; the
> library has no atmospheres since the V1 library cut (2026-12-10).
> **Kept in sync with** `packages/ui/src/avatar/renderer/renderer.ts` by the engine. **North star:** *Unreal-Engine-5 / Hollywood polish, delivered by
> OUR engine* — a VRoid avatar and a `.glb` baby dragon that feel **alive, weighty, and real** in the overlay,
> at LITE (free) quality and scaling up to ULTRA.
>
> This contract tells you **what the engine can do and exactly what it needs from your asset** so it
> renders, moves, reacts, and *wows* — not how to model/animate (that's your craft). Build to this and the
> engine's checks pass faster.
>
> *(History: first written in 2026-05/06. Section 3 describes the first companion package, a
> `prop.glb` with a `creature.json` card in one folder per companion. The shipped companions now use
> the companion package in `library/companions/<family>/<id>/` (`companion.json`, `model/`, `clips/`,
> `face/`), and the shipped library holds no props folder. The clip, posture, flight and behaviour rules
> below still describe what the engine does; where a path names the first package, read it as that layout.)*

## How to read this

Every capability is tagged:

- **🟢 TODAY** — the lite engine consumes this **right now**. Build to it and it works on this week's build.
- **🟡 FORWARD** — a defined seam that isn't wired yet. **Author the hooks now** (sockets, named clips, metadata)
  and your asset "lights up" automatically when the engine feature lands — *zero rework*. Don't expect it to render yet.
- **🔵 ULTRA** — needs the Unity sidecar (`c-ultra`). Not in the web/lite engine at all; design the lite fallback.

Tiers: **LITE** (free, three.js/WebGL in OBS or desktop overlay) · **PRO** (still web, richer) · **ULTRA** (Unity).

**The engine's binding contracts** (2026-10-15) are in [`engine/contracts/`](engine/contracts/README.md): the
shared space (units and axes), [STAGE](engine/contracts/STAGE.md), [SURFACE](engine/contracts/SURFACE.md),
[LOOK_AT](engine/contracts/LOOK_AT.md), [VARIATION](engine/contracts/VARIATION.md) and
[WORLD_REQUIREMENTS](engine/contracts/WORLD_REQUIREMENTS.md). Each is pinned to a typed module in
`packages/ui/src/avatar/contracts/` by a test. Where this page and a contract differ, the contract wins.

---

## 0. The engine's mental model (read this first — it explains every rule below)

The lite engine is **three.js** rendering a transparent canvas (clear color alpha 0) that
composites over a game/desktop. It LOADS what you make and DRIVES it from a tiny command stream:

```
chat/alert event ─▶ daemon "brain" ─▶ intent (kind + intensity 0..5) ─▶ renderer picks a CLIP ─▶ plays + moves the actor
TTS audio ─────────────────────────────────────────────────────────▶ renderer drives the mouth viseme
```

Three rules fall out of this and govern **everything**:

1. **The engine moves the actor; your clip moves the body IN PLACE.** Walk/fly cycles must NOT translate the
   root forward — the engine translates it (and decides how fast). A clip that travels fights the engine and foot-skates.
   **In place = no horizontal travel; vertical Root motion is free** (2026-10-15): sitting, lying, takeoff,
   landing and hover bob may move the body up and down; only travel across the floor (X/Z) is refused (§3).
2. **The engine picks clips by `intensity` (0..5).** A calm follow and a 100-gift raid hit the *same action* but
   the engine chooses the variant whose `level` tag is nearest the intensity. Author **ladders**, not single takes.
3. **One-shots must start AND end on the neutral pose** so the engine can cross-fade in/out in ~150–400 ms with no pop.

Everything the engine can be *told* to do today: `say` (speak + mouth), `intent` (play a reaction/gesture),
`scene`/`atmosphere`/`camera`/`fx` (world + lighting + framing), `goto`/`pickup`/`throw` (prop interaction).
Your assets are the vocabulary those commands draw on.

---

## 1. Universal rules (every asset — `.glb`, `scene.json`)

| Property | Contract |
|---|---|
| **Units** | **Metres.** A 1.6 m avatar is 1.6 units tall. A prop "0.45 m chair seat" is 0.45. The nav math, footprints, and camera framing all assume real metres. |
| **Axes** | three.js / glTF convention: **Y-up, +Z toward the camera/forward.** Avatar/companion faces +Z at rest; the engine re-yaws it to face the viewer. |
| **Origin** | Avatar/biped: **at the feet**, centred X/Z. Ground prop: **base, centred**. Wall/airborne: **bbox centre**. Companion (flyer): **body centre**. |
| **Scale/rotation** | **Applied/baked** (no un-applied transforms). Real-world scale — don't ship at 100× and rely on the engine to fix it. |
| **Culling** | The engine force-disables `frustumCulled` on loaded assets (they never pop out at frame edges) — you don't manage it. |
| **Compositing** | The overlay is **transparent** (premultiplied alpha). No baked-in background planes, skyboxes, or opaque "stage" unless it's an intentional world. |
| **Color/light** | Appearance = **your materials + the engine's lighting/tonemap** (sRGB, ACES/Neutral tonemap, 1 key + rim + low ambient). See `engine/AVATAR_RENDER_QUALITY.md`. Author textures **sRGB for color, linear for normal/rough/metal**. Don't bake lighting into base color (kills the rim-light "pop"). |
| **Tier split** | LITE assets in the normal path; **PRO/ULTRA variants under a `_pro/` subfolder** — the free loader skips `_pro/`. One library, gated by folder. |
| **Sidecar JSON** | Every asset ships a JSON sidecar (`_variants.json` for clips, `prop.json` for props/companions, `scene.json` for worlds) carrying the metadata fields this contract names. **The engine reads metadata, not your file names' intent** — if it's not in the JSON or the agreed name, the engine can't use it. |

---

## 2. AVATAR — the `.vrm` model contract (animation)

> **Historical (2026-12-07).** VRM left Nakama on 2026-12-07; §2 and §2.1 are kept for their reasoning and describe
> nothing the engine loads today. The live companion contract is §3.

**Format 🟢:** VRM **0.x or 1.0**, loaded via `GLTFLoader + VRMLoaderPlugin`. The engine auto-runs
`VRMUtils.removeUnnecessaryVertices / combineSkeletons / combineMorphs` on load (perf) — author clean anyway.

**Rig 🟢:** standard VRM **humanoid** bone set (reference rig = 52 bones incl. all fingers + toes). Humanoid
mapping is **required** — the engine reads it for hand-attach (prop carry), look-at, and locomotion.

**Expressions the engine actively looks for** (their presence unlocks features — name them as VRM presets):

| Expression | 🟢/🟡 | What the engine does with it |
|---|---|---|
| `blink` | 🟢 | Procedural auto-blink (random, natural cadence). Engine owns blink — **don't bake blink into clips.** |
| `aa` (mouth-open viseme; also accepts `a`/`mouth_a`/`jawOpen`) | 🟢 | Lip-flap synced to TTS while speaking. Missing = mouth never moves. |
| `ih` `ou` `ee` `oh` (full visemes) | 🟡 | Real phoneme lip-sync (upgrade from the single-open flap). Provide them and the engine will use them when phoneme sync lands. |
| `happy` `angry` `sad` `relaxed` `surprised` | 🟡 | Emotion-driven face during reactions/speech + the **cry** FX (§6). Provide the standard preset set. |

**Look-at 🟢:** the VRM **must** have `lookAt` configured. The engine attaches a `VRMLookAtQuaternionProxy` so the
head/eyes track the camera and any companion (the "watch the bird" beat). No lookAt = a dead-eyed, fixed stare.

**Spring bones 🟢 (this is your secondary-motion budget on lite):** authored VRM spring bones (hair, skirt, coat,
ears — `J_Sec_*`) **are simulated at runtime on the web** by three-vrm. Author generous, well-tuned spring chains
+ colliders — the engine drives them every frame. **Do NOT bake hair/cloth sway into `.vrma` clips** (it would
double with the runtime sim). PRO = more chains/colliders + tuning; ULTRA 🔵 = real cloth (Magica Cloth).

**Shading 🟢:** MToon (toon) is the lite look. See `engine/AVATAR_RENDER_QUALITY.md` for `giEqualizationFactor`,
`shadingToonyFactor`, outlines. Provide normal + emissive maps; emissive is real (eyes/markings can glow).

### 2.1 `.vrma` clip rules (the motion contract)

| Rule | 🟢 Contract |
|---|---|
| Format | `.vrma` (VRM Animation 1.0): humanoid bone-rotation tracks + (optional) expression tracks. **No mesh/material/light** in a clip. |
| FPS | **30 minimum** (lite). PRO/ULTRA smoothness → author/sample at **60** for hero one-shots. |
| Root | **IN-PLACE** — hips never translate on the forward axis. Lateral/vertical weight-shift is fine (feet planted). Engine drives world translation. |
| Loops | **Seamless** — last frame ≈ first in **pose AND velocity** (sample whole sine cycles). A 1-frame mismatch reads as a hitch every cycle. |
| One-shots | **Start AND end at the neutral idle pose.** No transition baked inside — the engine cross-fades (150–400 ms). Leave 2–4 calm lead-in/out frames. |
| Feet | **Planted, no slide** (lite has no runtime foot-IK; author leg-IK→bake). |
| Face | **No baked blink/expression** unless the clip's whole point is an emote — and then name it so the engine can suppress procedural blink for its duration (🟡 opt-in). |
| Folder rule | **Deepest folder under `clips/` = the ACTION name the engine references.** Sibling files = interchangeable **variants** (engine randomizes / picks by level). A world POI saying `clip:"sit_down"` requires the action to resolve as `sit_down`. |
| `level:0..5` | Intensity tag in `_variants.json`. The engine's `pickByIntensity` chooses the variant nearest the event intensity. This is how one "celebrate" action covers a quiet sub and an explosive raid. |

### 2.2 The locomotion SPEED contract (your "walking speed" question — important)

The clip plays in place; **the engine translates the root** at:

```
navSpeed (m/s) = 0.9 + 0.5 × intensity        (intensity clamped 0..5)
direct walk-to (non-laddered) = 1.1 m/s
```

| intensity | engine speed | intended gait | clip to author |
|---|---|---|---|
| 0 | 0.9 m/s | amble | (idle covers standing) |
| 1 | 1.4 m/s | **stroll** | `walk/walk_stroll` ✅ |
| 2 | 1.9 m/s | **walk** | `walk/walk` ✅ |
| 3 | 2.4 m/s | brisk walk / jog | `walk/walk_brisk` 🟡 (gap) |
| 4 | 2.9 m/s | **run** | `run/run` ✅ |
| 5 | 3.4 m/s | sprint | `run/sprint` 🟡 (gap) |

**To avoid foot-skate, author each locomotion clip's stride cadence to the ground speed at its level** (a `walk`
tuned for ~1.9 m/s; a `run` for ~2.9). And **declare these in `_variants.json`** so the engine can time-scale the
clip to exactly match `navSpeed` (🟡 — eliminates residual skate):

```jsonc
{ "file": "walk.vrma", "action": "walk", "level": 2,
  "groundSpeed": 1.9,      // m/s the in-place cadence was tuned for
  "strideLength": 0.72,    // metres per step (foot contact to contact)
  "cycleFrames": 32,       // length of one full gait loop
  "loop": true }
```

That's the general principle for **all** translated motion (avatar walk, dragon flight): *clip = in-place cadence
+ declared speed; engine = path + velocity.* Give the engine the numbers and it makes the feet/wings match the travel.

### 2.3 What "better / longer / higher-quality" actually means to the engine

v1 was deliberately small + basic. To push toward Hollywood, the levers the engine *rewards*:

- **More frames + eased interpolation** (not linear keys) → readable weight. Hero one-shots at **60 fps**.
- **Anticipation → action → follow-through → settle** baked into one-shots (the engine just plays them; the
  drama is yours). End on a held settle that equals the neutral pose for the clean blend-out.
- **Overlapping action / secondary motion** in the body (hands settle after arms; torso counter-rotation) —
  spring bones cover hair/cloth, but the *body* overlap is on you.
- **Variant ladders** per action (3–5 takes across `level:0..5`) so reactions never repeat identically and scale
  with hype. The engine's randomizer + intensity picker need choices to feel alive.
- **Additive idle layers** 🟡 (breathe/look/weight-shift authored as low-`level`, `ambient:true` micro-clips the
  engine blends *under* gestures) — the difference between "mannequin between actions" and "always alive".

---

## 3. COMPANION — the `.glb` creature contract + the baby-dragon spec

Dragons/cats/orbs/pets are non-humanoid → **glTF-binary `.glb`** with their **own
embedded skeletal animation clips**, loaded as a scene actor (the same path that already plays the shipped bird's
`fly` loop).

| Rule | 🟢 Contract |
|---|---|
| Format | `.glb` (mesh + skeleton + embedded `AnimationClip`s + PBR materials) + a `prop.json` sidecar. |
| **Folder (one per companion)** | 🟢 (the first package) `props/<id>/` in the library: `prop.glb` (the live model: the current rig + every promoted clip; the clip studio's Promote is its only writer, matched by **path**, since every companion's model is `prop.glb`), `prop.json` (`category: companion`, `defaultClip` = the base loop, `creature: { id, family, rig, card: "creature.json" }`), `creature.json` (the engine-facing creature card Promote keeps current: family, rig, base loop, size and speeds, one row per clip with loop/one-shot and `owns`), `receipts/` (one per promote, with the rebuild-from-sources step). `prop.glb` is **gitignored and never committed**; the JSON records are. A retired rig's model moves to `rigs/<rig>/prop.glb`. A new companion is a new folder (D3 was `props/d3/`, family `winged-quadruped`, rig `v3`); the loader does not change. Slot named for later: external family clips at `library/clips/companions/<family>/<clip>.glb`, once `CompanionActor` loads them. |
| Self-animation **today** | The engine auto-plays **exactly ONE** embedded clip: the `prop.json` `defaultClip` if a clip has that name, else the first clip matching **name regex** `/fly\|loop\|idle\|anim/i`, else clip 0 (`renderer.ts`, prop loading; the overlay passes `defaultClip` through). **Declare `defaultClip`** and make that loop seamless. The first baby dragon (`props/d3/`) opened on `defaultClip: "stand_idle"` this way, and with a `behaviour` block in `creature.json` the companion state machine takes over from there (base loop, fidgets, interrupts). |
| **In place (companion)** | 🟢 No horizontal travel; vertical Root motion is free. Promote refuses a clip whose Root drifts across the floor (net X/Z in the world, from its keys) or whose paws do (`pawBonePattern`, net X/Z first frame to last, measured in the Blender re-import) by more than `horizontalTravelHipFraction` (0.5) × the creature card's `hipHeightUnits` (D3: 0.115 u). A planted posture shift is legal (`sit_down`: hips back 0.060 u); a clip that walks is not (one D3 stride ≈ 0.27 u). Rule and basis: the clip studio's `companion.contract.json`. A loop must still return to its own pose at the seam. |
| Multi-clip + reactions | 🟡 Wired headless (2026-10-15), all from `creature.json` `behaviour` (`packages/ui/src/avatar/companion/`): slice 1, the base loop, weighted fidgets and interrupts; slice 2, `behaviour.walk` (in-place pivots, whole walk cycles at `speeds[walk].groundSpeedUnitsPerSecond`, bounds around the placed spot); slice 3, `behaviour.flight` (`stand_to_hover` → `hover` ⇄ `fly_forward` → `hover_to_stand` inside x/y/z flight bounds); slice 4, `behaviour.postures` (stand, sit, lie and sleep, routed over edge clips; §3.3). **Flight clips and who owns height** (names per §3.2)**:** `stand_to_hover` starts on the base loop's seam and ends on `hover`'s seam, and its root bone (`flight.rootBone`) RISES: the engine reads that lift from the clip; `hover` and `fly_forward` loop at that height, in place (the engine owns travel, turns and any further climb or descent, eased); `hover_to_stand` starts at hover height on `hover`'s seam and its root drops back to standing, ending on the base loop's seam. `fly_forward`'s cruise speed is `speeds.fly_forward.groundSpeedUnitsPerSecond`; without it the companion flies hover only. An alert in the air is answered after landing. Optional edges `clips.hoverToFly` / `clips.flyToHover` play between hover and the cruise when the model holds them (a crossfade when not; a leg then holds both edges, so the landing area must hold half the shortest leg). Turning (`behaviour.turning`, 2026-10-15): an additive turn layer on top of any clip (lean/bank from v x omega, head lead, spine curve, tail spring, air pitch; bones named in data, every gain clamped and eased, straight travel exactly 0; `layer: false` = untouched) and steering (turn rate, turn acceleration, minimum radius) for the scripted `demo` paths (circle, figure-eight). **The division (2026-10-09):** clips carry the body motion **in one direction, in place** (no backward clip: the engine reverses); the engine owns placement, facing and travel, the flight path, crossfades, and the small life (blink, mouth, breath, gaze). Clips are named clips inside the model `.glb` and arrive only through the clip studio's Promote step. |
| **Airborne / nav** | 🟢 The engine treats an actor as **airborne** (floats, does NOT block the avatar's walking) **only when its bounding-box bottom is above 0.4 m** (`box.min.y > 0.4`). **A flyer must rest with its lowest point > 0.4 m.** |
| Ground footprint | 🟢 A grounded companion gets collision radius `min(max(bboxX,bboxZ)/2, 1.2)` m; ≥ 0.18 m **blocks** avatar nav, < 0.18 m is pass-through. |
| Gaze | 🟢 The avatar's head+eyes auto-track an animated companion at its bbox centre — free, any animated `.glb`. |
| Secondary motion | 🟢 A plain `.glb` gets no runtime spring bones on lite. For wing/tail/ear sway on lite, **bake it into the looping clip.** 🟡 Runtime bone-chain sway for `.glb` = PRO. 🔵 Real membrane cloth = ULTRA/Unity. |
| Speed | Same as §2.2 — flight cycles **in place**, engine translates; declare cruise/dash `airSpeed` + `level` in `prop.json`. |
| Budget | LITE lean (shipped props ~300–1.3k tris / 25–40 KB; a **hero companion** can be larger — aim a few-k to ~15k tris, **one atlased PBR material**, normal+emissive, no bespoke shaders). PRO raises it; ULTRA = Unity. |
| **Ground clips (D3, 2026-10)** | 🟡 Arriving through Promote one by one as each is approved; every ground clip starts and ends on a shared pose. **Base loop:** `stand_idle` (standing, wings folded; `defaultClip` and the card's `baseLoop` are `stand_idle`, flipped in the same step as its promote). **Leaving production:** Un-promote (`demote_clip.mjs`) takes a clip back out, with a receipt; the old `hover` and `take_off` go back to the clip studio's candidates for the flight rework (V1b), and the old `walk` and `lie_down` are retired. **Fidgets:** `tail_flick`, `look_around` (owns `head`), `wing_settle`, `stretch_yawn` (owns `head`, `jaw`). **Postures:** `sit_down` → `sit_idle`, `lie_down_folded` → `lie_idle`. A clip that `owns` a head channel makes the engine's additive head and jaw layers yield to it. |

### 3.1 Baby dragon — the action set for a "living, Hollywood" companion 🟡 (author now; the engine wires it)

Think Pokémon-in-the-room: it should **hover with weight, fly anywhere, bank into turns, land, and react with
personality.** Author these as named clips (in-place root; engine flies the path). Declare `level`, `airSpeed`,
loop/one-shot, and any FX socket (§6) in `prop.json`.

**Flight base (the auto-played loop is `fly` or `hover`):**
- `fly_hover` — *base loop.* Slow figure-8 wing beats, tail counter-sway, head micro-looks, slight bob. Seamless. **This is the default — make it gorgeous.**
- `glide` — wings spread, near-still, occasional adjust (engine uses for slow drift / descents).

**Directional flight (engine translates; pick by travel direction, like avatar L/R waves):**
- `fly_forward` — cruise flap, slight forward pitch. `level:2`, `airSpeed ~1.5`.
- `fly_fast` / `fly_dash` — faster beats, streamlined, strong pitch. `level:4`, `airSpeed ~3.5`.
- `fly_bank_left` / `fly_bank_right` — roll + yaw into a turn (the engine picks by turn sign).
- `fly_ascend` — big downstrokes, body pitched up (climb). `fly_descend` — wings cupped, controlled sink.

**Transitions / one-shots (start + end on the `fly_hover` pose for clean blends):**
- `stand_to_hover` — ground → hover (push, snap wings out). `hover_to_stand` — hover → ground (flare, settle, fold wings). (Names per §3.2.)
- `spiral_down` — *the cinematic descent you asked for:* banked spiral the engine translates along a descending
  helix to the floor (author the body roll/pitch loop; engine drives the path). Pair with `hover_to_stand`.
- `flap_burst` — quick excited double-beat that gains a little height (great as a small reaction).

**Reactions (keyed to alert `level:0..5` — mirror the avatar so the brain drives both):**
- `react_chirp` `level:1` — tiny happy bob + wing flutter + look at viewer (small follows).
- `react_excited` `level:3` — spin/loop + flap burst (subs).
- `react_fire_breath` `level:4–5` — **the per-follower fire** (§6): wind-up (inhale, chest glow) → exhale cone → recover. Needs the `FX_muzzle` socket.
- `react_roar` `level:5` 🔵 — full-body roar for raids (ultra hero moment).

**Personality / ambient (low-`level`, `ambient:true` — the engine sprinkles these when idle):**
- `sleep` (curl + slow breath loop) / `wake`, `sneeze` (puff of smoke — FX socket `FX_nose`), `preen`, `chase_tail`, `curious_tilt`.

**Interaction with the avatar 🔵 (ULTRA choreography):**
- `perch_idle` — sit on the avatar's shoulder. Needs a shoulder **socket** on the avatar + IK to plant feet → Unity tier. Lite fallback: hover beside the avatar.

> Deliver the dragon incrementally: **`hover` + `fly_forward` + `stand_to_hover`/`hover_to_stand` + `react_chirp`** is a
> shippable "alive companion" the engine can drive the day `CompanionActor` lands. The rest deepens the magic.

### 3.2 Clip naming standard 🟢

A clip's name says which state it is or which two states it joins. The engine reads every name from `creature.json`
`behaviour` (never from code), so a rename is a data change plus a Promote receipt.

- **States** (stand, sit, lie, hover, fly, sleep): their loops keep plain names: `stand_idle`, `sit_idle`, `lie_idle`,
  `hover`, `fly_forward`, `sleep`.
- **Transitions** between two states are named `<from>_to_<to>` over those state names, nothing else.
- **Not transitions:** loops, one-shots that return to their own state (the fidgets, `resting_idle`), locomotion
  (`walk_forward`) and turns (`turn_in_place_left_90` / `right_90`) keep their names.

| Kind | Examples |
|---|---|
| Flight edges | `stand_to_hover` (was `take_off`), `hover_to_stand` (was `land`), `hover_to_fly`, `fly_to_hover` |
| Posture edges | `sit_to_lie`, `lie_to_sit`, `lie_to_stand` (was `stand_up`); `stand_to_sit`, `stand_to_lie`, `sit_to_stand` (promoted as `sit_down`, `lie_down_folded`, `sit_up`; renamed by receipt 039, 2026-10-16, and `behaviour` flipped with it) |
| Sleep edges | `lie_to_sleep` (was `fall_asleep`), `sleep_to_lie` (was `wake`) |

New clips are named to the standard at birth. D3's `behaviour.flight.clips` maps the roles: `takeOff: stand_to_hover`,
`hover`, `land: hover_to_stand`, `fly: fly_forward`, `hoverToFly: hover_to_fly`, `flyToHover: fly_to_hover`.

### 3.3 Postures, turn clips and alert lists 🟡 (2026-10-15: wired headless)

`behaviour.postures` names each posture's rest loop, its dwell range and its next-posture weights, and each edge's
`from`, `to` and clip. The home posture rests on the base loop; walk, flight and the fidgets run only there. A move
follows the shortest chain of edges `prop.glb` holds; an edge leaves a loop on its seam (after at least one whole cycle)
and plays whole onto the next loop's seam. An edge whose clip is absent is off; a posture with no way back home is off;
both are logged, never thrown. An alert while resting gets up by the route first, then cuts in. The names the engine knows:

- `stand_idle`, `sit_idle`, `lie_idle`, `sleep` — the rest loops (stand, sit, lie, sleep).
- `stand_to_sit` (stand → sit), `stand_to_lie` (stand → lie), `sit_to_stand` (sit → stand) — shipped as `sit_down`,
  `lie_down_folded`, `sit_up`; renamed by receipt 039 (2026-10-16), with the three strings in `behaviour` flipped.
- `sit_to_lie`, `lie_to_sit` — between sit and lie, both ways.
- `lie_to_stand` — lie → stand, direct (with it gone the route is `lie_to_sit` + `sit_to_stand`).
- `lie_to_sleep`, `sleep_to_lie` — into and out of sleep (sleep → stand is `sleep_to_lie` + `lie_to_stand`).
- `turn_in_place_left_90`, `turn_in_place_right_90` — turn clips: the Root carries the yaw; the card row's
  `clips[].turnDegrees` (written by Promote; + = left, counter-clockwise from above) is added to the heading at the
  clip's end with the Root (`behaviour.rootBone`) kept in place, and the next clip starts with a pose-continuous cut.
  A turn clip must start and end on the seam of the loop it is drawn from.
- `react_chirp`, `react_attention` — alert reactions: `behaviour.interrupts` maps each alert kind to an ordered list,
  and the first clip the model holds plays (D3: `curious_tilt` until these promote).

### 3.5 The stage: size set once, bounds from what it shows 🟢 (2026-10-16)

On a stage ([STAGE](engine/contracts/STAGE.md); `packages/ui/src/avatar/stage/`) a standalone companion is
`behaviour.stage.heightPx` tall in stage pixels (D3: 240), whatever the stage's size: a bigger OBS source gives more room,
never a bigger companion. Its walk, flight and landing bounds are what the stage shows at its depth minus its own swept
size (measured from the model), recomputed on every resize; on a stage they **replace** `behaviour.walk.bounds` and
`behaviour.flight.bounds` (the Studio, with no stage, still uses the card's). Fly legs fly across the stage and play only
when one whole leg fits (the shortest D3 leg is 4.2 u: `hover_to_fly` 0.9 + one `fly_forward` cycle 2.4 + `fly_to_hover`
0.9); the hover pose itself must fit under the top edge, or the companion stays on the ground. Out of bounds it comes
back by the return script `behaviour.stage.returns` names (walk-in, peek-in, fly-in). Interrupt kinds include `think`
(a reply starting) next to the alerts and `mention`. The user's size setting (`companion.prefs.size`, 0.5 to 2) multiplies
`heightPx` live on every stage, within the contract's clamp.

**Startle (2026-10-16):** `behaviour.postures.fastWake` names, per resting posture, a clip that springs the companion
straight up to stand (D3: `startle_up` for `sleep` and `lie`, still to be promoted). An alert of
`postures.fastWakeKinds` cuts into it at once (no waiting for the rest loop's seam) and the reaction plays on its end.
The clip starts from any frame of the rest loop (it crossfades in) and ends on the base loop's seam. Without it the
engine gets up by the edge chain and logs why. D3's `sit` startles with its existing `sit_to_stand`.

**Perches (2026-10-16):** a posture may name the place it `needs`: `edge-sit` (a drop edge with room
`along` it) or `perch` (a top its `footprint` fits), read from its loop clip's `contact`. The life never draws such a
posture. The director chooses one when it settles near a ledge (`behaviour.director.ledges` weights against `settle`).
The navigator ends a route in one (`goTo({ …, settle })`): it walks to the contact's placement, faces it, and enters by
the stand edge. A top too small to hold the companion standing (its longer side under the body's length, such as
the meadow rock) takes no walk in. It is flown to and perched on straight from the landing, and left only by air.
D3: `edge_sit` (sits along an edge, tail hanging over) and `perch` (paws gathered), with `stand_to_edge_sit`,
`edge_sit_to_stand`, `stand_to_perch` and `perch_to_stand`.

**Surfaces (2026-10-16):** the companion stands on one surface of the stage's [SURFACE](engine/contracts/SURFACE.md)
model: the ground, a world's perches and ledges, or (desktop) the visible top of a window. It meets a surface by its
**contact**, measured from the model (the base pose's lowest skinned vertices, no bone names): on a flat stage (the
desktop; an OBS source without ground geometry) its lowest paw sits on the screen line; on a world's 3D surface it stands
at the surface's height. The contact shadow faces the screen on a flat stage and above the camera's eye, and lies on
the surface below it; the world's `contactShadow` sets its opacity and softness.

**The frame cap (2026-10-16):** a standalone companion on a stage is drawn on demand. `behaviour.governor` declares each
state-machine mode's cost: `full` (every display frame: travel, flight, a reaction) or `measured` (just often enough
that nothing moves more than `stepPx` on screen between frames, from `idleFps` to `measuredMaxFps`). A command, input on
the companion or a camera change wakes it to full rate; a fullscreen app puts it to sleep. The size arrives as the
`companionPrefs` command on the avatar channel.

**Moving between surfaces (2026-10-16):** the navigator routes over the surfaces with what the companion holds: its
walk; a **step** (a walk whose stand height eases up or down at most half its standing height); a **drop** (it walks off
a `drop` edge, falls in its flight's `hover` clip and lands with its `land` clip, or `drop_landing` once promoted); and
a **short flight** (`stand_to_hover`, a drift across in `hover` at the cruise speed, `hover_to_stand`), only when the
hover pose fits under the stage's top and the path clears the world's `airObjects`. A ledge that vanishes underfoot is
a drop. A clip's `contact` (SURFACE.md § Clip contact) places and yaws it on an edge or a perch.

**A real scene (2026-10-16):**
- **The flight degrade:** with room to hover but none for a fly leg, a flight of the life is a glide. It
  drifts a `walk.distance` in the hover clip within the landing area and lands there. Where a target needs a flight the
  stage has no room for, the navigator goes as near as it can by walks, steps and drops (`goToward`). A target, or a
  place to settle, is only ever inside the frame.
- **Presence:** only an active `presence` sample is input, and `behaviour.director.calmForeground` (D3: `game`,
  `video`) holds its visits and walks.
- **The glow mark** (`_glow`, SCENE_MANIFEST § The glow mark): a lamp face stays at its baked colour at every hour,
  and a night face fades in with the dark.
- **A world swap** cross-fades over 1.2 s (`WORLD_SWAP_FADE_S`).
- **The frame cap:** frames are drawn only when something on the companion has moved a whole `stepPx` since the last
  drawn frame. A still companion draws none.

**Resting for free (2026-10-16):** `stepPx` stays 1.
- **The region canvas:** on a stage with no world geometry (the desktop, a bare OBS stage), the canvas is only a box
  around the companion and its shadow, moved with it. The camera renders that window of the full view (`setViewOffset`),
  so the pixels are the same at the same pixel ratio, and the full canvas comes back for a flight, a world or a fade.
- **The governor's rest** (in `behaviour.governor`):
  - `budgetFps` over `budgetWindowSeconds` counts the idle draws of `budgetModes` (the resting behaviours).
  - Over budget, `cherries` (`gaze`, then `breath`) are shed in order; under 60% of the budget they come back, and any
    wake gives them all back.
  - Asleep, every cherry is shed. Dormant draws nothing.
- **Checks never present:** a governed check runs on a timer (an update) and asks for an
  animation frame only when it will draw, because on a WebView2 layered window every animation frame presents. A tint
  redraws only when it visibly changes. A still companion presents nothing.
- **Round 2:**
  - A resting behaviour (`budgetModes`) checks and draws at most `behaviour.governor.restMaxFps` (default 12, the old
    cadence); a moved pixel is still the trigger.
  - A `presence` report wakes nothing.
  - Only a cursor that moved near the companion wakes the frames; a parked one does not.

**The ball (2026-10-16):** a world prop with `physics` is a ball.
- **Physics:** gravity; bounces by `bounce` (a rebound under 1 cm settles); rolls slowed by `rollingResistance` times g
  (the additive field, WORLD_REQUIREMENTS row 9); falls off a surface's edge; rebounds off the frame's sides, so it
  stays in play.
- **Sleeps** once still: no work and no frames.
- **A push** with the clips the companion has: it walks toward the ball from its own side, stops behind it, noses it on
  (`behaviour.director.ballPlay.impulseNs` over `massKg`), then plays `lookAfter`.
- **The director** plays it when playful with a ball within `nearM`, weighted against the usual visit (`weight`).
- The shipped library carries no prop models, so a ball today is its physics body only; a prop model is a later feature.

**The director (2026-10-16):** `behaviour.director` gives a species its day. It holds a `rhythm` of moods by local hour
(`bright`, `calm`, `playful`, `sleepy`, the app's `BehaviourScript` moods), the input thresholds (`restAfterSeconds`,
`sleepAfterSeconds`, shortened by `sleepyFactor` at a sleepy hour), the visits (`visitEverySeconds`, `moodSpots`), the
dawn (`dawnHours`, `dawnFacing` in radians, light from −X), and `intents`: each of the nine script intents (idle,
look_around, stretch, settle, play, sit, lie, sleep, wake) maps to one of `{ clip }`, `{ posture }`, `{ walk: true }` or
`{ life }`. Map by posture where you can: the posture edges carry the clips, so a clip rename never touches the map. It
thinks on a slow tick (`tickSeconds`, 2 by default), never per frame. While input is live it keeps the companion awake,
and the life never draws the sleep posture by itself. It visits the world's `spots` by kind, and the companion takes
half the world's time-of-day tint.

**Energy and range (2026-10-17):** the streamer's `companionPrefs.energy` (`calm` | `lively` | `hyper`) and `range`
(`everywhere` | `ground` | `air`) reach the director; a daemon that sends neither means calm and everywhere.
`behaviour.director.energy` maps each energy to its cadence, all fields optional:
- `backToBack`: the chance (0..1) that the next behaviour follows at once with no rest loop; 1 = never a still loop.
- `gapSeconds`: the gap otherwise. Any gap waits for the base loop's seam.
- `homeDwellScale`, `restDwellScale`: multiply the posture dwells (home is longer, rests are shorter).
- `rests: false`: the life never leaves home for a rest by itself.
- `walkWeight`, `flightWeight`: multiply the draw weights.
- `airSeconds`, `hoverSeconds`: replace the flight's times.
- `avoidRecent` (0..8): the draw skips the last N behaviours.
- `visitEverySeconds`: replaces the director's visit cadence.
- Keys ending in `Basis` are notes.

An empty entry is the creature's own numbers: **calm must stay `{}`**, which is today. Every move still starts on a seam, an
edge plays whole, rest and sleep still win, and alerts cut in.
`ground` means no flight at all: the navigator walks as near as it can. `air` means flight cycles only: no fidgets, no
rests from standing, perches still allowed. A stage with no room to fly lives on the ground and logs why.
D3: lively plays 9–13 distinct behaviours an awake minute; hyper leaves no idle stretch over about 2 s, with 75% of its
behaviours in the air.

**Anchors: the thought bubble (2026-10-17).** `behaviour.anchors.bubble` is `{ bone, offset, gap, width }`:
- `bone`: the bone the bubble rides (its head).
- `offset`: the crown relative to that bone, `[x, y, z]` in standing heights, in world axes.
- `gap`: the margin above the crown, in on-screen heights.
- `width`: the dots cloud's width, in on-screen heights. A thought in words grows by its length.

The engine keeps a readable floor (110 px for the dots, 260 px for words). It keeps the bubble inside the frame: the
cloud changes sides near an edge, slides along the head rather than clipping, and its tail points at the head. It hides
the bubble off stage, and the region canvas covers it while it shows. Without an anchor, a companion keeps the old
placement, and a humanoid kept its own (historical). D3: `Head`, `[0, 0.2, 0]`, gap 0.08, width 0.8 (192 px at 240 px).

### 3.4 Gaze, the yield rule and variation 🟡 (contracts, 2026-10-15)

What a rig maps for live gaze (roles, limits, the `owns` channels `head`, `eyes`, `lids`, `brows`, `jaw`, the yield
rule, the targets) is [LOOK_AT](engine/contracts/LOOK_AT.md); how much the engine may vary a clip, and the
tolerances file the clip author publishes, is [VARIATION](engine/contracts/VARIATION.md).

**Wired (2026-10-16):**
- **Look-at:** a live additive layer on the bones `behaviour.lookAt` maps. It splits the turn over the neck chain and the
  head by share. Each joint's sum with the turn layer's lead is clamped by that joint's limits, and the eyes take the
  rest. It turns no faster than `maxDegPerSecond`, eased, and yields to a clip's `owns` over `yieldFadeSeconds`.
  - Targets: the cursor, on the plane at the head's depth (a cursor beside the head reads as beside it, not behind it);
    the user, at the render camera; the webcam (streamer profile, an OBS stage); or a named point.
  - Spoken to (the companion talking, or a reply being prepared), the head tilts.
  - A target more than 75° past the whole reach is behind it, and the gaze rests.
  - A cursor wakes the frame cap only within 160 px of the companion.
- **Breath:** `behaviour.breath` (bones, each one's turn at the top of a breath, `periodSeconds`, `yieldAboveDeg`) is a
  soft additive under every clip. Each breath's period is drawn from `periodSeconds`. A bone the playing clip already
  moves past `yieldAboveDeg` is left to the clip: D3's rest loops breathe on `Spine1`/`Spine2` themselves.
- **Variation:** the tolerances file loads next to the creature card. A one-shot draws its speed and amplitude per play,
  and its end is timed by that speed. An edge varies its speed only. The base loop draws a speed at each seam and eases
  to it over 0.5 s. Not varied yet: rest loops, locomotion, turns, mirror and phase.

---

## 4. WORLD — moved

The world format is [`world/SCENE_MANIFEST.md`](world/SCENE_MANIFEST.md) (one file, one writer); what the engine needs from it is [`engine/contracts/WORLD_REQUIREMENTS.md`](engine/contracts/WORLD_REQUIREMENTS.md). The avatar-era v1 world contract (its rooms, §4.1 wide room and §4.2 height grid) left with the v1 world path in V1.

---

## 5. Materials, shaders & the quality ladder (what makes it "UE5-ish" on a web engine)

We can't ship Nanite/Lumen on lite — but realism comes from **good PBR + lighting + contrast + motion**, and we have
all of those. Be honest about the tier:

| Lever | LITE 🟢 (web) | PRO 🟡 (web) | ULTRA 🔵 (Unity) |
|---|---|---|---|
| Materials | PBR metal-rough, normal, emissive, alpha; MToon for avatars | + detail/AO maps, anisotropy, clearcoat | URP/HDRP, full PBR, SSS |
| Lighting | 1 directional key + rim + low ambient; HDRI for worlds | + more dynamic lights, better shadow res | Lumen-style GI, area lights |
| Post-FX | (minimal) sRGB + ACES tonemap | **bloom, tonemap, mild SSAO, vignette, DoF** | full post stack, volumetrics |
| Cloth/hair | baked sway (companions) | runtime bone-chain sway for `.glb` | **Magica Cloth**, real garment sim |
| Particles/VFX | (none yet — see §6) | sprite/GPU particles at sockets | volumetric fire/smoke, decals |
| Geometry | lean (web GPU, runs beside a game) | higher budgets | high-poly, LODs |

**Implication for assets:** author **PBR-correct textures + clean topology + emissive where it sells the look**, and
keep one atlased material per asset. The same `.glb` then looks progressively better as the engine's PRO post-FX
and ULTRA path come online — **you don't re-author for tiers, you add `_pro/` variants where the budget genuinely changes.**

---

## 6. Special FX — tears, fire breath & "way more cool things" 🟡 (the VFX seam)

**Status today:** the engine has **no particle/VFX system** — only a brief lighting *flash* on big alerts and sprite
name-tags. So crying tears and dragon fire are **FORWARD**. But they're a *defined seam*: if you ship the hooks now,
the engine wires the VFX layer once and **every asset that follows the convention works**. Here's the contract.

### 6.1 The mechanism (how the engine will drive FX)

1. **Sockets** — add **named empty nodes** to the `.glb` at emission points, convention **`FX_<name>`**
   (parented to the right bone so they move with the motion): e.g. `FX_tearL`, `FX_tearR` (lower eyelids),
   `FX_muzzle` (dragon mouth), `FX_nose`, `FX_handL/HandR`. The engine spawns the effect *at the socket's live world transform.*
2. **Trigger binding** — an FX is fired by **a clip + a name**: either the engine binds `clip name → FX` (e.g.
   `react_fire_breath → fire`), or you drop a **named event marker** on a clip frame (🟡 `event:"fire@frame22"`) so
   the flame starts exactly on the exhale. Declare these in the sidecar.
3. **Optional FX mesh** — for lite you may ship a low-poly **flame-cone** or **tear-drop** mesh in the `.glb`,
   hidden by default, that the engine shows/hides on the event (cheapest path before GPU particles exist).
4. **Emissive + light cue** — drive an emissive material up (chest glow before a fire breath) and let the engine add a
   short point-light flicker (it already does atmosphere flashes).

### 6.2 Worked example — **avatar crying** ("tears into the scene")

- Author: `emote/cry` one-shot (head down, shoulder hitch, hand toward face) + ensure the model has a **`sad`** expression.
- Add sockets `FX_tearL` / `FX_tearR` at the lower eyelids.
- 🟡 Engine: on `emote/cry` (or a `mood:"sad"` say), spawn a thin **tear particle stream** from the sockets that falls
  under gravity, stretches, and fades on the floor — *tears that leave the face and hit the scene.*
- Tier: LITE = a couple of sprite/quad teardrops; PRO = GPU particle stream + slight refraction; ULTRA = volumetric + wet-face decal.
- **What the engine needs from you now:** the clip, the `sad` expression, the two sockets. That's it.

### 6.3 Worked example — **baby dragon breathes fire for every follower**

- Author: `react_fire_breath` (inhale wind-up → exhale → recover) + `FX_muzzle` socket at the mouth + (optional) a
  hidden flame-cone mesh + an emissive "throat glow" material the engine can ramp on the inhale.
- 🟡 Engine/brain: `alert(follow)` → companion intent → play `react_fire_breath` → spawn **fire VFX at `FX_muzzle`**
  on the exhale frame + a warm light flicker + a roar SFX. The existing **alert cooldown** prevents spam on
  a follow flood; intensity `level` scales a small puff (1 follower) vs a big plume (raid).
- Tier: LITE = animated flame-cone/sprite + emissive + light flash; PRO = GPU fire particles + dynamic light; ULTRA = volumetric fire + smoke + scorch decal.
- **What the engine needs now:** the clip, `FX_muzzle`, optional flame mesh, the emissive throat material. Ship those and the feature is "just wiring."

> **General pattern for "more cool things":** *a clip for the motion + an `FX_*` socket for the emission + a sidecar
> binding for when it fires.* Sparkles on a sub, hearts on a shoutout, smoke on a sneeze, dust on a landing — all the
> same three ingredients. Propose new ones; the engine grows one VFX layer that serves them all.

---

## 7. Sound — clip-synced SFX 🟡

Sound authors supply license-clean audio; the engine plays it. **Forward seam:** an asset can name **SFX cue points**
bound to clip events so motion and sound land together — `react_fire_breath` → `sfx_fire_roar` on the exhale frame;
each `fly_*` wing downbeat → `sfx_wingflap`; `hover_to_stand` → `sfx_thud`. Declare cues in the sidecar
(`"sfx": [{ "clip": "hover_to_stand", "frame": 8, "sound": "thud" }]`). TTS already drives the mouth (§2); this is the
*non-speech* foley layer that makes a companion feel physically present. The sound author supplies the named sounds; the
engine (🟡) plays them positionally on the cue.

---

## 8. The metadata sidecar — the fields the engine reads (cheat-sheet)

The engine acts on **declared metadata**, not guessed intent. Put these in `_variants.json` (clips) / `prop.json`
(props, companions) / `scene.json` (worlds):

```jsonc
// clip / companion-clip
{ "file": "...", "action": "walk", "variant": "walk", "level": 2,
  "loop": true, "ambient": false,
  "groundSpeed": 1.9, "airSpeed": null, "strideLength": 0.72, "cycleFrames": 32,
  "fx": [{ "socket": "FX_muzzle", "effect": "fire", "frame": 22 }],   // 🟡
  "sfx": [{ "sound": "wingflap", "frame": 6 }],                       // 🟡
  "tier": "lite" }                                                    // or under _pro/
// prop / companion  (collision: 🟢 CONSUMED — explicit footprint, else bbox-inferred; airborne never blocks)
//   anchors[].type → AFFORDANCE the engine classifies (sit/seat→sit · use/read/work→use · hold/grab/pickup→grab · lean · look)
//   anchors[].reach → INTERACTION-HEIGHT tier (floor/low/mid/high, §4.2) — picks the reach-clip variant; pos[1] = real surface Y
{ "id": "sofa", "kind": "prop", "tags": ["seat"], "collision": { "solid": true, "radius": 0.6 },
  "anchors": [ { "id": "seat", "type": "sit", "pos": [0, 0.45, 0.2], "clip": "sit_down" },
               { "id": "cushion", "type": "grab", "reach": "low", "pos": [0, 0.45, 0.1], "clip": "grab_low" } ] }
{ "id": "baby_dragon", "kind": "companion", "anchors": [],
  "airborne": true, "sockets": ["FX_muzzle","FX_nose"], "defaultClip": "fly_hover" }
// world (see §4)  — propSlots = 🟢 slot-aware prop placement
{ "spawn": {...}, "navBounds": {...}, "pointsOfInterest": [...], "camera": {...},
  "propSlots": [ { "id": "corner", "pos": [1.8,0,-1.2], "facing": 90, "accepts": ["seat"] } ] }
```

---

## 9. Delivery & verification (how your asset becomes "done")

1. Build to this contract; put LITE in the normal path, richer variants under `_pro/`.
2. Note what you made in the change's description (tris, KB, clips, what's new).
3. The asset is previewed in the real lite engine (a headless snapshot): it is revised with specifics, or it passes.
   **An asset isn't done until the engine passes it.**
4. If something here blocks your craft (a feature you need is 🟡), say so in an issue: the engine sequences the seam.

> **The bar:** when the snapshot looks like it belongs in a polished game — weighty motion, alive idles, clean blends,
> reactions that scale, a companion that feels like it's really in the room — that's the `pass`. Build for that.

---

*Maintained with the engine. If the renderer changes a number here (speeds, the 0.4 m airborne threshold, the
clip-name regex, required expressions), this doc is updated in the same change. Cross-refs: `engine/AVATAR_RENDER_QUALITY.md`.*
