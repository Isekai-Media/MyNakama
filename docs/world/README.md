# World

## What it does
The world is the place the companion lives in. The library ships two: the OBS world (`obs_stage_facecam`, an empty
stage with the streamer's face-cam box) and the Stone one (`obs_stage_stone`, a stone strip with the same box); see
[GALLERY.md](./GALLERY.md). A world gives the engine its ground, the perches the companion may stand, sit or sleep
on, its props, its obstacles and its camera, and its own tint keys light it by the hour.

## Main parts and how they talk
- **A world folder** (`library/worlds/<id>/`):
  - `world.glb` holds the geometry, in metres, +Y up, with baked lighting. An empty stage ships none.
  - `scene.json` is the scene manifest, and it is required.
  - `thumb.png` is an optional preview.

  The manifest (version 2) declares:
  - the stage extent, ground, depth band and spawn point;
  - perches, each with the postures it allows and what happens at each edge;
  - props, with their affordances and physics;
  - obstacles and the camera rig.
- **Lighting.** A world's `lighting.tintKeys` colour it by the hour; the Companion Studio's Dawn, Noon, Dusk and
  Night pick an hour. The engine's atmosphere presets live in code, not in the library.
  **Props** (`props/<id>/` in the library; the shipped library has none today) are placed by a world's manifest.
- **Discovery.** The daemon's asset library finds worlds and props and serves them to the panel
  (`daemon/src/avatar/library.ts`, `server/routes/avatar.ts`, `server/routes/stage.ts`).
- **Into the engine.** Before the engine uses a manifest, it checks it against the world requirements
  (`ui/src/avatar/contracts/world.ts`, `validateWorldForEngine`). The navigator then plans over its surfaces. See
  [engine](../engine/README.md). The OBS source loads a world by name (`ui/src/avatar/stageWorld.ts`,
  `pages/overlayScene.ts`).
- **Authoring.** Worlds are built in Blender by the scripts in `tools/world/blender/`, and exported to glTF following
  [PIPELINE.md](./PIPELINE.md).

## Where the code lives
`library/worlds/` (with `scene.schema.json`); `tools/world/blender/` (builders) and
`tools/world/manifest/` (validator); `packages/ui/src/avatar/contracts/world.ts`, `packages/ui/src/avatar/stageWorld.ts`;
`packages/daemon/src/avatar/library.ts`.

## How it is tested
Validate a manifest with `node tools/world/manifest/validate.mjs` before shipping it. The validator, obstacle, glow and
face-cam checks have tests in `tools/world/manifest/*.test.mjs`. The engine-side requirements are pinned by
[contracts/WORLD_REQUIREMENTS.md](../engine/contracts/WORLD_REQUIREMENTS.md) and its module test.

## Deeper docs
- [SCENE_MANIFEST.md](./SCENE_MANIFEST.md): the `scene.json` format.
- [ARCHITECTURE.md](./ARCHITECTURE.md), [PIPELINE.md](./PIPELINE.md).
- [AVATAR_ENVIRONMENT.md](./AVATAR_ENVIRONMENT.md), [GALLERY.md](./GALLERY.md).
- `library/worlds/README.txt`.

## Keep this page true
A change to how this pillar works updates this page in the same branch.
