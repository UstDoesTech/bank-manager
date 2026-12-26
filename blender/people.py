"""Realistic people: a real-size sculpted head (one for men, one for women), eyes with irises and lids, lips for three
expressions, hair, hats, beards and glasses fitted to the skull, torsos, jointed arms and legs, hands with fingers and shoes.

Coordinates are three.js metres. Parts are placed in the space of the joint that carries them:
  body space (feet at the origin, facing +z): torsos, neck, skirt, drape, clothing extras, backpack
  head space (A_head): head, nose, ears, lips, hair, hats, beards, glasses; eyes (A_eyes) and brows (A_brow*) have their own
  hip, knee and ankle space for thighs, shins and shoes; shoulder, elbow and wrist space for arms and hands
Joint positions are exported as empty nodes named A_* so the scene reads them instead of repeating numbers.
"""
import math

import bpy  # noqa: F401  (bmesh needs bpy loaded first)
import bmesh
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree

from lib import (TAU, RX, RY, RZ, T, _flip_out, _sharp, box, circle, cyl, extrude, grid, join, lathe, rect, sphere, sweep, torus, xf)

HEAD_Y = 1.637          # head centre in body space
EYE_Y = 0.012           # eye line in head space
EYE_X = 0.0315
ANCHORS = {}


def ss(a, b, x):
    t = min(1.0, max(0.0, (x - a) / (b - a))); return t * t * (3 - 2 * t)


def g2(dx, sx, dy, sy): return math.exp(-(dx / sx) ** 2 - (dy / sy) ** 2)


def finish(bm, ang=1.2):
    bm.normal_update(); return _sharp(bm, ang)


def orient_from(bm, c):
    """Point every face away from c."""
    c = Vector(c); bm.normal_update()
    for f in bm.faces:
        if f.normal.dot(f.calc_center_median() - c) < 0: f.normal_flip()
    return finish(bm)


# ---------------------------------------------------------------- head
def head_mesh(fem):
    """A sphere with denser rows and columns across the face, pushed into a head."""
    us, vs = 34, 26
    def f(u, v):
        s = 2 * u - 1
        ph = math.pi / 2 + math.pi * (s - 0.55 * math.sin(math.pi * s) / math.pi)     # columns crowd at the front
        th = math.pi * (v - 0.33 * math.sin(2 * math.pi * v) / (2 * math.pi))          # rows crowd at the middle
        x, y, z = -math.cos(ph) * math.sin(th), math.cos(th), math.sin(ph) * math.sin(th)
        return shape(x, y, z, fem)
    bm = grid(f, us, vs, close_u=True)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-6)
    _flip_out(bm)
    return finish(bm, 1.5)


def shape(x, y, z, fem):
    X, Y, Z = x * 0.077, y * (0.118 if y > 0 else 0.111), z * 0.1 - 0.004
    front = ss(0.0, 0.06, Z)
    t = ss(-0.012, -0.112, Y)
    X *= 1 - (0.36 if fem else 0.24) * t ** 1.6                                   # jaw tapering to the chin
    if Z > 0: Z *= 1 - 0.05 * (1 - math.exp(-(X / 0.03) ** 2)) * ss(-0.08, 0.05, Y)   # flatter cheeks than a ball
    if Z < 0 and Y > -0.03: Z *= 1.06                                             # fuller back of the skull
    if Y < -0.104: Y = -0.104 + (Y + 0.104) * 0.45                                 # flat underside of the jaw
    Z += (0.0045 if fem else 0.007) * front * g2(X, 0.03 if not fem else 0.025, Y + 0.098, 0.016)     # chin
    if not fem: X += math.copysign(0.004, X) * g2(abs(X) - 0.055, 0.02, Y + 0.075, 0.02) * (1 - front * 0.5)   # jaw angle
    Z += (0.0032 if fem else 0.0062) * front * g2(X, 0.046, Y - 0.036, 0.011)      # brow ridge
    for s in (-1, 1):
        Z -= 0.0105 * front * g2(X - s * EYE_X, 0.0165, Y - EYE_Y + 0.001, 0.0105)   # eye sockets
        Z += 0.0055 * front * g2(X - s * 0.047, 0.016, Y + 0.014, 0.016)           # cheekbones
        X -= s * 0.003 * g2(X - s * 0.071, 0.012, Y - 0.045, 0.025)               # temples
    Z += 0.0065 * front * g2(X, 0.027, Y + 0.062, 0.022)                           # the mouth sits forward
    Z -= 0.003 * front * g2(X, 0.012, Y + 0.088, 0.008)                             # crease under the lower lip
    return (X, Y, Z)


def colour_head(bm):
    """Vertex colours (multiplied by skin colour): warmer cheeks and lips, shadowed sockets and creases."""
    col = bm.loops.layers.color.new('Col')
    for f in bm.faces:
        for lp in f.loops:
            X, Y, Z = lp.vert.co
            front = ss(0.0, 0.06, Z)
            c = np.array([1.0, 1.0, 1.0])
            for s in (-1, 1):
                c *= 1 - 0.22 * front * g2(X - s * EYE_X, 0.014, Y - EYE_Y, 0.012)
                c += front * g2(X - s * 0.045, 0.016, Y + 0.025, 0.016) * np.array([0.06, -0.02, -0.03])
            c += front * g2(X, 0.02, Y + 0.062, 0.012) * np.array([0.05, -0.05, -0.04])
            c *= 1 - 0.05 * (1 - ss(-0.115, -0.07, Y))                    # under the jaw
            lp[col] = (*np.clip(c, 0, 1.2), 1.0)


def surf_z(bvh, x, y):
    hit = bvh.ray_cast(Vector((x, y, 0.3)), Vector((0, 0, -1)))
    return hit[0].z if hit[0] is not None else 0.08


# ---------------------------------------------------------------- shells fitted to the head
def hairline(az):
    pts = [(0.0, 0.066), (0.55, 0.062), (0.95, 0.034), (1.22, 0.004), (1.36, 0.03), (1.62, 0.04), (1.95, 0.03), (2.3, -0.03), (math.pi, -0.072)]
    a = abs(az)
    for (a0, y0), (a1, y1) in zip(pts, pts[1:]):
        if a <= a1: return y0 + (y1 - y0) * (a - a0) / (a1 - a0)
    return pts[-1][1]


def shell(head, keep, off, uv=False, rim=0.0008):
    """Copy the faces of the head where keep(x, y, z, az) > 0 and push them out by off(x, y, z, az); close the edge."""
    bm = head.copy(); bm.normal_update()
    if bm.loops.layers.color: bm.loops.layers.color.remove(bm.loops.layers.color[0])
    orig = {v: (v.co.copy(), v.normal.copy()) for v in bm.verts}
    gone = [f for f in bm.faces if any(keep(*v.co, math.atan2(v.co.x, v.co.z)) <= 0 for v in f.verts)]
    bmesh.ops.delete(bm, geom=gone, context='FACES')
    bmesh.ops.delete(bm, geom=[v for v in bm.verts if not v.link_faces], context='VERTS')
    for v in bm.verts:
        co, n = orig[v]
        v.co = co + n * off(*co, math.atan2(co.x, co.z))
    edge = [e for e in bm.edges if len(e.link_faces) == 1]
    inner = {}
    for e in edge:
        for v in e.verts:
            if v not in inner:
                co, n = orig[v]; inner[v] = bm.verts.new(co + n * rim)
    for e in edge:
        a, b = e.verts
        try: bm.faces.new((a, b, inner[b], inner[a]))
        except ValueError: pass
    if uv:
        lay = bm.loops.layers.uv.new('uv0')
        for f in bm.faces:
            for lp in f.loops:
                p = lp.vert.co; lp[lay].uv = ((math.atan2(p.x, p.z) / TAU + 0.5) * 3, p.y * 6)
    return finish(bm, 1.3)


C0 = Vector((0, 0.0, -0.004))


def ray(bvh, az, el):
    d = Vector((math.cos(el) * math.sin(az), math.sin(el), math.cos(el) * math.cos(az)))
    hit = bvh.ray_cast(C0, d)
    return (hit[0] if hit[0] is not None else C0 + d * 0.1), d


def el_at_y(bvh, az, y):
    """The elevation (from the head centre) at which the head surface reaches height y on this side."""
    lo, hi = -1.5, 1.5707
    for _ in range(20):
        mid = (lo + hi) / 2
        if ray(bvh, az, mid)[0].y < y: lo = mid
        else: hi = mid
    return (lo + hi) / 2


def patch(bvh, a0, a1, top_y, bot_y, off, n=46, m=12, closed=False, rim=0.0006, uv=True):
    """A shell over the head between azimuths a0..a1, from height top_y(az) down to bot_y(az) (None = the crown),
    lifted off the skin by off(x, y, z, az). The open edges fold back to the skin so the shell looks solid."""
    cols = n if closed else n + 1
    azs = [a0 + (a1 - a0) * i / n for i in range(cols)]
    hi = [math.pi / 2 if top_y is None else el_at_y(bvh, a, top_y(a)) for a in azs]
    lo = [el_at_y(bvh, a, bot_y(a)) for a in azs]
    rows = m + (2 if top_y is not None else 1)
    def f(u, v):
        i = min(cols - 1, int(round(u * n))) if not closed else int(round(u * n)) % n
        j = int(round(v * rows))
        a = azs[i]
        k = j - (1 if top_y is not None else 0)
        t = min(1.0, max(0.0, k / m))
        el = hi[i] + (lo[i] - hi[i]) * t
        p, d = ray(bvh, a, el)
        edge = (j == 0 and top_y is not None) or j == rows or (not closed and (i == 0 or i == cols - 1))
        o = rim if edge else off(p.x, p.y, p.z, a if el < 1.55 else 0.0)
        q = p + d * o
        return (q.x, q.y, q.z)
    us = n if closed else n
    bm = grid(f, us, rows, close_u=closed)
    if uv: hair_uv(bm)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return finish(bm, 1.3)


def hanging(bvh, end_y, off, flare=0.12, n=50, m1=11, m2=9, yh=0.0, seed=1):
    """Hair over the scalp that carries on down past the head: rays to the skin above yh, then hanging, flaring slightly,
    down to end_y(az). Columns whose end is above yh simply stop on the head (the fringe and the face)."""
    azs = [-math.pi + TAU * i / n for i in range(n)]
    ends = [end_y(a) for a in azs]
    elh = [el_at_y(bvh, a, max(yh, e)) for a, e in zip(azs, ends)]
    base = []
    for a, e in zip(azs, elh):
        p, d = ray(bvh, a, el_at_y(bvh, a, yh))
        base.append((math.hypot(p.x, p.z), p))
    rows = m1 + m2 + 1
    def f(u, v):
        i = int(round(u * n)) % n; j = int(round(v * rows)); a = azs[i]
        rim = j == rows
        if j <= m1:
            el = math.pi / 2 + (elh[i] - math.pi / 2) * (j / m1)
            p, d = ray(bvh, a, el)
            o = off(p.x, p.y, p.z, a if el < 1.55 else 0.0)
            q = p + d * o
            return (q.x, q.y, q.z)
        if ends[i] >= yh:              # this column ended on the head
            el = elh[i]; p, d = ray(bvh, a, el)
            q = p + d * (0.0006 if rim else off(p.x, p.y, p.z, a))
            return (q.x, q.y, q.z)
        t = min(1.0, (j - m1) / m2)
        y = yh + (ends[i] - yh) * t
        r0, p0 = base[i]
        r = r0 + off(p0.x, p0.y, p0.z, a) + (yh - y) * flare + 0.003 * strands(a, y, 30) - (0.006 if rim else 0.0)
        return (r * math.sin(a), y + (0.004 if rim else 0.0), r * math.cos(a))
    bm = grid(f, n, rows, close_u=True)
    hair_uv(bm)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return finish(bm, 1.3)


def cut_hole(bm, bvh, inside, centre, off):
    """Remove faces whose centre is inside(x, y) < 1 and slide the hole's edge onto the curve inside == 1."""
    cx, cy = centre
    gone = [f for f in bm.faces if inside(*f.calc_center_median().xy) < 1]
    bmesh.ops.delete(bm, geom=gone, context='FACES')
    bmesh.ops.delete(bm, geom=[v for v in bm.verts if not v.link_faces], context='VERTS')
    for e in [e for e in bm.edges if len(e.link_faces) == 1]:
        for v in e.verts:
            x, y = v.co.x, v.co.y
            F = inside(x, y)
            if F <= 0 or abs(F - 1) < 1e-3: continue
            k = 1 / math.sqrt(F)
            nx, ny = cx + (x - cx) * k, cy + (y - cy) * k
            hit = bvh.ray_cast(Vector((nx, ny, 0.3)), Vector((0, 0, -1)))
            if hit[0] is not None:
                v.co = hit[0] + Vector((0, 0, 1)) * off
    return finish(bm, 1.3)


def strands(az, y, n=26, k=0.5):
    """Ridges running down the head, like clumps of hair."""
    return (0.5 + 0.5 * math.sin(az * n + math.sin(y * 70) * 0.8)) ** 2 * k + (0.5 + 0.5 * math.sin(az * n * 2.3 + y * 30)) * (1 - k) * 0.5


def hair_uv(bm):
    lay = bm.loops.layers.uv.get('uv0') or bm.loops.layers.uv.new('uv0')
    for f in bm.faces:
        for lp in f.loops:
            p = lp.vert.co; lp[lay].uv = ((math.atan2(p.x, p.z) / TAU + 0.5) * 3, p.y * 6)
    return bm


def fall(az0, az1, y0, y1, r0, r1, zoff=0.0, jag=0.02, n=28, m=8, seed=1):
    """A sheet of hair hanging round the back of the head, from y0 down to y1 (head space)."""
    rng = np.random.default_rng(seed); ph = rng.random(4) * TAU
    def f(u, v):
        a = az0 + (az1 - az0) * u
        y = y0 + (y1 - y0) * v
        y += v * jag * math.sin(a * 9 + ph[0]) * (0.6 + 0.4 * math.sin(a * 23 + ph[1]))
        r = r0 + (r1 - r0) * v ** 0.8 + 0.003 * strands(a, y, 30)
        return (r * math.sin(a), y, r * math.cos(a) + zoff * v)
    bm = grid(f, n, m)
    return hair_uv(finish(bm))


# ---------------------------------------------------------------- face parts
def eyes(bvh):
    zs = surf_z(bvh, EYE_X, EYE_Y)
    ez = zs - 0.0074
    ANCHORS['A_eyes'] = (0, EYE_Y, 0)
    def cap(r, th, cx, segs=16, rings=4):
        # a cap round +z, centred on the eye
        def f(u, v):
            a, t = u * TAU, v * th
            return (cx + r * math.sin(t) * math.cos(a), r * math.sin(t) * math.sin(a), ez + r * math.cos(t))
        return grid(f, segs, rings, close_u=True)
    white, iris, pupil, lids = [], [], [], []
    for s in (-1, 1):
        cx = s * EYE_X
        c = (cx, 0, ez)
        white.append(xf(sphere(0.0122, 12, 8), T(cx, 0, ez)))
        iris.append(orient_from(cap(0.01228, 0.48, cx, 12, 2), c))
        pupil.append(orient_from(cap(0.01235, 0.2, cx, 10, 1), c))
        lids.append(orient_from(xf(sphere(0.0131, 12, 5, 0, TAU, 0, math.pi * 0.3), T(cx, 0, ez) @ RX(0.26)), c))
        lids.append(orient_from(xf(sphere(0.0128, 12, 3, 0, TAU, math.pi * 0.8, math.pi * 0.2), T(cx, 0, ez) @ RX(-0.12)), c))
    return {'eyeWhite': join(*white), 'iris': join(*iris), 'pupil': join(*pupil), 'lids': join(*lids)}


def brows(bvh, fem):
    out = {}
    for s, nm in ((-1, 'browN'), (1, 'browP')):
        cx, cy = s * 0.034, 0.036
        cz = surf_z(bvh, cx, cy)
        ANCHORS['A_' + nm] = (cx, cy, cz)
        pts = []
        for t in np.linspace(0, 1, 9):
            x = s * (0.012 + 0.044 * t)
            y = 0.032 + 0.008 * math.sin(t * math.pi * 0.9) - 0.002 * t
            pts.append(Vector((x - cx, y - cy, surf_z(bvh, x, y) - cz + 0.0016)))
        w0, w1 = (0.0032, 0.0012) if fem else (0.0056, 0.0022)
        bm = bmesh.new(); rings = []
        for i, p in enumerate(pts):
            t = i / (len(pts) - 1); w = w0 + (w1 - w0) * t
            rings.append([bm.verts.new(p + Vector((0, dy, dz))) for dy, dz in ((-w, 0), (0, 0.0012), (w, 0), (0, -0.0006))])
        for a, b in zip(rings, rings[1:]):
            for j in range(4): bm.faces.new((a[j], a[(j + 1) % 4], b[(j + 1) % 4], b[j]))
        bm.faces.new(list(reversed(rings[0]))); bm.faces.new(rings[-1])
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        out[nm] = finish(bm)
    return out


def lips(bvh, fem, kind):
    up = {'N': 0.0, 'S': 0.006, 'F': -0.0045}[kind]
    wide = {'N': 1.0, 'S': 1.1, 'F': 0.97}[kind]
    hw = (0.0235 if fem else 0.025) * wide
    def mouth_line(t, base, bow):
        x = (t * 2 - 1) * hw
        e = (x / hw) ** 4
        return x, base + bow + up * e
    parts = []
    for base, h, d, bow_fn in ((-0.058, 0.0042 if fem else 0.0032, 0.0045, lambda x: -0.0022 * (x / hw) ** 2 + 0.0012 * math.exp(-((abs(x) - 0.006) / 0.004) ** 2)),
                               (-0.0675, 0.0058 if fem else 0.0046, 0.0055, lambda x: 0.0035 * (x / hw) ** 2)):
        bm = bmesh.new(); rings = []
        n = 15
        for i in range(n):
            t = i / (n - 1)
            x, y = mouth_line(t, base, 0)
            y += bow_fn(x)
            taper = math.sin(math.pi * t) ** 0.6
            z = surf_z(bvh, x, y) - 0.0012
            hh, dd = h * taper + 0.0004, d * taper + 0.0004
            prof = [(0, -hh), (dd * 0.7, -hh * 0.6), (dd, 0), (dd * 0.7, hh * 0.6), (0, hh)]
            rings.append([bm.verts.new((x, y + py, z + pz - (abs(x) / hw) ** 3 * 0.003 * (1 + up * 60))) for pz, py in prof])
        for a, b in zip(rings, rings[1:]):
            for j in range(len(prof) - 1): bm.faces.new((a[j], a[j + 1], b[j + 1], b[j]))
        parts.append(orient_from(bm, (0, -0.062, -0.02)))
    return join(*parts)


def nose(bvh, fem):
    zc = surf_z(bvh, 0, -0.018)
    def f(x, y, z):
        # unit sphere -> nose: narrow bridge at the top, round tip and flared wings at the bottom
        Y = y * 0.031 - 0.016
        top = ss(-0.03, 0.012, Y)
        X = x * (0.0095 if fem else 0.011) * (1 - 0.6 * top)
        wing = g2(abs(x) - 0.75, 0.3, y + 0.75, 0.3)
        X += math.copysign(0.0055, x) * wing
        Z = z * (0.0135 if fem else 0.0155) * (1 - 0.65 * top) + 0.0035 * g2(y + 0.6, 0.25, x, 0.5)
        if y < -0.85: Z *= 0.6
        return (X, Y, Z + zc - 0.006)
    bm = sphere(1, 12, 10)
    for v in bm.verts: v.co = Vector(f(*v.co))
    return finish(bm)


def ears():
    out = []
    for s in (-1, 1):
        def f(x, y, z, s=s):
            X = x * 0.009; Y = y * 0.029; Z = z * 0.017
            if x * s < 0: X *= 0.4                                   # flat against the head
            X += s * 0.004 * (1 - abs(y)) * (1 - abs(z))             # the bowl
            return (X, Y, Z)
        bm = sphere(1, 8, 7)
        for v in bm.verts: v.co = Vector(f(*v.co))
        out.append(xf(finish(bm), T(s * 0.0795, -0.006, -0.01) @ RY(-s * 0.38) @ RX(-0.12)))
    return join(*out)


def glasses(bvh):
    zs = surf_z(bvh, EYE_X, EYE_Y) + 0.012
    parts = []
    for s in (-1, 1):
        parts.append(xf(torus(0.0185, 0.0014, 4, 20), T(s * EYE_X, EYE_Y - 0.001, zs)))
        arm = [Vector((s * 0.05, EYE_Y + 0.002, zs - 0.003)), Vector((s * 0.073, EYE_Y + 0.004, zs - 0.03)), Vector((s * 0.078, EYE_Y + 0.0, -0.02)), Vector((s * 0.074, EYE_Y - 0.012, -0.035))]
        parts.append(sweep(arm, circle(0.0014, 4)))
    parts.append(sweep([Vector((-0.013, EYE_Y + 0.003, zs + 0.001)), Vector((0, EYE_Y + 0.006, zs + 0.003)), Vector((0.013, EYE_Y + 0.003, zs + 0.001))], circle(0.0014, 4)))
    return join(*parts)


# ---------------------------------------------------------------- body
def torso_rows(fem):
    """(y, half width, half depth front, half depth back, squareness). The shirt or top, tucked into the hips at the bottom."""
    return ([(0.94, 0.0, 0.0, 0.0, 2.0), (0.945, 0.12, 0.08, 0.085, 2.2), (0.96, 0.145, 0.09, 0.095, 2.3), (1.06, 0.136, 0.088, 0.09, 2.3),
             (1.17, 0.146, 0.1, 0.095, 2.4), (1.26, 0.156, 0.128, 0.1, 2.4), (1.33, 0.16, 0.112, 0.095, 2.4), (1.4, 0.172, 0.098, 0.09, 2.6),
             (1.43, 0.162, 0.088, 0.084, 2.4), (1.455, 0.125, 0.07, 0.07, 2.3), (1.475, 0.085, 0.056, 0.056, 2.1), (1.49, 0.06, 0.048, 0.048, 2.0),
             (1.495, 0.0, 0.0, 0.0, 2.0)] if fem else
            [(0.93, 0.0, 0.0, 0.0, 2.0), (0.935, 0.13, 0.085, 0.09, 2.2), (0.95, 0.158, 0.1, 0.1, 2.5), (1.05, 0.162, 0.105, 0.1, 2.5),
             (1.17, 0.168, 0.112, 0.105, 2.6), (1.29, 0.182, 0.122, 0.11, 2.7), (1.38, 0.2, 0.115, 0.105, 2.8), (1.43, 0.196, 0.1, 0.094, 2.6),
             (1.46, 0.16, 0.08, 0.076, 2.4), (1.48, 0.11, 0.062, 0.062, 2.2), (1.495, 0.07, 0.05, 0.05, 2.0), (1.5, 0.0, 0.0, 0.0, 2.0)])


def hip_rows(fem):
    """The top of the trousers or skirt: the pelvis, in the leg colour."""
    return ([(0.79, 0.0, 0.0, 0.0, 2.0), (0.795, 0.11, 0.07, 0.08, 2.2), (0.83, 0.165, 0.1, 0.11, 2.4), (0.92, 0.183, 0.108, 0.125, 2.4),
             (0.99, 0.148, 0.092, 0.095, 2.3), (1.0, 0.14, 0.09, 0.092, 2.3), (1.005, 0.0, 0.0, 0.0, 2.0)] if fem else
            [(0.78, 0.0, 0.0, 0.0, 2.0), (0.785, 0.11, 0.07, 0.08, 2.2), (0.82, 0.155, 0.1, 0.105, 2.4), (0.9, 0.17, 0.105, 0.115, 2.5),
             (0.97, 0.162, 0.102, 0.104, 2.5), (0.99, 0.158, 0.1, 0.102, 2.5), (0.995, 0.0, 0.0, 0.0, 2.0)])


def torso_point(fem, r, a, push=0.0):
    y, W, Df, Db, e = r
    sa, ca = math.sin(a), math.cos(a)
    x = (W + push) * math.copysign(abs(sa) ** (2 / e), sa)
    z = ((Df if ca > 0 else Db) + push) * math.copysign(abs(ca) ** (2 / e), ca)
    if fem and ca > 0: z += 0.016 * g2(abs(x) - 0.05, 0.035, y - 1.26, 0.045) * ca
    if ca < 0: z -= 0.008 * g2(abs(x) - 0.06, 0.04, y - 1.32, 0.06)            # shoulder blades
    return (x, y, z)


def torso_at(fem, y):
    rows = torso_rows(fem)
    for a, b in zip(rows, rows[1:]):
        if a[0] <= y <= b[0]:
            t = (y - a[0]) / (b[0] - a[0]); return [a[j] + (b[j] - a[j]) * t for j in range(5)]
    return list(rows[-1])


def band(fem, y0, h=0.035, push=0.004):
    return finish(grid(lambda u, v: torso_point(fem, torso_at(fem, y0 - h / 2 + v * h), u * TAU, push), 24, 1, close_u=True))


def torso(fem, rows=None):
    rows = rows or torso_rows(fem)
    n = len(rows) - 1
    def f(u, v):
        k = v * n; i = min(int(k), n - 1); t = k - i
        r = [rows[i][j] + (rows[i + 1][j] - rows[i][j]) * t for j in range(5)]
        a = u * TAU
        return torso_point(fem, r, a)
    bm = grid(f, 24, n * 2)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-6)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return finish(bm)


def limb(pts, seg=12, zbulge=None):
    bm = lathe(pts, seg)
    if zbulge:
        for v in bm.verts: v.co.z += zbulge(v.co.y)
    return finish(bm)


def hand(s):
    """s = +1 puts the thumb towards +x: the hand on the -x side. Fingers curl the same way."""
    parts = [xf(box(0.026, 0.088, 0.078, 0.011, 1), T(0, -0.052, 0.002))]
    for i, z in enumerate((-0.026, -0.009, 0.009, 0.027)):
        ln = (0.062, 0.074, 0.078, 0.07)[i] * 0.95
        a = xf(cyl(0.0078, 0.0085, ln * 0.55, 5), T(0, -ln * 0.275, 0))
        b = join(xf(cyl(0.0072, 0.0078, ln * 0.45, 5), T(0, -ln * 0.225, 0)), xf(sphere(0.0072, 5, 3), T(0, -ln * 0.45, 0)))
        finger = join(a, xf(b, T(0, -ln * 0.55, 0) @ RZ(s * 0.35)))
        parts.append(xf(finger, T(0, -0.094, z) @ RZ(s * 0.18)))
    th = join(xf(cyl(0.0085, 0.0095, 0.04, 5), T(0, -0.02, 0)), xf(cyl(0.0078, 0.0085, 0.032, 5), T(0, -0.055, 0)), xf(sphere(0.0078, 5, 3), T(0, -0.071, 0)))
    parts.append(xf(th, T(s * 0.008, -0.03, 0.036) @ RX(0.5) @ RZ(s * 0.35)))
    return finish(join(*parts), 1.0)


def shoe():
    """Ankle at the origin, sole at y -0.08, toe towards +z."""
    n = 16
    def outline(a):
        # footprint: longer to the front, narrower heel
        c, s_ = math.cos(a), math.sin(a)
        L = 0.185 if c > 0 else 0.075
        W = 0.05 if c > -0.2 else 0.04
        W *= 1 + 0.08 * math.exp(-((c - 0.45) / 0.3) ** 2)
        return (W * math.copysign(abs(s_) ** 0.8, s_), L * math.copysign(abs(c) ** 0.7, c))
    def opening(a):
        return (0.043 * math.sin(a), -0.012 + 0.05 * math.cos(a))
    def f(u, v):
        a = u * TAU
        ox, oz = outline(a); px, pz = opening(a)
        toe = max(0.0, math.cos(a))
        h = 0.052 * (1 - 0.55 * toe ** 1.5)
        k = ss(0, 1, v) ** (1.4 if toe > 0.3 else 1.0)
        x = ox + (px - ox) * k ** 1.6; z = oz + (pz - oz) * k ** 1.6
        y = -0.058 + h * math.sin(k * math.pi / 2)
        return (x, y, z)
    up = grid(f, n, 4, close_u=True)
    sole_pts = [outline(i / n * TAU) for i in range(n)]
    sole = extrude([(x * 1.04, z * 1.02) for x, z in sole_pts], 0.022)
    sole.transform(T(0, -0.069, 0) @ RX(math.pi / 2))
    bmesh.ops.recalc_face_normals(sole, faces=sole.faces)
    heel = xf(box(0.07, 0.018, 0.07, 0.006), T(0, -0.071, -0.038))
    top = xf(cyl(0.043, 0.043, 0.004, n), T(0, -0.006, 0.0))
    bmesh.ops.recalc_face_normals(up, faces=up.faces)
    return finish(join(up, finish(sole, 0.9), heel, top), 1.0)


def build(P, bodyonly=False):
    for fem in (False, True):
        sfx = 'F' if fem else 'M'
        hd = head_mesh(fem)
        bvh = BVHTree.FromBMesh(hd)
        hd2 = hd.copy(); colour_head(hd2)
        P['head' + sfx] = hd2
        P['nose' + sfx] = nose(bvh, fem)
        for k in 'NSF': P['lips' + k + sfx] = lips(bvh, fem, k)
        b = brows(bvh, fem)
        for k, v in b.items(): P[k + sfx] = v
        if not fem:
            for k, v in eyes(bvh).items(): P[k] = v
            P['ears'] = ears()
            P['glasses'] = glasses(bvh)
            male = hd
        else:
            femh = hd
    ANCHORS['A_head'] = (0, HEAD_Y, 0)

    # ----- hair, hats and beards: shells laid over the man's skull (the woman's head is the same above the eyes)
    H = male; bv = BVHTree.FromBMesh(H)
    PI = math.pi
    wave = lambda a, k=0.004, f=9, ph=0.0: k * math.sin(a * f + ph) * (0.6 + 0.4 * math.sin(a * 3.7 + 1 + ph))
    line = lambda d=0.0, k=0.003: (lambda a: hairline(a) - d + wave(a, k))
    grow = lambda base, top, k: (lambda x, y, z, a: base + top * ss(-0.02, 0.11, y) + k * strands(a, y))
    full = (-PI, PI)
    P['hair_short'] = patch(bv, *full, None, line(0.0, 0.002), lambda x, y, z, a: 0.0035 + 0.009 * ss(0.0, 0.1, y) * (1 - 0.4 * ss(0.5, 2.5, abs(a))) + 0.003 * strands(a, y, 22), closed=True)
    P['hair_crop'] = patch(bv, *full, None, line(-0.003, 0.001), grow(0.0022, 0.0012, 0.0008), closed=True)
    P['hair_pixie'] = patch(bv, *full, None, lambda a: hairline(a) - 0.024 * math.exp(-a * a * 2.5) + wave(a, 0.005, 13), grow(0.0055, 0.006, 0.003), closed=True)
    P['hair_receding'] = patch(bv, *full, None, lambda a: hairline(a) + (0.034 * math.exp(-a * a * 1.8) + 0.014 * math.exp(-((abs(a) - 0.62) / 0.22) ** 2) if abs(a) < 1.25 else 0),
                               grow(0.0025, 0.001, 0.0012), closed=True)
    P['hair_bald'] = join(*[patch(bv, s * 1.2, s * (PI - 0.001), lambda a: 0.028, lambda a: hairline(a), grow(0.0025, 0.0, 0.001), n=24, m=5) for s in (-1, 1)])
    P['hair_curly'] = patch(bv, *full, None, line(-0.002, 0.003),
                            lambda x, y, z, a: 0.011 + 0.008 * ss(-0.02, 0.1, y) + 0.006 * (0.5 + 0.5 * math.sin(a * 11 + y * 90) * math.sin(a * 7 - y * 120)), n=52, m=15, closed=True)
    def ends(front, side, back):
        def e(a):
            a = abs(a)
            if a < 0.62: return hairline(a) - front + wave(a, 0.003)
            if a < 1.05: k = (a - 0.62) / 0.43; return (hairline(0.62) - front) * (1 - k) + side * k
            if a < 1.6: k = (a - 1.05) / 0.55; return side * (1 - k) + back * k
            return back + 0.012 * math.sin(a * 9)
        return e
    parting = lambda x, y, z, a: -0.003 * math.exp(-((x - 0.012) / 0.004) ** 2) * ss(0.04, 0.1, y) * (z > 0)
    P['hair_long'] = hanging(bv, ends(0.014, -0.06, -0.25), lambda x, y, z, a: 0.0075 + 0.004 * ss(0, 0.11, y) + 0.002 * strands(a, y) + parting(x, y, z, a), flare=0.1)
    P['hair_bob'] = hanging(bv, ends(0.03, -0.05, -0.09), lambda x, y, z, a: 0.009 + 0.004 * ss(0, 0.11, y) + 0.0025 * strands(a, y), flare=0.16)
    tight = patch(bv, *full, None, line(-0.002, 0.001), grow(0.0035, 0.001, 0.001), closed=True)
    bun = join(xf(sphere(0.032, 16, 12), T(0, 0.062, -0.098)), xf(torus(0.024, 0.011, 8, 18), T(0, 0.06, -0.09) @ RX(0.9)))
    P['hair_bun'] = join(tight.copy(), hair_uv(bun))
    tail = sweep([Vector((0, 0.01, -0.104)), Vector((0, -0.03, -0.122)), Vector((0, -0.09, -0.13)), Vector((0, -0.16, -0.122)), Vector((0, -0.2, -0.112))], circle(0.016, 10))
    for v in tail.verts: v.co.x *= 1 - 0.6 * ss(0.0, -0.2, v.co.y)
    P['hair_ponytail'] = join(tight.copy(), hair_uv(finish(tail)), xf(torus(0.014, 0.005, 6, 14), T(0, 0.006, -0.105) @ RX(1.2)))
    braids = []
    for s in (-1, 1):
        for k in range(9):
            braids.append(xf(sphere(1, 8, 6), T(s * 0.042 + 0.004 * (1 if k % 2 else -1), -0.01 - k * 0.028, -0.088 - 0.004 * k) @ RZ(0.4 * (1 if k % 2 else -1)) @ _S(0.011, 0.017, 0.01)))
    P['hair_braids'] = join(tight.copy(), hair_uv(join(*braids)))

    # headwear
    oval = lambda x, y: (x / 0.05) ** 2 + ((y + 0.024) / 0.082) ** 2
    hij = patch(bv, *full, None, lambda a: -0.112, lambda x, y, z, a: 0.008 + 0.002 * math.sin(a * 9 + y * 40), n=52, m=18, closed=True, uv=False)
    gone = [f for f in hij.faces if f.calc_center_median().z > 0 and oval(*f.calc_center_median().xy) < 1]
    P['hat_hijab'] = cut_hole(hij, bv, lambda x, y: oval(x, y) if True else 9, (0, -0.024), 0.008)
    P['hat_turban'] = patch(bv, *full, None, lambda a: hairline(a) + 0.012 if abs(a) < 2.2 else -0.035,
                            lambda x, y, z, a: 0.017 + 0.012 * ss(-0.02, 0.1, y) + 0.004 * math.sin(y * 150 + a * 3), closed=True, uv=False)
    P['hat_beanie'] = patch(bv, *full, None, lambda a: 0.038 if abs(a) < 1.0 else 0.022 if abs(a) < 1.9 else -0.035,
                            lambda x, y, z, a: 0.009 + 0.0012 * (0.5 + 0.5 * math.sin(a * 40)), closed=True, uv=False)
    crown = patch(bv, *full, None, lambda a: 0.05 if abs(a) < 1.3 else 0.035 if abs(a) < 2.2 else 0.012, lambda x, y, z, a: 0.007 + 0.002 * ss(0.05, 0.11, y), closed=True, uv=False)
    def brim_f(u, v):
        x = (u - 0.5) * 0.15; z = 0.075 + v * 0.085 * (1 - (2 * u - 1) ** 2 * 0.55)
        return (x, 0.052 - 0.012 * (2 * u - 1) ** 2 - 0.012 * v, z)
    brim = grid(brim_f, 10, 4); brim2 = brim.copy(); brim2.transform(T(0, -0.004, 0))
    P['hat_cap'] = join(crown.copy(), finish(brim), finish(brim2), xf(sphere(0.006, 8, 5), T(0, 0.125, -0.005)))
    flat = patch(bv, *full, None, lambda a: 0.055 if abs(a) < 1.4 else 0.04 if abs(a) < 2.3 else 0.02, lambda x, y, z, a: 0.008, closed=True, uv=False)
    for v in flat.verts:
        if v.co.y > 0.1: v.co.y = 0.1 + (v.co.y - 0.1) * 0.25
        if v.co.z > 0.0 and v.co.y > 0.06: v.co.z += 0.012 * ss(0.06, 0.1, v.co.y)
    brimf = grid(lambda u, v: ((u - 0.5) * 0.14, 0.058 - 0.008 * (2 * u - 1) ** 2 - 0.01 * v, 0.08 + v * 0.045 * (1 - (2 * u - 1) ** 2 * 0.6)), 10, 3)
    P['hat_flatcap'] = join(finish(flat), finish(brimf))

    # beards: from the sideburns along the cheek to the corners of the mouth, round under the chin; a hole for the lips
    top = lambda a: min(0.0, -0.047 + max(0.0, abs(math.sin(a)) * 0.078 - 0.024) * 1.05)
    mouth = lambda x, y: (x / 0.0265) ** 2 + ((y + 0.0632) / 0.0105) ** 2
    def beard(off):
        b = patch(bv, -1.42, 1.42, top, lambda a: -0.112, off, n=40, m=14)
        return cut_hole(b, bv, mouth, (0, -0.0635), 0.0006)
    P['beard_full'] = beard(lambda x, y, z, a: 0.0055 + 0.003 * ss(-0.06, -0.11, y) + 0.0015 * strands(a, y, 40))
    P['beard_short'] = beard(lambda x, y, z, a: 0.0026 + 0.0008 * strands(a, y, 40))
    g = patch(bv, -0.42, 0.42, lambda a: -0.07 + 0.02 * (a / 0.42) ** 2, lambda a: -0.115, lambda x, y, z, a: 0.0042, n=16, m=8)
    P['beard_goatee'] = g
    tz = surf_z(bv, 0, -0.052)
    tache = sweep([Vector((x, -0.0525 + 0.004 * (x / 0.026) ** 2 - 0.006 * (abs(x) / 0.026) ** 3, tz + 0.0015 - 0.01 * (x / 0.026) ** 2)) for x in np.linspace(-0.027, 0.027, 11)],
                  [(-0.0035, -0.002), (0.0035, -0.002), (0.0025, 0.0035), (-0.0025, 0.0035)])
    P['beard_tache'] = hair_uv(finish(tache))

    # ----- body
    P['torsoM'] = torso(False); P['torsoF'] = torso(True)
    P['hipsM'] = torso(False, hip_rows(False)); P['hipsF'] = torso(True, hip_rows(True))
    P['belt'] = band(False, 0.978, 0.03, 0.004)
    P['neck'] = limb([(0.0, 1.44), (0.068, 1.44), (0.063, 1.46), (0.057, 1.51), (0.056, 1.57), (0.0, 1.575)], 10, lambda y: 0.012 * ss(1.45, 1.58, y))
    ANCHORS.update({'A_hipP': (0.09, 0.9, 0), 'A_hipN': (-0.09, 0.9, 0), 'A_knee': (0, -0.42, 0), 'A_ankle': (0, -0.4, 0),
                    'A_shP': (0.178, 1.412, 0), 'A_shN': (-0.178, 1.412, 0), 'A_elbow': (0, -0.29, 0), 'A_wrist': (0, -0.25, 0)})
    P['thigh'] = limb([(0.0, 0.02), (0.05, 0.02), (0.08, -0.01), (0.084, -0.08), (0.074, -0.2), (0.06, -0.34), (0.054, -0.42), (0.04, -0.45), (0.0, -0.46)], 10,
                      lambda y: 0.008 * g2(0, 1, y + 0.18, 0.12))
    P['shin'] = limb([(0.0, 0.03), (0.048, 0.02), (0.054, -0.02), (0.057, -0.1), (0.05, -0.24), (0.046, -0.34), (0.05, -0.38), (0.05, -0.395), (0.0, -0.4)], 10,
                     lambda y: -0.01 * g2(0, 1, y + 0.11, 0.08))
    P['shoe'] = shoe()
    P['upperArm'] = limb([(0.0, 0.022), (0.03, 0.02), (0.046, 0.004), (0.052, -0.03), (0.047, -0.12), (0.042, -0.24), (0.041, -0.29), (0.03, -0.31), (0.0, -0.315)], 9)
    P['forearm'] = limb([(0.0, 0.025), (0.035, 0.02), (0.043, -0.02), (0.044, -0.08), (0.036, -0.2), (0.038, -0.235), (0.037, -0.25), (0.0, -0.255)], 9,
                        lambda y: 0.004 * g2(0, 1, y + 0.07, 0.06))
    P['handP'] = hand(-1); P['handN'] = hand(1)       # thumbs towards the body
    # clothes and props in body space
    def skirt(u, v):
        a = u * TAU; y = 0.98 - v * 0.46
        r = 0.15 + 0.06 * v + 0.012 * math.sin(a * 11) * v
        return (r * 1.12 * math.sin(a), y, r * 0.8 * math.cos(a))
    P['skirt'] = finish(grid(skirt, 40, 6, close_u=True))
    def drape(u, v):
        a = u * TAU; y = 1.52 - v * 0.17 - (0.04 * v if math.cos(a) < 0 else 0)
        r = 0.065 + 0.17 * v ** 1.3 + 0.006 * math.sin(a * 9) * v
        return (r * math.sin(a), y, r * 0.7 * math.cos(a) + 0.01)
    P['drape'] = finish(grid(drape, 40, 6, close_u=True))
    P['lapels'] = finish(join(*[extrude([(s * 0.014, 1.445), (s * 0.062, 1.432), (s * 0.058, 1.405), (s * 0.074, 1.39), (s * 0.03, 1.22), (s * 0.004, 1.17)][::s], 0.006) for s in (-1, 1)]).copy(), 0.6)
    for v in P['lapels'].verts: v.co.y += 0.02 * ss(1.16, 1.44, v.co.y); v.co.z += 0.118 - 0.15 * max(0, v.co.y - 1.37) + 0.01 * (1.46 - v.co.y)
    P['shirtV'] = extrude([(-0.028, 1.47), (0.028, 1.47), (0.0, 1.22)], 0.004)
    for v in P['shirtV'].verts: v.co.z += 0.12 - 0.3 * max(0, v.co.y - 1.4)
    tie = join(extrude([(-0.012, 1.46), (0.012, 1.46), (0.008, 1.435), (-0.008, 1.435)], 0.012),
               extrude([(-0.007, 1.435), (0.007, 1.435), (0.022, 1.21), (0.0, 1.19), (-0.022, 1.21)], 0.005))
    for v in tie.verts: v.co.z += 0.126 - 0.3 * max(0, v.co.y - 1.4) + 0.004 * ss(1.42, 1.2, v.co.y)
    P['tie'] = finish(tie, 0.6)
    P['collar'] = finish(sweep([Vector((0.064 * math.sin(a), 1.48 + 0.012 * math.cos(a), 0.05 * math.cos(a) + 0.004)) for a in np.linspace(-2.6, 2.6, 21)], [(-0.004, -0.012), (0.004, -0.012), (0.004, 0.012), (-0.004, 0.012)], up=Vector((0, 1, 0))))
    for fem, nm in ((False, 'visM'), (True, 'visF')):
        P[nm] = join(band(fem, 1.03), band(fem, 1.22))
    P['hood'] = finish(join(xf(torus(0.1, 0.04, 8, 18, math.pi * 1.2), T(0, 1.47, -0.07) @ RX(math.pi / 2 - 0.2) @ RZ(-math.pi * 0.1)),
                            xf(cyl(0.004, 0.004, 0.12, 6), T(-0.03, 1.38, 0.115)), xf(cyl(0.004, 0.004, 0.12, 6), T(0.03, 1.38, 0.115))))
    P['placket'] = finish(join(xf(box(0.028, 0.5, 0.006, 0.002), T(0, 1.18, 0.112)),
                               *[xf(cyl(0.005, 0.005, 0.004, 10), T(0, 1.0 + i * 0.075, 0.116) @ RX(math.pi / 2)) for i in range(6)]))
    for v in P['placket'].verts: v.co.z += 0.012 * ss(1.1, 1.3, v.co.y) - 0.01 * ss(1.35, 1.44, v.co.y)
    P['lanyard'] = finish(join(sweep([Vector((s * 0.05, 1.45, 0.06 + 0.04 * (s < 0))) for s in (-1, 1)][:1] + [Vector((-0.04, 1.4, 0.115)), Vector((0.0, 1.26, 0.125)), Vector((0.04, 1.4, 0.115)), Vector((0.05, 1.45, 0.06))], circle(0.003, 4)),
                               xf(box(0.05, 0.07, 0.004, 0.003), T(0, 1.22, 0.127))))
    P['badge'] = box(0.055, 0.03, 0.006, 0.002)
    P['scarf'] = finish(join(xf(torus(0.07, 0.028, 8, 24), T(0, 1.488, 0.01) @ RX(math.pi / 2 - 0.15)),
                             xf(torus(0.06, 0.022, 6, 18), T(0.0, 1.47, 0.012) @ RX(math.pi / 2 - 0.25) @ RZ(0.6))))
    P['stick'] = finish(join(cyl(0.011, 0.01, 0.84, 8), xf(torus(0.04, 0.012, 6, 14, math.pi), T(0.04, 0.42, 0)), xf(cyl(0.013, 0.013, 0.02, 8), T(0, -0.42, 0))))
    P['handbag'] = finish(join(box(0.22, 0.16, 0.08, 0.018), xf(torus(0.065, 0.007, 6, 16, math.pi), T(0, 0.08, 0)), xf(box(0.22, 0.05, 0.085, 0.01), T(0, 0.055, 0.002))))
    P['pack'] = finish(join(xf(box(0.28, 0.36, 0.13, 0.04, 2), T(0, 1.18, -0.2)), xf(box(0.22, 0.15, 0.05, 0.022, 2), T(0, 1.1, -0.28)),
                            *[sweep([Vector((s * 0.09, 1.38, -0.15)), Vector((s * 0.12, 1.45, -0.04)), Vector((s * 0.11, 1.42, 0.06)), Vector((s * 0.1, 1.2, 0.1))], rect(0.035, 0.006)) for s in (-1, 1)]))
    return P


def _S(x, y, z):
    from lib import S
    return S(x, y, z)
