"""Hair, beards, hats, glasses and props for the people in humans.py, grown around MakeHuman's neutral standing head.

Hair is a scalp cap (an opaque shell over the area each style covers) plus strand cards: ribbons with an alpha strand
texture, rooted on the scalp, combed along a flow field for the style, pulled by gravity and pushed out of the head,
shoulders and back. Everything here is rigid (carried by a bone in web/humans.js), so it is returned in the neutral
standing pose, in metres, in the game's axes (Y up, facing +Z).
"""
import math
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree

RNG = np.random.default_rng(5)


class Ctx:
    def __init__(self, NEU, B, SKEL, head0, LM, body):
        import mh
        self.P = body.raw(NEU); self.T = body.tris; self.s = body
        self.N = body.normals(self.P)
        self.bvh = BVHTree.FromPolygons([Vector(p) for p in self.P], self.T.tolist())
        self.E = LM['eye']; self.head0 = head0; self.LM = LM
        hv = self.P[self.P[:, 1] > head0[1] - 0.02]
        self.C = np.array([0.0, (hv[:, 1].max() + self.E[1]) / 2 - 0.005, (hv[:, 2].max() + hv[:, 2].min()) / 2])
        self.top = hv[:, 1].max()
        self.neck = mh.joint(SKEL, NEU, 'neck01____head')

    def near(self, p):
        loc, n, i, d = self.bvh.find_nearest(Vector(p))
        return np.array(loc), np.array(n), d


def az_el(c, p):
    d = p - c.C
    return np.arctan2(d[..., 0], d[..., 2]), d[..., 1]


def hairline(c, p, recede=0.0, nape=0.0):
    """True where a point of the head is inside the hair: above a line round the face, ears and nape."""
    az, dy = az_el(c, p)
    a = np.abs(az)
    E = c.E[1] - c.C[1]
    xs = [0.0, 0.55, 1.05, 1.4, 1.75, 2.1, 2.6, math.pi]
    ys = [E + 0.064 + recede, E + 0.06 + recede, E + 0.038 + recede * 1.3, E + 0.026, E + 0.022, E - 0.012, E - 0.07 - nape, E - 0.08 - nape]
    return dy > np.interp(a, xs, ys)


def tris_where(P, T, keep):
    k = keep[T].all(1)
    return T[k]


def shell(P, N, T, off):
    """Faces T of a surface pushed out along their normals; returns compact (positions, tris)."""
    used = np.unique(T); m = -np.ones(len(P), np.int64); m[used] = np.arange(len(used))
    return P[used] + N[used] * off, m[T], N[used]


def uv_sph(c, P, k=6.0):
    az, dy = az_el(c, P)
    return np.stack([az * 0.5 * k / math.pi * 2, -dy * k * 4], 1)


def sample_roots(P, T, n, mind):
    a, b, cc = P[T[:, 0]], P[T[:, 1]], P[T[:, 2]]
    area = np.linalg.norm(np.cross(b - a, cc - a), axis=1) / 2
    pr = area / area.sum()
    out = []
    tries = 0
    grid = {}
    while len(out) < n and tries < n * 40:
        tries += 1
        f = RNG.choice(len(T), p=pr); r1, r2 = RNG.random(2)
        if r1 + r2 > 1: r1, r2 = 1 - r1, 1 - r2
        p = a[f] + (b[f] - a[f]) * r1 + (cc[f] - a[f]) * r2
        key = tuple((p / mind).astype(int))
        ok = True
        for dx in (-1, 0, 1):
            for dy in (-1, 0, 1):
                for dz in (-1, 0, 1):
                    for q in grid.get((key[0] + dx, key[1] + dy, key[2] + dz), []):
                        if np.linalg.norm(q - p) < mind: ok = False; break
                    if not ok: break
                if not ok: break
            if not ok: break
        if ok:
            out.append(p); grid.setdefault(key, []).append(p)
    return np.array(out)


def strands(c, roots, flow, length, segs, width, lift, gravity=0.0, curl=0.0, tip_in=0.0, taper=0.6, lift_grow=0.0):
    """Grow one card per root. flow(p) gives the comb direction; returns (positions, tris, uvs, normals)."""
    P, T, UV, NN = [], [], [], []
    seg = length / segs
    for ri, r in enumerate(roots):
        loc, n, _ = c.near(r)
        lf = lift[0] + (lift[1] - lift[0]) * RNG.random()
        p = loc + n * lf
        pts, nrm = [p], [n]
        d = flow(p); d = d - (d @ n) * n; d /= np.linalg.norm(d) or 1
        ph = RNG.random() * 6.28; u0 = RNG.random() * 0.72
        for k in range(1, segs + 1):
            g = gravity * min(1, k / segs * 1.6)
            want = flow(p); want = want - (want @ n) * n
            want = want / (np.linalg.norm(want) or 1)
            d = d * 0.35 + want * 0.65
            d = d * (1 - g) + np.array([0, -1, 0]) * g
            if tip_in and k > segs * 0.6:
                inward = c.C - p; inward[1] = 0; inward /= np.linalg.norm(inward) or 1
                d = d + inward * tip_in
            d /= np.linalg.norm(d)
            q = p + d * seg
            if curl:
                a = np.cross(d, n); a /= np.linalg.norm(a) or 1; b = np.cross(d, a)
                q = q + (a * math.cos(ph + k * 2.1) + b * math.sin(ph + k * 2.1)) * curl
            loc, n2, dist = c.near(q)
            need = lf + lift_grow * k / segs
            out = q - loc
            side = out @ n2
            if side < need:
                q = q + n2 * (need - side)
            n = n2
            pts.append(q); nrm.append(n2); p = q
        base = len(P)
        for k, (q, nk) in enumerate(zip(pts, nrm)):
            if k < len(pts) - 1: t = pts[k + 1] - q
            else: t = q - pts[k - 1]
            wv = np.cross(t, nk); wv /= np.linalg.norm(wv) or 1
            w = width * (1 - taper * (k / segs) ** 1.5) * 0.5
            P += [q - wv * w, q + wv * w]; NN += [nk, nk]
            v = k / segs
            UV += [[u0, v], [u0 + 0.26, v]]
        for k in range(segs):
            a = base + 2 * k; T += [[a, a + 2, a + 1], [a + 1, a + 2, a + 3]]
    return np.array(P), np.array(T), np.array(UV), np.array(NN)


def merge(parts):
    P, T, UV, N = [], [], [], []
    n = 0
    for p in parts:
        if p is None or not len(p[0]): continue
        P.append(p[0]); T.append(p[1] + n); UV.append(p[2]); N.append(p[3]); n += len(p[0])
    return np.concatenate(P), np.concatenate(T), np.concatenate(UV), np.concatenate(N)


def norm_rows(v):
    return v / np.maximum(np.linalg.norm(v, axis=1, keepdims=True), 1e-9)


# ---------------------------------------------------------------- primitives for hats, glasses and props
def tube(path, radius, sides=8, closed=False):
    """A tube along a polyline; radius scalar or per point."""
    path = np.asarray(path, float); n = len(path)
    rr = np.broadcast_to(np.asarray(radius, float), (n,))
    P, N, T, UV = [], [], [], []
    up = np.array([0, 1, 0.0])
    for i in range(n):
        t = path[min(i + 1, n - 1)] - path[max(i - 1, 0)]; t /= np.linalg.norm(t) or 1
        a = np.cross(t, up)
        if np.linalg.norm(a) < 1e-3: a = np.cross(t, [1, 0, 0])
        a /= np.linalg.norm(a); b = np.cross(t, a)
        for j in range(sides):
            th = j / sides * 2 * math.pi; d = a * math.cos(th) + b * math.sin(th)
            P.append(path[i] + d * rr[i]); N.append(d); UV.append([j / sides, i / max(n - 1, 1)])
    for i in range(n - 1 + (1 if closed else 0)):
        i2 = (i + 1) % n
        for j in range(sides):
            a, b = i * sides + j, i * sides + (j + 1) % sides
            c_, d = i2 * sides + j, i2 * sides + (j + 1) % sides
            T += [[a, c_, b], [b, c_, d]]
    return np.array(P), np.array(T), np.array(UV, float), np.array(N)


def box(c, s, rot=None):
    c = np.asarray(c, float); s = np.asarray(s, float) / 2
    P, N, T, UV = [], [], [], []
    for ax in range(3):
        for sg in (-1, 1):
            n = np.zeros(3); n[ax] = sg
            u = np.zeros(3); u[(ax + 1) % 3] = 1; v = np.cross(n, u)
            base = len(P)
            for du, dv in ((-1, -1), (1, -1), (1, 1), (-1, 1)):
                q = n * s + u * s * du + v * s * dv
                P.append(q); N.append(n); UV.append([(du + 1) / 2, (dv + 1) / 2])
            T += [[base, base + 1, base + 2], [base, base + 2, base + 3]]
    P = np.array(P); N = np.array(N)
    if rot is not None: P = P @ rot.T; N = N @ rot.T
    return P + c, np.array(T), np.array(UV, float), N


def disc(c, r, y, sides=24, scale=(1, 1)):
    P = [np.array([c[0], y, c[2]])]; N = [[0, 1, 0]]; UV = [[0.5, 0.5]]; T = []
    for j in range(sides):
        th = j / sides * 2 * math.pi
        P.append(np.array([c[0] + math.cos(th) * r * scale[0], y, c[2] + math.sin(th) * r * scale[1]])); N.append([0, 1, 0]); UV.append([0.5 + math.cos(th) / 2, 0.5 + math.sin(th) / 2])
        T.append([0, 1 + (j + 1) % sides, 1 + j])
    return np.array(P), np.array(T), np.array(UV), np.array(N, float)


# ---------------------------------------------------------------- styles
def build(NEU, B, SKEL, head0, LM, body_surf, log=print, dec=None):
    c = Ctx(NEU, B, SKEL, head0, LM, body_surf)
    out = {}
    # the cap is cut from the decimated body when given (fewer triangles), else from the full one
    capS = dec if dec is not None else body_surf
    CP = capS.raw(NEU); CN = capS.normals(CP); CT = capS.tris
    head = CP[:, 1] > c.neck[1] + 0.02
    crown = c.C + np.array([0, 0.085, -0.045])
    E = c.E

    def radial(p):
        a = p - crown; a[1] -= 0.04; return a

    def comb_back(p):
        a = radial(p); top = p[1] > E[1] + 0.05
        if top and p[2] > c.C[2] - 0.02: return np.array([p[0] * 2.0, -0.2, -1.0])
        return a

    def parted(p):
        sx = 1 if p[0] >= 0 else -1
        if p[1] > E[1] + 0.06 and abs(p[0]) < 0.07: return np.array([sx, -0.45, -0.15])
        return np.array([sx * 0.3, -1, -0.25])

    def pulled(target):
        def f(p): return target - p
        return f

    def cap(keep, off=0.0025, name=None):
        T = tris_where(CP, CT, keep & head)
        P, Tm, N = shell(CP, CN, T, off)
        return P, Tm, uv_sph(c, P), N

    def scalp_tris(keep):
        return tris_where(c.P, c.T, keep & (c.P[:, 1] > c.neck[1] + 0.02))

    def styl(name, keepf, n, length, segs, width, lift, flow, **kw):
        keepC = keepf(CP); keepH = keepf(c.P)
        P0 = cap(keepC)
        roots = sample_roots(c.P, scalp_tris(keepH), n, mind=kw.pop('mind', 0.0075))
        cards = strands(c, roots, flow, length, segs, width, lift, **kw)
        return P0, cards

    def put(name, capg, cards, extra=None):
        out['Hair_' + name + '_cap'] = (*capg, 'hairCap')
        cs = merge([cards] + (extra or []))
        out['Hair_' + name + '_cards'] = (*cs, 'hairCards')
        log('hair', name, 'cap tris', len(capg[1]), 'card tris', len(cs[1]))

    hl = lambda **k: (lambda P: hairline(c, P, **k))
    # short (men): combed back on top, down at the sides
    put('short', *styl('short', hl(), 360, 0.05, 4, 0.017, (0.002, 0.007), comb_back, lift_grow=0.002))
    put('crop', *styl('crop', hl(), 360, 0.022, 2, 0.015, (0.0015, 0.004), radial))
    put('pixie', *styl('pixie', hl(), 360, 0.075, 4, 0.019, (0.003, 0.011), radial, lift_grow=0.004))
    put('receding', *styl('receding', hl(recede=0.035), 290, 0.035, 3, 0.016, (0.002, 0.006), comb_back))
    bald = lambda P: hairline(c, P, recede=0.0) & (np.abs(az_el(c, P)[0]) > 1.25) & (az_el(c, P)[1] < E[1] - c.C[1] + 0.045)
    put('bald', *styl('bald', bald, 220, 0.02, 2, 0.015, (0.0015, 0.004), radial))
    put('curly', *styl('curly', hl(), 380, 0.06, 5, 0.021, (0.008, 0.02), radial, curl=0.006, lift_grow=0.006))
    put('long', *styl('long', hl(nape=0.01), 280, 0.33, 9, 0.03, (0.003, 0.012), parted, gravity=0.85, lift_grow=0.008, taper=0.35))
    put('bob', *styl('bob', hl(), 300, 0.17, 6, 0.027, (0.003, 0.012), parted, gravity=0.8, tip_in=0.35, lift_grow=0.007, taper=0.25))
    # bun and ponytail: pulled back to a point, then the bun or the tail
    bunC = c.C + np.array([0, 0.075, -0.115]); tieC = c.C + np.array([0, 0.035, -0.11])
    def to(target):
        def f(p):
            d = target - p; return d
        return f
    capg, cards = styl('bun', hl(), 260, 0.13, 5, 0.013, (0.0015, 0.004), to(bunC))
    bun = []
    for i in range(70):
        th = RNG.random() * 6.28; ph = math.acos(RNG.uniform(-0.6, 1))
        path = [bunC + 0.036 * np.array([math.cos(th + k * 0.5) * math.sin(ph), math.cos(ph) * 0.8, math.sin(th + k * 0.5) * math.sin(ph) - 0.2]) for k in range(5)]
        bun.append(ribbon(path, 0.02, c.C))
    put('bun', capg, cards, bun)
    capg, cards = styl('ponytail', hl(), 260, 0.13, 5, 0.013, (0.0015, 0.004), to(tieC))
    tail = []
    for i in range(60):
        off = RNG.normal(size=3) * 0.012
        path = [tieC + off * 0.3 + np.array([0, -k * 0.035, -0.015 - 0.04 * math.sin(min(k, 4) / 4 * 1.5)]) + off * (0.5 + k * 0.25) for k in range(8)]
        tail.append(ribbon(path, 0.018, c.C, taper=0.7))
    tail.append(tube([tieC + [0, 0.005, 0.003], tieC + [0, -0.012, -0.008]], 0.012, 10))
    put('ponytail', capg, cards, tail)
    capg, cards = styl('braids', hl(), 260, 0.13, 5, 0.012, (0.0015, 0.004), to(tieC))
    br = []
    for sx in (-0.05, 0, 0.05):
        start = tieC + np.array([sx, -0.01, 0.0])
        path = [start + np.array([sx * k * 0.15, -k * 0.04, -0.03 * min(k, 2)]) for k in range(7)]
        P_, T_, UV_, N_ = tube(path, np.linspace(0.011, 0.007, 7), 8)
        UV_[:, 1] *= 6
        br.append((P_, T_, UV_, N_))
    put('braids', capg, cards, br)
    # beards (built on the neutral head, the man's head shape is close enough once scaled)
    lipY = (LM['lipU'][1] + LM['lipL'][1]) / 2
    ax = np.abs(c.P[:, 0]); axC = np.abs(CP[:, 0])
    def beard_zone(P, kind):
        a = np.abs(P[:, 0]); y = P[:, 1]; z = P[:, 2]
        front = z > E[2] - 0.07
        cheek = E[1] - 0.038 + (a - 0.03) * 0.3
        full = (y < cheek) & (y > LM['chin'][1] - 0.04) & front & (a < 0.075)
        lips = (a < LM['corner'][0] + 0.004) & (np.abs(y - lipY) < 0.0105) & (z > LM['corner'][2] - 0.01)
        tache = (a < LM['corner'][0] + 0.008) & (y > lipY + 0.004) & (y < LM['nose'][1] - 0.006) & (z > LM['corner'][2] - 0.008)
        chin = (a < 0.03) & (y < lipY - 0.009) & (y > LM['chin'][1] - 0.025) & front
        if kind == 'full': return full & ~lips
        if kind == 'goatee': return (chin | tache) & ~lips
        return tache & ~lips
    for kind in ('full', 'goatee', 'tache'):
        P0, T0, N0 = shell(CP, CN, tris_where(CP, CT, beard_zone(CP, kind)), 0.0025)
        roots = sample_roots(c.P, tris_where(c.P, c.T, beard_zone(c.P, kind)), {'full': 260, 'goatee': 110, 'tache': 70}[kind], 0.005)
        down = lambda p: np.array([0, -1, 0.25])
        cards = strands(c, roots, down, 0.018 if kind == 'full' else 0.012, 2, 0.008, (0.001, 0.004))
        out['Beard_' + kind + '_cap'] = (P0, T0, uv_sph(c, P0, 14), N0, 'hairCap')
        out['Beard_' + kind + '_cards'] = (*cards, 'hairCards')
    log('beards')
    # hats
    def hat_shell(keep, off, sq=None):
        T = tris_where(CP, CT, keep & head)
        P, Tm, N = shell(CP, CN, T, off)
        if sq: P[:, 1] = np.minimum(P[:, 1], sq)
        return P, Tm, uv_sph(c, P, 8), N
    top_y = c.top
    beanie = hat_shell(az_el(c, CP)[1] > E[1] - c.C[1] + 0.035 - 0.012 * (np.abs(az_el(c, CP)[0]) / math.pi), 0.014)
    rim = hat_shell((az_el(c, CP)[1] > E[1] - c.C[1] + 0.03 - 0.012 * (np.abs(az_el(c, CP)[0]) / math.pi)) & (az_el(c, CP)[1] < E[1] - c.C[1] + 0.058 - 0.012 * (np.abs(az_el(c, CP)[0]) / math.pi)), 0.019)
    out['Hat_beanie'] = (*merge([beanie, rim]), 'hat')
    crownK = az_el(c, CP)[1] > E[1] - c.C[1] + 0.05
    capc = hat_shell(crownK, 0.011)
    brimP = []
    for j in range(13):
        th = (j / 12 - 0.5) * 2.2
        for rr in (0.0, 1.0):
            brimP.append([math.sin(th) * (0.085 + rr * 0.035), E[1] + 0.07 - rr * 0.012 + abs(th) * 0.004, c.C[2] + math.cos(th) * (0.085 + rr * 0.075)])
    brimP = np.array(brimP); bT = []
    for j in range(12):
        a = j * 2; bT += [[a, a + 2, a + 1], [a + 1, a + 2, a + 3], [a, a + 1, a + 2], [a + 1, a + 3, a + 2]]
    brim = (brimP, np.array(bT), brimP[:, [0, 2]] * 8, np.tile([0, 1.0, 0], (len(brimP), 1)))
    btn = tube([c.C + [0, top_y - c.C[1] + 0.008, -0.01], c.C + [0, top_y - c.C[1] + 0.016, -0.01]], 0.006, 8)
    out['Hat_cap'] = (*merge([capc, brim, btn]), 'hat')
    flat = hat_shell(crownK, 0.012, sq=top_y + 0.0)
    fb = brimP.copy(); fb[:, 1] -= 0.004; fb[:, 2] = c.C[2] + (fb[:, 2] - c.C[2]) * 0.85
    out['Hat_flatcap'] = (*merge([flat, (fb, np.array(bT), fb[:, [0, 2]] * 8, np.tile([0, 1.0, 0], (len(fb), 1)))]), 'hat')
    # turban: a high wrapped crown with a fold over the forehead
    tk = az_el(c, CP)[1] > E[1] - c.C[1] + 0.045 - 0.025 * (np.abs(az_el(c, CP)[0]) / math.pi)
    tb = hat_shell(tk, 0.016)
    P_, T_, UV_, N_ = tb
    lift = np.clip((P_[:, 1] - (E[1] + 0.05)) / 0.06, 0, 1)
    P_ = P_ + (P_ - c.C) * np.array([0.12, 0.28, 0.12]) * lift[:, None]
    band = []
    for k in range(3):
        y0 = E[1] + 0.06 + k * 0.022
        path = [c.C + np.array([math.sin(t) * 0.112, y0 - c.C[1] + 0.012 * math.cos(t), math.cos(t) * 0.118 - 0.005]) for t in np.linspace(-math.pi, math.pi, 25)]
        band.append(tube(path, 0.012, 6, closed=False))
    out['Hat_turban'] = (*merge([(P_, T_, UV_, N_)] + band), 'hat')
    log('hats')
    # glasses: two round-cornered frames, a bridge and arms back to the ears
    gl = []
    for sx in (1, -1):
        ec = np.array([sx * abs(E[0]), E[1], E[2] + 0.024])
        ring = [ec + np.array([math.cos(t) * 0.022, math.sin(t) * 0.0155, -abs(math.cos(t)) * 0.003 * sx * sx]) for t in np.linspace(0, 2 * math.pi, 21)]
        gl.append(tube(ring, 0.0016, 5, closed=True))
        gl.append(tube([ec + [sx * 0.022, 0.004, 0], ec + [sx * 0.064, 0.006, -0.01], ec + [sx * 0.07, 0.004, -0.085], ec + [sx * 0.066, -0.012, -0.1]], 0.0013, 5))
    gl.append(tube([[0.009, E[1] + 0.004, E[2] + 0.026], [0, E[1] + 0.007, E[2] + 0.028], [-0.009, E[1] + 0.004, E[2] + 0.026]], 0.0016, 5))
    out['Glasses'] = (*merge(gl), 'frame')
    log('glasses')
    return out


def ribbon(path, width, centre, taper=0.5):
    path = np.asarray(path); P, T, UV, N = [], [], [], []
    n = len(path); u0 = RNG.random() * 0.72
    for k in range(n):
        t = path[min(k + 1, n - 1)] - path[max(k - 1, 0)]; t /= np.linalg.norm(t) or 1
        o = path[k] - centre; o /= np.linalg.norm(o) or 1
        wv = np.cross(t, o); wv /= np.linalg.norm(wv) or 1
        w = width * (1 - taper * k / (n - 1)) * 0.5
        P += [path[k] - wv * w, path[k] + wv * w]; N += [o, o]; UV += [[u0, k / (n - 1)], [u0 + 0.26, k / (n - 1)]]
        if k < n - 1: a = 2 * k; T += [[a, a + 2, a + 1], [a + 1, a + 2, a + 3]]
    return np.array(P), np.array(T), np.array(UV), np.array(N)
