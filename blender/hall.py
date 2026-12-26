"""Builds the banking hall, the front of the hall, the wealth lounge, the upgrade furniture and the boardroom.

Live parts keep their own named nodes so web/scene.js can draw on them or move them:
  BoardCal BoardRate BoardSign PosterSave PosterFix PosterScam Window0-3 DoorOutside TellerScreen Beacon
  VaultDoorPivot VaultWheel Clock ClockMinute ClockHour LoungeScreen AnalystScreen AppFace RoomWindow RoomBoard
  groups: Hall Front Lounge AnalystDesk AppStand Room
The static meshes share one baked ambient-occlusion map (second UV set).
"""
import math
import os
import sys

import bpy
import numpy as np
from mathutils import Vector

sys.path.insert(0, os.path.dirname(__file__))
from lib import (TAU, Acc, RX, RY, RZ, S, T, box, circle, cyl, empty, export, extrude, image, join, lathe, material,
                 make_object, plane, rect, reset, sphere, sweep, torus, xf)
import textures as tx

AO_SIZE = int(os.environ.get('AO_SIZE', 2048))
AO_SAMPLES = int(os.environ.get('AO_SAMPLES', 16))


def build(out_path):
    sc = reset()
    ao = bpy.data.images.new('hall_ao', AO_SIZE, AO_SIZE, alpha=False)
    ao.colorspace_settings.name = 'Non-Color'
    TX = {k: image(k, f()) for k, f in (('floor', tx.floor), ('plaster', tx.plaster), ('wood', tx.wood),
                                         ('planks', tx.planks), ('stone', tx.stone), ('felt', tx.felt), ('rug', tx.rug))}

    def mset(ao_img, sfx):
        def m(name, *a, **k): return material(name + sfx, *a, ao=ao_img, **k)
        return dict(
            floor=m('Floor', 0xffffff, 0.3, 0.0, tex=TX['floor']),
            wall=m('Wall', 0x15372f, 0.92, tex=TX['plaster']),
            dado=m('Dado', 0x123129, 0.55),
            brass=m('Brass', 0xc99a3e, 0.32, 0.6, emissive=0x2a1c05),
            walnut=m('Walnut', 0x4a3426, 0.55, tex=TX['wood']),
            top=m('CounterTop', 0x6e4a32, 0.38, tex=TX['wood']),
            panel=m('Panel', 0x332419, 0.5, tex=TX['wood']),
            stone=m('Stone', 0x2b5a4e, 0.35, tex=TX['stone']),
            baize=m('Baize', 0x2f6b4a, 1.0, tex=TX['felt']),
            rope=m('Rope', 0x7a1f2f, 0.85),
            pot=m('Pot', 0xa5562c, 0.85),
            soil=m('Soil', 0x2a1d14, 1.0),
            leaf=m('Leaf', 0x2f6b3a, 0.7),
            black=m('Black', 0x111a18, 0.45, 0.2),
            steel=m('Steel', 0x8c9e98, 0.38, 0.55),
            face=m('ClockFace', 0xf3efe2, 0.6),
            ink=m('Ink', 0x1c1410, 0.5),
            planks=m('RoomFloor', 0x7a5a42, 0.5, tex=TX['planks']),
            rwall=m('RoomWall', 0x1f5246, 0.9, tex=TX['plaster']),
            rdark=m('RoomDark', 0x1c120c, 0.5),
            leather=m('Leather', 0x5a3a2a, 0.45),
            gold=m('Frame', 0xd9ab4f, 0.3, 0.45),
        )
    MS = mset(ao, '')
    MS['rug'] = material('Rug', 0xffffff, 0.95, tex=TX['rug'], ao=ao)
    MS['leaf'].use_backface_culling = False
    MS['rope'].use_backface_culling = False
    # parts that move or hide: no baked occlusion (it would not move with them)
    MD = dict(
        brass=material('Brass_d', 0xc99a3e, 0.32, 0.6, emissive=0x2a1c05),
        steel=material('Steel_d', 0x8c9e98, 0.36, 0.6),
        ink=material('Ink_d', 0x1c1410, 0.5),
        walnut=material('Walnut_d', 0x4a3426, 0.55, tex=TX['wood']),
        velvet=material('Velvet_d', 0x6b2a3a, 0.9),
        lrug=material('LoungeRug_d', 0x1f3554, 1.0, tex=TX['felt']),
        black=material('Black_d', 0x111a18, 0.45, 0.2),
    )
    glass = material('Glass', 0xa9dccd, 0.08, 0.1, alpha=0.14)
    glow = material('LampGlow', 0xfff1d0, 0.4, emissive=0xffd890, emissive_strength=1.0)
    light_bar = material('LightBar', 0xfff1d0, 0.4, emissive=0xffe2a8)
    canvas = material('Canvas', 0xffffff, 0.7)
    screen = material('Screen', 0x1d3a33, 0.4, emissive=0x1f4a40)

    G = {}
    G['Hall'] = empty('Hall'); G['Front'] = empty('Front')
    G['Lounge'] = empty('Lounge', loc=(3.5, 0, 1.4))
    G['AnalystDesk'] = empty('AnalystDesk'); G['AppStand'] = empty('AppStand')
    G['Room'] = empty('Room', loc=(80, 0, 0))
    A = Acc()
    named = []       # separate objects: (object, in_bake)

    def add(g, m, bm, *Ms):
        M = Ms[0]
        for x in Ms[1:]: M = M @ x
        A.add(g, m, bm, M if Ms else None)

    def P(g, m, bm, x=0, y=0, z=0, ry=0.0, rx=0.0, rz=0.0):
        A.add(g, m, bm, T(x, y, z) @ RY(ry) @ RX(rx) @ RZ(rz))

    def frame_path(w, h, z=0):
        return [Vector((-w / 2, -h / 2, z)), Vector((w / 2, -h / 2, z)), Vector((w / 2, h / 2, z)), Vector((-w / 2, h / 2, z))]

    def moulding(g, m, w, h, x, y, z, ry=0.0, prof=None):
        """A picture-frame moulding around a w x h opening, facing +z (before ry)."""
        prof = prof or [(-0.05, 0.0), (0.05, 0.0), (0.05, 0.025), (0.03, 0.05), (-0.02, 0.06), (-0.05, 0.035)]
        # profile x across the frame (outwards), y towards the viewer
        bm = sweep(frame_path(w + 0.1, h + 0.1), [(px, py) for px, py in prof], closed=True, up=Vector((0, 0, 1)))
        P(g, m, bm, x, y, z, ry)

    def named_plane(name, w, h, mat, parent, loc, ry=0.0, bake=False):
        o = make_object(name, plane(w, h), mat, parent=parent, loc=loc, rot_y=ry, keep_uv=True)
        named.append((o, bake)); return o

    H, F = 'Hall', 'Front'

    # ---------------- floor and rug ----------------
    P(H, MS['floor'], box(30, 0.1, 15.0), 0, -0.05, 0.9)
    rugo = make_object('Rug', xf(plane(2.4, 9), RX(-math.pi / 2)), MS['rug'], parent=G['Hall'], loc=(0, 0.012, 3.2), keep_uv=True)
    named.append((rugo, True))
    for sx in (-1, 1): P(H, MS['brass'], box(0.12, 0.012, 9.24), sx * 1.26, 0.006, 3.2)
    P(H, MS['brass'], box(2.64, 0.012, 0.12), 0, 0.006, -1.36)

    # ---------------- back wall ----------------
    P(H, MS['wall'], box(30, 10, 0.4), 0, 5, -6.2)
    P(H, MS['dado'], box(30, 1.3, 0.12), 0, 0.65, -5.95)
    P(H, MS['dado'], box(30, 0.16, 0.08, 0.02), 0, 0.08, -5.86)
    for i in range(-10, 11):
        x = i * 1.4
        P(H, MS['dado'], box(1.12, 0.78, 0.035, 0.012, 1), x, 0.7, -5.875)
        P(H, MS['dado'], box(0.9, 0.56, 0.03, 0.025, 1), x, 0.7, -5.85)
    P(H, MS['brass'], box(30, 0.08, 0.16, 0.025), 0, 1.32, -5.93)
    P(H, MS['brass'], box(30, 0.12, 0.2, 0.03), 0, 6.6, -5.93)
    P(H, MS['dado'], box(30, 0.34, 0.32, 0.05), 0, 7.0, -5.92)
    for x in (-10.6, -6.65, -2.75, 2.75, 6.65, 10.6):
        P(H, MS['dado'], box(0.46, 5.2, 0.12, 0.02), x, 3.95, -5.92)
        P(H, MS['dado'], box(0.36, 4.8, 0.03, 0.01), x, 3.95, -5.855)
        P(H, MS['dado'], box(0.6, 0.2, 0.2, 0.03), x, 6.42, -5.9)
        P(H, MS['brass'], box(0.56, 0.05, 0.19, 0.015), x, 6.3, -5.9)
        P(H, MS['dado'], box(0.58, 0.2, 0.18, 0.03), x, 1.46, -5.9)

    # ---------------- vault ----------------
    vx, vy, vz = 0, 2.55, -5.85
    P(H, MS['brass'], torus(2.0, 0.22, 10, 48), vx, vy, vz)
    P(H, MS['brass'], torus(2.26, 0.05, 5, 48), vx, vy, vz - 0.08)
    for i in range(24):
        a = i / 24 * TAU
        P(H, MS['brass'], sphere(0.045, 6, 4), vx + math.cos(a) * 2.0, vy + math.sin(a) * 2.0, vz + 0.2)
    P(H, MS['black'], cyl(1.95, 1.95, 0.06, 48), vx, vy, vz - 0.12, rx=math.pi / 2)
    for dy in (-0.95, 0.95):
        P(H, MS['brass'], box(0.32, 0.42, 0.34, 0.04), vx - 1.98, vy + dy, vz + 0.05)
        P(H, MS['brass'], cyl(0.07, 0.07, 0.5, 16, 0.01), vx - 2.0, vy + dy, vz + 0.24)
    piv = empty('VaultDoorPivot', parent=G['Hall'], loc=(vx - 1.85, vy, vz))
    door = join(
        xf(cyl(1.84, 1.84, 0.34, 48, 0.045), T(1.85, 0, 0.12) @ RX(math.pi / 2)),
        xf(cyl(1.5, 1.5, 0.05, 48, 0.012), T(1.85, 0, 0.31) @ RX(math.pi / 2)),
        xf(cyl(0.95, 0.95, 0.05, 40, 0.012), T(1.85, 0, 0.34) @ RX(math.pi / 2)),
    )
    bolts = join(*[xf(cyl(0.07, 0.07, 0.12, 8), T(1.85 + math.cos(a) * 1.65, math.sin(a) * 1.65, 0.3) @ RX(math.pi / 2))
                   for a in (i / 12 * TAU for i in range(12))],
                 *[xf(cyl(0.05, 0.05, 0.06, 8), T(1.85 + math.cos(a) * 1.2, math.sin(a) * 1.2, 0.36) @ RX(math.pi / 2))
                   for a in (i / 8 * TAU + 0.2 for i in range(8))])
    dm = join(door)
    do = make_object('VaultDoor', dm, MD['steel'], parent=piv)
    bo = make_object('VaultBolts', bolts, MD['brass'], parent=piv)
    named += [(do, False), (bo, False)]
    wheel = join(
        torus(0.62, 0.065, 6, 28),
        *[xf(box(1.5, 0.075, 0.075, 0.02), RZ(i * math.pi / 3)) for i in range(3)],
        *[xf(sphere(0.075, 8, 6), T(math.cos(i * math.pi / 3) * 0.78, math.sin(i * math.pi / 3) * 0.78, 0)) for i in range(6)],
        xf(cyl(0.17, 0.17, 0.14, 24, 0.03), RX(math.pi / 2)),
        xf(cyl(0.1, 0.1, 0.2, 16, 0.02), RX(math.pi / 2)),
    )
    wp = empty('VaultWheel', parent=piv, loc=(1.85, 0, 0.36))      # an empty pivot: the packer may move a mesh node's origin
    wo = make_object('VaultWheelMesh', wheel, MD['brass'], parent=wp)
    named.append((wo, False))

    # ---------------- boards, sign, lamps ----------------
    for name, w, h, x, y in (('BoardCal', 2.8, 1.6, -4.7, 3.15), ('BoardRate', 2.8, 1.6, 4.7, 3.15), ('BoardSign', 7.2, 0.9, 0, 5.75)):
        P(H, MS['black'], box(w + 0.12, h + 0.12, 0.03), x, y, -5.985)
        moulding(H, MS['brass'], w, h, x, y, -6.0)
        named_plane(name, w, h, canvas, G['Hall'], (x, y, -5.965))
    for x in (-4.59, 4.59):
        P(H, MS['brass'], cyl(0.1, 0.1, 0.03, 24, 0.008), x, 4.45, -5.985, rx=math.pi / 2)
        arm = [Vector((x, 4.45, -5.98)), Vector((x, 4.47, -5.9)), Vector((x, 4.52, -5.84)), Vector((x, 4.56, -5.8))]
        P(H, MS['brass'], sweep(arm, circle(0.018, 8)))
        P(H, MS['brass'], lathe([(0.0, 4.5), (0.06, 4.5), (0.07, 4.53), (0.05, 4.56), (0.0, 4.56)], 16), x, 0, -5.8)
        g = sphere(0.16, 16, 10); P(H, glow, g, x, 4.68, -5.8)

    # ---------------- counter ----------------
    cz = -1.75
    P(H, MS['panel'], box(11.1, 0.12, 0.96, 0.02), 0, 0.06, cz)
    P(H, MS['walnut'], box(11, 0.96, 0.9, 0.02), 0, 0.58, cz)
    P(H, MS['top'], box(11.3, 0.07, 1.08, 0.028, 3), 0, 1.085, cz)
    P(H, MS['top'], box(11.2, 0.04, 1.0, 0.015), 0, 1.035, cz)
    for zz in (-1.22, -2.28):
        P(H, MS['brass'], cyl(0.018, 0.018, 11.2, 10), 0, 1.137, zz, rz=math.pi / 2)
    for x in np.arange(-4.5, 4.51, 1.5):
        P(H, MS['panel'], box(1.24, 0.72, 0.035, 0.012), x, 0.56, -1.285)
        P(H, MS['walnut'], box(1.02, 0.5, 0.035, 0.035, 3), x, 0.56, -1.262)
        P(H, MS['brass'], box(0.08, 0.03, 0.02, 0.008), x, 0.84, -1.262)
    for x in (-5.25, -3.75, -2.25, -0.75, 0.75, 2.25, 3.75, 5.25):
        P(H, MS['walnut'], box(0.1, 0.84, 0.05, 0.015), x, 0.56, -1.28)
    P(H, MS['brass'], box(11.05, 0.045, 0.045, 0.012), 0, 0.165, -1.27)
    # screens: brass posts, rails and glass
    for x in (-5.4, -1.8, 1.8, 5.4):
        P(H, MS['brass'], lathe([(0.0, 1.12), (0.075, 1.12), (0.075, 1.16), (0.05, 1.2), (0.042, 1.24), (0.042, 2.5),
                                 (0.06, 2.53), (0.06, 2.57), (0.0, 2.57)], 12), x, 0, cz)
        P(H, MS['brass'], sphere(0.065, 14, 10), x, 2.7, cz)
    P(H, MS['brass'], box(11.0, 0.06, 0.12, 0.02), 0, 2.6, cz)
    P(H, MS['brass'], box(11.0, 0.03, 0.06, 0.01), 0, 1.15, cz)
    for x0 in (-3.6, 3.6):
        for k in range(1, 7):
            P(H, MS['brass'], cyl(0.008, 0.008, 1.3, 6), x0 - 1.75 + k * 0.5, 1.8, cz + 0.03)
    # a brass crest over each teller's window
    for x0 in (-3.6, 0.0, 3.6):
        P(H, MS['brass'], torus(0.5, 0.02, 4, 16, math.pi), x0, 2.63, cz)
        P(H, MS['brass'], cyl(0.035, 0.035, 0.08, 10), x0, 3.16, cz)
    gl = join(xf(box(3.5, 1.3, 0.025), T(-3.6, 1.8, cz)), xf(box(3.5, 1.3, 0.025), T(3.6, 1.8, cz)), xf(box(3.5, 0.75, 0.025), T(0, 2.2, cz)))
    go = make_object('CounterGlass', gl, glass, parent=G['Hall']); named.append((go, False))
    # monitor and alarm beacon
    P(H, MS['black'], box(0.62, 0.42, 0.05, 0.012), 1.1, 1.42, -1.95)
    P(H, MS['black'], cyl(0.025, 0.025, 0.22, 10), 1.1, 1.22, -1.97)
    P(H, MS['black'], box(0.26, 0.02, 0.16, 0.008), 1.1, 1.13, -1.97)
    named_plane('TellerScreen', 0.54, 0.34, screen, G['Hall'], (1.1, 1.42, -1.923))
    bo2 = make_object('Beacon', sphere(0.14, 20, 10, thl=math.pi / 2), screen, parent=G['Hall'], loc=(-1.1, 1.13, -1.95))
    named.append((bo2, False))
    P(H, MS['brass'], torus(0.145, 0.015, 6, 24), -1.1, 1.13, -1.95, rx=math.pi / 2)

    # ---------------- columns ----------------
    def fluted(r=0.42, h=6.5, n=16, seg=64):
        def f(u, v):
            a = u * TAU; fl = 0.5 + 0.5 * math.cos(n * a); rr = r * (1 - 0.06 * v) - 0.022 * fl ** 2
            return (rr * math.sin(a), v * h, rr * math.cos(a))
        from lib import grid
        bm = grid(f, seg, 1, close_u=True)
        import bmesh
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        return bm
    for x in (-8.6, 8.6):
        for z in (-4.6, 1.2):
            P(H, MS['stone'], fluted(), x, 0.3, z)
            P(H, MS['stone'], box(1.15, 0.2, 1.15, 0.03), x, 0.1, z)
            P(H, MS['brass'], torus(0.47, 0.06, 5, 24), x, 0.26, z, rx=math.pi / 2)
            P(H, MS['brass'], torus(0.43, 0.035, 4, 24), x, 0.36, z, rx=math.pi / 2)
            P(H, MS['brass'], torus(0.41, 0.04, 4, 24), x, 6.74, z, rx=math.pi / 2)
            P(H, MS['brass'], cyl(0.62, 0.42, 0.22, 24), x, 6.88, z)
            P(H, MS['stone'], box(1.3, 0.16, 1.3, 0.03), x, 7.07, z)

    # ---------------- tables ----------------
    def leg(hh):
        return lathe([(0.0, 0.0), (0.05, 0.0), (0.045, 0.06), (0.035, 0.12), (0.05, hh * 0.45), (0.035, hh * 0.7),
                      (0.045, hh * 0.92), (0.06, hh), (0.0, hh)], 10)
    # cash table: walnut with a brass band, coins and gilts sit on it at y 0.95
    tx_, tz_ = 5.95, -2.75
    P(H, MS['walnut'], box(3.3, 0.06, 2.3, 0.018), tx_, 0.92, tz_)
    P(H, MS['brass'], box(3.34, 0.025, 2.34, 0.006), tx_, 0.885, tz_)
    P(H, MS['walnut'], box(3.0, 0.16, 2.0, 0.01), tx_, 0.79, tz_)
    for sx in (-1, 1):
        for sz in (-1, 1): P(H, MS['walnut'], leg(0.72), tx_ + sx * 1.42, 0, tz_ + sz * 0.92)
    # loan table: green baize with a walnut rim, buildings stand at y 0.9
    lx, lz = -6.1, -2.1
    P(H, MS['baize'], box(3.6, 0.05, 3.4), lx, 0.875, lz)
    for sx in (-1, 1):
        P(H, MS['walnut'], box(0.12, 0.09, 3.64, 0.02), lx + sx * 1.86, 0.885, lz)
        P(H, MS['walnut'], box(3.6, 0.09, 0.12, 0.02), lx, 0.885, lz + sx * 1.76)
    P(H, MS['walnut'], box(3.6, 0.16, 3.4, 0.01), lx, 0.77, lz)
    for sx in (-1, 1):
        for sz in (-1, 1): P(H, MS['walnut'], leg(0.69), lx + sx * 1.7, 0, lz + sz * 1.6)

    # ---------------- stanchions and ropes ----------------
    post = lathe([(0.0, 0.0), (0.15, 0.0), (0.15, 0.015), (0.12, 0.04), (0.04, 0.06), (0.024, 0.1), (0.022, 0.86),
                  (0.034, 0.88), (0.034, 0.9), (0.0, 0.9)], 10)
    for sx in (-1, 1):
        prev = None
        for z in (0.0, 1.37, 2.74, 4.11, 5.48):
            x = sx * 0.98
            P(H, MS['brass'], post.copy(), x, 0, z)
            P(H, MS['brass'], sphere(0.048, 8, 6), x, 0.94, z)
            if prev is not None:
                pts = [Vector((x, 0.86 - 0.09 * (1 - (2 * t - 1) ** 2), prev + 0.03 + (z - prev - 0.06) * t)) for t in np.linspace(0, 1, 14)]
                P(H, MS['rope'], sweep(pts, circle(0.022, 8)))
                for zz in (prev + 0.04, z - 0.04): P(H, MS['brass'], cyl(0.028, 0.028, 0.04, 10), x, 0.86, zz, rx=math.pi / 2)
            prev = z

    # ---------------- front of the hall (seen from the teller's window) ----------------
    P(F, MS['wall'], box(28, 9, 0.3), 0, 4.5, 7.85)
    DOOR = (1.05, 2.75)

    def span(y, h, d, z, m, bev=0.0):
        """A horizontal band along the front wall that stops either side of the door."""
        for a, b in ((-14, DOOR[0]), (DOOR[1], 14)):
            P(F, m, box(b - a, h, d, bev), (a + b) / 2, y, z)
    span(0.55, 1.1, 0.1, 7.66, MS['dado'])
    span(0.08, 0.16, 0.08, 7.58, MS['dado'], 0.02)
    for i in range(-9, 10):
        x = i * 1.4 + 0.35
        if DOOR[0] - 0.6 < x < DOOR[1] + 0.6: continue
        P(F, MS['dado'], box(1.1, 0.64, 0.035, 0.012, 1), x, 0.58, 7.6)
        P(F, MS['dado'], box(0.88, 0.44, 0.03, 0.025, 1), x, 0.58, 7.58)
    span(1.12, 0.07, 0.12, 7.65, MS['brass'], 0.02)
    P(F, MS['brass'], box(28, 0.12, 0.14, 0.03), 0, 5.3, 7.64)
    P(F, MS['dado'], box(28, 0.3, 0.28, 0.05), 0, 5.6, 7.62)

    def arch_path(cx, hw, y0, y1, z, n=24):
        """Rectangle with a semicircular head: bottom y0, top y1, half width hw."""
        yc = y1 - hw
        pts = [Vector((cx - hw, y0, z))]
        pts += [Vector((cx - hw, yc, z))]
        pts += [Vector((cx - hw * math.cos(t), yc + hw * math.sin(t), z)) for t in np.linspace(0, math.pi, n)[1:-1]]
        pts += [Vector((cx + hw, yc, z)), Vector((cx + hw, y0, z))]
        return pts
    for i, x in enumerate((-3.6, 3.8, -6.9, 6.9)):
        named_plane(f'Window{i}', 1.8, 3.6, canvas, G['Front'], (x, 2.95, 7.69), ry=math.pi)
        # stone surround, brass frame and glazing bars
        P(F, MS['stone'], sweep(arch_path(x, 0.92, 1.12, 4.85, 7.7), [(0.0, 0.0), (0.2, 0.0), (0.2, 0.05), (0.05, 0.1), (0.0, 0.1)], closed=False, up=Vector((0, 0, -1))))
        P(F, MS['brass'], sweep(arch_path(x, 0.86, 1.15, 4.75, 7.67), rect(0.07, 0.05), closed=False, up=Vector((0, 0, -1))))
        P(F, MS['brass'], box(0.04, 3.52, 0.035, 0.01), x, 2.95, 7.665)
        for yy in (2.64, 3.89): P(F, MS['brass'], box(1.7, 0.04, 0.035, 0.01), x, yy, 7.665)
        P(F, MS['stone'], box(2.2, 0.1, 0.32, 0.025), x, 1.1, 7.56)
        P(F, MS['brass'], box(2.0, 0.035, 0.05, 0.01), x, 1.17, 7.42)
        P(F, MS['stone'], box(0.34, 0.22, 0.1, 0.03), x, 5.0, 7.62)
    # entrance door
    DX = 1.9
    named_plane('DoorOutside', 1.5, 2.7, canvas, G['Front'], (DX, 1.35, 7.69), ry=math.pi)
    P(F, MS['brass'], sweep([Vector((DX - 0.8, 0, 7.64)), Vector((DX - 0.8, 2.82, 7.64)), Vector((DX + 0.8, 2.82, 7.64)), Vector((DX + 0.8, 0, 7.64))],
                            rect(0.09, 0.08, 0.015), closed=False, up=Vector((0, 0, -1))))
    for x in (-0.39, 0.39):
        P(F, MS['brass'], sweep([Vector((DX + x - 0.35, 0.05, 7.62)), Vector((DX + x - 0.35, 2.72, 7.62)), Vector((DX + x + 0.35, 2.72, 7.62)),
                                  Vector((DX + x + 0.35, 0.05, 7.62)), Vector((DX + x - 0.35, 0.05, 7.62))], rect(0.06, 0.05, 0.01), closed=False, up=Vector((0, 0, -1))))
        P(F, MS['brass'], box(0.66, 0.3, 0.02, 0.005), DX + x, 0.2, 7.6)
        P(F, MS['brass'], cyl(0.022, 0.022, 0.6, 10, 0.004), DX + x - 0.22 * (1 if x > 0 else -1), 1.2, 7.54)
        for yy in (0.95, 1.45): P(F, MS['brass'], cyl(0.012, 0.012, 0.06, 8), DX + x - 0.22 * (1 if x > 0 else -1), yy, 7.575, rx=math.pi / 2)
    dg = make_object('DoorGlass', join(xf(box(0.68, 2.62, 0.02), T(DX - 0.39, 1.38, 7.62)), xf(box(0.68, 2.62, 0.02), T(DX + 0.39, 1.38, 7.62))), glass, parent=G['Front'])
    named.append((dg, False))
    P(F, MS['dado'], box(1.9, 0.34, 0.12, 0.03), DX, 3.05, 7.66)
    P(F, MS['brass'], box(1.7, 0.05, 0.05, 0.01), DX, 2.9, 7.6)
    # clock (faces the room)
    CK = T(0, 4.45, 7.62) @ RY(math.pi)
    A.add(F, MS['dado'], cyl(0.56, 0.56, 0.04, 48, 0.01), CK @ T(0, 0, -0.04) @ RX(math.pi / 2))
    A.add(F, MS['face'], cyl(0.48, 0.48, 0.05, 48), CK @ RX(math.pi / 2))
    A.add(F, MS['brass'], torus(0.5, 0.045, 10, 48), CK)
    A.add(F, MS['brass'], torus(0.54, 0.018, 6, 48), CK @ T(0, 0, -0.02))
    for i in range(12):
        a = i / 12 * TAU
        A.add(F, MS['ink'], box(0.022 if i % 3 else 0.034, 0.05 if i % 3 else 0.1, 0.008), CK @ T(math.sin(a) * 0.39, math.cos(a) * 0.39, 0.03) @ RZ(-a))
    for i in range(60):
        if i % 5 == 0: continue
        a = i / 60 * TAU
        A.add(F, MS['ink'], box(0.006, 0.02, 0.006), CK @ T(math.sin(a) * 0.43, math.cos(a) * 0.43, 0.03) @ RZ(-a))
    ck = empty('Clock', parent=G['Front'], loc=(0, 4.45, 7.62), rot_y=math.pi)
    mh = join(xf(extrude([(-0.013, -0.06), (0.013, -0.06), (0.009, 0.3), (0.0, 0.34), (-0.009, 0.3)], 0.008), T(0, 0, 0)),
              xf(cyl(0.025, 0.025, 0.012, 16), RX(math.pi / 2)))
    hh = extrude([(-0.02, -0.04), (0.02, -0.04), (0.014, 0.18), (0.0, 0.22), (-0.014, 0.18)], 0.008)
    m_o = make_object('ClockMinuteMesh', mh, MD['ink'], parent=empty('ClockMinute', parent=ck, loc=(0, 0, 0.05)))
    h_o = make_object('ClockHourMesh', hh, MD['ink'], parent=empty('ClockHour', parent=ck, loc=(0, 0, 0.042)))
    named += [(m_o, False), (h_o, False)]
    # posters with live rates
    for name, w, h, x, y in (('PosterSave', 1.0, 1.4, -1.75, 2.35), ('PosterFix', 1.0, 1.4, 5.35, 2.35), ('PosterScam', 1.1, 1.4, 0, 2.3)):
        P(F, MS['black'], box(w + 0.06, h + 0.06, 0.02), x, y, 7.685)
        moulding(F, MS['brass'], w - 0.04, h - 0.04, x, y, 7.69, ry=math.pi,
                 prof=[(-0.035, 0.0), (0.035, 0.0), (0.035, 0.02), (0.0, 0.035), (-0.035, 0.025)])
        named_plane(name, w, h, canvas, G['Front'], (x, y, 7.672), ry=math.pi)
    # plants
    def plant(x, z, seed):
        rng = np.random.default_rng(seed)
        P(F, MS['pot'], lathe([(0.0, 0.0), (0.17, 0.0), (0.19, 0.02), (0.25, 0.42), (0.27, 0.44), (0.27, 0.5), (0.24, 0.5), (0.23, 0.46), (0.0, 0.46)], 20), x, 0, z)
        P(F, MS['soil'], cyl(0.23, 0.23, 0.02, 20), x, 0.46, z)
        import bmesh
        for k in range(16):
            ln = 0.55 + rng.random() * 0.45; wd = 0.07 + rng.random() * 0.05
            a = k / 16 * TAU + rng.random() * 0.4; tilt = 0.25 + rng.random() * 0.75
            def f(u, v, ln=ln, wd=wd, tilt=tilt):
                w = math.sin(math.pi * min(1, u * 1.15)) * wd * (1 - 0.3 * u)
                s = (v - 0.5) * 2 * w
                droop = (u * ln) ** 2 * 0.55 * tilt
                y = u * ln * math.cos(tilt * 0.9) - droop + abs(s) * 0.25
                zf = u * ln * math.sin(tilt * 0.9)
                return (s, y, zf)
            lf = __import__('lib').grid(f, 6, 2)
            P(F, MS['leaf'], lf, x, 0.46, z, ry=a)
    for i, x in enumerate((-5.3, 3.0, 8.4)): plant(x, 7.2, 30 + i)

    # ---------------- wealth lounge (local to the Lounge group) ----------------
    LG = 'Lounge'
    P(LG, MD['lrug'], cyl(1.5, 1.5, 0.02, 64), 0, 0.012, 0)
    P(LG, MD['brass'], torus(1.5, 0.03, 6, 64), 0, 0.02, 0, rx=math.pi / 2)
    for x, z, ry in ((-0.7, 0.35, 0.9), (0.65, -0.4, -2.3)):
        CH = T(x, 0, z) @ RY(ry)
        A.add(LG, MD['velvet'], box(0.76, 0.26, 0.7, 0.05), CH @ T(0, 0.27, 0))
        A.add(LG, MD['velvet'], box(0.6, 0.14, 0.58, 0.06, 3), CH @ T(0, 0.46, 0.04))
        A.add(LG, MD['velvet'], box(0.74, 0.62, 0.18, 0.07, 3), CH @ T(0, 0.7, -0.27) @ RX(-0.12))
        for sx in (-1, 1):
            A.add(LG, MD['velvet'], box(0.12, 0.26, 0.66, 0.04), CH @ T(sx * 0.36, 0.5, 0.01))
            A.add(LG, MD['velvet'], cyl(0.075, 0.075, 0.66, 16, 0.02), CH @ T(sx * 0.37, 0.63, 0.01) @ RX(math.pi / 2))
            for sz in (-1, 1): A.add(LG, MD['brass'], cyl(0.025, 0.018, 0.14, 10), CH @ T(sx * 0.32, 0.07, sz * 0.28))
    P(LG, MD['walnut'], cyl(0.32, 0.32, 0.05, 32, 0.012), 0, 0.5, 0)
    P(LG, MD['brass'], cyl(0.04, 0.05, 0.47, 12), 0, 0.24, 0)
    P(LG, MD['brass'], cyl(0.2, 0.22, 0.03, 24, 0.008), 0, 0.015, 0)
    P(LG, MD['brass'], cyl(0.03, 0.03, 1.1, 10), 1.05, 0.55, -0.75)
    P(LG, MD['brass'], cyl(0.2, 0.22, 0.03, 24, 0.008), 1.05, 0.015, -0.75)
    P(LG, MD['black'], box(1.5, 0.9, 0.05, 0.015), 1.05, 1.45, -0.78, ry=-0.45)
    named_plane('LoungeScreen', 1.42, 0.83, canvas, G['Lounge'], (1.05 + math.sin(-0.45) * 0.03, 1.45, -0.78 + math.cos(-0.45) * 0.03), ry=-0.45)

    # ---------------- upgrade furniture ----------------
    AD = 'AnalystDesk'
    P(AD, MD['walnut'], box(1.5, 0.05, 0.7, 0.015), -6.1, 0.755, 1.75)
    for sx in (-1, 1):
        P(AD, MD['walnut'], box(0.42, 0.73, 0.64, 0.012), -6.1 + sx * 0.52, 0.365, 1.75)
        for yy in (0.2, 0.45): P(AD, MD['brass'], box(0.12, 0.02, 0.02, 0.006), -6.1 + sx * 0.52, yy, 1.42)
    P(AD, MD['black'], box(0.52, 0.36, 0.04, 0.01), -6.1, 1.0, 1.92)
    P(AD, MD['black'], cyl(0.02, 0.02, 0.18, 8), -6.1, 0.86, 1.93)
    named_plane('AnalystScreen', 0.46, 0.3, screen, G['AnalystDesk'], (-6.1, 1.0, 1.897), ry=math.pi)
    AP = 'AppStand'
    P(AP, MD['black'], box(0.34, 0.5, 0.05, 0.02), 5.2, 1.4, -1.6)
    P(AP, MD['black'], box(0.2, 0.02, 0.12, 0.006), 5.2, 1.13, -1.62)
    named_plane('AppFace', 0.28, 0.42, screen, G['AppStand'], (5.2, 1.4, -1.573))

    # ---------------- boardroom (local to the Room group) ----------------
    R = 'Room'
    P(R, MS['planks'], box(18, 0.1, 14), 0, -0.05, 0)
    P(R, MS['rwall'], box(18, 5.2, 0.2), 0, 2.6, -4.2)
    P(R, MS['walnut'], box(18, 1.2, 0.12), 0, 0.6, -4.06)
    for i in range(-6, 7):
        P(R, MS['walnut'], box(1.1, 0.8, 0.03, 0.03), i * 1.35, 0.62, -3.99)
    P(R, MS['brass'], box(18, 0.05, 0.06, 0.012), 0, 1.22, -3.99)
    P(R, MS['walnut'], box(18, 0.2, 0.16, 0.04), 0, 4.0, -4.06)
    P(R, MS['walnut'], box(7.2, 0.1, 2.0, 0.03), 0, 0.8, -0.4)
    P(R, MS['brass'], box(7.26, 0.025, 2.06, 0.006), 0, 0.74, -0.4)
    for sx in (-1, 1): P(R, MS['rdark'], box(1.3, 0.72, 1.2, 0.02), sx * 2.3, 0.36, -0.4)
    P(R, MS['rdark'], box(3.4, 0.5, 0.06, 0.01), 0, 0.45, -0.4)
    P(R, light_bar, box(5.6, 0.06, 0.5, 0.02), 0, 4.2, -0.4)
    for sx in (-1, 1): P(R, MS['brass'], cyl(0.012, 0.012, 1.0, 6), sx * 2.6, 4.7, -0.4)
    for x in (-2.4, -0.8, 0.8, 2.4):
        P(R, MS['leather'], box(0.72, 1.0, 0.14, 0.05, 3), x, 0.9, -2.08, rx=0.08)
        P(R, MS['leather'], box(0.8, 0.14, 0.78, 0.05, 3), x, 0.42, -1.62)
        P(R, MS['brass'], cyl(0.03, 0.05, 0.32, 10), x, 0.18, -1.7)
        P(R, MS['brass'], cyl(0.3, 0.32, 0.03, 20, 0.006), x, 0.015, -1.7)
        for k in range(3):
            for j in range(2): P(R, MS['brass'], sphere(0.012, 6, 4), x - 0.2 + k * 0.2, 0.75 + j * 0.3, -2.0)
    moulding(R, MS['gold'], 3.3, 2.3, -4.6, 2.7, -4.1)
    named_plane('RoomWindow', 3.3, 2.3, canvas, G['Room'], (-4.6, 2.7, -4.07))
    P(R, MS['black'], box(4.0, 2.3, 0.08, 0.02), 3.6, 2.8, -4.06)
    named_plane('RoomBoard', 3.84, 2.14, canvas, G['Room'], (3.6, 2.8, -4.015))

    # ---------------- objects, UVs, bake, export ----------------
    scale = {MS['floor'].name: 0.5, MS['wall'].name: 0.5, MS['rwall'].name: 0.5, MS['planks'].name: 0.5, MS['stone'].name: 1.0,
             MS['baize'].name: 1.5, MS['walnut'].name: 1.0, MS['top'].name: 1.0, MS['panel'].name: 1.0, MD['walnut'].name: 1.0,
             MD['lrug'].name: 0.7}
    acc_obs = A.build(G, scale)
    static = [o for o in acc_obs if not any(o.parent == G[g] for g in ('Lounge', 'AnalystDesk', 'AppStand'))
              and all(not s.name.endswith('_d') and s.name not in ('LampGlow', 'LightBar') for s in o.data.materials)]
    static += [o for o, b in named if b]
    no_bake = [o for o in acc_obs if o not in static] + [o for o, b in named if not b]
    bake_ao(sc, static, no_bake, ao)
    export(out_path)
    print('hall: %d objects, %d static' % (len(acc_obs) + len(named), len(static)))


def bake_ao(sc, obs, hide, img):
    import time
    t0 = time.time()
    for o in obs:
        me = o.data
        if 'lm' not in me.uv_layers: me.uv_layers.new(name='lm')
        me.uv_layers.active = me.uv_layers['lm']
    bpy.ops.object.select_all(action='DESELECT')
    for o in obs: o.select_set(True)
    bpy.context.view_layer.objects.active = obs[0]
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.uv.smart_project(angle_limit=math.radians(80), island_margin=0.0, area_weight=0.0, correct_aspect=True, scale_to_bounds=False)
    bpy.ops.uv.pack_islands(rotate=True, margin=0.003)
    bpy.ops.object.mode_set(mode='OBJECT')
    for o in obs:
        if 'uv0' in o.data.uv_layers: o.data.uv_layers.active = o.data.uv_layers['uv0']
    print('lightmap uvs %.1fs' % (time.time() - t0))
    sc.world = bpy.data.worlds.new('w')
    sc.world.light_settings.distance = 0.9
    sc.cycles.samples = AO_SAMPLES
    sc.render.bake.margin = 6
    sc.render.bake.use_clear = True
    for o in hide: o.hide_render = True
    bpy.ops.object.select_all(action='DESELECT')
    for o in obs: o.select_set(True)
    bpy.context.view_layer.objects.active = obs[0]
    bpy.ops.object.bake(type='AO', margin=6, use_clear=True)
    for o in hide: o.hide_render = False
    print('ao bake %.1fs' % (time.time() - t0))
    # soften the sampling noise a little and keep the darkest corners from going black
    w, h = img.size
    px = np.empty(w * h * 4, np.float32); img.pixels.foreach_get(px)
    a = px.reshape(h, w, 4)[..., 0]
    k = np.pad(a, 1, mode='edge')
    a = (k[:-2, 1:-1] + k[2:, 1:-1] + k[1:-1, :-2] + k[1:-1, 2:] + 4 * a) / 8
    a = 0.18 + 0.82 * np.clip(a, 0, 1) ** 0.9
    out = np.ones((h, w, 4), np.float32); out[..., 0] = out[..., 1] = out[..., 2] = a
    img.pixels.foreach_set(out.ravel())
    img.file_format = 'PNG'
    img.pack()


if __name__ == '__main__':
    out = sys.argv[sys.argv.index('--') + 1] if '--' in sys.argv else os.path.join(os.path.dirname(__file__), 'out', 'hall.glb')
    os.makedirs(os.path.dirname(out), exist_ok=True)
    build(out)
