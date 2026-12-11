# World — the Blender → glTF pipeline (worlds, skies, props)

The working recipes for authoring the assets under `library/worlds` (and props,
when a world ships one). They live here, not in the library, so the data folder holds data only. The contract wins on conflict: [`../ENGINE_ASSET_CONTRACT.md`](../ENGINE_ASSET_CONTRACT.md)
§4 and [`SCENE_MANIFEST.md`](./SCENE_MANIFEST.md) (scene.json schema).
Recipes were proven in Blender 5.1. Folder formats: `library/*/README.txt`.

## 1. Export and lighting (all tiers)

- **Build context-free with bmesh** + `bpy.data.objects.new` + `collection.objects.link`
  (no `bpy.ops` reliance). Build meshes at **world coordinates** (`create_cube` → `ops.scale` →
  `ops.translate`) with the object at the origin: `shade(vert.co)` is then world-space, and the
  glTF origin lands at the avatar **spawn** ("world origin = floor at spawn" for free).
- **Export:** `bpy.ops.export_scene.gltf(filepath=..., export_format='GLB', use_selection=True,
  export_yup=True, export_apply=True, export_materials='EXPORT',
  export_draco_mesh_compression_enable=False, export_all_vertex_colors=True, export_extras=True,
  export_cameras=False, export_lights=False)`. Select the mesh + the `spawn`/`poi_*` empties;
  leave the thumbnail camera and lights deselected so they don't ship.
- **Lite "baked lighting" without a Cycles bake:** write per-vertex colours into a `FLOAT_COLOR`
  POINT attribute named `Col` (height gradient + distance haze + cheap noise) and drive Principled
  **Base Color from a `ShaderNodeVertexColor` (layer `Col`)**. `export_all_vertex_colors=True`
  ships it as `COLOR_0`; three.js multiplies it onto the white base, so the scene looks lit with
  **zero runtime lights**. ~80 KB GLB for a full stylized backdrop. (Ultra/hero: real Cycles bake
  or no bake at all, see §4.)
- **One shared vertex-colour material** (`M_room`) for all opaque geometry: bake each object's
  tint × warm cast × `shade(worldpos)` into `Col`. Only screen-swap surfaces and emissive
  windows/lamps get their own materials. Three materials for a furnished room; a big draw-call win.
- The export warning *"active Vertex Color will not be exported, not used in node tree"* is
  harmless: it fires only for objects whose material doesn't read `Col`.
- **Emissive via Principled:** set `inputs["Emission Color"]` + `inputs["Emission Strength"]`
  (> 1 exports as `KHR_materials_emissive_strength`); near-black base colour so only the emission
  shows. Emissive practicals (windows, lamps, screens, string lights) self-illuminate and give the
  engine bloom anchors.

## 2. Coordinates and conventions

- Model Z-up; `export_yup=True` maps Blender `(x, y, z) → glTF (x, z, −y)`. So Blender **+Z →
  glTF +Y (up)**, **+Y → glTF −Z (behind the avatar)**, **−Y → glTF +Z (toward the camera)**.
  Build the room with the back wall at Blender +Y, origin = spawn.
- `facing` 0° = glTF +Z (toward the camera). Seated POIs that face the camera = `facing 0`;
  looking at the back wall = 180; at a +X side-wall window = 90.
- **Empties export as glTF nodes** (no mesh): name them `spawn`, `poi_*`, `slot_*`, `anchor_*`
  and the engine reads their transforms; mirror the coordinates into the JSON too.
- **Prop anchors:** keep the JSON `pos` and the in-glb `anchor_*` empty in the same glTF Y-up
  space. `sit`: `pos.y = 0` and the clip handles seat height (the anchor is the floor spot plus a
  small forward offset). `use`: `pos.y` = the surface (contact) height. `hold`: the engine attaches
  to the hand. Stamp `reach` (floor/low/mid/high) and the true `pos[1]` on every use/lean/grab
  anchor; point **sustained** anchors (sit, lean) at the held **loop** clip (`sit_idle`, not the
  one-shot `sit_down`), because the engine loops the named clip.
- **Screen-swap convention:** the swappable face is its own named mesh, ~16:9 —
  `Chalkboard_Screen`, `Menu_Screen`, `Laptop_Screen`, `Art_Screen`, `Monitor_Screen`,
  `Backdrop_Screen`. The engine maps a live texture onto it (chat, code, art, logo).
- **Height families** the clips must cover: seats floor ~0.2 m (cushion, tatami, kneel), chair
  0.45 m (`chair`, `sofa`, `stool`, `ultra_armchair`), bed edge ~0.55 m, bar stool ~0.75 m;
  `use` surfaces 0.42 (`coffee_table_sq`), 0.72 (`low_table`), 0.75 (`desk`), ~0.95 m (counter).
  The engine picks the clip reach from the anchor's `pos.y`.

## 3. Worlds (lite)

- **The shipped worlds** are the two OBS stages, both from `tools/world/blender/build_obs_stages.py`
  (`blender --background --factory-startup --python tools/world/blender/build_obs_stages.py -- <library/worlds>`):
  `obs_stage_stone` is one stone strip (`ground_strip.py`, shape OBS: one mesh, one draw call, one
  unlit vertex-colour material, light baked flat, ~2.4k tris) with the face-cam box copied from
  `obs_stage_facecam`, which ships no `world.glb` at all. A rebuild reproduces the stone world's
  `scene.json` and `world.glb` byte for byte (checked 2026-12-10).
- **De-baked worlds (the rule for a room):** ship the world as floor + walls + fixed practicals
  (windows, art, rug) only; declare `propSlots` with `accepts` categories and facings; issue every
  piece of furniture as a standalone prop with collision and anchors. The engine's prop system
  composes them, so props are swappable and collision-correct.
- **Flat floors:** never `create_cube` + `subdivide_edges(use_grid_fill=True)` (it subdivides all
  six faces: a "flat slab" became 23k tris). Use `bmesh.ops.create_grid(x_segments, y_segments)`
  (30×10 ≈ 600 tris) and fake the lip with a vertex-Z taper. Walls need no subdivision: corner
  vertex colours already interpolate into a vertical gradient.
- **No-roof birdseye** rooms (open front, back + side walls) read cleanly from a ~45° pitch; a
  head-on set (a studio) reads better with camera mode `full` and a low pitch (~10°).
- **Enclosures:** detail inside an enclosing box is hidden by the box's camera-facing face. Build
  shelves and crates **open** (back + sides + planks, no front; slats with gaps) and set contents
  flush at the opening.
- Earlier experiments (the first avatar rooms, grassy_plains, cozy_classroom, sims_room, studio_set, office_desk,
  bedroom_cozy, garden_patio, reading_nook, tatami_room, rooftop_night and the ultra worlds
  cozy_loft, neon_arcade, cafe, zen) are **not in this repo**; their reusable tricks are kept here:
  - tatami floor: a dark base slab + tan tiles slightly inset (~0.02 m gap) and raised, so the
    base reads as the mat seams;
  - shoji wall: one emissive warm-paper slab (strength ~1.35) behind a grid of thin dark slats;
  - city skyline: dark tower boxes with a grid of small emissive window quads (~60 % lit) plus
    ~30 scattered tiny emissive quads as bokeh, all facing the camera; night bake with a dim cool
    key and low ambient (~0.32, towers ~0.18);
  - string lights: emissive icospheres on a catenary `z = top − amp·sin(πt)` between two posts;
  - raked sand (ultra): a fine grid with `z = base + amp·sin(x·freq)` (amp ~0.008, freq ~9);
  - natural rocks: `create_icosphere(subdiv 2)` + ±16 % per-vertex scale jitter + z × 0.7;
  - pendant lamps: a thin dark cord cylinder + an emissive `create_cone` shade (r1 > r2);
  - five-star caster base: `create_cone(segments=5)`.

## 4. Lite vs ultra

- **Lite** bakes lighting into vertex colours; the engine adds ~0 lights.
- **Ultra** does **not** bake: ship plain PBR (beveled furniture, procedural materials) and let
  the engine add realtime lights and shadows. Thumbnail lights are preview-only. Tag
  `"tier": "ultra"`. Ultra thumbnails: Cycles ~110 spp + denoise, AgX, a warm area key and soft
  front fill; frame close and low or the set reads empty.

## 5. Skies and atmospheres

The shipped library carries no atmosphere and no sky plate (the 11 library atmospheres left it on
2026-12-10). A world is lit by its own `lighting.tintKeys`; the Companion Studio's Dawn, Noon, Dusk
and Night pick an hour from them. The engine's built-in atmosphere presets live in code
(`packages/ui/src/avatar/atmospheres.ts`), not in the library. The recipes below are kept for a
future sky:

- **Equirect sky render:** empty scene, `cam.type = 'PANO'` (not `'PANORAMA'`), then
  `panorama_type = 'EQUIRECTANGULAR'` on **both** `cam.data` and `cam.data.cycles`; camera upright
  (`rot_x = 90°`) at eye height; Cycles 2048×1024; `image_settings.file_format = 'HDR'`. Set
  `view_transform = 'Raw'` before the render so no tone-map is baked in. Outdoor skies: a
  `MULTIPLE_SCATTERING` Sky Texture (~24 spp, ~0.8 MB); a low sun (~5.5°) plus higher
  `dust_density` reads as sunset, very high air/dust density with `sun_disc=False` as overcast.
- **Interior/directional moods ("ramp + dot hotspot"):** world shader `TexCoord.Generated →
  SeparateXYZ`; a vertical ColorRamp on Z for the base; plus a hotspot `normalize(Generated) ·
  lampDir → Clamp → POWER(k) → × gain → scale a colour → MixRGB ADD`. Higher k = smaller, sharper
  pool (k4 to k7). The hotspot direction encodes the light source (near the horizon = dawn sun,
  high = moon).
- **Thumbnails** (preview only, never in the `.hdr`): a physical sky blows to white under Standard
  → AgX, exposure ≈ −1.5; AgX desaturates warm sunsets → Standard, exposure ≈ −1.3; dark moods need a
  faint preview point light and a lifted exposure (+0.4 to +1.3).

## 6. Props (`props/<id>/` in the library: `prop.glb` + `prop.json`; the shipped library has none today)

- **Mixed materials are fine:** metal/wood vertex-baked, shades and screens emissive. Decor and
  light props carry `anchors: []` and `emissive: true` (`desk_lamp`, `floor_lamp`, `laptop`).
- **Explicit collision radius** for wide props (a 2 m sofa is a poor bounding-circle fit:
  `sofa` radius 0.95).
- **Two-beat props:** author multi-tier anchors on one asset; a back hutch/riser is the cheapest
  way to add a high `lean` anchor to a mid `use` surface (`desk`: use 0.75 m, lean ~0.96 m).
- **Recipes:**
  - soft prop (cushions, duvet, sofa): `create_cube` → scale → `bmesh.ops.bevel(offset 0.05,
    segments 3, profile 0.6, affect='EDGES')` → recalc normals → smooth; welt seam = darken `Col`
    with a gaussian around mid-height;
  - organic foliage: icosphere (subdiv 3) + squash/jitter + a DISPLACE modifier driven by a
    `VORONOI` texture with `texture_coords='GLOBAL'` (strength ≈ 0.045, `mid_level = 0`); apply
    via depsgraph (`bpy.data.meshes.new_from_object(obj.evaluated_get(depsgraph))`) **before**
    writing `Col`; bake a canopy with its own height range;
  - a disc facing a horizontal axis (clock): `create_cone(matrix=Matrix.Rotation(radians(90), 4, 'X'))`;
  - a strut between two points: a cylinder of length `|T−B|`, rotated by
    `(T−B).normalized().to_track_quat('Z','Y')`, moved to the midpoint (stool legs, tripods);
  - a torus handle: no `create_torus` exists — build the ring with `mesh.from_pydata`;
  - hinged lid: build in a local frame, one rotation (−20° leans back), then translate to the
    hinge; push the screen quad through the identical transform;
  - books: a cream page block + overhanging cover boards and spine (`oh ≈ 0.004`), one shared
    cover material with per-book colour baked into `Col`;
  - patterned flat textiles (rug): a fine grid coloured per vertex by ring distance
    `r = max(|x|/HW, |y|/HD)` (fringe/border/stripe/field) + a diamond medallion + ±6 % tone noise;
  - per-vertex panel colours interpolate (slightly jagged seams on the `ball`); use per-face
    colours or a small texture for crisp panels.
- **Colour:** AgX lightens and desaturates; bake fabric ~20 % darker/more saturated than the target.

## 7. Render gotchas (Blender 5.1)

- The EEVEE engine id is `'BLENDER_EEVEE'` (`'BLENDER_EEVEE_NEXT'` raises).
- Aim a camera with `(target − cam.location).to_track_quat('-Z', 'Y').to_euler()`; the camera
  looks down −Z, up +Y.
- Thumbnail: 512², EEVEE, a soft sun + light-blue world at the Standard view transform shows the
  baked vertex colours true.

## 8. Open questions for the engine

- A `"sky": "transparent"` world relies on no sky/ceiling geometry: the lite loader must clear the
  background to alpha.
- Vertex-colour worlds need `COLOR_0` honoured on import (three.js does this when present).
- A world may tag a default `atmosphere` id (a built-in preset) in scene.json; the shipped worlds tag none.
- The engine may want to hide camera-facing walls (Sims-style) in birdseye rooms.
