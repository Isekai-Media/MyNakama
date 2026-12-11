# Watch the ball: a stroboscopic still of a DROP (Blender rigid body, the tuned values) and a ROLL (the constant-
# deceleration law the engine would use with a rolling-resistance coefficient) from the meadow's stage rig, with the
# companion at spawn facing the ball. Ghosts every GHOST_DT seconds over one full frame.
#   blender --background --factory-startup --python tools/world/blender/render_ball.py -- \
#        <world_dir> <ball.glb> <companion.glb> <metres_per_unit> <out_dir> <bounce> <friction> <rolling_coef> <v0>
import json
import math
import os
import sys

import bpy
import numpy as np
from mathutils import Matrix, Vector

sys.dont_write_bytecode = True
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from render_common import blender, shadow_disc, use_eevee  # noqa: E402

a = sys.argv[sys.argv.index('--') + 1:]
WORLD, BALL, COMP, MPU, OUT = a[0], a[1], a[2], float(a[3]), a[4]
E, MU, CRR, V0 = (float(v) for v in a[5:9])
R, FPS, G, GHOST_DT = 0.06, 60, 9.81, 1 / 30
DRIFT = 0.45                                # m/s forward a ball released from a moving jaw keeps (image only)
DROP_FROM = (0.42, 0.40, 0.0)               # just in front of the snout, at the companion's head height
meta = json.load(open(os.path.join(WORLD, 'scene.json'), encoding='utf-8'))
os.makedirs(OUT, exist_ok=True)


def setup():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    sc = bpy.context.scene
    use_eevee(sc)
    sc.render.film_transparent = True
    sc.view_settings.view_transform = 'Standard'
    sc.render.resolution_x, sc.render.resolution_y, sc.render.resolution_percentage = 1280, 720, 100
    sc.render.image_settings.file_format, sc.render.image_settings.color_mode = 'PNG', 'RGBA'
    sc.world = bpy.data.worlds.new('w')
    sc.world.color = (0.35, 0.35, 0.38)
    return sc


def imp(path):
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=path)
    return [o for o in bpy.data.objects if o not in before]


def drop_track():
    """Simulate the drop in a bare scene (ground = a thick MESH slab, restitution/friction 1.0) and return z per frame."""
    sc = setup()
    sc.render.fps = FPS                         # the sim steps at FPS (left at 24 it bounced 0.20 m, not 0.12)
    sc.frame_end = int(FPS * 1.6)
    bpy.ops.rigidbody.world_add()
    rw = sc.rigidbody_world
    rw.substeps_per_frame, rw.solver_iterations = 20, 30
    rw.point_cache.frame_end = sc.frame_end
    bpy.ops.mesh.primitive_cube_add(size=1, location=(0, 0, -0.1))
    g = bpy.context.object
    g.scale = (20, 20, 0.2)
    bpy.ops.object.transform_apply(scale=True)
    bpy.ops.rigidbody.object_add(type='PASSIVE')
    g.rigid_body.restitution = g.rigid_body.friction = 1.0
    g.rigid_body.collision_shape = 'MESH'
    g.rigid_body.use_margin, g.rigid_body.collision_margin = True, 0.0005
    bpy.ops.mesh.primitive_uv_sphere_add(radius=R, location=blender(DROP_FROM))
    b = bpy.context.object
    bpy.ops.rigidbody.object_add(type='ACTIVE')
    rb = b.rigid_body
    rb.collision_shape, rb.use_margin, rb.collision_margin = 'SPHERE', True, 0.0005
    rb.restitution, rb.friction, rb.mass, rb.linear_damping = E, MU, 0.06, 0.04
    out = []
    for f in range(1, sc.frame_end + 1):
        sc.frame_set(f)
        out.append(b.matrix_world.copy())
    ys = [m.translation.z - R for m in out]
    peaks = [round(ys[i], 3) for i in range(3, len(ys) - 1) if ys[i] >= ys[i - 1] and ys[i] > ys[i + 1] and ys[i] > 0.003]
    print(f'DROP sim: bounce {E}, peaks {peaks} m above the ground')
    return out


def roll_track():
    """The engine's law: a nudge to V0, then constant deceleration CRR * g while rolling (w = v / R) to a stop."""
    dec = CRR * G
    t_stop = V0 / dec
    out = []
    for f in range(int(FPS * (t_stop + 0.3)) + 1):
        t = min(f / FPS, t_stop)
        x = DROP_FROM[0] + V0 * t - 0.5 * dec * t * t
        angle = (x - DROP_FROM[0]) / R
        loc = Matrix.Translation(Vector(blender((x, R, 0.0))))
        out.append(loc @ Matrix.Rotation(-angle, 4, 'Y'))        # rolling toward +x spins about -Y (Blender)
    print(f'ROLL law: v0 {V0} m/s, rolling coefficient {CRR}: {V0 * t_stop / 2:.2f} m in {t_stop:.2f} s')
    return out


def strobe(track, name):
    sc = setup()
    imp(os.path.join(WORLD, 'world.glb'))
    comp = imp(COMP)
    for o in [o for o in comp if o.type == 'MESH' and o.name.lower().startswith('icosphere')]:
        bpy.data.objects.remove(o)
    rig = next(o for o in bpy.data.objects if o.type == 'ARMATURE')
    act = next((x for x in bpy.data.actions if x.name.startswith('stand_idle')), None)
    if act:
        rig.animation_data_create()
        rig.animation_data.action = act
        sc.frame_set(int(act.frame_range[0]))
    rig.scale = (MPU, MPU, MPU)
    rig.location = blender((0, 0, 0))
    rig.rotation_mode = 'XYZ'                                      # the glTF importer leaves it QUATERNION
    rig.rotation_euler = (0, 0, math.radians(90))                 # facing +X, toward the ball
    shadow_disc((0, 0, 0), 0.26, 0.2, meta['contactShadow']['opacity'])
    ball = next(o for o in imp(BALL) if o.type == 'MESH')
    sun = bpy.data.objects.new('sun', bpy.data.lights.new('sun', 'SUN'))
    sun.data.energy = 3.0
    sun.rotation_euler = (math.radians(50), math.radians(-25), math.radians(-30))
    sc.collection.objects.link(sun)
    cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam'))
    cam.data.sensor_fit, cam.data.angle = 'VERTICAL', math.radians(meta['camera']['fovDeg'])
    sc.collection.objects.link(cam)
    sc.camera = cam
    hm = 720 * 0.4928 / 120                                        # the stage rig at 1280x720 (companion 120 px)
    dist = hm / (2 * math.tan(cam.data.angle / 2))
    cam.location = blender((0, (0.5 - meta['ground']['screenFraction']) * hm, dist))
    cam.rotation_euler = (math.radians(90), 0, 0)

    def render(path):
        sc.render.filepath = path
        bpy.ops.render.render(write_still=True)
        img = bpy.data.images.load(path)
        px = np.array(img.pixels[:], np.float32).reshape(720, 1280, 4)
        bpy.data.images.remove(img)
        return px

    ball.matrix_world = track[-1]
    base = render(os.path.join(OUT, f'{name}_base.png'))           # the whole stage, the ball at its end
    others = [o for o in sc.objects if o != ball and o.type in ('MESH', 'ARMATURE')]
    for o in others:
        o.hide_render = True
    step = max(1, round(GHOST_DT * FPS))
    comp_px = base.copy()
    frames = list(range(0, len(track), step))
    for k, f in enumerate(frames):
        ball.matrix_world = track[f]
        g = render(os.path.join(OUT, f'{name}_g{k:02d}.png'))
        alpha = g[..., 3:4] * (0.35 + 0.45 * k / max(1, len(frames) - 1))
        comp_px = g * alpha + comp_px * (1 - alpha)
    img = bpy.data.images.load(os.path.join(WORLD, 'backdrop_game_1280x720.jpg'))
    bg = np.array(img.pixels[:], np.float32).reshape(720, 1280, 4)
    bpy.data.images.remove(img)
    a_ = comp_px[..., 3:4]
    comp_px = comp_px * a_ + bg * (1 - a_)                        # the stage over the test backdrop
    comp_px[..., 3] = 1
    out = bpy.data.images.new('s', 1280, 720, alpha=True)
    out.pixels[:] = comp_px.ravel()
    out.filepath_raw = os.path.join(OUT, f'{name}_strobe.png')
    out.file_format = 'PNG'
    out.save()
    zoom = np.repeat(np.repeat(comp_px[40:300, 520:1080], 2, axis=0), 2, axis=1)   # a 2x look at the action
    z = bpy.data.images.new('z', zoom.shape[1], zoom.shape[0], alpha=True)
    z.pixels[:] = zoom.ravel()
    z.filepath_raw = os.path.join(OUT, f'{name}_zoom.png')
    z.file_format = 'PNG'
    z.save()
    print('STROBE', out.filepath_raw, len(frames), 'ghosts')


drop = []
for f, m in enumerate(drop_track()[:int(FPS * 0.95)]):   # to rest (~0.9 s)           # the simulated vertical motion, plus the forward drift, for a readable strobe
    m = m.copy()
    m.translation.x += DRIFT * f / FPS
    drop.append(m)
strobe(drop, 'drop')
strobe(roll_track(), 'roll')
