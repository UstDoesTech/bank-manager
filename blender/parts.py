"""Builds the part library: realistic people (blender/people.py), coins, gilts and the loan town.

Each part is a node named P_<key> at the origin. Coins, gilts and town pieces sit where the three.js shapes they replace
sat. People's parts sit in the space of the joint that carries them, and the joints are empty nodes named A_<joint>.
"""
import math
import os
import sys

import bpy  # before bmesh: the bpy module sets it up
import bmesh
import numpy as np
from mathutils import Vector

sys.path.insert(0, os.path.dirname(__file__))
from lib import (TAU, RX, RY, RZ, S, T, _sharp, box, circle, cyl, empty, export, extrude, grid, image, join, lathe, make_object, material,
                 reset, sphere, sweep, torus, xf)
import people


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

    people.build(P)
    # skin detail for the heads: normal maps for young and old faces, carried by the heads and two marker triangles
    def skin_mat(name, img):
        m = bpy.data.materials.new(name); nt = m.node_tree
        pr = nt.nodes['Principled BSDF']; pr.inputs['Roughness'].default_value = 0.55
        uvn = nt.nodes.new('ShaderNodeUVMap'); uvn.uv_map = 'uv0'
        ti = nt.nodes.new('ShaderNodeTexImage'); ti.image = img; img.colorspace_settings.name = 'Non-Color'
        nm = nt.nodes.new('ShaderNodeNormalMap'); nm.uv_map = 'uv0'
        nt.links.new(uvn.outputs['UV'], ti.inputs['Vector']); nt.links.new(ti.outputs['Color'], nm.inputs['Color'])
        nt.links.new(nm.outputs['Normal'], pr.inputs['Normal'])
        return m
    SK = {}
    for fem in (False, True):
        for old in (False, True):
            nm = ('skinF' if fem else 'skinM') + ('Old' if old else '')
            SK[nm] = skin_mat(nm, image(nm, people.skin_detail(fem, old), 'JPEG'))
    obs = []
    for k, bm in P.items():
        has_uv = bool(bm.loops.layers.uv)
        m = SK['skinM'] if k == 'headM' else SK['skinF'] if k == 'headF' else mat
        obs.append(make_object('P_' + k, bm, m, keep_uv=has_uv, uv0=False))
    for nm in ('skinMOld', 'skinFOld'):
        bm = bmesh.new(); uvl = bm.loops.layers.uv.new('uv0')
        f = bm.faces.new([bm.verts.new(c) for c in ((0, 0, 0), (0.001, 0, 0), (0, 0.001, 0))])
        for lp, uv in zip(f.loops, ((0, 0), (1, 0), (0, 1))): lp[uvl].uv = uv
        obs.append(make_object('T_' + nm, bm, SK[nm], keep_uv=True))
    for k, (x, y, z) in people.ANCHORS.items():
        obs.append(empty(k, loc=(x, y, z)))
    export(out_path, obs, vcol=True)
    print('parts: %d' % len(obs))


if __name__ == '__main__':
    out = sys.argv[sys.argv.index('--') + 1] if '--' in sys.argv else os.path.join(os.path.dirname(__file__), 'out', 'parts.glb')
    os.makedirs(os.path.dirname(out), exist_ok=True)
    build(out)
