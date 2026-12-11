# Avatar Environment — lighting, atmosphere, shadows & the "world" wow

> **Historical (2026-12-07).** The humanoid avatar this note describes is not in V1: its model, its clips and the code that played them left Nakama on 2026-12-07. The note is kept for its reasoning; the companions as they are today live in [the animation pillar](../animation/README.md).

> Where atmosphere comes from (engine vs Blender), what's possible in the **free
> lite tier (three.js)** vs the **paid ultra tier (Unity)**, what's compatible
> with the **transparent OBS overlay**, and the roadmap toward "the AI avatar
> goes to its own world." Companion to
> [`AVATAR_ARCHITECTURE.md`](../engine/AVATAR_ARCHITECTURE.md).

---

## 0. Who does what (the key mental model)

| Concern | Owner | Notes |
|---|---|---|
| **Lighting / atmosphere / shadows** | **The ENGINE** (lite three.js or ultra Unity), at runtime | NOT the `.vrma`. Re-lit live; configurable per persona/scene. |
| **Motion** (idle, gestures, reactions) | `.vrma` clips (Blender pipeline) | Bones + blendshapes only — carries no lighting. |
| **The model** (geometry, MToon materials, spring-bone hair) | Blender → `.vrm` | The materials *respond* to engine lights; spring bones react to motion. |
| **World / scene geometry, props** (rooms, furniture, the alert "sign", a ball) | Blender → `.glb` | Optional assets the engine places + lights. The "world behind the avatar." |

**So the lighting question answered directly:** the flashlight-under-the-chin
scary face, sunny vs dark, light direction — all **engine, at runtime**, *not*
something Blender bakes into the `.vrma`. It's only a "dual effort" in that
Blender supplies the **model + any world/prop geometry**, and the engine
**lights and renders** it. The model should **not** bake real lights
into the model (one possible exception: cheap baked ambient-occlusion vertex
shading for depth — a Blender task — but real, directional, animatable light is
the engine's job).

---

## 1. Lighting — fully doable in the lite tier today

three.js (lite) gives us every light type, and VRM **MToon** (toon) materials
respond to them:

| Light | Use | "Wow" example |
|---|---|---|
| **Ambient / Hemisphere** | base fill, sky/ground tint | overall mood (warm vs cold) |
| **Directional** | the "sun" — a *direction* | sunny side-light, long key light |
| **Point** | a bulb at a *position* | a lamp, a campfire glow |
| **Spot** | cone from a position + direction | **the flashlight-under-the-chin horror face**, a stage spotlight |

The flashlight effect = a **SpotLight (or PointLight) below the face pointing
up**, warm/dim, ambient pulled down. Pure engine, runs in the lite overlay,
keeps the background transparent.

### Mood presets (planned config)

Extend `PersonaConfig.avatar` with a `lighting` block — a named preset plus
optional custom lights — so streamers pick an atmosphere without touching code:

```ts
avatar.lighting = {
  preset: 'studio' | 'soft' | 'sunset' | 'night' | 'horror_uplight' | 'rim' | 'neon' | 'custom',
  custom?: Array<{ type:'dir'|'point'|'spot'|'ambient'|'hemi';
                   color:string; intensity:number;
                   position?:[number,number,number]; target?:[number,number,number];
                   angle?:number /*spot cone*/ }>,
  exposure?: number,         // tone-mapping
  rimLight?: boolean,        // back-light to separate the avatar from a busy game bg
};
```

Presets are just bundles of lights the renderer builds. **Event-reactive
lighting** rides on the existing brain: a sub → a warm glow flash, a raid →
a strobe, a scary beat → swap to `horror_uplight`. Cheap, big payoff.

### Why this matters over a busy game background

A **rim/back light** (a thin bright edge) separates the avatar from whatever's
behind it in OBS, so it never looks "pasted on." This alone is a noticeable
quality jump and is lite-tier free.

---

## 2. Shadows & the transparent-overlay constraint

The live overlay is **transparent** (composites over your game capture), so:

- **Lighting the character → always fine** (the background stays transparent; only the avatar's shading changes). ✅ overlay-compatible.
- **A full environment/skybox behind → NOT for the live overlay** (it would occlude the game). ✅ only in **Scene mode** (§4).
- **Contact shadow on the "ground"** → there's no visible ground over the game. Options: a **shadow-catcher** (an invisible plane that shows *only* the shadow, giving a soft contact shadow under the avatar — looks grounded without hiding the game) or **self-shadowing** (the avatar casts shadows on itself for depth). Both are real-time shadow maps with a perf cost → **ultra by default, optional on lite**.

| | Lite (three.js) | Ultra (Unity) |
|---|---|---|
| Lights (dir/point/spot/ambient) | ✅ | ✅ |
| MToon response, rim light, mood presets | ✅ | ✅ |
| Real-time shadows | optional (perf-gated) | ✅ full |
| Shadow-catcher contact shadow | ✅ (cheap plane) | ✅ |
| Bloom / tone-map / color-grade post | ✅ (cheap) | ✅ full stack (AO, DOF, bloom, grade) |
| Volumetric light / god rays | ✗ | ✅ |
| Cloth (Magica) | ✗ (spring bones only) | ✅ |

The same `lighting` config drives both tiers; ultra just renders it richer.

---

## 3. Controls (shipped) — standard 3D-editor scheme

The Studio model viewer now uses the editor-standard scheme so you can inspect
the model properly:

- **Left-drag on the model** → spin the character (spring bones swing the hair on a fast fling). On the background it does nothing.
- **Right-drag** → orbit the camera around the model.
- **Middle-drag** → pan the camera.
- **Wheel** → zoom (clamped).

(The OBS overlay keeps a fixed framing — no controls — so nothing moves on
stream.)

---

## 4. The "avatar goes to its own world" — the agentic wow (future)

This is the big one, and it **is** overlay-compatible as a distinct mode:

- **Live mode** (today): transparent overlay, just the lit avatar over your game.
- **Scene / Break mode** (future): the overlay becomes a **full-screen opaque 3D world** the avatar inhabits — a "BRB" / intermission screen where the AI avatar *lives*. Themed rooms (cozy bedroom, sci-fi bridge, fantasy glade) that Blender authors as `.glb`; the avatar roams, sits, looks around; lighting sets time-of-day/weather; the camera does gentle cinematic moves.

Why it's a wow: while you take a break, viewers watch a **genuinely agentic AI
character existing in its own space** — not a static "BRB" card. Tie it to the
co-host's voice/personality and it's the clip that sells the product.

Build path: it reuses everything — the renderer, the control channel, the
brain. Scene mode just (a) turns the background opaque, (b) loads a world `.glb`,
(c) widens the camera, (d) lets the avatar navigate (the locomotion clip set
+ simple waypoints). Ultra adds real shadows/volumetrics
for cinematic quality.

---

## 5. More engine "wow" ideas (lite-friendly unless noted)

- **Event-reactive lighting** (sub glow, raid strobe, scary uplight) — cheap, high impact.
- **Rim/back light** to pop the avatar off the game — free quality win.
- **Bloom + tone-mapping** post for a polished, "lit" look — cheap on lite.
- **Reflections** via a cheap env-map for shiny materials (eyes, accessories).
- **Particle accents** (confetti on a raid, sparkles on a sub) — cheap sprites.
- **Shadow-catcher contact shadow** so the avatar feels grounded — optional lite.
- **Multiple co-hosts in one Scene** (the "show") — clippable banter. (ultra-leaning for perf.)
- **Day/night + weather** in Scene mode — atmosphere over time.
- **Volumetric god rays / DOF** — ultra only, for the cinematic break screens.

---

## 6. What the character / Blender side provides (and doesn't)

**Provides:**
- The `.vrm` with **MToon materials** (so lights read correctly) + **spring-bone hair/skirt** (so motion + spin swing it).
- `.vrma` motion clips.
- *(For Scene mode, later)* world `.glb` rooms + prop `.glb`s (the sign, a chair…), and optionally cheap **baked AO** on the model for free depth.

**Does NOT provide:** real lighting, shadows, or post — those are the engine's
runtime job and must stay swappable per persona/scene/event. Blender lighting is
authoring-preview only; it is not shipped.

---

## 7. Roadmap (suggested, fits the existing tiers)

1. ~~Lite lighting presets + rim light~~ ✅ **SHIPPED** — `atmosphere` command +
   built-in presets (studio/soft/sunset/night/neon/horror-uplight, incl. the
   flashlight-under-chin spot) + a Studio "Atmosphere" picker. Transparent-sky,
   overlay-safe. (The library atmospheres that merged on top left on 2026-12-10.)
2. **Event-reactive lighting** via the brain (sub → warm flash, raid → strobe,
   scary beat → swap to `horror`). Reuses the shipped `atmosphere` command.
3. **HDRI / env-map** ambient + reflections (RGBELoader + PMREMGenerator) from
   an atmosphere's `sky.hdr`.
4. **Shadow-catcher contact shadow** (optional, perf-gated).
5. **Scene / Break mode** v1 — load a world `.glb` behind the avatar, camera
   modes (orbit/birdseye), nav to points-of-interest + ambient behaviors when
   chat is quiet (per [`SCENE_MANIFEST.md`](./SCENE_MANIFEST.md)). Needs Blender world assets.
6. **Ultra polish** (Unity C5): real-time shadows, volumetrics, full post, cloth.

**Last updated:** controls + **lighting/atmosphere presets shipped** (engine
rig swappable at runtime via the `atmosphere` command + Studio picker). Worlds
storage + Blender brief landed; Scene mode + spatial behaviors are next (need
the Blender world assets to test against).
