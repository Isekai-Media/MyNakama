# Tune a ball's physics values by simulation (Blender rigid body, metres, g = 9.81): the values ship in the
# manifest's props[].physics; the engine owns the real simulation. Two tests:
#   drop  — the ball's centre released at DROP_Y onto the ground (y = 0): count the visible bounces (>= 1 cm).
#   nudge — the ball at rest gets a nose nudge (pure linear velocity V0, no spin): roll distance, time to stop,
#           and how long it SKATES (slides: |v - w r| > 10% of v) before it rolls.
# The ground's restitution and friction are 1.0, so the ball's own values are the ones that count (Bullet
# multiplies the pair, as the engine's sphere-against-the-ground will use the ball's values alone). The format has no
# rolling resistance; angular damping stands in for it here, and an equivalent rolling coefficient is fitted.
#   blender --background --factory-startup --python tools/world/blender/tune_ball.py -- \
#        <radius> <drop_y> <v0> <bounce,...> <friction,...> <angular_damping,...>
import itertools
import math
import sys

import bpy

args = sys.argv[sys.argv.index('--') + 1:]
R, DROP_Y, V0 = float(args[0]), float(args[1]), float(args[2])
BOUNCES, FRICTIONS, ADAMP = ([float(v) for v in a.split(',')] for a in args[3:6])
FPS, SECONDS, AIR = 60, 5.0, 0.04          # linear damping = air drag on a light ball
PUSH_FRAMES = 6                             # the nose pushes for 0.1 s


def world(ball_y, kinematic_push):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    sc = bpy.context.scene
    sc.render.fps = FPS
    sc.frame_start, sc.frame_end = 1, int(FPS * SECONDS)
    bpy.ops.rigidbody.world_add()
    rw = sc.rigidbody_world
    rw.substeps_per_frame, rw.solver_iterations = 20, 30
    rw.point_cache.frame_start, rw.point_cache.frame_end = 1, sc.frame_end
    # the ground: a thick slab, top at 0 (Blender z = glTF y), collision shape MESH (probed 2026-10-16: a BOX or a
    # zero-thickness plane loses the energy after the first contact; MESH bounces 0.120 then 0.042 m for e 0.6 from
    # 0.34 m, as e^2 predicts)
    bpy.ops.mesh.primitive_cube_add(size=1, location=(0, 0, -0.1))
    g = bpy.context.object
    g.scale = (20, 20, 0.2)
    bpy.ops.object.transform_apply(scale=True)
    bpy.ops.rigidbody.object_add(type='PASSIVE')
    g.rigid_body.restitution, g.rigid_body.friction = 1.0, 1.0
    g.rigid_body.collision_shape = 'MESH'
    g.rigid_body.use_margin, g.rigid_body.collision_margin = True, 0.0005
    bpy.ops.mesh.primitive_uv_sphere_add(radius=R, location=(0, 0, ball_y))
    b = bpy.context.object
    bpy.ops.rigidbody.object_add(type='ACTIVE')
    rb = b.rigid_body
    rb.collision_shape = 'SPHERE'
    rb.use_margin, rb.collision_margin = True, 0.0005
    rb.linear_damping = AIR
    if kinematic_push:                       # a nose: an animated block drives into the equator at V0, then leaves
        bpy.context.preferences.edit.keyframe_new_interpolation_type = 'LINEAR'   # constant speed, no easing
        bpy.ops.mesh.primitive_cube_add(size=0.04, location=(-R - 0.022, 0, R))
        nose = bpy.context.object
        bpy.ops.rigidbody.object_add(type='ACTIVE')
        nose.rigid_body.kinematic = True
        nose.rigid_body.collision_shape = 'BOX'
        nose.rigid_body.friction, nose.rigid_body.restitution = 0.2, 0.0
        nose.keyframe_insert('location', frame=1)
        nose.location.x += V0 * PUSH_FRAMES / FPS
        nose.keyframe_insert('location', frame=1 + PUSH_FRAMES)
        nose.location.z = -1.0                                            # out of the way after the push
        nose.keyframe_insert('location', frame=2 + PUSH_FRAMES)
    return sc, b


def run(sc, b):
    track = []
    for f in range(1, sc.frame_end + 1):
        sc.frame_set(f)
        m = b.matrix_world
        track.append((m.translation.copy(), m.to_quaternion().copy()))
    return track


def drop(e, mu, ad):
    sc, b = world(DROP_Y, False)
    b.rigid_body.restitution, b.rigid_body.friction, b.rigid_body.angular_damping, b.rigid_body.mass = e, mu, ad, 0.08
    ys = [p.z - R for p, _ in run(sc, b)]                                 # height of the ball's bottom
    peaks = [ys[i] for i in range(3, len(ys) - 1) if ys[i] >= ys[i - 1] and ys[i] > ys[i + 1] and ys[i] > 0.003]
    settle = next((i for i in range(len(ys)) if all(y < 0.002 for y in ys[i:])), len(ys)) / FPS
    return peaks, settle


def nudge(e, mu, ad):
    sc, b = world(R, True)
    b.rigid_body.restitution, b.rigid_body.friction, b.rigid_body.angular_damping, b.rigid_body.mass = e, mu, ad, 0.08
    tr = run(sc, b)
    x0 = tr[PUSH_FRAMES + 1][0].x                                         # distance counts from the nose's release
    dist, stop, skate = 0.0, None, 0.0
    for i in range(PUSH_FRAMES + 1, len(tr) - 1):
        v = (tr[i + 1][0] - tr[i][0]).length * FPS
        dq = tr[i][1].rotation_difference(tr[i + 1][1])
        w = dq.angle * FPS if dq.angle < math.pi else (2 * math.pi - dq.angle) * FPS
        if v > 0.02 and abs(v - w * R) > 0.1 * v:
            skate += 1 / FPS
        if stop is None and v < 0.01:
            stop, dist = (i - PUSH_FRAMES - 1) / FPS, tr[i][0].x - x0
    if stop is None:
        stop, dist = SECONDS, tr[-1][0].x - x0
    crr = V0 * V0 / (2 * 9.81 * dist) if dist > 0 else float('nan')
    return dist, stop, skate, crr


for e in BOUNCES:
    peaks, settle = drop(e, FRICTIONS[0], ADAMP[0])
    seen = sum(1 for p in peaks if p >= 0.01)
    print(f'DROP e={e}: {seen} visible bounces (>= 1 cm), peaks (m above ground) {[round(p, 3) for p in peaks]}, at rest after {settle:.2f} s')
for mu, ad in itertools.product(FRICTIONS, ADAMP):
    dist, stop, skate, crr = nudge(BOUNCES[0], mu, ad)
    print(f'NUDGE v0={V0} friction={mu} angular_damping={ad}: rolls {dist:.2f} m, stops after {stop:.2f} s, '
          f'skates {skate * 1000:.0f} ms, rolling coefficient equivalent {crr:.3f}')
