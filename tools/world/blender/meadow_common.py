# Shared helpers for the world Blender builds (each run as `blender --background --factory-startup --python <script>`).
# Geometry is authored in glTF space (metres, +Y up, +Z toward the camera) and converted once to Blender's Z-up:
# glTF (x, y, z) = Blender (x, -z, y)... inverted: Blender (x, y, z) = (x, -z_gltf, y_gltf).
# Light is BAKED FLAT into vertex colours (sRGB, per corner): a soft key from the upper left front, a warm/cool
# hemisphere and an optional ground-contact darkening. Materials are unlit (KHR_materials_unlit), so the engine's
# time-of-day tint is a plain multiply over these colours.
import math
import bpy

KEY = (-0.45, 0.75, 0.5)
_kl = math.sqrt(sum(c * c for c in KEY))
KEY = tuple(c / _kl for c in KEY)


def hexrgb(h):
    h = h.lstrip('#')
    return tuple(int(h[i:i + 2], 16) / 255 for i in (0, 2, 4))


def mix(a, b, t):
    return tuple(x + (y - x) * t for x, y in zip(a, b))


def hash01(*xs):
    """Deterministic 0..1 noise from coordinates (no random state: rebuilds are identical)."""
    s = math.sin(sum(x * k for x, k in zip(xs, (12.9898, 78.233, 37.719, 4.581)))) * 43758.5453
    return s - math.floor(s)


WARM_SKY = (1.04, 1.0, 0.94)


def shade(base, n, pos, contact=0.0, light=1.0, sky=WARM_SKY, lamps=()):
    """Bake flat light into an sRGB colour. n = unit normal (glTF), contact = darkening near y = 0 (0..1),
    sky = the tint up-facing faces take (warm sun by default; a style may cool it, e.g. snow),
    lamps = ((pos, colour, radius, strength), ...) baked point lights (the desk lamp's warm pool)."""
    lam = max(0.0, sum(a * b for a, b in zip(n, KEY)))
    k = 1.0 + light * (0.42 * lam - 0.32)
    t = n[1] * 0.5 + 0.5
    hemi = mix((0.86, 0.88, 1.0), sky, t) if light else (1, 1, 1)
    ao = 1.0 - contact * max(0.0, 1.0 - max(pos[1], 0.0) / 0.25) * 0.35
    out = [c * k * h * ao for c, h in zip(base, hemi)]
    for lpos, lcol, radius, strength in lamps:                # a baked point light: a warm pool around a bulb
        d = [l - q for l, q in zip(lpos, pos)]
        dist = math.sqrt(sum(x * x for x in d)) or 1e-6
        fall = max(0.0, 1.0 - dist / radius) ** 2
        facing = max(0.2, sum(a * x / dist for a, x in zip(n, d)))
        out = [o + c * lc * strength * fall * facing for o, c, lc in zip(out, base, lcol)]
    return tuple(min(1.0, max(0.0, o)) for o in out)


def normal(pts):
    """Newell normal of a polygon (glTF space)."""
    nx = ny = nz = 0.0
    for i, a in enumerate(pts):
        b = pts[(i + 1) % len(pts)]
        nx += (a[1] - b[1]) * (a[2] + b[2])
        ny += (a[2] - b[2]) * (a[0] + b[0])
        nz += (a[0] - b[0]) * (a[1] + b[1])
    l = math.sqrt(nx * nx + ny * ny + nz * nz) or 1.0
    return (nx / l, ny / l, nz / l)


# The glow mark (SCENE_MANIFEST.md § The glow mark): a per-face value exported as the _GLOW vertex attribute, only on a
# mesh that has marked faces. The engine keeps a LAMP face at its baked colour at every hour, and brings a NIGHT face up
# as the tint darkens. Unmarked = 0. The mark never changes the bake: a renderer that ignores it draws as before.
GLOW_LAMP, GLOW_NIGHT = 1.0, 0.5


class MeshBuilder:
    """Collects glTF-space polygons with a per-corner base colour, then bakes and builds one Blender object."""

    def __init__(self, contact=0.0, light=1.0, sky=WARM_SKY, lamps=()):
        self.verts, self.faces, self.colors, self.glow, self.marks = [], [], [], [], []
        self.contact, self.light, self.sky, self.lamps = contact, light, sky, tuple(lamps)

    def v(self, p):
        self.verts.append(tuple(p))
        return len(self.verts) - 1

    def face(self, idxs, color, glow=False, mark=0.0):
        """color: one sRGB tuple, or one per corner. Winding: counter-clockwise seen from the front.
        glow: keep the colour as given, unshaded (a bulb, a window's sky).
        mark: the glow mark, GLOW_LAMP or GLOW_NIGHT (what stays lit at night); 0 for an ordinary face."""
        self.faces.append(tuple(idxs))
        self.colors.append(color if isinstance(color[0], tuple) else [color] * len(idxs))
        self.glow.append(glow)
        self.marks.append(mark)

    def build(self, name, material, collection=None):
        me = bpy.data.meshes.new(name)
        me.from_pydata([(x, -z, y) for x, y, z in self.verts], [], self.faces)
        me.update()
        attr = me.color_attributes.new('Col', 'BYTE_COLOR', 'CORNER')
        li = 0
        for f, cols, glow in zip(self.faces, self.colors, self.glow):
            pts = [self.verts[i] for i in f]
            n = normal(pts)
            for p, c in zip(pts, cols):
                r, g, b = c if glow else shade(c, n, p, self.contact, self.light, self.sky, self.lamps)
                attr.data[li].color_srgb = (r, g, b, 1.0)
                li += 1
        if any(self.marks):                                    # the glow mark, only on a mesh that has marked faces
            mark = me.attributes.new('_GLOW', 'FLOAT', 'CORNER')
            li = 0
            for f, m in zip(self.faces, self.marks):
                for _ in f:
                    mark.data[li].value = m
                    li += 1
        me.materials.append(material)
        ob = bpy.data.objects.new(name, me)
        (collection or bpy.context.scene.collection).objects.link(ob)
        return ob

    @property
    def tris(self):
        return sum(len(f) - 2 for f in self.faces)

    def glow_tris(self, mark):
        """Triangles carrying a glow mark (what scene.json's lighting.glow declares)."""
        return sum(len(f) - 2 for f, m in zip(self.faces, self.marks) if m == mark)


def unlit_material(name):
    """Vertex colour through Light Path 'Is Camera Ray' → exported as KHR_materials_unlit, renders flat in Blender."""
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    m.use_backface_culling = True
    nt = m.node_tree
    nt.nodes.clear()
    out = nt.nodes.new('ShaderNodeOutputMaterial')
    col = nt.nodes.new('ShaderNodeVertexColor')
    col.layer_name = 'Col'
    lp = nt.nodes.new('ShaderNodeLightPath')
    mix_ = nt.nodes.new('ShaderNodeMixShader')
    tr = nt.nodes.new('ShaderNodeBsdfTransparent')
    em = nt.nodes.new('ShaderNodeEmission')
    nt.links.new(col.outputs['Color'], em.inputs['Color'])
    nt.links.new(lp.outputs['Is Camera Ray'], mix_.inputs[0])
    nt.links.new(tr.outputs[0], mix_.inputs[1])
    nt.links.new(em.outputs[0], mix_.inputs[2])
    nt.links.new(mix_.outputs[0], out.inputs['Surface'])
    return m


def glow_declaration(builders):
    """scene.json's lighting.glow for these builders: the triangles carrying each mark, or None when nothing glows."""
    lamp, night = (sum(mb.glow_tris(m) for mb in builders) for m in (GLOW_LAMP, GLOW_NIGHT))
    return {'lamp': lamp, 'night': night} if lamp or night else None


def with_glow(manifest, builders):
    """A derived manifest whose lighting.glow matches the builders (absent when nothing glows)."""
    glow = glow_declaration(builders)
    manifest['lighting'].pop('glow', None)
    if glow:
        manifest['lighting']['glow'] = glow
    print('GLOW', glow)
    return manifest


def empty(name, p, collection=None):
    """A named marker at a glTF-space point (perch_*, air_*, prop_*, spawn)."""
    ob = bpy.data.objects.new(name, None)
    ob.empty_display_size = 0.05
    ob.location = (p[0], -p[2], p[1])
    (collection or bpy.context.scene.collection).objects.link(ob)
    return ob


def ring(cx, cy, cz, rx, rz, n, phase=0.0, jitter=0.0, seed=0.0):
    """n points on a horizontal ellipse (glTF space), counter-clockwise seen from above (+Y)."""
    out = []
    for i in range(n):
        a = phase + 2 * math.pi * i / n
        j = 1.0 + jitter * (hash01(i, seed) - 0.5) * 2
        out.append((cx + rx * j * math.cos(a), cy, cz - rz * j * math.sin(a)))
    return out


def rrect_ring(cx, cy, cz, hx, hz, rc, per_corner=4, jitter=0.0, seed=0.0):
    """4 * per_corner points on a horizontal rounded rectangle (half sizes hx, hz; corner radius rc), counter-clockwise
    seen from above like ring(), so the two loft together. A long flat top (a mesa ledge) that a box perch fits along.
    jitter pushes each corner point out or in by up to jitter * rc."""
    out = []
    for q, (sx, sz) in enumerate(((1, -1), (-1, -1), (-1, 1), (1, 1))):     # back-right, back-left, front-left, front-right
        ox, oz = cx + sx * (hx - rc), cz + sz * (hz - rc)
        for i in range(per_corner):
            a = q * math.pi / 2 + (math.pi / 2) * i / (per_corner - 1)
            r = rc * (1.0 + jitter * (hash01(q * per_corner + i, seed) - 0.5) * 2)
            out.append((ox + r * math.cos(a), cy, oz - r * math.sin(a)))
    return out


def loft(mb, rings, colors, cap_top=None, cap_bottom=False):
    """Skin consecutive rings (same count, bottom to top) into quads; optional caps. colors: one per band."""
    idx = [[mb.v(p) for p in r] for r in rings]
    n = len(rings[0])
    for k in range(len(rings) - 1):
        a, b = idx[k], idx[k + 1]
        for i in range(n):
            j = (i + 1) % n
            mb.face((a[i], a[j], b[j], b[i]), colors[min(k, len(colors) - 1)])
    if cap_top is not None:
        mb.face(tuple(idx[-1]), cap_top)
    if cap_bottom:
        mb.face(tuple(reversed(idx[0])), colors[0])
    return idx


def tube_x(mb, x0, x1, y_top0, y_top1, r0, r1, z, n=6, seg=4, color=(0.43, 0.29, 0.17)):
    """A tube along +X whose TOP line runs from y_top0 to y_top1 (so a perch box can sit exactly on it)."""
    rings_ = []
    for s in range(seg + 1):
        t = s / seg
        x, r = x0 + (x1 - x0) * t, r0 + (r1 - r0) * t
        cy = y_top0 + (y_top1 - y_top0) * t - r
        rings_.append([(x, cy + r * math.cos(2 * math.pi * i / n), z + r * math.sin(2 * math.pi * i / n)) for i in range(n)])
    idx = [[mb.v(p) for p in r] for r in rings_]
    for k in range(seg):
        a, b = idx[k], idx[k + 1]
        for i in range(n):
            j = (i + 1) % n
            mb.face((a[i], a[j], b[j], b[i]), color)
    mb.face(tuple(idx[-1]), color)


def blob(mb, cx, cy, cz, rx, ry, rz, seed, top, under, flat=None):
    """A squashed low-poly ellipsoid (8 x 4): canopies, clouds, bushes; flat = clamp the underside at that y."""
    lat = [-80, -40, 0, 40, 80]
    rows = []
    for li, la in enumerate(lat):
        a = math.radians(la)
        y = cy + ry * math.sin(a)
        if flat is not None:
            y = max(y, flat)
        rr = math.cos(a)
        rows.append([(cx + rx * rr * math.cos(2 * math.pi * i / 8 + seed) * (1 + 0.12 * (hash01(i, li, seed) - 0.5)),
                      y, cz - rz * rr * math.sin(2 * math.pi * i / 8 + seed)) for i in range(8)])
    cols = [under, mix(under, top, 0.45), mix(under, top, 0.8), top]
    loft(mb, rows, cols, cap_top=top, cap_bottom=True)


def ridge(mb, z, x0, x1, step, height, top, base, bottom_y=-2.0):
    """A front-facing hill silhouette at depth z: height(x) -> y of the crest; base colour at bottom_y, top at the crest.
    Its foot runs below the ground line so nothing shows between it and the layers in front."""
    xs = [x0 + step * i for i in range(int(round((x1 - x0) / step)) + 1)]
    crest = [mb.v((x, height(x), z)) for x in xs]
    foot = [mb.v((x, bottom_y, z)) for x in xs]
    for i in range(len(xs) - 1):
        mb.face((foot[i], foot[i + 1], crest[i + 1], crest[i]), [base, base, top, top])


def box(mb, x0, x1, y0, y1, z0, z1, color, top=None):
    """An axis-aligned box (glTF space), six faces wound outward; top = its own colour for the top face."""
    v = [mb.v(p) for p in ((x0, y0, z1), (x1, y0, z1), (x1, y1, z1), (x0, y1, z1),
                           (x0, y0, z0), (x1, y0, z0), (x1, y1, z0), (x0, y1, z0))]
    for f in ((0, 1, 2, 3), (5, 4, 7, 6), (1, 5, 6, 2), (4, 0, 3, 7), (4, 5, 1, 0)):
        mb.face(tuple(v[i] for i in f), color)
    mb.face((v[3], v[2], v[6], v[7]), top or color)


def sphere(mb, centre, r, seg, rings, color):
    """A UV sphere (glTF space) from the top pole down; color(ring, segment) -> sRGB, ring 0 and rings-1 are the caps."""
    cx, cy, cz = centre

    def p(ri, si):
        th = math.pi * ri / rings
        ph = 2 * math.pi * si / seg
        return (cx + r * math.sin(th) * math.cos(ph), cy + r * math.cos(th), cz - r * math.sin(th) * math.sin(ph))

    top, bottom = mb.v((cx, cy + r, cz)), mb.v((cx, cy - r, cz))
    grid = [[mb.v(p(ri, si)) for si in range(seg)] for ri in range(1, rings)]
    for si in range(seg):
        sj = (si + 1) % seg
        mb.face((top, grid[0][si], grid[0][sj]), color(0, si))
        mb.face((bottom, grid[-1][sj], grid[-1][si]), color(rings - 1, si))
        for ri in range(len(grid) - 1):
            a, b = grid[ri], grid[ri + 1]
            mb.face((a[si], b[si], b[sj], a[sj]), color(ri + 1, si))


def absorb(mb, path, pos, facing=0.0, glow_materials=('bulb',), glow_color=(1.0, 0.94, 0.78), lamp_materials=('bulb', 'shade')):
    """Re-bake a library prop into a builder: import its glb (the file is never changed), read each corner's colour
    (its COLOR_0 times its material's base colour), and add its faces at pos, turned by facing (degrees about +Y).
    Faces whose material name holds a glow word are kept bright and unshaded; faces whose material name holds a lamp
    word carry the GLOW_LAMP mark (a lamp's bulb and its lit shade). Returns (bounds min, max, glow centre)."""
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=path)
    new = [o for o in bpy.data.objects if o not in before]
    a = math.radians(facing)
    ca, sa = math.cos(a), math.sin(a)
    lo, hi, glow_pts = [1e9] * 3, [-1e9] * 3, []
    dg = bpy.context.evaluated_depsgraph_get()
    for ob in [o for o in new if o.type == 'MESH']:
        ev = ob.evaluated_get(dg)
        me = ev.to_mesh()
        attr = me.color_attributes.active_color if me.color_attributes else None
        for poly in me.polygons:
            mat = ob.material_slots[poly.material_index].material if ob.material_slots else None
            factor, use_attr = (1.0, 1.0, 1.0), attr is not None
            if mat and mat.use_nodes:
                bsdf = next((nd for nd in mat.node_tree.nodes if nd.type == 'BSDF_PRINCIPLED'), None)
                if bsdf and not bsdf.inputs['Base Color'].is_linked:   # a plain base colour: the vertex colours are unused
                    factor = tuple(max(0.0, c) ** (1 / 2.2) for c in bsdf.inputs['Base Color'].default_value[:3])
                    use_attr = False
            glow = bool(mat and any(w in mat.name.lower() for w in glow_materials))
            lit = bool(mat and any(w in mat.name.lower() for w in lamp_materials))
            idx, cols = [], []
            for li in poly.loop_indices:
                co = ev.matrix_world @ me.vertices[me.loops[li].vertex_index].co
                gx, gy, gz = co.x, co.z, -co.y                         # Blender -> glTF
                x, z = gx * ca + gz * sa, -gx * sa + gz * ca           # turn about +Y by facing
                q = (x + pos[0], gy + pos[1], z + pos[2])
                idx.append(mb.v(q))
                for k in range(3):
                    lo[k], hi[k] = min(lo[k], q[k]), max(hi[k], q[k])
                if glow:
                    glow_pts.append(q)
                base = (1.0, 1.0, 1.0)
                if use_attr:
                    base = attr.data[li if attr.domain == 'CORNER' else me.loops[li].vertex_index].color_srgb[:3]
                cols.append(glow_color if glow else tuple(b * f for b, f in zip(base, factor)))
            mb.face(tuple(idx), cols, glow=glow, mark=GLOW_LAMP if lit else 0.0)
        ev.to_mesh_clear()
    for o in new:
        bpy.data.objects.remove(o)
    centre = tuple(sum(p[k] for p in glow_pts) / len(glow_pts) for k in range(3)) if glow_pts else None
    return lo, hi, centre


def export_glb(path, objects):
    bpy.ops.object.select_all(action='DESELECT')
    for o in objects:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objects[0]
    bpy.ops.export_scene.gltf(filepath=path, export_format='GLB', use_selection=True, export_apply=True, export_attributes=True,
                              export_texcoords=False, export_normals=True, export_extras=False,
                              export_cameras=False, export_lights=False, export_animations=False)
