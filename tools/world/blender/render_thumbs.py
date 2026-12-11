# Picker thumbs: thumb.png (512 x 512) for each world folder given. The tile shows the PLACE, never a companion (the
# dragon is not the mascot; more species will come). OBS stages sit on a soft checkerboard (transparent over the
# streamer's game); the desktop stage on a quiet desktop whose taskbar top is the ground line. A stage with
# ground.style none shows only the contact-shadow preview.
#   blender --background --factory-startup --python tools/world/blender/render_thumbs.py -- <world_dir> [...]
import json
import math
import os
import sys
import tempfile

import bpy
import numpy as np
from bpy_extras.object_utils import world_to_camera_view
from mathutils import Vector

sys.dont_write_bytecode = True
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from render_common import blender, no_stamp, shadow_disc, use_eevee  # noqa: E402

args = sys.argv[sys.argv.index('--') + 1:]
WORLDS = args
S = 512


def background(stage, gy):
    """gy: the ground line's height in the tile (0..1 from the bottom), so a desktop's taskbar top meets it."""
    y = np.linspace(1, 0, S)[:, None]                        # pixels run bottom-up
    if stage == 'desktop':                                   # a quiet desktop: dusk wallpaper, two windows, a taskbar
        top, bottom = np.array([0.90, 0.60, 0.48]), np.array([0.27, 0.33, 0.55])
        rgb = (bottom + (top - bottom) * (1 - y)[..., None] * np.ones((S, S, 1))).astype(np.float32)
        def box(x0, y0, x1, y1, c):
            rgb[int(y0 * S):int(y1 * S), int(x0 * S):int(x1 * S)] = c
        box(0.06, gy + 0.18, 0.62, 0.86, [0.12, 0.12, 0.15])
        box(0.06, 0.80, 0.62, 0.86, [0.17, 0.18, 0.23])
        box(0.40, gy + 0.08, 0.95, 0.70, [0.98, 0.98, 0.99])
        box(0.40, 0.64, 0.95, 0.70, [0.86, 0.88, 0.92])
        box(0.0, 0.0, 1.0, gy, [0.106, 0.122, 0.169])
        for k, c in enumerate(([0.31, 0.55, 0.96], [0.95, 0.70, 0.24], [0.22, 0.70, 0.42], [0.89, 0.35, 0.31])):
            box(0.37 + 0.07 * k, gy / 2 - 0.025, 0.42 + 0.07 * k, gy / 2 + 0.025, c)      # square icons
        return np.concatenate([rgb, np.ones((S, S, 1), np.float32)], axis=2)
    cy, cx = np.mgrid[0:S, 0:S] // 32
    light = ((cx + cy) % 2 == 0)[..., None]
    rgb = np.where(light, [0.91, 0.925, 0.945], [0.86, 0.875, 0.9]).astype(np.float32)
    return np.concatenate([rgb, np.ones((S, S, 1))], axis=2).astype(np.float32)


for world in WORLDS:
    meta = json.load(open(os.path.join(world, 'scene.json'), encoding='utf-8'))
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    use_eevee(scene)
    no_stamp(scene)                                          # no PC path, date or host rides in the tile
    scene.render.film_transparent = True
    scene.view_settings.view_transform = 'Standard'
    scene.render.resolution_x = scene.render.resolution_y = S
    scene.render.image_settings.file_format = 'PNG'
    scene.render.image_settings.color_mode = 'RGBA'
    if os.path.exists(os.path.join(world, 'world.glb')):
        bpy.ops.import_scene.gltf(filepath=os.path.join(world, 'world.glb'))
    height, target, pitch = 1.5, (0.0, 0.3, 0.0), 10
    if meta['ground']['style'] == 'none':
        shadow_disc((0, 0, 0), 0.32, 0.22, 0.55)                   # a stronger preview, so the tile reads
    cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam'))
    cam.data.sensor_fit = 'VERTICAL'
    cam.data.angle = math.radians(meta['camera']['fovDeg'])
    dist = height / (2 * math.tan(cam.data.angle / 2))
    p = math.radians(pitch)
    cam.location = blender((target[0], target[1] + dist * math.sin(p), target[2] + dist * math.cos(p)))
    cam.rotation_euler = (math.radians(90) - p, 0, 0)
    scene.collection.objects.link(cam)
    scene.camera = cam
    bpy.context.view_layer.update()
    gy = world_to_camera_view(scene, cam, Vector(blender((0, 0, 0)))).y
    tmp = os.path.join(tempfile.gettempdir(), f'nakama-world-thumb-{os.getpid()}.png')
    scene.render.filepath = tmp
    bpy.ops.render.render(write_still=True)
    img = bpy.data.images.load(tmp)
    fg = np.array(img.pixels[:], dtype=np.float32).reshape(S, S, 4)
    bpy.data.images.remove(img)
    os.remove(tmp)
    bg = background(meta['stage'], gy)
    a = fg[..., 3:4]
    comp = fg * a + bg * (1 - a)
    comp[..., 3] = 1
    out = bpy.data.images.new('thumb', S, S, alpha=True)
    out.pixels[:] = comp.ravel()
    out.filepath_raw = os.path.join(world, 'thumb.png')
    out.file_format = 'PNG'
    out.save()
    print('THUMB', out.filepath_raw)
