# Render-only helpers shared by render_stage.py and render_thumbs.py (verification images and picker thumbs).
import bpy


def blender(p):
    """glTF space (x, y up, z toward the camera) → Blender (x, -z, y)."""
    return (p[0], -p[2], p[1])


def use_eevee(scene):
    for engine in ('BLENDER_EEVEE', 'BLENDER_EEVEE_NEXT'):
        try:
            scene.render.engine = engine
            return
        except TypeError:
            continue


def no_stamp(scene):
    """Blender writes its render stamp into a PNG as text chunks (the .blend's absolute path under 'File', the
    date, the host...). A shipped picture carries none: every use_stamp_* flag off, whatever this Blender has."""
    for flag in dir(scene.render):
        if flag.startswith('use_stamp'):
            setattr(scene.render, flag, False)


def shadow_disc(p, rx, rz, opacity):
    """A PREVIEW of the engine's contact-shadow disc: a soft dark ellipse on the surface at p (glTF)."""
    bpy.ops.mesh.primitive_circle_add(vertices=32, radius=1, fill_type='NGON', location=blender((p[0], p[1] + 0.003, p[2])))
    d = bpy.context.object
    d.scale = (rx, rz, 1)
    m = bpy.data.materials.new('shadow_preview')
    m.use_nodes = True
    nt = m.node_tree
    nt.nodes.clear()
    out = nt.nodes.new('ShaderNodeOutputMaterial')
    tc = nt.nodes.new('ShaderNodeTexCoord')
    gr = nt.nodes.new('ShaderNodeTexGradient')
    gr.gradient_type = 'SPHERICAL'
    mul = nt.nodes.new('ShaderNodeMath')
    mul.operation = 'MULTIPLY'
    mul.inputs[1].default_value = opacity
    mix = nt.nodes.new('ShaderNodeMixShader')
    tr = nt.nodes.new('ShaderNodeBsdfTransparent')
    em = nt.nodes.new('ShaderNodeEmission')
    em.inputs['Color'].default_value = (0.02, 0.015, 0.01, 1)
    nt.links.new(tc.outputs['Object'], gr.inputs['Vector'])
    nt.links.new(gr.outputs['Fac'], mul.inputs[0])
    nt.links.new(mul.outputs[0], mix.inputs[0])
    nt.links.new(tr.outputs[0], mix.inputs[1])
    nt.links.new(em.outputs[0], mix.inputs[2])
    nt.links.new(mix.outputs[0], out.inputs['Surface'])
    d.data.materials.append(m)
    return d
