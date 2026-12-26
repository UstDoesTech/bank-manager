"""Builds the part library for people, coins, gilts and the loan town.

Each part is a node named P_<key> at the origin, in the same place and orientation as the three.js primitive it replaces
in web/scene.js (G.<key> and the town and coin geometries), so the scene code keeps every position and animation.
"""
import math
import os
import sys

import bpy  # before bmesh: the bpy module sets it up
import bmesh
import numpy as np
from mathutils import Vector

sys.path.insert(0, os.path.dirname(__file__))
from lib import (TAU, RX, RY, RZ, S, T, _sharp, box, circle, cyl, export, extrude, grid, join, lathe, make_object, material,
                 reset, sphere, sweep, torus, xf)


def smoothstep(a, b, x):
    t = min(1, max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t)


def deform(bm, fn):
    for v in bm.verts: v.co = Vector(fn(*v.co))
    bm.normal_update(); return _sharp(bm)


def bevel_coin():
    bm = cyl(0.14, 0.14, 0.05, 12)
    es = [e for e in bm.edges if len(e.link_faces) == 2 and e.calc_face_angle(0) > 1.0]
    bmesh.ops.bevel(bm, geom=es, offset=0.008, segments=1, affect='EDGES', profile=0.5, clamp_overlap=True)
    return _sharp(bm, 0.9)


def build(out_path):
    reset()
    mat = material('Part', 0xcccccc, 0.7)
    P = {}

    # ----- body -----
    P['shoe'] = join(xf(box(0.115, 0.028, 0.26, 0.012), T(0, -0.022, 0.005)),
                     xf(deform(sphere(1, 10, 6, thl=math.pi / 2), lambda x, y, z: (x * 0.054, y * 0.05, z * 0.118 + (0.01 if z > 0 else 0))), T(0, -0.008, 0.0)))
    P['leg'] = lathe([(0.0, -0.4), (0.056, -0.4), (0.058, -0.36), (0.062, -0.24), (0.064, -0.16), (0.058, -0.05), (0.062, 0.05),
                      (0.07, 0.2), (0.076, 0.33), (0.07, 0.4), (0.0, 0.4)], 12)
    P['torso'] = deform(lathe([(0.0, 0.84), (0.155, 0.845), (0.178, 0.88), (0.186, 0.95), (0.17, 1.04), (0.176, 1.16), (0.192, 1.27),
                               (0.2, 1.34), (0.19, 1.41), (0.15, 1.45), (0.09, 1.475), (0.05, 1.485), (0.0, 1.485)], 18),
                        lambda x, y, z: (x * (1 + 0.3 * smoothstep(1.2, 1.38, y) * (1 - smoothstep(1.41, 1.485, y))),
                                         y - 0.012 * smoothstep(0.12, 0.2, abs(x)) * smoothstep(1.38, 1.46, y),
                                         z * (1 + 0.06 * smoothstep(1.1, 1.3, y) * (1 if z > 0 else -0.6))))
    P['arm'] = lathe([(0.0, -0.29), (0.04, -0.29), (0.046, -0.27), (0.048, -0.2), (0.046, -0.04), (0.05, 0.0), (0.054, 0.12),
                      (0.058, 0.22), (0.05, 0.28), (0.0, 0.3)], 10)
    P['hand'] = join(deform(sphere(1, 10, 7), lambda x, y, z: (x * 0.042, y * 0.058 - 0.005, z * 0.03)),
                     xf(deform(sphere(1, 6, 4), lambda x, y, z: (x * 0.016, y * 0.03, z * 0.016)), T(0, 0.012, 0.026) @ RX(-0.5)))
    P['neck'] = lathe([(0.0, -0.06), (0.056, -0.06), (0.05, -0.02), (0.049, 0.04), (0.052, 0.06), (0.0, 0.06)], 14)

    def headshape(x, y, z):
        r = 0.14
        t = smoothstep(-0.03, -0.13, y)            # towards the chin
        x2 = x * (1 - 0.28 * t)
        z2 = z * (1 + (0.05 * t if z > 0 else 0.07 * smoothstep(0.0, 0.1, y)))
        if z < 0 and y > -0.02: z2 *= 1.04          # rounder back of the skull
        y2 = y - 0.006 * t
        cheek = math.exp(-((x / r - 0.62) ** 2 + (y / r + 0.15) ** 2) * 18) + math.exp(-((x / r + 0.62) ** 2 + (y / r + 0.15) ** 2) * 18)
        if z > 0: z2 += 0.004 * cheek
        return (x2, y2, z2)
    P['head'] = deform(sphere(0.14, 24, 16), headshape)
    P['nose'] = deform(sphere(0.026, 12, 10), lambda x, y, z: (x * (0.75 if y > 0 else 1.05), y * (1.55 if y > 0 else 0.9), z * (0.8 if y > 0 else 1.0) + (0.004 if y < -0.01 else 0)))
    P['ear'] = deform(sphere(0.032, 10, 8), lambda x, y, z: (x * 0.8, y * 1.05, z * (0.85 if z > 0 else 1.0)))
    P['brow'] = deform(box(0.058, 0.014, 0.012, 0.004), lambda x, y, z: (x, y + 0.004 * (1 - (x / 0.029) ** 2) - 0.002, z - 0.003 * (x / 0.029) ** 2))

    # ----- hair -----
    def cap(r, th, wav=0.04, front=0.0, seed=1):
        rng = np.random.default_rng(seed)
        ph = rng.random(6) * TAU
        def f(u, v):
            a = u * TAU
            edge = th + wav * math.sin(5 * a + ph[0]) + 0.02 * math.sin(9 * a + ph[1])
            edge += front * math.exp(-((a - math.pi / 2) ** 2) * 2.5)
            t = v * edge
            bump = 1 + 0.02 * abs(math.sin(7 * a + ph[2]) * math.sin(5 * t + ph[3]))     # only ever outwards, so no scalp shows
            rr = r * bump
            return (-rr * math.cos(a) * math.sin(t), rr * math.cos(t), rr * math.sin(a) * math.sin(t))
        bm = grid(f, 24, 8, close_u=True)
        bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
        from lib import _flip_out
        _flip_out(bm)
        return _sharp(bm)
    # a little larger than the three.js caps: the head is stretched to 1.08 tall and must not poke through the crown
    P['capShort'] = cap(0.156, math.pi * 0.42, 0.03, 0.06, 3)
    P['capFull'] = cap(0.16, math.pi * 0.5, 0.025, 0.04, 5)
    P['sides'] = sphere(0.147, 22, 8, math.pi * 0.85, math.pi * 1.3, math.pi * 0.36, math.pi * 0.22)
    P['longBack'] = deform(box(0.27, 0.34, 0.09, 0.035, 3), lambda x, y, z: (x * (1 - 0.12 * smoothstep(0.17, -0.17, y)), y, z * (1 - 0.3 * smoothstep(0.1, -0.17, y)) - 0.01 * smoothstep(0.1, -0.17, y)))
    P['bun'] = join(deform(sphere(0.062, 16, 12), lambda x, y, z: (x * 1.05, y * 0.9, z)), xf(torus(0.045, 0.02, 8, 18), T(0, 0, 0.03)))
    P['curl'] = sphere(0.052, 10, 8)
    braid = []
    for k in range(7):
        y = -0.16 + k * 0.053
        braid.append(xf(deform(sphere(1, 8, 5), lambda x, yy, z: (x * 0.026, yy * 0.034, z * 0.022)), T(0.008 * (1 if k % 2 else -1), y, 0) @ RZ(0.35 * (1 if k % 2 else -1))))
    P['strand'] = join(*braid)

    # ----- beards, glasses -----
    P['beard'] = deform(sphere(0.135, 24, 10, 0, TAU, math.pi * 0.6, math.pi * 0.4),
                        lambda x, y, z: (x * (1 - 0.15 * smoothstep(-0.06, -0.135, y)), y - 0.01 * smoothstep(-0.08, -0.135, y), z * (1.06 if z > 0 else 0.95)))
    P['tache'] = extrude([(-0.04, -0.012), (-0.022, -0.004), (0.0, -0.003), (0.022, -0.004), (0.04, -0.012), (0.032, 0.003),
                          (0.012, 0.008), (0.0, 0.006), (-0.012, 0.008), (-0.032, 0.003)], 0.016)
    P['goatee'] = deform(sphere(0.032, 12, 8), lambda x, y, z: (x, y * 1.25, z * 0.85))

    # ----- headwear -----
    P['hijab'] = sphere(0.165, 28, 18, math.pi * 0.5 + 0.62, math.pi * 2 - 1.24, 0, math.pi * 0.8)
    def drape(u, v):
        a = u * TAU; y = (v - 0.5) * 0.24; r = 0.15 + (0.25 - 0.15) * (0.5 - y / 0.24) + 0.008 * math.sin(9 * a) * (0.5 - y / 0.24)
        return (r * math.sin(a), y, r * math.cos(a))
    P['drape'] = grid(drape, 36, 4, close_u=True)
    P['band'] = torus(0.152, 0.03, 8, 28)
    P['brim'] = grid(lambda u, v: ((u - 0.5) * 0.2, -0.5 * ((u - 0.5) * 0.2) ** 2 * 3 - 0.02 * (v - 0.5) * 0.1, (v - 0.5) * 0.1 + 0.02 * math.cos((u - 0.5) * math.pi) * (v > 0.5)), 8, 3)
    P['flat'] = deform(sphere(0.162, 24, 8, 0, TAU, 0, math.pi * 0.5), lambda x, y, z: (x, y * 0.32 - 0.02 + (0.012 if z < 0 else 0) * smoothstep(0, -0.16, z), z * 1.06))

    # ----- clothes -----
    def skirt(u, v):
        a = u * TAU
        pts = [(0.17, 0.9), (0.21, 0.75), (0.27, 0.46), (0.265, 0.44)]
        k = v * 3; i = min(int(k), 2); t = k - i
        r = pts[i][0] + (pts[i + 1][0] - pts[i][0]) * t; y = pts[i][1] + (pts[i + 1][1] - pts[i][1]) * t
        r *= 1 + 0.05 * math.sin(10 * a) * smoothstep(0.85, 0.46, y)
        return (r * math.sin(a), y, r * math.cos(a))
    P['skirt'] = grid(skirt, 40, 6, close_u=True)
    P['shirt'] = extrude([(-0.05, 0.085), (0.05, 0.085), (0.0, -0.085)], 0.01)
    P['tie'] = join(extrude([(-0.017, 0.12), (0.017, 0.12), (0.012, 0.09), (-0.012, 0.09)], 0.016),
                    extrude([(-0.01, 0.09), (0.01, 0.09), (0.022, -0.09), (0.0, -0.12), (-0.022, -0.09)], 0.01))
    def scarf(u, v):
        a, b = u * TAU, v * TAU
        rr = 0.035 * (1 + 0.08 * math.cos(b * 2) + 0.05 * math.sin(a * 24))
        return ((0.075 + rr * math.cos(b)) * math.cos(a), (0.075 + rr * math.cos(b)) * math.sin(a), rr * math.sin(b))
    sc = grid(scarf, 24, 6, close_u=True, close_v=True)
    from lib import _flip_out
    _flip_out(sc)
    P['scarf'] = join(sc, xf(box(0.07, 0.025, 0.2, 0.01), T(0.05, -0.06, -0.12) @ RX(0.25)))
    P['badge'] = box(0.06, 0.035, 0.01, 0.003)

    # ----- props -----
    P['stick'] = join(cyl(0.014, 0.012, 0.86, 8), xf(torus(0.045, 0.014, 8, 14, math.pi), T(0.045, 0.43, 0)),
                      xf(cyl(0.016, 0.016, 0.03, 8), T(0, -0.43, 0)))
    P['handbag'] = join(box(0.2, 0.15, 0.07, 0.02, 2), xf(torus(0.06, 0.008, 6, 14, math.pi), T(0, 0.075, 0)),
                        xf(box(0.2, 0.05, 0.075, 0.01), T(0, 0.045, 0.002)))
    P['pack'] = join(box(0.26, 0.32, 0.12, 0.04, 2), xf(box(0.2, 0.14, 0.05, 0.025, 2), T(0, -0.06, -0.075)),
                     xf(box(0.24, 0.06, 0.13, 0.02, 2), T(0, 0.14, 0.005)))

    # ----- money -----
    # 288 of these are drawn at once, so keep it light: a chamfered disc
    P['coin'] = bevel_coin()
    P['gilt'] = join(xf(box(0.48, 0.03, 0.32, 0.006), T(0, -0.033, 0)), xf(box(0.47, 0.03, 0.31, 0.006), T(0.004, 0.0, -0.003) @ RY(0.02)),
                     xf(box(0.475, 0.03, 0.315, 0.006), T(-0.003, 0.033, 0.002) @ RY(-0.015)), xf(box(0.05, 0.106, 0.326, 0.004), T(0.08, 0, 0)))

    # ----- loan town -----
    P['houseWall'] = join(box(0.32, 0.24, 0.32, 0.008),
                          xf(box(0.07, 0.11, 0.02, 0.004), T(0.0, -0.065, 0.16)),
                          *[xf(box(0.06, 0.06, 0.016, 0.004), T(sx * 0.095, 0.03, 0.16)) for sx in (-1, 1)],
                          *[xf(box(0.016, 0.06, 0.06, 0.004), T(sx * 0.16, 0.03, 0)) for sx in (-1, 1)])
    roof = cyl(0.0, 0.262, 0.2, 4)
    P['houseRoof'] = join(roof, xf(box(0.04, 0.1, 0.04, 0.004), T(0.07, 0.03, 0.07)))
    P['shopWall'] = join(box(0.42, 0.3, 0.34, 0.008), xf(box(0.3, 0.13, 0.02, 0.006), T(0.03, -0.03, 0.17)),
                         xf(box(0.07, 0.17, 0.02, 0.004), T(-0.16, -0.065, 0.17)), xf(box(0.44, 0.03, 0.36, 0.006), T(0, 0.16, 0)))
    P['awning'] = deform(box(0.44, 0.04, 0.12, 0.006), lambda x, y, z: (x, y - z * 0.4, z))
    P['carBody'] = join(box(0.34, 0.07, 0.18, 0.025, 2), xf(box(0.3, 0.04, 0.17, 0.015), T(0, 0.04, 0)))
    wheels = [xf(cyl(0.035, 0.035, 0.03, 12, 0.006), T(sx * 0.11, -0.135, sz * 0.085) @ RX(math.pi / 2)) for sx in (-1, 1) for sz in (-1, 1)]
    P['carCabin'] = join(deform(box(0.18, 0.08, 0.16, 0.02, 2), lambda x, y, z: (x * (1 - 0.25 * (y + 0.04) / 0.08), y, z * (1 - 0.1 * (y + 0.04) / 0.08))), *wheels)

    obs = []
    for k, bm in P.items():
        obs.append(make_object('P_' + k, bm, mat, uv0=False))
    export(out_path, obs)
    print('parts: %d' % len(obs))


if __name__ == '__main__':
    out = sys.argv[sys.argv.index('--') + 1] if '--' in sys.argv else os.path.join(os.path.dirname(__file__), 'out', 'parts.glb')
    os.makedirs(os.path.dirname(out), exist_ok=True)
    build(out)
