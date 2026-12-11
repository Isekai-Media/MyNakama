WORLDS — the places the avatar or companion lives. One folder per world.

  worlds/<id>/
    world.glb       geometry  (meters, +Y up, baked lighting for lite); an empty stage ships none
    scene.json      REQUIRED  the scene manifest (v2: stage, ground, perches, props, camera rig, tint)
    thumb.png       optional  512x512 preview

scene.json format (manifest v2 companion stages; v1 = avatar worlds): docs/world/SCENE_MANIFEST.md
  validate before shipping: node tools/world/manifest/validate.mjs
Authoring recipes (export flags, baked vertex-colour lighting, axes): docs/world/PIPELINE.md
Lite budget: <=150k tris, <=25 materials, BAKED lighting, <=2K textures.
sky: "transparent" (blend over desktop/game) | "skybox" | "color".

THE LIBRARY (2026-12-10): two worlds ship, obs_stage_facecam (the OBS world: empty, transparent, one face-cam box)
  and obs_stage_stone (the Stone one: a stone strip with the same box). Both are OBS stages built by
  tools/world/blender/build_obs_stages.py; neither has a season variant or a lookout (nothing to climb), so the dawn
  there is the tint alone. The other worlds' authoring sources live outside the public repo.
