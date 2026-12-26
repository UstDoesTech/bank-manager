"""Read the MakeHuman CC0 assets (base mesh hm08, macro targets, default skeleton and weights) and blend bodies.

MakeHuman's assets (base mesh, targets, skeleton, weights, eye mesh and texture) are released under CC0 1.0. They are
fetched at build time into MH_DIR (see tools/models.mjs) and never committed here.

Units: the base mesh is in decimetres, Y up, facing +Z, the character's left on +X. Everything here returns metres.
"""
import os, json, math
import numpy as np

MH = os.environ.get('MH_DIR', os.path.join(os.path.dirname(__file__), 'out', 'mh'))
DATA = os.path.join(MH, 'makehuman', 'data')


def _path(*p):
    return os.path.join(DATA, *p)


class Base:
    """The base mesh: vertices, texture coordinates, and faces by group (quads, as vertex and uv index lists)."""
    def __init__(self):
        vs, vts, groups = [], [], {}
        g = None
        for line in open(_path('3dobjs', 'base.obj')):
            if line.startswith('v '):
                vs.append([float(x) for x in line.split()[1:4]])
            elif line.startswith('vt '):
                vts.append([float(x) for x in line.split()[1:3]])
            elif line.startswith('g '):
                g = line.split()[1]
            elif line.startswith('f '):
                f = [t.split('/') for t in line.split()[1:]]
                groups.setdefault(g, []).append(([int(a[0]) - 1 for a in f], [int(a[1]) - 1 for a in f]))
        self.v = np.array(vs, dtype=np.float64)
        self.vt = np.array(vts, dtype=np.float64)
        self.groups = groups

    def faces(self, *names):
        out = []
        for n in names:
            out += self.groups.get(n, [])
        return out

    def verts_of(self, *names):
        s = set()
        for f, _ in self.faces(*names):
            s.update(f)
        return np.array(sorted(s))


_tcache = {}


def target(rel):
    """A target as (indices, offsets); offsets in the mesh's own units."""
    if rel in _tcache:
        return _tcache[rel]
    idx, off = [], []
    p = _path('targets', rel)
    if os.path.exists(p):
        for line in open(p):
            if not line.strip() or line[0] == '#':
                continue
            a = line.split()
            idx.append(int(a[0])); off.append([float(a[1]), float(a[2]), float(a[3])])
    r = (np.array(idx, dtype=np.int64), np.array(off, dtype=np.float64).reshape(-1, 3))
    _tcache[rel] = r
    return r


def _lerp3(v, names):
    """MakeHuman's piecewise weights for a 0..1 slider over min/average/max."""
    if v < 0.5:
        return {names[0]: 1 - v / 0.5, names[1]: v / 0.5}
    return {names[1]: 1 - (v - 0.5) / 0.5, names[2]: (v - 0.5) / 0.5}


def age_value(years):
    if years <= 1: return 0.0
    if years < 11: return (years - 1) / 10 * 0.1875
    if years < 25: return 0.1875 + (years - 11) / 14 * 0.3125
    return min(1.0, 0.5 + (years - 25) / 65 * 0.5)


def age_weights(v):
    if v < 0.1875:
        return {'baby': 1 - v / 0.1875, 'child': v / 0.1875}
    if v < 0.5:
        k = (v - 0.1875) / 0.3125
        return {'child': 1 - k, 'young': k}
    k = (v - 0.5) / 0.5
    return {'young': 1 - k, 'old': k}


def shape(base, gender=0.5, years=30, muscle=0.5, weight=0.5, height=0.5, race=(1/3, 1/3, 1/3), proportions=0.5):
    """Base mesh vertices (decimetres) with MakeHuman's macro modifiers applied."""
    v = base.v.copy()
    gw = {'female': 1 - gender, 'male': gender}
    aw = age_weights(age_value(years))
    mw = _lerp3(muscle, ['minmuscle', 'averagemuscle', 'maxmuscle'])
    ww = _lerp3(weight, ['minweight', 'averageweight', 'maxweight'])
    rw = dict(zip(['african', 'asian', 'caucasian'], race))

    def add(rel, w):
        if w < 1e-6: return
        i, o = target(rel)
        if len(i): v[i] += o * w
    for g, a in [(g, a) for g in gw for a in aw]:
        for r in rw:
            add(f'macrodetails/{r}-{g}-{a}.target', rw[r] * gw[g] * aw[a])
        for m in mw:
            for w_ in ww:
                k = gw[g] * aw[a] * mw[m] * ww[w_]
                add(f'macrodetails/universal-{g}-{a}-{m}-{w_}.target', k)
                if height != 0.5:
                    hk = (height - 0.5) / 0.5
                    add(f'macrodetails/height/{g}-{a}-{m}-{w_}-{"max" if hk > 0 else "min"}height.target', k * abs(hk))
                if proportions != 0.5 and a != 'baby':
                    pk = (proportions - 0.5) / 0.5
                    add(f'macrodetails/proportions/{g}-{a}-{m}-{w_}-{"ideal" if pk > 0 else "uncommon"}proportions.target', k * abs(pk))
    return v


def expression(name, race='caucasian'):
    return target(f'expression/units/{race}/{name}.target')


def skeleton():
    return json.load(open(_path('rigs', 'default.mhskel')))


def weights():
    return json.load(open(_path('rigs', 'default_weights.mhw')))['weights']


def joint(skel, v, name):
    """Position of a skeleton joint (e.g. 'head____head') from the mesh vertices it is defined by."""
    return v[skel['joints'][name]].mean(axis=0)


def mhclo(path, v):
    """Fit an MHCLO proxy (like the eyes) to vertices v: returns (obj vertices, uvs, faces as (vi, uvi) lists)."""
    lines = [l.strip() for l in open(path)]
    obj = None; scale = {}; refs = []; it = iter(lines); depth = None
    for l in it:
        a = l.split()
        if not a or a[0].startswith('#'): continue
        if a[0] == 'obj_file': obj = a[1]
        elif a[0] in ('x_scale', 'y_scale', 'z_scale'):
            ax = 'xyz'.index(a[0][0]); scale[ax] = abs(v[int(a[1])][ax] - v[int(a[2])][ax]) / float(a[3])
        elif a[0] == 'verts':
            for l2 in it:
                b = l2.split()
                if not b: continue
                if len(b) < 3 and not b[0][0].isdigit(): break
                if len(b) == 1:
                    refs.append(([int(b[0])] * 3, [1, 0, 0], [0, 0, 0])); continue
                if len(b) < 9: break
                refs.append(([int(x) for x in b[:3]], [float(x) for x in b[3:6]], [float(x) for x in b[6:9]]))
    out = np.array([sum(w * v[i] for i, w in zip(r[0], r[1])) + np.array(r[2]) * [scale[0], scale[1], scale[2]] for r in refs])
    vs, vts, fs = [], [], []
    for l in open(os.path.join(os.path.dirname(path), obj)):
        if l.startswith('v '): vs.append(1)
        elif l.startswith('vt '): vts.append([float(x) for x in l.split()[1:3]])
        elif l.startswith('f '):
            f = [t.split('/') for t in l.split()[1:]]
            fs.append(([int(x[0]) - 1 for x in f], [int(x[1]) - 1 for x in f]))
    return out, np.array(vts), fs
