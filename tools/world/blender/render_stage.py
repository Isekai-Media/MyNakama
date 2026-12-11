# Images decide: render a companion stage from the engine's camera rig and lay it over backdrops.
#   blender --background --factory-startup --python tools/world/blender/render_stage.py -- \
#        <world_dir> <out_dir> <companion.glb> <metres_per_unit> [extra_prop.glb@x,y,z ...] [options]
# Options: --backdrops=<dir> (default: the world's own backdrop_*.jpg)  --only=<text> (backdrops whose name holds it)
#          --ground-frac=<f> (override ground.screenFraction: the desktop's taskbar top)  --ledge=<fx>,<fy> (one more
#          companion standing on a window top at that screen fraction, stage plane)  --parallax (also render the rig
#          at -max and +max parallax at 1280x720 and print the near/far lane slide in pixels)  --px=<n> (the companion's
#          on-screen height, default 120)  --spots=<x,y,z,yaw,clip;...> (stand the companion at these spots in these
#          poses instead of the lanes)  --tint-sheet (a 3x2 sheet at 720p: the world and its backdrop multiplied by the
#          tint at six hours from lighting.tintKeys)  --tint-frame=<hour> (one full-size 720p frame at that hour)  --tint-hours=<h,h,...> (six hours)  --companion-share=<0..1> (the
#          companion takes that share of the tint: the night ask). Only a world's own sky plate (backdrop_sky_*) takes the
#          tint; a game or desktop plate stands for the user's screen. The shadow's strength follows the tint's brightness.
# The rig follows docs/engine/contracts/STAGE.md: the companion is companionHeightPx = 120 tall on the stage plane at
# every stage size, fovDeg/pitchDeg come from scene.json, y = 0 lands at the ground line. Parallax ORBITS the camera
# by up to camera.parallax.maxOffsetM around the stage-plane centre (that plane stays put; nearer and farther things
# slide against it). Companion copies stand in the near lane, the far lane and on the first perch; the disc under
# each is a PREVIEW of the engine's contact shadow. Outputs: <world>_stage_*.png, <world>_over_*.png, <world>_par*.png
import json
import math
import os
import sys

import bpy
import numpy as np
from bpy_extras.object_utils import world_to_camera_view

sys.dont_write_bytecode = True
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from render_common import blender, shadow_disc, use_eevee  # noqa: E402

raw = sys.argv[sys.argv.index('--') + 1:]
opt = dict(a[2:].split('=', 1) if '=' in a else (a[2:], '1') for a in raw if a.startswith('--'))
args = [a for a in raw if not a.startswith('--')]
WORLD, OUT, COMPANION, MPU = args[0], args[1], args[2], float(args[3])
EXTRA = [a.split('@') for a in args[4:]]
BACKDROPS = opt.get('backdrops', WORLD)
TAG = os.path.basename(os.path.normpath(WORLD))
COMPANION_PX = int(opt.get('px', 120))
TAG = TAG + ('' if COMPANION_PX == 120 else f'_{COMPANION_PX}px')
meta = json.load(open(os.path.join(WORLD, 'scene.json'), encoding='utf-8'))
FRAC = float(opt['ground-frac']) if 'ground-frac' in opt else meta['ground']['screenFraction']
os.makedirs(OUT, exist_ok=True)

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
use_eevee(scene)
scene.render.film_transparent = True
scene.view_settings.view_transform = 'Standard'
scene.render.image_settings.file_format = 'PNG'
scene.render.image_settings.color_mode = 'RGBA'
scene.world = bpy.data.worlds.new('w')
scene.world.color = (0.35, 0.35, 0.38)


def import_glb(path):
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=path)
    return [o for o in bpy.data.objects if o not in before]


WORLD_OBJS = []
if os.path.exists(os.path.join(WORLD, 'world.glb')):          # obs_stage_facecam ships no geometry
    WORLD_OBJS += import_glb(os.path.join(WORLD, 'world.glb'))
for path, pos in EXTRA:
    objs_ = import_glb(path)
    WORLD_OBJS += objs_
    for o in objs_:
        if o.parent is None:
            o.location = blender([float(v) for v in pos.split(',')])

# the companion, posed at its base loop's first frame, scaled from model units to metres
objs = import_glb(COMPANION)
for o in [o for o in objs if o.type == 'MESH' and o.name.lower().startswith('icosphere')]:
    bpy.data.objects.remove(o)
rig = next(o for o in bpy.data.objects if o.type == 'ARMATURE')
act = next((a for a in bpy.data.actions if a.name.startswith('stand_idle')), None)
if act:
    rig.animation_data_create()
    rig.animation_data.action = act
    scene.frame_set(int(act.frame_range[0]))
rig.scale = (MPU, MPU, MPU)
body = next(o for o in bpy.data.objects if o.type == 'MESH' and o.parent == rig)
ev = body.evaluated_get(bpy.context.evaluated_depsgraph_get())
zs = [(ev.matrix_world @ v.co).z for v in ev.to_mesh().vertices]
ev.to_mesh_clear()
standing_m = max(zs) - min(zs)
print(f'COMPANION standing height {standing_m:.4f} m')
OPACITY = meta['contactShadow']['opacity']


COMPANION_OBJS, SHADOW_OBJS = [], []


def pose(r, clip):
    """Give one companion copy its own clip (Blender 5: an action plus its slot), held at the scene frame."""
    action = bpy.data.actions.get(clip) or next((x for x in bpy.data.actions if x.name.startswith(clip)), None)
    if action is None:
        print(f'WARN no clip {clip}; keeping stand_idle')
        return
    r.animation_data_create()
    r.animation_data.action = action
    if hasattr(r.animation_data, 'action_slot') and getattr(action, 'slots', None):
        r.animation_data.action_slot = action.slots[0]


def place(pos, yaw_deg, first=False, clip=None):
    """Stand a companion (the original, or a copy sharing its mesh) at a glTF point, with its shadow preview."""
    r = rig
    if not first:
        r = rig.copy()
        scene.collection.objects.link(r)
        b = body.copy()
        b.parent = r
        b.modifiers[0].object = r
        scene.collection.objects.link(b)
    r.location = blender(pos)
    r.rotation_mode = 'XYZ'                                    # the glTF importer leaves it QUATERNION
    r.rotation_euler = (0, 0, math.radians(yaw_deg))
    if clip:
        pose(r, clip)
    COMPANION_OBJS.extend([r] + [c for c in r.children])
    SHADOW_OBJS.append(shadow_disc(pos, 0.26, 0.2, OPACITY))


band = meta['depthBand']
if 'spots' in opt:                                            # the companion at named spots, each in its own pose
    for k, spot in enumerate(opt['spots'].split(';')):
        x, y, z, yaw, clip = spot.split(',')
        place((float(x), float(y), float(z)), float(yaw), first=(k == 0), clip=clip)
else:
    place((-0.5, 0, band['near']), 20, first=True)           # near lane
    place((0.6, 0, band['far']), -20)                         # far lane
if meta.get('perches') and 'spots' not in opt:
    pr = meta['perches'][0]
    place(((pr['x'][0] + pr['x'][1]) / 2, pr['y'], (pr['z'][0] + pr['z'][1]) / 2), -35)

sun = bpy.data.objects.new('sun', bpy.data.lights.new('sun', 'SUN'))
sun.data.energy = 3.0
sun.rotation_euler = (math.radians(50), math.radians(-25), math.radians(-30))
scene.collection.objects.link(sun)

cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam'))
cam.data.sensor_fit = 'VERTICAL'
cam.data.angle = math.radians(meta['camera']['fovDeg'])
cam.data.clip_start, cam.data.clip_end = 0.05, 200
scene.collection.objects.link(cam)
scene.camera = cam
PITCH = math.radians(meta['camera']['pitchDeg'])
PAR = meta['camera'].get('parallax', {}).get('maxOffsetM', 0.0)


def rig_camera(h, offset=0.0):
    """The engine's rig for a stage `h` px tall; offset = the parallax orbit (metres along x, aimed back at centre)."""
    hm = h * standing_m / COMPANION_PX                         # visible height on the stage plane, metres
    dist = hm / (2 * math.tan(cam.data.angle / 2))
    cy = (0.5 - FRAC) * hm
    cam.location = blender((offset, cy, dist))
    cam.rotation_euler = (math.radians(90) - PITCH, 0, math.atan2(offset, dist))
    return hm, dist


ledge = None
if 'ledge' in opt:                                            # a window top at a screen fraction, on the stage plane
    fx, fy = (float(v) for v in opt['ledge'].split(','))
    hm0, _ = rig_camera(720)
    ledge = (fx, fy)
    place(((fx - 0.5) * hm0 * 16 / 9, (fy - FRAC) * hm0, 0.0), 0)


def load_rgba(path, w, h):
    img = bpy.data.images.load(path)
    if tuple(img.size) != (w, h):
        img.scale(w, h)
    a = np.array(img.pixels[:], dtype=np.float32).reshape(h, w, 4)
    bpy.data.images.remove(img)
    return a


def compose(fg_path, w, h, suffix):
    fg = load_rgba(fg_path, w, h)
    for name in sorted(os.listdir(BACKDROPS)):
        if not (name.startswith('backdrop_') and name.endswith('.jpg') and f'{w}x{h}' in name and opt.get('only', '') in name):
            continue
        bg = load_rgba(os.path.join(BACKDROPS, name), w, h)
        a = fg[..., 3:4]
        comp = fg * a + bg * (1 - a)
        comp[..., 3] = 1
        out = bpy.data.images.new('comp', w, h, alpha=True)
        out.pixels[:] = comp.ravel()
        out.filepath_raw = os.path.join(OUT, f'{TAG}_{suffix}_{name[:-4]}.png')
        out.file_format = 'PNG'
        out.save()
        bpy.data.images.remove(out)


def render(w, h, offset, suffix):
    scene.render.resolution_x, scene.render.resolution_y, scene.render.resolution_percentage = w, h, 100
    path = os.path.join(OUT, f'{TAG}_{suffix}_{w}x{h}.png')
    scene.render.filepath = path
    bpy.ops.render.render(write_still=True)
    compose(path, w, h, suffix)


for w, h in [(1280, 720), (1920, 1080)]:
    hm, dist = rig_camera(h)
    render(w, h, 0.0, 'over')
    print(f'RENDER {w}x{h}: visible {hm * 16 / 9:.2f} x {hm:.2f} m, camera {dist:.2f} m back, {(0.5 - FRAC) * hm:.2f} m up, '
          f'pitch {math.degrees(PITCH):.0f}, parallax {PAR} m')

if 'parallax' in opt and PAR > 0:
    def slide(z):
        """Screen-x shift (px at 1280x720) of a point at depth z between the -max and +max orbits."""
        xs = []
        for s in (-PAR, PAR):
            rig_camera(720, s)
            bpy.context.view_layer.update()
            xs.append(world_to_camera_view(scene, cam, __import__('mathutils').Vector(blender((0, 0, z)))).x * 1280)
        return xs[1] - xs[0]
    for z, label in ((band['near'], 'near lane'), (0.0, 'stage plane'), (band['far'], 'far lane')):
        print(f'PARALLAX {label} z {z:+.2f}: slides {slide(z):+.1f} px across the full orbit (1280x720)')
    for k, s in (('minus', -PAR), ('plus', PAR)):
        rig_camera(720, s)
        render(1280, 720, s, f'par_{k}')

if 'tint-sheet' in opt or 'tint-frame' in opt:
    keys = meta['lighting'].get('tintKeys') or [{'hour': 0, 'color': '#ffffff'}, {'hour': 24, 'color': '#ffffff'}]

    def tint_at(hour):
        rgb = lambda c: np.array([int(c[i:i + 2], 16) / 255 for i in (1, 3, 5)], np.float32)
        for a_, b_ in zip(keys, keys[1:]):
            if a_['hour'] <= hour <= b_['hour']:
                t = (hour - a_['hour']) / max(1e-6, b_['hour'] - a_['hour'])
                return rgb(a_['color']) * (1 - t) + rgb(b_['color']) * t
        return rgb(keys[-1]['color'])

    rig_camera(720)
    scene.render.resolution_x, scene.render.resolution_y, scene.render.resolution_percentage = 1280, 720, 100

    def pass_of(visible, name):
        for o in scene.objects:
            if o.type in ('MESH', 'ARMATURE', 'EMPTY'):
                o.hide_render = o not in visible
        path = os.path.join(OUT, f'{TAG}_{name}_1280x720.png')
        scene.render.filepath = path
        bpy.ops.render.render(write_still=True)
        return load_rgba(path, 1280, 720)

    world_px = pass_of(set(WORLD_OBJS), 'tintworld')
    shadow_px = pass_of(set(SHADOW_OBJS), 'tintshadow')
    comp_px = pass_of(set(COMPANION_OBJS), 'tintcompanion')
    share = float(opt.get('companion-share', 0))
    hours = [float(h) for h in opt.get('tint-hours', '0,5.5,8,13,17.5,19.5').split(',')]
    if 'tint-frame' in opt:                                    # one full-size frame at that hour (e.g. the dawn)
        hours = [float(opt['tint-frame'])]
    sky = next((n for n in sorted(os.listdir(BACKDROPS)) if n.startswith('backdrop_') and '1280x720' in n and opt.get('only', '') in n), None)
    bg = load_rgba(os.path.join(BACKDROPS, sky), 1280, 720) if sky else np.zeros((720, 1280, 4), np.float32)
    tiles = []
    sky_tinted = bool(sky and sky.startswith('backdrop_sky_'))
    for hour in hours:
        t = np.concatenate([tint_at(hour), [1.0]])
        lum = float(0.2126 * t[0] + 0.7152 * t[1] + 0.0722 * t[2])
        a_ = world_px[..., 3:4]
        frame = world_px * t * a_ + (bg * t if sky_tinted else bg) * (1 - a_)   # the world (and its own sky) take the tint
        s_ = shadow_px[..., 3:4] * lum
        frame = shadow_px * s_ + frame * (1 - s_)                  # the shadow's strength follows the tint's brightness
        c_ = comp_px[..., 3:4]
        ct = 1 - share + share * t                                 # the companion takes its share of the tint
        frame = comp_px * ct * c_ + frame * (1 - c_)
        frame[..., 3] = 1
        tiles.append(frame if 'tint-frame' in opt else frame[::2, ::2])
    if 'tint-frame' in opt:
        out = bpy.data.images.new('frame', 1280, 720, alpha=True)
        out.pixels[:] = tiles[0].ravel()
        out.filepath_raw = os.path.join(OUT, f"{TAG}_at_{opt['tint-frame']}h_1280x720.png")
        out.file_format = 'PNG'
        out.save()
        print('TINT frame', out.filepath_raw)
        sys.exit(0)
    rows = [np.concatenate(tiles[i:i + 3], axis=1) for i in (0, 3)]
    sheet = np.concatenate(rows[::-1], axis=0)
    out = bpy.data.images.new('tint', sheet.shape[1], sheet.shape[0], alpha=True)
    out.pixels[:] = sheet.ravel()
    out.filepath_raw = os.path.join(OUT, f'{TAG}_tint_sheet.png')
    out.file_format = 'PNG'
    out.save()
    print('TINT sheet', out.filepath_raw, 'hours', hours, 'companion share', share)
