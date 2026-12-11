# Images decide: the world's C6 obstacles (SCENE_MANIFEST.md § Obstacles) drawn over the world itself, so a reader
# can see they cover the rocks, trunks and branches without swallowing the perch tops.
#   blender --background --factory-startup --python tools/world/blender/render_obstacles.py -- \
#        <world_dir> <out.png> [--views=front,top,three] [--x=<min>,<max>] [--width=<px>]
# Obstacles: translucent red volumes with a solid red outline. Perch tops: green plates with a bright outline. Air
# objects: faint blue spheres. The spawn: a yellow disc. Views
# (stacked top to bottom in one PNG): front = orthographic from +Z (the stage camera's side), top = orthographic from
# above (the near edge at the bottom), three = a raised three-quarter perspective. Verification only: nothing here
# changes the world.
import json
import math
import os
import sys

import bpy
import numpy as np

sys.dont_write_bytecode = True
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from render_common import blender, use_eevee  # noqa: E402

raw = sys.argv[sys.argv.index('--') + 1:]
opt = dict(a[2:].split('=', 1) for a in raw if a.startswith('--') and '=' in a)
WORLD, OUT = [a for a in raw if not a.startswith('--')][:2]
VIEWS = opt.get('views', 'front,top,three').split(',')
X0, X1 = (float(v) for v in opt.get('x', '-2,2').split(','))
W = int(opt.get('width', '1600'))
meta = json.load(open(os.path.join(WORLD, 'scene.json'), encoding='utf-8'))
TAG = os.path.basename(os.path.normpath(WORLD))

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
use_eevee(scene)
scene.view_settings.view_transform = 'Standard'
scene.render.film_transparent = False
scene.world = bpy.data.worlds.new('bg')
scene.world.use_nodes = True
scene.world.node_tree.nodes['Background'].inputs['Color'].default_value = (0.16, 0.17, 0.2, 1)
bpy.ops.import_scene.gltf(filepath=os.path.join(WORLD, 'world.glb'))


def flat(name, rgb, alpha):
    """An unlit colour; alpha < 1 blends (translucent fill)."""
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    nt.nodes.clear()
    out, em = nt.nodes.new('ShaderNodeOutputMaterial'), nt.nodes.new('ShaderNodeEmission')
    em.inputs['Color'].default_value = (*rgb, 1)
    if alpha < 1:
        tr, mix = nt.nodes.new('ShaderNodeBsdfTransparent'), nt.nodes.new('ShaderNodeMixShader')
        mix.inputs[0].default_value = alpha
        nt.links.new(tr.outputs[0], mix.inputs[1])
        nt.links.new(em.outputs[0], mix.inputs[2])
        nt.links.new(mix.outputs[0], out.inputs['Surface'])
        for attr, value in (('surface_render_method', 'BLENDED'), ('blend_method', 'BLEND')):
            try:
                setattr(m, attr, value)
            except (AttributeError, TypeError):
                pass
    else:
        nt.links.new(em.outputs[0], out.inputs['Surface'])
    return m


FILL, EDGE = flat('obstacle_fill', (0.95, 0.12, 0.1), 0.32), flat('obstacle_edge', (1.0, 0.18, 0.12), 1)
PFILL, PEDGE = flat('perch_fill', (0.2, 0.95, 0.35), 0.45), flat('perch_edge', (0.55, 1.0, 0.6), 1)


def outlined(ob, fill, edge, thickness):
    """Give a volume its translucent fill and a solid wire copy of its edges."""
    ob.data.materials.append(fill)
    wire = ob.copy()
    wire.data = ob.data.copy()
    wire.data.materials.clear()
    wire.data.materials.append(edge)
    bpy.context.collection.objects.link(wire)
    mod = wire.modifiers.new('wire', 'WIREFRAME')
    mod.thickness = thickness
    mod.use_replace = True


for o in meta.get('obstacles', []):
    if o['kind'] == 'box':
        bpy.ops.mesh.primitive_cube_add(size=1, location=blender(o['center']))
        ob = bpy.context.object
        ob.scale = (o['size'][0], o['size'][2], o['size'][1])            # glTF (w, h, d) → Blender (x, y, z)
        ob.rotation_euler = (0, 0, math.radians(o.get('yawDeg', 0)))     # about glTF +Y = Blender +Z
        bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)
    else:
        b = o['base']
        bpy.ops.mesh.primitive_cylinder_add(vertices=32, radius=o['radiusM'], depth=o['heightM'],
                                            location=blender((b[0], b[1] + o['heightM'] / 2, b[2])))
        ob = bpy.context.object
    ob.name = 'obstacle_' + o['id']
    outlined(ob, FILL, EDGE, 0.006)

AFILL, AEDGE = flat('air_fill', (0.25, 0.55, 1.0), 0.18), flat('air_edge', (0.45, 0.7, 1.0), 1)
for a in meta.get('airObjects', []):                                   # air objects: translucent blue spheres
    bpy.ops.mesh.primitive_uv_sphere_add(segments=24, ring_count=12, radius=a['radiusM'], location=blender(a['center']))
    ob = bpy.context.object
    ob.name = 'air_' + a['id']
    outlined(ob, AFILL, AEDGE, 0.004)

if meta.get('spawn'):                                                  # the spawn: a yellow disc on its floor
    s = meta['spawn']['pos']
    bpy.ops.mesh.primitive_cylinder_add(vertices=24, radius=0.06, depth=0.012, location=blender((s[0], s[1] + 0.006, s[2])))
    ob = bpy.context.object
    ob.name = 'spawn'
    ob.data.materials.append(flat('spawn', (1.0, 0.85, 0.1), 1))

for p in meta.get('perches', []):
    cx, cz = (p['x'][0] + p['x'][1]) / 2, (p['z'][0] + p['z'][1]) / 2
    bpy.ops.mesh.primitive_cube_add(size=1, location=blender((cx, p['y'] + 0.004, cz)))
    ob = bpy.context.object
    ob.scale = (p['x'][1] - p['x'][0], p['z'][1] - p['z'][0], 0.008)
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    ob.name = 'perch_' + p['id']
    outlined(ob, PFILL, PEDGE, 0.005)


def camera(view):
    """A camera for the view, and the render's height for its aspect."""
    cam = bpy.data.objects.new('cam_' + view, bpy.data.cameras.new('cam_' + view))
    bpy.context.collection.objects.link(cam)
    cx, span = (X0 + X1) / 2, X1 - X0
    if view == 'front':
        cam.data.type, cam.data.ortho_scale = 'ORTHO', span
        cam.location, cam.rotation_euler = (cx, -20, meta['extent']['yMax'] / 2), (math.radians(90), 0, 0)
        return cam, round(W * meta['extent']['yMax'] / span)
    if view == 'top':
        near, far = meta['depthBand']['near'] + 0.25, meta['depthBand']['far'] - 0.25
        cam.data.type, cam.data.ortho_scale = 'ORTHO', span
        cam.location, cam.rotation_euler = (cx, -(near + far) / 2, 20), (0, 0, 0)    # Blender y = -glTF z
        return cam, round(W * (near - far) / span)
    cam.data.lens = 35                                                   # three: raised, front-left, looking at the core
    target = np.array(blender((cx, 0.4, -0.2)))
    cam.location = tuple(target + np.array(blender((-0.9, 1.3, 2.6))))
    d = target - np.array(cam.location)
    cam.rotation_euler = (math.atan2(math.hypot(d[0], d[1]), -d[2]), 0, math.atan2(d[1], d[0]) - math.pi / 2)
    return cam, round(W * 9 / 16)


tmp = os.path.join(os.path.dirname(os.path.abspath(OUT)), f'_{TAG}_view.png')
rows = []
for view in VIEWS:
    cam, h = camera(view)
    scene.camera = cam
    scene.render.resolution_x, scene.render.resolution_y, scene.render.resolution_percentage = W, h, 100
    scene.render.filepath = tmp
    bpy.ops.render.render(write_still=True)
    img = bpy.data.images.load(tmp)
    rows.append(np.array(img.pixels[:], dtype=np.float32).reshape(h, W, 4))  # bottom row first
    bpy.data.images.remove(img)
    os.remove(tmp)
    print(f'VIEW {view} {W}x{h}')

gap = np.ones((8, W, 4), dtype=np.float32)
stack = []
for r in reversed(rows):                                                 # pixel rows run bottom-up: first view on top
    stack += [r, gap]
sheet = np.concatenate(stack[:-1])
out = bpy.data.images.new('sheet', W, sheet.shape[0], alpha=True)
out.pixels = sheet.ravel()
out.filepath_raw, out.file_format = OUT, 'PNG'
out.save()
print('SHEET', OUT, W, sheet.shape[0], 'obstacles', len(meta.get('obstacles', [])), 'perches', len(meta.get('perches', [])))
