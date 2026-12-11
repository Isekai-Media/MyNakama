# Build the OBS stages (manifest v2, stage obs): library/worlds/obs_stage_<style> for grass, stone, cloud, snow,
# wood (a thin strip, its bank and fringe from ground_strip.py, shape OBS: one mesh, one draw call, one unlit
# vertex-colour material, the same tint keys). One world per style because the frozen format holds one ground.style
# per manifest: the streamer's setting is the world id, the daemon's discovery and per-world thumb.png serve the
# picker, and every folder ships on its own. All six manifests come from TEMPLATE below, so they cannot drift.
#   blender --background --factory-startup --python tools/world/blender/build_obs_stages.py -- <library/worlds>
import json
import os
import sys

import bpy

sys.dont_write_bytecode = True                          # no __pycache__ in docs/
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from ground_strip import OBS, build_strip  # noqa: E402
from meadow_common import export_glb, unlit_material  # noqa: E402

ROOT = sys.argv[sys.argv.index('--') + 1]
# the overlay family's day (2026-10-16 night tuning): a gentle, low-saturation blue night held from 0 to 4 h; the world sits
# over the user's screen, which does not dim, so night is a soft dim (luminance ~0.71), never a dark filter
TINT = [{"hour": 0, "color": "#a9b4dc"},
        {"hour": 4, "color": "#a9b4dc"},
        {"hour": 6, "color": "#ffd9b8"},
        {"hour": 9, "color": "#fff4e6"},
        {"hour": 13, "color": "#ffffff"},
        {"hour": 18, "color": "#ffcf9e"},
        {"hour": 20, "color": "#d9b8d0"},
        {"hour": 21.5, "color": "#bcc4e4"},
        {"hour": 24, "color": "#a9b4dc"}]
PARALLAX = {"maxOffsetM": 0.15, "follows": "companion", "maxAngleDeg": 1.45}   # a touch: the camera orbits <= 0.15 m toward the companion
OBS_STYLES = ('grass', 'stone', 'cloud', 'snow', 'wood')   # the format's ground styles
LABEL = {'grass': 'OBS Stage - Grass', 'stone': 'OBS Stage - Stone', 'cloud': 'OBS Stage - Cloud',
         'snow': 'OBS Stage - Snow', 'wood': 'OBS Stage - Wood'}


def manifest(style, note):
    return {
        "manifestVersion": 2,
        "name": LABEL[style],
        "tier": "lite",
        "stage": "obs",
        "extent": {"x": [-2, 2], "yMax": 2.2},
        # one ground line for the whole family (0.05): a style switch never moves the companion, and the near lane's
        # feet and shadow stay in frame (render-checked 2026-10-16: at 0.03 the near lane's feet left the frame)
        "ground": {"style": style, "screenFraction": 0.05},
        # the strip top runs z -0.35..0.35: the band stays 5 cm inside it, so feet never hang over the lip
        "depthBand": {"near": 0.3, "far": -0.3, "lanes": {"front": 0.2, "back": -0.2}},
        "spawn": {"pos": [0, 0, 0], "facing": 0},
        # pitch 0 until the engine's stage asks for one; parallax, since a strip has depth to slide
        "camera": {"fovDeg": 28, "pitchDeg": 0, "parallax": PARALLAX},
        "lighting": {"kind": "baked-flat", "tintKeys": TINT},
        "contactShadow": {"opacity": 0.3, "softness": 0.6},
        "sky": "transparent",
        "notes": note,
    }


# The face cam (C, 2026-11-30; a hand test in the stone world: "Can you sit on top of the face cam?"): these styles carry
# obs_stage_facecam's contract (the adjustable box, its following top, the facecam_* spots), read from that world's own
# scene.json so the pieces are shared, never forked. The spawn stays the style's own (the middle of the strip).
WITH_FACECAM = ('stone',)
FACECAM_NOTE = (" Face cam (2026-11-30): this world carries obs_stage_facecam's face-cam box (facecam, adjustable: "
                "facecamRect), its top facecam_top (follows: facecam) and the spots facecam_perch and "
                "facecam_lookout, copied from obs_stage_facecam/scene.json; the box stands on the strip and nothing "
                "draws it. SCENE_MANIFEST.md § The face-cam box, § The adjustable face-cam.")


def with_facecam(data):
    with open(os.path.join(ROOT, 'obs_stage_facecam', 'scene.json'), encoding='utf-8') as f:
        cam = json.load(f)
    pieces = {"perches": [p for p in cam["perches"] if p.get("follows") == "facecam"],
              "obstacles": [o for o in cam["obstacles"] if o.get("adjustable") == "facecamRect"],
              "spots": [s for s in cam["spots"] if s["id"].startswith("facecam_")]}
    out = {}
    for k, v in data.items():
        out[k] = v
        if k == "spawn":
            out.update(pieces)
    out["notes"] += FACECAM_NOTE
    return out


def write_json(folder, data):
    os.makedirs(folder, exist_ok=True)
    with open(os.path.join(folder, 'scene.json'), 'w', encoding='utf-8', newline='\n') as f:
        f.write(json.dumps(data, indent=2, ensure_ascii=False) + '\n')


FAMILY = ("The OBS stage family (2026-10-16): obs_stage_<grass|stone|cloud|snow|wood>, one world per ground style; "
          "the library ships the stone one beside the empty face-cam stage (obs_stage_facecam). The streamer's world "
          "setting is the world id; each folder's thumb.png is its picker tile. Built by "
          "tools/world/blender/build_obs_stages.py.")

for style in OBS_STYLES:
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.context.preferences.filepaths.save_version = 0
    mb = build_strip(style, OBS)
    ob = mb.build(f'Ground_{style}', unlit_material(f'M_strip_{style}'))
    folder = os.path.join(ROOT, f'obs_stage_{style}')
    os.makedirs(folder, exist_ok=True)
    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(folder, f'obs_stage_{style}.blend'))
    export_glb(os.path.join(folder, 'world.glb'), [ob])
    doc = manifest(style, FAMILY + f" Style {style}: world.glb is one strip (Ground_{style}, {mb.tris} tris, "
               "one draw call, one unlit vertex-colour material, light baked flat, no textures), top at y = 0 from z -0.35 "
               "to 0.35 (the depth band +/-0.3), x +/-16 m (any stage up to 2160p at the default companion size shows it "
               "edge to edge; tones repeat every 32 m so the engine may tile it wider), its bank falling to y -2 so the "
               "frame's bottom is never empty.")
    write_json(folder, with_facecam(doc) if style in WITH_FACECAM else doc)
    print(f'ASSET obs_stage_{style}: tris={mb.tris} materials=1 draw_calls=1')
