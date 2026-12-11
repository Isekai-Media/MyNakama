# The ground strip every stage stands on: a flat top at y = 0, a rounded far lip, a near lip that falls into a bank
# (so the bottom of the frame is never empty at any camera distance), a fringe over the lip and a little decor.
# One mesh, one unlit material, light baked flat. STYLES is the registry (grass, stone, cloud, snow, wood): a style
# is its colours plus its fringe and decor builders; a SHAPE is the profile (how wide, how deep, where the lip is).
# Tones are periodic over the strip's length, so the engine may repeat the strip along x for a wider view.
import math
from dataclasses import dataclass, field

from meadow_common import WARM_SKY, MeshBuilder, hash01, hexrgb, mix


@dataclass(frozen=True)
class Shape:
    x0: float
    x1: float
    zs: tuple                 # the flat top's rows, back to front (z)
    back: tuple               # (y, z) points of the far lip, top-down order is reversed below
    front: tuple              # (y, z) points from the near edge down the bank
    lip_z: float              # where the fringe hangs (just in front of the near lip)
    decor_back: tuple         # (z_min, z_max) decor band behind the companion's lanes
    decor_front: tuple        # (z_min, z_max) decor band in front of them
    decor_count: int = 220
    step: float = 0.5
    avoid: tuple = field(default_factory=tuple)   # ((x_min, x_max, z_min), ...) boxes the decor stays out of

    @property
    def period(self):
        return self.x1 - self.x0


OBS = Shape(-16.0, 16.0, (-0.35, -0.2, 0.0, 0.2, 0.35), ((-0.04, -0.42), (-0.2, -0.46)),
            ((-0.03, 0.42), (-0.09, 0.46), (-0.22, 0.48), (-0.8, 0.47), (-2.0, 0.43)), 0.49,
            (-0.345, -0.31), (0.31, 0.4), 260)


class Style:
    """Colours plus fringe and decor builders. Subclasses override what differs; tones get xp = x mod period."""
    flat_top = False          # True: one colour per top quad (tiles, planks); False: smooth per corner
    flat_bank = False
    sky = WARM_SKY            # the bake's up-facing tint

    def top(self, xp, z):
        raise NotImplementedError

    def bank(self, xp, y):
        raise NotImplementedError

    def back(self, xp, y):
        return self.top(xp, -0.3)

    def fringe(self, mb, shape):
        pass

    def decor(self, mb, shape, x, z, i):
        pass


def _walk(shape, seed, wmin, wvar):
    """Irregular stations along the lip, from x0 to x1: (x, half_width)."""
    x = shape.x0
    while x < shape.x1:
        xp = x - shape.x0
        w = wmin + wvar * hash01(xp, seed)
        yield x, w, xp
        x += w * (1.2 + 0.8 * hash01(xp, seed + 3))


class Grass(Style):
    FLOWER_ABOVE = 0.85       # the share of tufts that flower: hash above this
    A, B, DRY = hexrgb('#6f9a34'), hexrgb('#93b743'), hexrgb('#c9b85a')
    TIP, DEEP = hexrgb('#d8d27a'), hexrgb('#4f7a2a')
    SOIL = (hexrgb('#a8692f'), hexrgb('#7e4723'), hexrgb('#3f2414'))
    FLOWERS = (hexrgb('#f2a33a'), hexrgb('#f6d14a'), hexrgb('#e8705a'))

    def top(self, xp, z):
        tau = 2 * math.pi / 24.0
        patch = 0.5 + 0.25 * math.sin(xp * tau * 3 + 1.3 * math.sin(xp * tau)) + 0.25 * math.sin(xp * tau * 9 + z * 4.0)
        t = 0.65 * patch + 0.35 * hash01(round(xp, 2), round(z, 2))
        base = mix(self.A, self.B, t)
        base = mix(base, self.DRY, max(0.0, (-z - 0.2) / 0.55) * 0.5 + 0.12 * max(0.0, patch - 0.6))
        return mix(base, self.DEEP, max(0.0, (z - 0.3) / 0.4) * 0.45)

    def back(self, xp, y):
        return mix(self.DRY, self.A, 0.3)

    def bank(self, xp, y):
        top, mid, deep = self.SOIL
        if y >= -0.04:
            return mix(self.A, hexrgb('#5b8030'), 0.5)
        if y >= -0.3:
            return mix(top, mid, (-y - 0.04) / 0.26)
        return mix(mid, deep, min(1.0, (-y - 0.3) / 1.2))

    def fringe(self, mb, shape):
        for x, w, xp in _walk(shape, 1, 0.025, 0.04):
            drop = 0.025 + 0.07 * hash01(xp, 2) ** 2
            lean = 0.03 * (hash01(xp, 3) - 0.5)
            a = mb.v((x - w, -0.03, shape.lip_z)); b = mb.v((x + w, -0.03, shape.lip_z))
            c = mb.v((x + lean, -0.03 - drop, shape.lip_z + 0.01))
            mb.face((a, c, b), [mix(self.A, self.B, 0.5), hexrgb('#3f6324'), mix(self.A, self.B, 0.5)])

    def decor(self, mb, shape, x, z, i):
        flower = self.FLOWERS[int(hash01(x, z) * len(self.FLOWERS))] if hash01(i, 12) > self.FLOWER_ABOVE else None
        tuft(mb, x, z, 0.05 + 0.08 * hash01(i, 11), self.A, mix(self.B, self.TIP, 0.6), flower)


def tuft(mb, x, z, h, base, tip, flower=None, blades=((-0.03, -0.02), (0.0, 0.0), (0.03, 0.025)), width=0.014):
    """A grass tuft: one triangle per blade (dx, lean), the middle blade tallest; flower = the middle tip's colour."""
    mid = len(blades) // 2
    for k, (dx, lean) in enumerate(blades):
        hh = h * (0.75 + 0.25 * (k == mid))
        a = mb.v((x + dx - width, 0.0, z)); b = mb.v((x + dx + width, 0.0, z))
        c = mb.v((x + dx + lean, hh, z + 0.005))
        mb.face((a, b, c), [base, base, flower if (flower and k == mid) else tip])


def _mound(mb, x, z, r, h, base, top, n=5):
    """A low cone (pebble, snow mound, cloud puff): n sides, apex up."""
    apex = mb.v((x, h, z))
    ring_ = [mb.v((x + r * math.cos(2 * math.pi * k / n), 0.0, z - r * 0.8 * math.sin(2 * math.pi * k / n))) for k in range(n)]
    for k in range(n):
        mb.face((ring_[k], ring_[(k + 1) % n], apex), [base, base, top])


class Stone(Style):
    flat_top = flat_bank = True
    TILES = (hexrgb('#b9b19f'), hexrgb('#9e9583'), hexrgb('#cfc6b2'), hexrgb('#8f8775'), hexrgb('#c2a98a'))

    def top(self, xp, z):
        t = self.TILES[int(hash01(round(xp, 2), round(z, 2), 5) * len(self.TILES))]
        return mix(t, hexrgb('#ddd3bd'), max(0.0, (-z - 0.1) / 0.3) * 0.25)

    def back(self, xp, y):
        return hexrgb('#a79e8b')

    def bank(self, xp, y):
        if y >= -0.035:
            return hexrgb('#cbc2ad')                                           # the capstone's lit edge
        course = math.floor((-y - 0.035) / 0.1)
        block = math.floor((xp + 0.25 * (course % 2)) / 0.5)
        base = mix(hexrgb('#8f8572'), hexrgb('#6f6656'), hash01(course, block, 6))
        return mix(base, hexrgb('#2f2b25'), min(1.0, max(0.0, (-y - 0.1) / 1.4)))

    def fringe(self, mb, shape):
        for x, w, xp in _walk(shape, 21, 0.06, 0.08):                       # a chipped capstone edge
            a = mb.v((x - w, -0.02, shape.lip_z)); b = mb.v((x + w, -0.02, shape.lip_z))
            c = mb.v((x + 0.2 * w, -0.035 - 0.03 * hash01(xp, 22), shape.lip_z + 0.005))
            mb.face((a, c, b), [hexrgb('#c9c0ab'), hexrgb('#6f6656'), hexrgb('#c9c0ab')])

    def decor(self, mb, shape, x, z, i):
        if hash01(i, 23) < 0.6:
            _mound(mb, x, z, 0.02 + 0.03 * hash01(i, 24), 0.015 + 0.02 * hash01(i, 25), hexrgb('#857d6c'), hexrgb('#cfc6b2'))


class Wood(Style):
    flat_top = flat_bank = True
    PLANKS = (hexrgb('#b07a45'), hexrgb('#c38a50'), hexrgb('#a56f3e'), hexrgb('#bd8550'))

    def top(self, xp, z):
        row = round(z * 10)
        seg = math.floor((xp + 0.7 * (row % 3)) / 2.0)
        p = self.PLANKS[int(hash01(row, seg, 7) * len(self.PLANKS))]
        seam = (xp + 0.7 * (row % 3)) % 2.0 < 0.5                            # the quad holding a plank's end
        return mix(p, hexrgb('#6b4527'), 0.25) if seam and hash01(row, seg, 8) > 0.4 else p

    def back(self, xp, y):
        return hexrgb('#8a5c33')

    def bank(self, xp, y):
        if y >= -0.1:
            return hexrgb('#8b5a31')                                           # the front beam
        post = (xp % 2.0) < 0.5
        base = hexrgb('#6b4426') if post else hexrgb('#2e1d12')
        return mix(base, hexrgb('#1c120b'), min(1.0, (-y - 0.1) / 1.8) * (0.4 if post else 0.2))

    def fringe(self, mb, shape):
        pass

    def decor(self, mb, shape, x, z, i):
        pass


class Snow(Style):
    sky = (0.96, 1.0, 1.05)   # cool
    WHITE, SHADE, ICE = hexrgb('#f6faff'), hexrgb('#b4cdec'), hexrgb('#dff0ff')

    def top(self, xp, z):
        tau = 2 * math.pi / 32.0
        t = 0.5 + 0.5 * math.sin(xp * tau * 5 + 2 * math.sin(xp * tau * 2)) * math.cos(z * 6)
        return mix(self.WHITE, self.SHADE, 0.55 * t + 0.3 * hash01(round(xp, 2), round(z, 2), 9))

    def back(self, xp, y):
        return self.SHADE

    def bank(self, xp, y):
        if y >= -0.035:
            return self.WHITE                                                  # the snow cap
        if y >= -0.3:
            return mix(hexrgb('#b8d6f2'), hexrgb('#7f9fc4'), (-y - 0.035) / 0.265)   # packed ice under it
        return mix(hexrgb('#7f9fc4'), hexrgb('#3b4c66'), min(1.0, (-y - 0.3) / 1.2))

    def fringe(self, mb, shape):
        for x, w, xp in _walk(shape, 31, 0.012, 0.022):                      # icicles off the cap, over the ice
            drop = 0.04 + 0.16 * hash01(xp, 32) ** 2
            a = mb.v((x - w, -0.03, shape.lip_z)); b = mb.v((x + w, -0.03, shape.lip_z))
            c = mb.v((x, -0.03 - drop, shape.lip_z + 0.006))
            mb.face((a, c, b), [self.WHITE, self.ICE, self.WHITE])

    def decor(self, mb, shape, x, z, i):
        if hash01(i, 33) < 0.5:
            _mound(mb, x, z, 0.05 + 0.06 * hash01(i, 34), 0.02 + 0.025 * hash01(i, 35), self.SHADE, self.WHITE, 6)


class Cloud(Style):
    sky = (1.03, 0.98, 1.03)  # a pink-lavender glow
    TOP, BLUSH, RIM = hexrgb('#fdfcff'), hexrgb('#ffd3e1'), hexrgb('#c3bce8')

    def top(self, xp, z):
        tau = 2 * math.pi / 32.0
        t = 0.5 + 0.5 * math.sin(xp * tau * 4 + 1.5 * math.sin(xp * tau * 3))
        lav = 0.5 + 0.5 * math.sin(xp * tau * 7 + 0.8)
        return mix(mix(self.TOP, self.BLUSH, 0.25 + 0.45 * t), self.RIM, 0.25 * lav)

    def back(self, xp, y):
        return mix(self.TOP, self.BLUSH, 0.3)

    def bank(self, xp, y):
        if y >= -0.25:
            return mix(hexrgb('#d9d3f1'), hexrgb('#a49fd3'), max(0.0, -y) / 0.25)
        return mix(hexrgb('#a49fd3'), hexrgb('#7e79b8'), min(1.0, (-y - 0.25) / 1.2))

    def _puff(self, mb, x, r, z, dark):
        """A rounded puff in front of the lip: white crown, lavender rim; its top stays at or below y = 0."""
        n = 9
        cy = -0.25 * r - 0.005
        centre = mb.v((x, cy, z))
        pts = []
        for k in range(n + 1):
            a = math.pi - 0.3 + (math.pi + 0.6) * k / n
            pts.append((mb.v((x + r * math.cos(a), cy + 0.8 * r * math.sin(a), z)), math.sin(a)))
        crown = mix(self.TOP, self.RIM, dark)
        for k in range(n):
            (i0, s0), (i1, s1) = pts[k], pts[k + 1]
            c0 = mix(crown, self.RIM, max(0.0, -s0) * 0.9)
            c1 = mix(crown, self.RIM, max(0.0, -s1) * 0.9)
            mb.face((centre, i0, i1), [crown, c0, c1])

    def fringe(self, mb, shape):
        for x, w, xp in _walk(shape, 41, 0.09, 0.07):                        # a back row of big puffs ...
            self._puff(mb, x, w * 1.15, shape.lip_z + 0.006, 0.15)
        for x, w, xp in _walk(shape, 47, 0.06, 0.05):                        # ... and a front row of small ones
            self._puff(mb, x + 0.05, w, shape.lip_z + 0.02, 0.0)

    def decor(self, mb, shape, x, z, i):
        if hash01(i, 43) < 0.35:                                             # rounded domes, not cones
            r, h = 0.07 + 0.06 * hash01(i, 44), 0.04 + 0.03 * hash01(i, 45)
            n, base, top = 7, mix(self.TOP, self.RIM, 0.45), self.TOP
            ring0 = [mb.v((x + r * math.cos(2 * math.pi * k / n), 0.0, z - 0.8 * r * math.sin(2 * math.pi * k / n))) for k in range(n)]
            ring1 = [mb.v((x + 0.7 * r * math.cos(2 * math.pi * k / n), 0.7 * h, z - 0.56 * r * math.sin(2 * math.pi * k / n))) for k in range(n)]
            apex = mb.v((x, h, z))
            for k in range(n):
                j = (k + 1) % n
                mb.face((ring0[k], ring0[j], ring1[j], ring1[k]), [base, base, top, top])
                mb.face((ring1[k], ring1[j], apex), top)


STYLES = {'grass': Grass(), 'stone': Stone(), 'cloud': Cloud(), 'snow': Snow(), 'wood': Wood()}


def build_strip(style_name, shape, light=1.0, lamps=()):
    """Build the strip for a style on a shape; returns the MeshBuilder (call .build(name, material)).
    lamps: baked point lights (meadow_common.shade) that land on the strip."""
    style = STYLES[style_name]
    style.x0 = shape.x0
    mb = MeshBuilder(light=light, sky=style.sky, lamps=lamps)
    xs = [shape.x0 + shape.step * i for i in range(int(round(shape.period / shape.step)) + 1)]
    profile = [shape.back[1], shape.back[0]] + [(0.0, z) for z in shape.zs] + list(shape.front)
    z_back, z_front = shape.zs[0], shape.zs[-1]
    grid = [[mb.v((x, y, z)) for (y, z) in profile] for x in xs]

    def tone(x, y, z):
        xp = (x - shape.x0) % shape.period
        if y >= -0.001 and z_back - 0.01 <= z <= z_front + 0.01:
            return style.top(xp, z)
        return style.back(xp, y) if z < z_back else style.bank(xp, y)

    for i in range(len(xs) - 1):
        for k in range(len(profile) - 1):
            a, b, c, d = grid[i][k], grid[i + 1][k], grid[i + 1][k + 1], grid[i][k + 1]
            pts = [mb.verts[j] for j in (a, d, c, b)]
            on_top = all(p[1] >= -0.001 for p in pts) and all(z_back - 0.01 <= p[2] <= z_front + 0.01 for p in pts)
            flat = (style.flat_top and on_top) or (style.flat_bank and not on_top and pts[0][2] > z_back)
            if flat:
                cx, cy, cz = (sum(p[n] for p in pts) / 4 for n in range(3))
                one = tone(cx, cy if not on_top else 0.0, cz)
                mb.face((a, d, c, b), one)
            else:
                mb.face((a, d, c, b), [tone(*p) for p in pts])
    style.fringe(mb, shape)
    for i in range(shape.decor_count):
        x = shape.x0 + 0.3 + (shape.period - 0.6) * hash01(i, 7)
        lo, hi = shape.decor_back if hash01(i, 8) < 0.55 else shape.decor_front
        z = lo + (hi - lo) * hash01(i, 9 if lo < 0 else 10)
        if any(ax0 < x < ax1 and z > az for ax0, ax1, az in shape.avoid):
            continue
        style.decor(mb, shape, x, z, i)
    return mb
