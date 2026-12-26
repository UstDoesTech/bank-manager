"""People for Bank Manager, built on the MakeHuman CC0 base mesh (see mh.py).

Run with Blender's Python (bpy as a module):  python blender/humans.py -- blender/out/people.glb

What comes out (one .glb, read by web/humans.js):
  * Body_F, Body_M: one continuous skin each (about 6k triangles, the face kept denser), with skin weights for a 26-bone
    game skeleton, a region id per vertex (so clothes can hide what they cover) and morph targets for age, build,
    ethnicity and expressions (smile, frown, worried, blink).
  * Garment_F/M (shirt and trousers), Jacket_F/M, Skirt_F/M, Shoes_F/M, Lashes_F/M: skinned the same way, with the same
    morph targets, made from MakeHuman's tights and skirt helpers and the body's feet, pushed out and smoothed.
  * Eyes: an eyeball pair, and Hair_*, Beard_*, Hat_*, Glasses, props: rigid pieces built around a neutral head and
    carried by the head (or hand, or chest) bone; humans.js scales them to each person's head.
  * Textures on marker meshes: skin detail, a mask for brows, stubble and scalp, young and old skin normal maps, eye
    colours, hair strands.
  * The skeleton (rest joints per sex and how each morph moves them) in the scene's extras.
"""
import sys, os, json, math, struct, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import bpy, bmesh
from mathutils import Vector
from mathutils.bvhtree import BVHTree
import numpy as np
import mh
import hairgen

OUT = sys.argv[sys.argv.index('--') + 1] if '--' in sys.argv else os.path.join(os.path.dirname(__file__), 'out', 'people.glb')
TEX = int(os.environ.get('PEOPLE_TEX', 1024))
T0 = time.time()
def log(*a): print('[humans %5.1fs]' % (time.time() - T0), *a, flush=True)

B = mh.Base()
SKEL = mh.skeleton()
SC = 0.1
BODY_VI = B.verts_of('body')

# ---------------------------------------------------------------- skeleton
GB = [('hips', None, 'root____head'), ('spine', 'hips', 'spine04____head'), ('chest', 'spine', 'spine02____head'),
      ('neck', 'chest', 'neck01____head'), ('head', 'neck', 'head____head'), ('jaw', 'head', 'jaw____head')]
for s in 'LR':
    GB += [('clavicle.' + s, 'chest', f'clavicle.{s}____head'), ('upperarm.' + s, 'clavicle.' + s, f'upperarm01.{s}____head'),
           ('lowerarm.' + s, 'upperarm.' + s, f'lowerarm01.{s}____head'), ('hand.' + s, 'lowerarm.' + s, f'wrist.{s}____head'),
           ('thumb.' + s, 'hand.' + s, f'finger1-2.{s}____head'), ('fingers.' + s, 'hand.' + s, f'finger3-1.{s}____head'),
           ('upperleg.' + s, 'hips', f'upperleg01.{s}____head'), ('lowerleg.' + s, 'upperleg.' + s, f'lowerleg01.{s}____head'),
           ('foot.' + s, 'lowerleg.' + s, f'foot.{s}____head'), ('toes.' + s, 'foot.' + s, f'toe3-1.{s}____head')]
GBI = {g[0]: i for i, g in enumerate(GB)}
JAW = {'jaw', 'special04', 'oris01', 'oris02', 'oris06.L', 'oris06.R', 'oris07.L', 'oris07.R'}


def game_bone(b):
    side = b[-1] if b[-2:] in ('.L', '.R') else None
    base = b[:-2] if side else b
    if b in ('root', 'spine05', 'pelvis.L', 'pelvis.R'): return 'hips'
    if b in ('spine04', 'spine03'): return 'spine'
    if b in ('spine02', 'spine01') or base == 'breast': return 'chest'
    if base.startswith('neck'): return 'neck'
    if b in JAW or base.startswith('tongue'): return 'jaw'
    if base in ('clavicle', 'shoulder01'): return 'clavicle.' + side
    if base.startswith('upperarm'): return 'upperarm.' + side
    if base.startswith('lowerarm'): return 'lowerarm.' + side
    if base.startswith('finger1'): return 'thumb.' + side
    if base.startswith('finger'): return 'fingers.' + side
    if base in ('wrist',) or base.startswith('metacarpal'): return 'hand.' + side
    if base.startswith('upperleg'): return 'upperleg.' + side
    if base.startswith('lowerleg'): return 'lowerleg.' + side
    if base == 'foot': return 'foot.' + side
    if base.startswith('toe'): return 'toes.' + side
    return 'head'


W = np.zeros((len(B.v), len(GB)), dtype=np.float64)
for b, lst in mh.weights().items():
    gi = GBI[game_bone(b)]
    for vi, w in lst: W[vi, gi] += w
W /= np.maximum(W.sum(1, keepdims=True), 1e-9)


# ---------------------------------------------------------------- shapes
SEX = {'F': 0.0, 'M': 1.0}
MORPHS = {'old': dict(years=74), 'young': dict(years=21), 'heavy': dict(weight=0.95), 'thin': dict(weight=0.08),
          'muscle': dict(muscle=0.95), 'african': dict(race=(1, 0, 0)), 'asian': dict(race=(0, 1, 0)), 'caucasian': dict(race=(0, 0, 1))}
EXPR = {'smile': [('mouth-corner-puller', 0.7), ('mouth-elevation', 0.15), ('eye-left-slit', 0.25), ('eye-right-slit', 0.25)],
        'frown': [('eyebrows-left-down', 0.9), ('eyebrows-right-down', 0.9), ('mouth-depression', 0.4), ('mouth-compression', 0.3)],
        'worried': [('eyebrows-left-inner-up', 1.0), ('eyebrows-right-inner-up', 1.0), ('mouth-depression', 0.3)],
        'blink': [('eye-left-closure', 1.0), ('eye-right-closure', 1.0)]}
NAMES = list(MORPHS) + list(EXPR)


def grounded(v):
    v = v.copy(); v[:, 1] -= v[BODY_VI, 1].min(); return v


# The standing pose everything is built in (and the game's rest pose): MakeHuman's A-pose with the arms brought down to the
# sides, elbows a little bent, legs together and feet flat. Bones are aimed by direction; the skin follows by linear blend
# skinning with the game weights; joints are moved with it, so the game's skeleton starts with no rotations at all.
AIM = {'upperarm': (0.16, -1, -0.05), 'lowerarm': (0.09, -1, 0.16), 'hand': (0.07, -1, 0.12),
       'upperleg': (0.035, -1, 0.0), 'lowerleg': (0.005, -1, -0.03)}
FLAT = {'foot', 'toes'}
CHILD = {'upperarm': 'lowerarm', 'lowerarm': 'hand', 'hand': 'fingers', 'upperleg': 'lowerleg', 'lowerleg': 'foot'}


def qrot(a, b):
    """Rotation matrix taking unit vector a to unit vector b (shortest arc)."""
    a = a / np.linalg.norm(a); b = b / np.linalg.norm(b); v = np.cross(a, b); c = a @ b
    if c < -0.9999: return -np.eye(3)
    K = np.array([[0, -v[2], v[1]], [v[2], 0, -v[0]], [-v[1], v[0], 0]])
    return np.eye(3) + K + K @ K / (1 + c)


def pose(v, J):
    """Pose vertices v (rest joints J) into the standing pose; returns (vertices, posed joints)."""
    n = len(GB); Rw = [None] * n; Jp = np.zeros_like(J)
    for i, (name, parent, _) in enumerate(GB):
        pi = GBI[parent] if parent else None
        Rp = Rw[pi] if pi is not None else np.eye(3)
        Jp[i] = J[i] if pi is None else Jp[pi] + Rp @ (J[i] - J[pi])
        base, side = (name.split('.') + [''])[:2]
        if base in AIM:
            ch = GBI[CHILD[base] + '.' + side]; d = J[ch] - J[i]
            t = np.array(AIM[base], float); t[0] *= 1 if side == 'L' else -1
            Rw[i] = qrot(d, t)
        elif base in FLAT: Rw[i] = np.eye(3)
        else: Rw[i] = Rp
    out = np.zeros_like(v)
    for i in range(n):
        w = W[:, i]; m = w > 0
        if not m.any(): continue
        out[m] += w[m, None] * ((v[m] - J[i]) @ Rw[i].T + Jp[i])
    return out, Jp


def joints_raw(v):
    return np.array([mh.joint(SKEL, v, g[2]) for g in GB])


JOINTS = {}


RELAX = [('eye-left-slit', 0.32), ('eye-right-slit', 0.32)]


def standing(v, key):
    """Relax the lids, ground, pose and ground again; remember the posed joints for the skeleton."""
    v = v.copy()
    for t, w in RELAX:
        i, o = mh.expression(t)
        if len(i): v[i] += o * w * SC
    v = grounded(v); J = joints_raw(v); p, Jp = pose(v, J)
    dy = p[BODY_VI, 1].min(); p[:, 1] -= dy; Jp[:, 1] -= dy
    JOINTS[key] = Jp
    return p


def build_shapes():
    S = {}
    for s, g in SEX.items():
        a0 = mh.shape(B, gender=g, years=35) * SC
        S[s, 'base'] = standing(a0, (s, 'base'))
        for n, a in MORPHS.items():
            kw = dict(gender=g, years=35); kw.update(a)
            S[s, n] = standing(mh.shape(B, **kw) * SC, (s, n))
        for n, lst in EXPR.items():
            m = a0.copy()
            for t, w in lst:
                i, o = mh.expression(t)
                if len(i): m[i] += o * w * SC
            S[s, n] = standing(m, (s, n))
    S['N'] = standing(mh.shape(B, gender=0.5, years=35) * SC, 'N')
    return S


SH = build_shapes()
NEU = SH['N']
log('shapes')

REST = {s: JOINTS[s, 'base'] for s in SEX}
JD = {s: {n: (JOINTS[s, n] - REST[s]) for n in NAMES} for s in SEX}
REST['N'] = JOINTS['N']
EYE_J = {s: [mh.joint(SKEL, SH[s, 'base'], f'eye.{k}____head') for k in 'LR'] for s in list(SEX)}
EYE_JD = {s: {n: [mh.joint(SKEL, SH[s, n], f'eye.{k}____head') - EYE_J[s][j] for j, k in enumerate('LR')] for n in NAMES} for s in SEX}
log('skeleton')

LM = {}  # facial landmarks (neutral, grounded)
def landmarks():
    j = lambda n: mh.joint(SKEL, NEU, n)
    LM['eye'] = j('eye.L____head'); LM['eyeFront'] = j('eye.L____tail')
    LM['lipU'] = j('oris05____tail'); LM['lipL'] = j('oris01____tail'); LM['corner'] = j('oris03.L____tail')
    LM['chin'] = j('jaw____tail'); LM['nose'] = j('special03____tail'); LM['top'] = j('head____tail')
landmarks()


# ---------------------------------------------------------------- surfaces
class Surf:
    """A mesh whose vertices are blends of base-mesh vertices (ids, bw), so any shape can be evaluated on it."""
    def __init__(self, ids, bw, tris, uv=None):
        self.ids, self.bw, self.tris = np.asarray(ids), np.asarray(bw, dtype=np.float64), np.asarray(tris, dtype=np.int64)
        self.uv = uv
        self.off = np.zeros(len(self.ids)); self.smooth = 0; self.region = np.zeros(len(self.ids)); self.wover = None
        self.clampY = None; self.delta = None; self.flipv = False
        # weld key for normals and smoothing across uv seams
        p = (NEU[self.ids] * self.bw[..., None]).sum(1)
        key = np.round(p * 2e4).astype(np.int64)
        _, self.weld = np.unique(key, axis=0, return_inverse=True)
        self.weld = self.weld.reshape(-1)

    def raw(self, S):
        return (S[self.ids] * self.bw[..., None]).sum(1)

    def normals(self, P):
        nW = self.weld.max() + 1
        a, b, c = P[self.tris[:, 0]], P[self.tris[:, 1]], P[self.tris[:, 2]]
        fn = np.cross(b - a, c - a)
        n = np.zeros((nW, 3))
        for k in range(3): np.add.at(n, self.weld[self.tris[:, k]], fn)
        n /= np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-12)
        return n[self.weld]

    def pos(self, S):
        P = self.raw(S)
        if self.off.any() or self.smooth:
            N = self.normals(P)
            P = P + N * self.off[:, None]
            if self.smooth:
                nW = self.weld.max() + 1
                e = np.concatenate([self.tris[:, [0, 1]], self.tris[:, [1, 2]], self.tris[:, [2, 0]]])
                e = self.weld[e]
                # hems stay put: vertices on an open edge are not smoothed
                key = np.sort(e, 1); uk, cnt = np.unique(key, axis=0, return_counts=True)
                pin = np.zeros(nW, bool); pin[uk[cnt == 1].ravel()] = True
                for _ in range(self.smooth):
                    Q = np.zeros((nW, 3)); Qn = np.zeros(nW); PW = np.zeros((nW, 3))
                    PW[self.weld] = P
                    np.add.at(Q, e[:, 0], PW[e[:, 1]]); np.add.at(Q, e[:, 1], PW[e[:, 0]])
                    np.add.at(Qn, e[:, 0], 1); np.add.at(Qn, e[:, 1], 1)
                    avg = Q / np.maximum(Qn, 1)[:, None]
                    PW = np.where(pin[:, None], PW, PW * 0.5 + avg * 0.5)
                    P = PW[self.weld]
        if self.clampY is not None:
            P[:, 1] = np.maximum(P[:, 1], self.clampY)
        if self.delta is not None: P = P + self.delta
        return P

    def skin(self):
        if self.wover is not None: w = self.wover
        else: w = (W[self.ids] * self.bw[..., None]).sum(1)
        j = np.argsort(-w, axis=1)[:, :4]
        ww = np.take_along_axis(w, j, 1)
        ww /= np.maximum(ww.sum(1, keepdims=True), 1e-9)
        return j.astype(np.uint8), ww.astype(np.float32)


def bl_mesh(name, verts, faces, uvs=None):
    me = bpy.data.meshes.new(name)
    me.from_pydata([tuple(p) for p in verts], [], faces)
    if uvs is not None:
        layer = me.uv_layers.new(name='uv'); k = 0
        for f in uvs:
            for t in f: layer.data[k].uv = t; k += 1
    ob = bpy.data.objects.new(name, me); bpy.context.scene.collection.objects.link(ob)
    return ob


def decimated(group, ratio, keep=None, keep_w=0.997):
    """Decimate a base-mesh group in the neutral shape; return a Surf mapped back onto the base mesh."""
    faces = B.faces(group)
    used = sorted({i for f, _ in faces for i in f}); rm = {o: n for n, o in enumerate(used)}
    ob = bl_mesh(group, NEU[used], [[rm[i] for i in f] for f, _ in faces], [[B.vt[t] for t in tt] for _, tt in faces])
    if ratio < 1:
        vg = ob.vertex_groups.new(name='keep')
        for n, o in enumerate(used): vg.add([n], keep_w if (keep and keep(NEU[o])) else 1.0, 'REPLACE')
        m = ob.modifiers.new('d', 'DECIMATE'); m.ratio = ratio; m.use_symmetry = True; m.symmetry_axis = 'X'
        m.vertex_group = 'keep'; m.vertex_group_factor = 1.0
    dg = bpy.context.evaluated_depsgraph_get(); me = ob.evaluated_get(dg).to_mesh()
    bm = bmesh.new(); bm.from_mesh(me); bmesh.ops.triangulate(bm, faces=bm.faces[:])
    uvl = bm.loops.layers.uv.active
    # original triangles for the mapping
    otris = []
    for f, _ in faces:
        q = [rm[i] for i in f]; otris += [[q[0], q[1], q[2]], [q[0], q[2], q[3]]] if len(q) == 4 else [q]
    otris = np.array(otris)
    bvh = BVHTree.FromPolygons([Vector(p) for p in NEU[used]], otris.tolist())
    U = np.array(used)
    verts, ids, bws, tris = {}, [], [], []
    uvs = []
    for f in bm.faces:
        tri = []
        for l in f.loops:
            uv = tuple(np.round(l[uvl].uv, 5)) if uvl else (0, 0)
            key = (l.vert.index, uv)
            if key not in verts:
                loc, nrm, fi, d = bvh.find_nearest(l.vert.co)
                t = otris[fi]; A, Bp, C = (NEU[U[t[k]]] for k in range(3))
                p = np.array(loc)
                v0, v1, v2 = Bp - A, C - A, p - A
                d00, d01, d11, d20, d21 = v0 @ v0, v0 @ v1, v1 @ v1, v2 @ v0, v2 @ v1
                den = d00 * d11 - d01 * d01 or 1e-12
                bv = (d11 * d20 - d01 * d21) / den; bw_ = (d00 * d21 - d01 * d20) / den
                bc = np.clip([1 - bv - bw_, bv, bw_], 0, 1); bc /= bc.sum()
                verts[key] = len(ids); ids.append(U[t]); bws.append(bc); uvs.append(uv)
            tri.append(verts[key])
        tris.append(tri)
    bpy.data.objects.remove(ob)
    s = Surf(ids, bws, tris, np.array(uvs))
    log(group, 'tris', len(tris), 'verts', len(ids))
    return s


def exact(facelist, flip_v=False):
    """A Surf straight from base-mesh faces (no decimation), triangulated, uvs from the base mesh."""
    verts, ids, tris, uvs = {}, [], [], []
    for f, t in facelist:
        q = []
        for vi, ti in zip(f, t):
            key = (vi, ti)
            if key not in verts: verts[key] = len(ids); ids.append([vi, vi, vi]); uvs.append(B.vt[ti])
            q.append(verts[key])
        tris += [[q[0], q[1], q[2]], [q[0], q[2], q[3]]] if len(q) == 4 else [q]
    return Surf(ids, np.tile([1.0, 0, 0], (len(ids), 1)), tris, np.array(uvs))


def subset(s, keep_tri):
    tris = s.tris[keep_tri]
    used = np.unique(tris); m = -np.ones(len(s.ids), dtype=np.int64); m[used] = np.arange(len(used))
    n = Surf(s.ids[used], s.bw[used], m[tris], None if s.uv is None else s.uv[used])
    n.off = s.off[used].copy(); n.region = s.region[used].copy()
    return n


def merge(parts):
    ids, bw, tris, uv, off, reg = [], [], [], [], [], []
    n = 0; smooth = 0
    for p in parts:
        ids.append(p.ids); bw.append(p.bw); tris.append(p.tris + n); uv.append(p.uv); off.append(p.off); reg.append(p.region)
        n += len(p.ids); smooth = max(smooth, p.smooth)
    s = Surf(np.concatenate(ids), np.concatenate(bw), np.concatenate(tris), np.concatenate(uv))
    s.off = np.concatenate(off); s.region = np.concatenate(reg); s.smooth = smooth
    return s


def compact(ids, bw, K=6):
    """Merge repeated base vertices in a blend and keep the K strongest."""
    out_i = np.zeros((len(ids), K), np.int64); out_w = np.zeros((len(ids), K))
    for r in range(len(ids)):
        d = {}
        for i, w in zip(ids[r], bw[r]):
            if w > 0: d[int(i)] = d.get(int(i), 0) + w
        it = sorted(d.items(), key=lambda kv: -kv[1])[:K]
        tot = sum(w for _, w in it) or 1
        for k, (i, w) in enumerate(it): out_i[r, k] = i; out_w[r, k] = w / tot
    return out_i, out_w


def pad(s, K=6):
    if s.ids.shape[1] < K:
        n = K - s.ids.shape[1]
        s.ids = np.concatenate([s.ids, np.repeat(s.ids[:, :1], n, 1)], 1); s.bw = np.concatenate([s.bw, np.zeros((len(s.bw), n))], 1)
    return s


def cut(s, f, keep_pos=True):
    """Marching-triangles cut of a surface along f = 0 (f per vertex, evaluated in the neutral shape); keeps f > 0 (or f < 0).
    New vertices on the line are blends of the two edge ends, so the cut follows every shape exactly."""
    pad(s)
    f = np.asarray(f, np.float64) * (1 if keep_pos else -1)
    ids, bw, uv, off, reg = [list(s.ids)], [list(s.bw)], [list(s.uv)], [list(s.off)], [list(s.region)]
    I, Bw, Uv, Of, Rg = list(s.ids), list(s.bw), list(s.uv), list(s.off), list(s.region)
    emap = {}
    def mid(a, b):
        k = (min(a, b), max(a, b))
        if k in emap: return emap[k]
        t = f[a] / (f[a] - f[b])
        ci, cw = compact(np.concatenate([I[a], I[b]])[None], np.concatenate([Bw[a] * (1 - t), Bw[b] * t])[None])
        I.append(ci[0]); Bw.append(cw[0]); Uv.append(Uv[a] * (1 - t) + Uv[b] * t); Of.append(Of[a]); Rg.append(Rg[a])
        emap[k] = len(I) - 1; return emap[k]
    tris = []
    for t in s.tris:
        pos = f[t] > 0
        n = pos.sum()
        if n == 3: tris.append(list(t)); continue
        if n == 0: continue
        r = int(np.argmax(pos)) if n == 1 else int(np.argmin(pos))
        a, b, c = t[r], t[(r + 1) % 3], t[(r + 2) % 3]
        ab, ac = mid(a, b), mid(a, c)
        if n == 1: tris.append([a, ab, ac])
        else: tris += [[ab, b, c], [ab, c, ac]]
    n = Surf(np.array(I), np.array(Bw), np.array(tris), np.array(Uv))
    n.off = np.array(Of); n.region = np.array(Rg)
    keep = np.unique(n.tris)
    return subset(n, np.ones(len(n.tris), bool)) if len(keep) < len(I) else n


def subset(s, keep_tri):
    tris = s.tris[keep_tri]
    used = np.unique(tris); m = -np.ones(len(s.ids), dtype=np.int64); m[used] = np.arange(len(used))
    n = Surf(s.ids[used], s.bw[used], m[tris], None if s.uv is None else s.uv[used])
    n.off = s.off[used].copy(); n.region = s.region[used].copy()
    return n


def merge(parts):
    K = max(p.ids.shape[1] for p in parts)
    for p in parts: pad(p, K)
    ids, bw, tris, uv, off, reg = [], [], [], [], [], []
    n = 0; smooth = 0
    for p in parts:
        ids.append(p.ids); bw.append(p.bw); tris.append(p.tris + n); uv.append(p.uv); off.append(p.off); reg.append(p.region)
        n += len(p.ids); smooth = max(smooth, p.smooth)
    s = Surf(np.concatenate(ids), np.concatenate(bw), np.concatenate(tris), np.concatenate(uv))
    s.off = np.concatenate(off); s.region = np.concatenate(reg); s.smooth = smooth
    return s


# ---------------------------------------------------------------- where clothes start and stop (neutral shape)
JN = lambda n: REST['N'][GBI[n]]
NECK, HIPS, CHEST, FOOT, KNEE = JN('neck'), JN('hips'), JN('chest'), JN('foot.L'), JN('lowerleg.L')
WAIST = HIPS[1] + 0.075
CROTCH = JN('upperleg.L')[1] - 0.075
ARM_SET = [GBI[k] for k in GBI if k.split('.')[0] in ('upperarm', 'lowerarm', 'hand', 'thumb', 'fingers')]
SHORT, CUFF, JCUFF = 0.36, 0.955, 0.94


def lines(s):
    """The cut functions at a surface's vertices: positive inside the garment."""
    p = s.raw(NEU); w = (W[s.ids] * s.bw[..., None]).sum(1)
    arm = w[:, ARM_SET].sum(1)
    side = np.where(p[:, 0] > 0, 1, -1)
    S = np.where(side[:, None] > 0, JN('upperarm.L'), JN('upperarm.R')); Wr = np.where(side[:, None] > 0, JN('hand.L'), JN('hand.R'))
    d = Wr - S; t = ((p - S) * d).sum(1) / (d * d).sum(1)
    t = np.where(arm > 0.5, t, -1.0)
    neck = (NECK[1] + 0.004 - 0.5 * (p[:, 2] - NECK[2])) - p[:, 1]
    vw = 0.012 + 0.08 * np.clip((p[:, 1] - (CHEST[1] - 0.04)) / (NECK[1] - CHEST[1] + 0.04), 0, 1)
    vee = np.where((p[:, 2] > NECK[2] + 0.01) & (p[:, 1] > CHEST[1] - 0.05), np.abs(p[:, 0]) - vw, 1.0)
    shoe = (FOOT[1] + 0.03 - 0.16 * np.clip(p[:, 2] - FOOT[2] - 0.02, 0, 0.2)) - p[:, 1]
    return dict(p=p, t=t, neck=neck, vee=vee, y=p[:, 1], shoe=shoe)


# ---------------------------------------------------------------- the body
HEAD_Y = REST['N'][GBI['neck']][1] - 0.02
body = decimated('body', 0.2, keep=lambda p: p[1] > HEAD_Y)
body.flipv = True
ZONES = ['skin', 'torso', 'armUp', 'armLow', 'hips', 'legs', 'foot']
ZI = {z: i for i, z in enumerate(ZONES)}
c = lines(body); m = 0.012
zone = np.zeros(len(body.ids))
zone[(c['neck'] > m) & (c['y'] > WAIST - 0.04) & (c['t'] < 0)] = ZI['torso']
zone[(c['t'] >= 0) & (c['t'] < SHORT - 0.03)] = ZI['armUp']
zone[(c['t'] >= SHORT - 0.03) & (c['t'] < CUFF - 0.025)] = ZI['armLow']
zone[(c['y'] <= WAIST - 0.04 + 1e-9) & (c['y'] > CROTCH) & (c['t'] < 0)] = ZI['hips']
zone[(c['y'] <= CROTCH) & (c['y'] > FOOT[1] + 0.045) & (c['t'] < 0)] = ZI['legs']
zone[(c['shoe'] > 0.01)] = ZI['foot']
body.region = zone

# ---------------------------------------------------------------- clothes from the tights and skirt helpers
HI = exact(B.faces('body')); HIP = HI.raw(NEU)
BVH_BODY = BVHTree.FromPolygons([Vector(p) for p in HIP], HI.tris.tolist())


def bary(p, A):
    v0, v1, v2 = A[1] - A[0], A[2] - A[0], p - A[0]
    d00, d01, d11, d20, d21 = v0 @ v0, v0 @ v1, v1 @ v1, v2 @ v0, v2 @ v1
    den = d00 * d11 - d01 * d01 or 1e-12
    b = (d11 * d20 - d01 * d21) / den; c = (d00 * d21 - d01 * d20) / den
    r = np.clip([1 - b - c, b, c], 0, 1); return r / r.sum()


def body_weights(s):
    """Skin weights for a garment from the nearest point of the skin, so cloth bends exactly as the body under it does."""
    P = s.raw(NEU); out = np.zeros((len(P), len(GB)))
    for i, p in enumerate(P):
        loc, n, fi, d = BVH_BODY.find_nearest(Vector(p))
        t = HI.tris[fi]; out[i] = bary(np.array(loc), HIP[t]) @ W[HI.ids[t, 0]]
    s.wover = out
    return s

tights = decimated('helper-tights', 0.6)


def limb_uv(s, scale=9.0):
    """Cylindrical texture coordinates, round the body or round the arm, for the cloth weave."""
    p = s.raw(NEU); w = (W[s.ids] * s.bw[..., None]).sum(1)
    arm = w[:, ARM_SET].sum(1) > 0.5
    u = np.where(arm, np.arctan2(p[:, 1] - 1.35, p[:, 2]) * 0.06, np.arctan2(p[:, 0], p[:, 2]) * 0.16)
    v = np.where(arm, np.abs(p[:, 0]), p[:, 1])
    s.uv = np.stack([u * scale, v * scale], 1)


GAR = ['shirt', 'sleeveShort', 'sleeveLong', 'trousers', 'jacket', 'jacketSleeve', 'jacketV', 'band', 'skirt', 'shoe', 'tie']
GI = {g: i for i, g in enumerate(GAR)}


def piece(s, name, off, smooth=0):
    s.region = np.full(len(s.ids), float(GI[name])); s.off = np.full(len(s.ids), off); s.smooth = smooth; return s


def C(s, fn):
    return cut(s, fn(lines(s)))


pad(tights)
limb_uv(tights)
# shirt: neckline, cuffs, tucked just under the waistband
sh = C(tights, lambda c: c['neck'])
sh = C(sh, lambda c: np.where(c['t'] >= 0, CUFF - c['t'], 1.0))
sh = C(sh, lambda c: np.where(c['t'] >= 0, 1.0, c['y'] - (WAIST - 0.025)))
arms = cut(sh, lines(sh)['t'], True); torso = cut(sh, lines(sh)['t'], False)
sleeveS = cut(arms, SHORT - lines(arms)['t']); sleeveL = cut(arms, lines(arms)['t'] - SHORT)
torso = piece(torso, 'shirt', 0.005); sleeveS = piece(sleeveS, 'sleeveShort', 0.0055); sleeveL = piece(sleeveL, 'sleeveLong', 0.0055)
trousers = C(tights, lambda c: np.where(c['t'] >= 0, -1.0, (WAIST + 0.02) - c['y']))
trousers = C(trousers, lambda c: c['y'] - (FOOT[1] + 0.035))
trousers = piece(trousers, 'trousers', 0.0095)
# a tie down the shirt front, from the collar to just above the waistband, pointed at the end
tw = lambda c: np.where(c['p'][:, 2] > NECK[2], 0.011 + 0.03 * np.clip((NECK[1] - 0.02 - c['y']) / 0.08, 0, 1) - 0.06 * np.clip((WAIST + 0.07 - c['y']) / 0.06, 0, 1), -1.0)
tie = C(torso, lambda c: tw(c) - np.abs(c['p'][:, 0]) * (1 + 3 * np.clip((WAIST + 0.07 - c['y']) / 0.06, 0, 1)))
tie = C(tie, lambda c: c['y'] - (WAIST + 0.02))
tie = piece(tie, 'tie', 0.009)
garment = body_weights(merge([torso, sleeveS, sleeveL, trousers, tie])); garment.smooth = 2

# jacket (also the jumper, cardigan, hoodie, hi-vis vest and chef's jacket): looser, to just below the waist, with the
# front V and two hi-vis bands as regions of their own
jk = C(tights, lambda c: c['neck'] + 0.006)
jk = C(jk, lambda c: np.where(c['t'] >= 0, JCUFF - c['t'], 1.0))
jk = C(jk, lambda c: np.where(c['t'] >= 0, 1.0, c['y'] - (HIPS[1] - 0.02)))
jarm = cut(jk, lines(jk)['t'], True); jbody = cut(jk, lines(jk)['t'], False)
jv = cut(jbody, -lines(jbody)['vee']); jrest = cut(jbody, lines(jbody)['vee'])
b1, b2 = HIPS[1] + 0.1, CHEST[1] - 0.09
bandf = lambda s: 0.022 - np.minimum(np.abs(lines(s)['y'] - b1), np.abs(lines(s)['y'] - b2))
jband = cut(jrest, bandf(jrest)); jplain = cut(jrest, -bandf(jrest))
jacket = merge([piece(jplain, 'jacket', 0.017), piece(jband, 'band', 0.0175), piece(jv, 'jacketV', 0.017), piece(jarm, 'jacketSleeve', 0.0145)])
jacket.smooth = 4; body_weights(jacket)

# skirt: the helper, cut just below the knee, hanging from the hips with a little of each thigh
skirt_all = pad(exact(B.faces('helper-skirt'))); limb_uv(skirt_all)
skirt = cut(skirt_all, lines(skirt_all)['y'] - (KNEE[1] - 0.06))
skirt = piece(skirt, 'skirt', 0.006, 1)
sp = skirt.raw(NEU); top = sp[:, 1].max(); k = np.clip((top - sp[:, 1]) / (top - sp[:, 1].min()), 0, 1)
wo = np.zeros((len(sp), len(GB))); wo[:, GBI['hips']] = 1 - 0.55 * k
wo[np.arange(len(sp)), np.where(sp[:, 0] > 0, GBI['upperleg.L'], GBI['upperleg.R'])] += 0.55 * k
skirt.wover = wo

# shoes: the body's feet below the shoe line, pushed out and smoothed into a shoe, the sole flattened onto the floor
shoes = cut(pad(Surf(body.ids, body.bw, body.tris, body.uv)), lines(body)['shoe'])
shoes = piece(shoes, 'shoe', 0.008, 10); shoes.clampY = 0.0
shoes.uv = shoes.raw(NEU)[:, [0, 2]] * 20


# lashes: a strip along each upper eyelid edge, rooted on the lid so they follow a blink
def lash_strips():
    hi = exact(B.faces('body'))
    P = hi.raw(NEU)
    ids, deltas, uvs, tris = [], [], [], []
    for side, sg in (('L', 1), ('R', -1)):
        c = mh.joint(SKEL, NEU, f'eye.{side}____head') + np.array([0, 0, 0.0068])     # the eyeball's centre
        d = np.linalg.norm(P - c, axis=1)
        rim = np.where((d > 0.0148) & (d < 0.0175) & (P[:, 2] > c[2] - 0.002) & (P[:, 1] > c[1] - 0.0015))[0]
        # one vertex per 1.2 mm of width: the lowest, which is the edge of the upper lid
        rim = rim[np.argsort(P[rim, 0])]
        pts, bins = [], {}
        for i in rim:
            k = int(round(P[i, 0] / 0.0012))
            if k not in bins or P[i, 1] < P[bins[k], 1]: bins[k] = i
        pts = [bins[k] for k in sorted(bins)]
        if len(pts) < 4: continue
        x0, x1 = P[pts[0], 0], P[pts[-1], 0]
        base = len(ids)
        for j, i in enumerate(pts):
            u = (P[i, 0] - x0) / (x1 - x0); mid = 1 - abs(u - 0.5) * 2
            out = P[i] - c; out[1] = 0; out /= np.linalg.norm(out) or 1
            Ln = 0.004 + 0.0045 * mid ** 0.6
            tip = out * 0.5 + np.array([0, 0.8, 0.45]); tip = tip / np.linalg.norm(tip) * Ln
            bi = int(hi.ids[i, 0]); ids += [[bi, bi, bi], [bi, bi, bi]]; deltas += [[0, 0.0002, 0.0005], tip]; uvs += [[u * 3, 0], [u * 3, 1]]
            if j: a = base + 2 * (j - 1); tris += [[a, a + 2, a + 1], [a + 1, a + 2, a + 3]]
    s = Surf(np.array(ids, np.int64), np.tile([1.0, 0, 0], (len(ids), 1)), np.array(tris), np.array(uvs, float))
    s.delta = np.array(deltas)
    log('lashes', len(ids) // 2, 'points')
    return s


lashes = lash_strips()


# hijab: the head and neck, not the face, down over the shoulders; pushed out more at the neck so it drapes
def hijab_surf():
    E = LM['eye']; lipY = (LM['lipU'][1] + LM['lipL'][1]) / 2
    s = pad(Surf(body.ids, body.bw, body.tris, body.uv))
    c = lines(s); p = c['p']
    face = np.hypot(p[:, 0] / 0.062, (p[:, 1] - (E[1] - 0.025)) / 0.085) - 1          # outside the face oval is positive
    face = np.where(p[:, 2] > E[2] - 0.04, face, 1.0)
    s = cut(s, face)
    c = lines(s); p = c['p']
    s = cut(s, p[:, 1] - (CHEST[1] + 0.07 - 0.12 * np.clip(-(p[:, 2] - NECK[2]) * 4, 0, 1)))
    c = lines(s); s = cut(s, -np.where(c['t'] >= 0, c['t'] - 0.02, -1.0))
    p = s.raw(NEU)
    s.off = 0.007 + 0.03 * np.clip((NECK[1] + 0.09 - p[:, 1]) / 0.12, 0, 1); s.smooth = 6
    s.region = np.zeros(len(s.ids)); s.uv = np.stack([np.arctan2(p[:, 0], p[:, 2]) * 2, p[:, 1] * 8], 1)
    return body_weights(s)


hijab = hijab_surf()
log('clothes')

# ---------------------------------------------------------------- eyes
ep, euv, ef = mh.mhclo(os.path.join(mh.DATA, 'eyes', 'low-poly', 'low-poly.mhclo'), NEU / SC)
ep = ep * SC
e_t = []; e_uv = []; e_p = []
for f, t in ef:
    q = []
    for vi, ti in zip(f, t):
        q.append(len(e_p)); e_p.append(ep[vi]); e_uv.append(euv[ti])
    e_t += [[q[0], q[1], q[2]], [q[0], q[2], q[3]]] if len(q) == 4 else [q]
e_p = np.array(e_p); e_uv = np.array(e_uv); e_uv[:, 1] = 1 - e_uv[:, 1]
eyeL = mh.joint(SKEL, NEU, 'eye.L____head'); eyeR = mh.joint(SKEL, NEU, 'eye.R____head')

# ---------------------------------------------------------------- skin textures
def raster(s, S, res):
    """Per texel: 3D position, normal, and coverage, from a surface's uv layout (texel rows from the top, v up)."""
    P = s.raw(S); N = s.normals(P); uv = s.uv
    pos = np.zeros((res, res, 3), np.float32); nrm = np.zeros((res, res, 3), np.float32); cov = np.zeros((res, res), bool)
    for t in s.tris:
        a = uv[t] * [res, res]; a[:, 1] = res - a[:, 1]
        x0, y0 = np.floor(a.min(0)).astype(int); x1, y1 = np.ceil(a.max(0)).astype(int)
        x0, y0 = max(x0, 0), max(y0, 0); x1, y1 = min(x1, res - 1), min(y1, res - 1)
        if x1 < x0 or y1 < y0: continue
        xs, ys = np.meshgrid(np.arange(x0, x1 + 1) + 0.5, np.arange(y0, y1 + 1) + 0.5)
        (ax, ay), (bx, by), (cx, cy_) = a
        den = (by - cy_) * (ax - cx) + (cx - bx) * (ay - cy_)
        if abs(den) < 1e-12: continue
        l0 = ((by - cy_) * (xs - cx) + (cx - bx) * (ys - cy_)) / den
        l1 = ((cy_ - ay) * (xs - cx) + (ax - cx) * (ys - cy_)) / den
        l2 = 1 - l0 - l1
        m = (l0 >= -0.02) & (l1 >= -0.02) & (l2 >= -0.02)
        if not m.any(): continue
        L = np.stack([l0[m], l1[m], l2[m]], 1)
        yy, xx = (ys[m] - 0.5).astype(int), (xs[m] - 0.5).astype(int)
        pos[yy, xx] = L @ P[t]; nrm[yy, xx] = L @ N[t]; cov[yy, xx] = True
    nrm /= np.maximum(np.linalg.norm(nrm, axis=2, keepdims=True), 1e-9)
    return pos, nrm, cov


def dilate(img, cov, n=6):
    img = img.copy(); cov = cov.copy()
    for _ in range(n):
        acc = np.zeros_like(img, dtype=np.float32); cnt = np.zeros(cov.shape, np.float32)
        for dy, dx in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            sh = np.roll(np.roll(cov, dy, 0), dx, 1); si = np.roll(np.roll(img, dy, 0), dx, 1)
            acc += si * sh[..., None] if img.ndim == 3 else si * sh; cnt += sh
        new = (~cov) & (cnt > 0)
        if img.ndim == 3: img[new] = acc[new] / cnt[new][:, None]
        else: img[new] = acc[new] / cnt[new]
        cov |= new
    return img


def vnoise(p, f, seed=0):
    """Cheap smooth 3D value noise at frequency f (per metre)."""
    q = p * f + seed * 17.13
    i = np.floor(q); r = q - i; r = r * r * (3 - 2 * r)
    def h(ix, iy, iz):
        n = (ix * 73856093) ^ (iy * 19349663) ^ (iz * 83492791) ^ (seed * 2654435761)
        n = (n ^ (n >> 13)) * 1274126177
        return ((n & 0xffff) / 65535.0)
    ii = i.astype(np.int64)
    out = 0
    for dx in (0, 1):
        for dy in (0, 1):
            for dz in (0, 1):
                w = (r[..., 0] if dx else 1 - r[..., 0]) * (r[..., 1] if dy else 1 - r[..., 1]) * (r[..., 2] if dz else 1 - r[..., 2])
                out = out + w * h(ii[..., 0] + dx, ii[..., 1] + dy, ii[..., 2] + dz)
    return out


def blur(img, sigma):
    """Separable gaussian blur (wraps at the edges, which the dilation makes harmless)."""
    r = max(1, int(sigma * 3)); k = np.exp(-np.arange(-r, r + 1) ** 2 / (2 * sigma * sigma)); k /= k.sum()
    out = img.astype(np.float32)
    for ax in (0, 1):
        acc = np.zeros_like(out)
        for i, w in zip(range(-r, r + 1), k): acc += np.roll(out, i, ax) * w
        out = acc
    return out


def smoothstep(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t)




def skin_maps(res):
    hi = exact(B.faces('body'))
    pos, nrm, cov = raster(hi, NEU, res)
    x, y, z = pos[..., 0], pos[..., 1], pos[..., 2]
    ax = np.abs(x)
    E = LM['eye']; front = nrm[..., 2]
    # ambient occlusion per hi-res vertex by ray casting, spread to texels
    P = hi.raw(NEU); N = hi.normals(P)
    bvh = BVHTree.FromPolygons([Vector(p) for p in P], hi.tris.tolist())
    rng = np.random.default_rng(3); dirs = rng.normal(size=(20, 3)); dirs /= np.linalg.norm(dirs, axis=1, keepdims=True)
    welded = {}
    ao_v = np.zeros(len(P))
    for i in range(len(P)):
        k = hi.weld[i]
        if k in welded: ao_v[i] = welded[k]; continue
        n = Vector(N[i]); o = Vector(P[i]) + n * 0.0015; hit = 0; tot = 0
        for d in dirs:
            dv = Vector(d)
            c = dv.dot(n)
            if c <= 0: dv = -dv; c = -c
            tot += c
            if bvh.ray_cast(o, dv, 0.12)[0] is not None: hit += c
        ao_v[i] = welded[k] = 1 - hit / max(tot, 1e-9)
    # texel ao from vertex ao through the same raster
    hi2 = hi; aoP = np.zeros((res, res), np.float32)
    s_uv = hi.uv
    for t in hi.tris:
        a = s_uv[t] * [res, res]; a[:, 1] = res - a[:, 1]
        x0, y0 = np.floor(a.min(0)).astype(int); x1, y1 = np.ceil(a.max(0)).astype(int)
        x0, y0 = max(x0, 0), max(y0, 0); x1, y1 = min(x1, res - 1), min(y1, res - 1)
        if x1 < x0 or y1 < y0: continue
        xs, ys = np.meshgrid(np.arange(x0, x1 + 1) + 0.5, np.arange(y0, y1 + 1) + 0.5)
        (ax_, ay), (bx, by), (cx, cy_) = a
        den = (by - cy_) * (ax_ - cx) + (cx - bx) * (ay - cy_)
        if abs(den) < 1e-12: continue
        l0 = ((by - cy_) * (xs - cx) + (cx - bx) * (ys - cy_)) / den; l1 = ((cy_ - ay) * (xs - cx) + (ax_ - cx) * (ys - cy_)) / den; l2 = 1 - l0 - l1
        m = (l0 >= -0.02) & (l1 >= -0.02) & (l2 >= -0.02)
        if not m.any(): continue
        aoP[(ys[m] - 0.5).astype(int), (xs[m] - 0.5).astype(int)] = l0[m] * ao_v[t[0]] + l1[m] * ao_v[t[1]] + l2[m] * ao_v[t[2]]
    ao = np.clip(aoP, 0, 1) ** 0.8
    log('ao')
    headm = smoothstep(HEAD_Y - 0.03, HEAD_Y + 0.01, y)
    # --- albedo detail (multiplied onto the skin tone)
    alb = np.ones((res, res, 3), np.float32)
    n1 = vnoise(pos, 90, 1); n2 = vnoise(pos, 400, 2); n3 = vnoise(pos, 1400, 3)
    mott = 0.94 + 0.06 * n1 + 0.03 * (n2 - 0.5) + 0.04 * (n3 - 0.5)
    alb *= mott[..., None]
    # redness: lips, cheeks, nose, ears, knuckles, elbows, knees
    lipY = (LM['lipU'][1] + LM['lipL'][1]) / 2; mw = LM['corner'][0] + 0.0045
    xr = np.clip(ax / mw, 0, 1)
    upper = (y > lipY) & (y < lipY + 0.0095 * (1 - xr ** 2.2) ** 0.6 + 0.0005)
    lower = (y <= lipY) & (y > lipY - 0.0105 * (1 - xr ** 2.0) ** 0.6)
    lips = (upper | lower) & (ax < mw) & (z > LM['corner'][2] - 0.012) & (front > -0.2)
    lipsS = blur(lips.astype(np.float32), res / 1024 * 1.2)
    red = np.zeros((res, res), np.float32)
    def blob(cx, cy, cz, r, k, sym=True):
        d = ((np.abs(x) if sym else x) - cx) ** 2 + (y - cy) ** 2 + (z - cz) ** 2
        return k * np.exp(-d / (r * r))
    red += blob(0.045, E[1] - 0.028, E[2] + 0.005, 0.022, 0.5) * headm
    red += blob(0.0, LM['nose'][1], LM['nose'][2], 0.012, 0.45) * headm
    red += blob(0.075, E[1] - 0.01, E[2] - 0.07, 0.025, 0.35) * headm      # ears
    alb[..., 0] *= 1 + 0.04 * red; alb[..., 1] *= 1 - 0.10 * red; alb[..., 2] *= 1 - 0.08 * red
    lipc = np.array([0.86, 0.6, 0.6])
    alb = alb * (1 - lipsS[..., None]) + alb * lipc * lipsS[..., None]
    # eye sockets a touch darker, eyelids
    sock = np.exp(-(((ax - E[0]) / 0.022) ** 2 + ((y - E[1] + 0.003) / 0.016) ** 2)) * headm * (front > 0)
    alb *= (1 - 0.10 * sock)[..., None]
    alb *= (0.55 + 0.45 * ao)[..., None]
    alb = dilate(alb, cov, 8)
    # --- masks: brows (R), stubble (G), scalp (B)
    mask = np.zeros((res, res, 3), np.float32)
    bx = (ax - 0.012) / 0.05
    by_ = E[1] + 0.0175 + 0.0085 * np.sin(np.clip(bx, 0, 1) * math.pi * 0.85) - 0.002 * bx
    th = 0.0052 * (1 - 0.55 * np.clip(bx, 0, 1)) + 0.0006
    brow = (bx > 0) & (bx < 1.02) & (np.abs(y - by_) < th) & (z > E[2] - 0.008) & (front > 0.1)
    bn = vnoise(pos * np.array([1, 3, 1]), 1500, 7)
    mask[..., 0] = blur(brow.astype(np.float32), res / 1024 * 0.9) * (0.65 + 0.35 * bn)
    # stubble/beard area: below the cheekbone line, above the neck, not the lips
    cheek_line = E[1] - 0.035 + (ax - 0.03) * 0.25
    beard = (y < cheek_line) & (y > LM['chin'][1] - 0.028 + 0.25 * np.clip(-(z - LM['chin'][2]), 0, 0.1)) & (z > -0.02) & ~lips & (ax < 0.075)
    beard &= ~((y > lipY + 0.012) & (ax < 0.012) & (y > LM['nose'][1] - 0.015))
    mask[..., 1] = blur(beard.astype(np.float32), res / 1024 * 3) * (0.75 + 0.25 * vnoise(pos, 2500, 9))
    hairline = (y > E[1] + 0.062 - 0.25 * np.clip(-z + E[2] + 0.02, 0, 1) * 0.5) & (headm > 0.5)
    sides = (ax > 0.06) & (y > E[1] + 0.0) & (z < E[2] - 0.055)
    back = (z < E[2] - 0.1) & (y > HEAD_Y + 0.02)
    scalp = (hairline | sides | back) & (headm > 0.5)
    mask[..., 2] = blur(scalp.astype(np.float32), res / 1024 * 4)
    mask = dilate(mask, cov, 8)
    # --- normal maps: fine skin everywhere, and age lines for the old
    def height(old):
        h = (n2 - 0.5) * 0.6 + (n3 - 0.5) * 0.8 * (0.5 + headm)
        if old:
            fz = (front > 0.3) & (headm > 0.5)
            fy = (y - (E[1] + 0.035)) / 0.03
            fore = fz & (fy > 0) & (fy < 1) & (ax < 0.05)
            h -= fore * (np.sin(fy * math.pi * 4.0) ** 8) * 3.0 * (1 - ax / 0.05)
            dx, dy = ax - (E[0] + 0.024), y - E[1]
            r = np.hypot(dx, dy); ang = np.arctan2(dy, dx)
            crow = (r > 0.006) & (r < 0.022) & (dx > 0) & (np.abs(ang) < 1.0)
            h -= crow * (np.sin(ang * 9) ** 10) * 2.4 * (1 - r / 0.022)
            # nasolabial fold: from the side of the nose down to past the mouth corner
            t = np.clip((LM['nose'][1] - 0.008 - y) / 0.045, 0, 1)
            fx = 0.017 + t * 0.017
            nl = (t > 0) & (t < 1) & (front > 0.2) & (headm > 0.5)
            h -= nl * np.exp(-((ax - fx) / 0.0022) ** 2) * 3.5 * np.sin(t * math.pi)
            bag = np.exp(-(((ax - E[0]) / 0.014) ** 2) - ((y - (E[1] - 0.016)) / 0.0025) ** 2) * (front > 0.3) * headm
            h -= bag * 2.5
            neck = (y < HEAD_Y) & (y > HEAD_Y - 0.08) & (z > 0)
            h -= neck * (np.sin((y - HEAD_Y) / 0.018 * math.pi) ** 12) * 1.5
        return dilate(h.astype(np.float32), cov, 4)

    def to_normal(h, gain):
        gx = (np.roll(h, -1, 1) - np.roll(h, 1, 1)) * 0.5 * gain
        gy = (np.roll(h, -1, 0) - np.roll(h, 1, 0)) * 0.5 * gain
        n = np.stack([-gx, gy, np.ones_like(h)], -1)
        n /= np.linalg.norm(n, axis=2, keepdims=True)
        return n * 0.5 + 0.5
    nY = to_normal(blur(height(False), 0.6), 0.6)
    nO = to_normal(blur(height(True), 0.8), 0.6)
    return alb, mask, nY, nO


def eye_textures():
    from PIL import Image
    im = np.asarray(Image.open(os.path.join(mh.DATA, 'eyes', 'materials', 'brown_eye.png')).convert('RGB').resize((256, 256)), np.float32) / 255
    r, g, b = im[..., 0], im[..., 1], im[..., 2]
    mx = im.max(2); mn = im.min(2); sat = (mx - mn) / np.maximum(mx, 1e-6)
    iris = np.clip((sat - 0.25) / 0.25, 0, 1) * (mx < 0.75)
    lum = im.mean(2, keepdims=True)
    sclera = (1 - iris)[..., None] * (sat < 0.25)[..., None]
    base = im * (1 - sclera) + np.clip(im * 1.18 + 0.04, 0, 1) * sclera
    out = {}
    for name, tint in {'brown': None, 'dark': (0.32, 0.2, 0.12), 'hazel': (0.55, 0.42, 0.2), 'green': (0.35, 0.5, 0.3), 'blue': (0.35, 0.52, 0.72), 'grey': (0.5, 0.55, 0.58)}.items():
        if tint is None: c = base
        else: c = base * (1 - iris[..., None]) + (lum * 1.9 * np.array(tint)) * iris[..., None]
        out[name] = np.clip(c, 0, 1)
    return out


def strand_texture(res=256):
    """Hair strands, root at the top: dense, darker towards the root, thinning only near the tip."""
    rng = np.random.default_rng(11)
    img = np.zeros((res, res, 4), np.float32)
    for _ in range(int(res * 2.6)):
        x0 = rng.uniform(0, res); L = res * rng.uniform(0.7, 1.0); wob = rng.uniform(-5, 5); v = rng.uniform(0.55, 1.0); wdt = rng.uniform(0.8, 2.0)
        ys = np.arange(int(L))
        xs = x0 + wob * np.sin(ys / L * math.pi * rng.uniform(0.5, 1.5))
        fade = np.clip((1 - ys / L) / 0.3, 0, 1)
        shade = v * (0.75 + 0.25 * ys / L)
        for dx in np.arange(-math.ceil(wdt), math.ceil(wdt) + 1):
            xi = (xs + dx).astype(int) % res; a = np.clip(1.2 - abs(dx) / (wdt + 0.4), 0, 1) * fade
            img[ys, xi, 3] = np.maximum(img[ys, xi, 3], a); img[ys, xi, :3] = np.maximum(img[ys, xi, :3], shade[:, None])
    img[..., :3] = np.where(img[..., 3:] > 0.05, img[..., :3], 0.7)
    return img


# ---------------------------------------------------------------- glTF writer
class GLB:
    def __init__(self):
        self.j = {'asset': {'version': '2.0', 'generator': 'bank-manager humans.py'}, 'scene': 0, 'scenes': [{'nodes': []}],
                  'nodes': [], 'meshes': [], 'accessors': [], 'bufferViews': [], 'buffers': [{'byteLength': 0}],
                  'materials': [], 'textures': [], 'images': [], 'samplers': [{'magFilter': 9729, 'minFilter': 9987, 'wrapS': 10497, 'wrapT': 10497}]}
        self.bin = bytearray()

    def view(self, data, target=None):
        while len(self.bin) % 4: self.bin.append(0)
        v = {'buffer': 0, 'byteOffset': len(self.bin), 'byteLength': len(data)}
        if target: v['target'] = target
        self.bin += data; self.j['bufferViews'].append(v); return len(self.j['bufferViews']) - 1

    def acc(self, arr, kind, comp, target=None, minmax=False, normalized=False):
        arr = np.ascontiguousarray(arr)
        a = {'bufferView': self.view(arr.tobytes(), target), 'componentType': comp, 'count': len(arr), 'type': kind}
        if normalized: a['normalized'] = True
        if minmax:
            a['min'] = [float(x) for x in arr.min(0)]; a['max'] = [float(x) for x in arr.max(0)]
        self.j['accessors'].append(a); return len(self.j['accessors']) - 1

    def image(self, arr, fmt='JPEG', q=88):
        from PIL import Image
        import io
        im = Image.fromarray((np.clip(arr, 0, 1) * 255).astype(np.uint8))
        b = io.BytesIO(); im.save(b, fmt, **({'quality': q} if fmt == 'JPEG' else {}))
        self.j['images'].append({'bufferView': self.view(b.getvalue()), 'mimeType': 'image/jpeg' if fmt == 'JPEG' else 'image/png'})
        self.j['textures'].append({'source': len(self.j['images']) - 1, 'sampler': 0})
        return len(self.j['textures']) - 1

    def material(self, name, tex=None, normal=None, color=(1, 1, 1, 1)):
        m = {'name': name, 'pbrMetallicRoughness': {'baseColorFactor': list(color), 'metallicFactor': 0, 'roughnessFactor': 0.6}}
        if tex is not None: m['pbrMetallicRoughness']['baseColorTexture'] = {'index': tex}
        if normal is not None: m['normalTexture'] = {'index': normal}
        self.j['materials'].append(m); return len(self.j['materials']) - 1

    def mesh(self, name, P, tris, N=None, uv=None, skin=None, region=None, morphs=None, material=None, extras=None):
        attrs = {'POSITION': self.acc(P.astype(np.float32), 'VEC3', 5126, 34962, True)}
        if N is not None: attrs['NORMAL'] = self.acc(N.astype(np.float32), 'VEC3', 5126, 34962)
        if uv is not None: attrs['TEXCOORD_0'] = self.acc(uv.astype(np.float32), 'VEC2', 5126, 34962)
        if skin is not None:
            attrs['JOINTS_0'] = self.acc(skin[0], 'VEC4', 5121, 34962)
            attrs['WEIGHTS_0'] = self.acc(skin[1], 'VEC4', 5126, 34962)
        if region is not None: attrs['_REGION'] = self.acc(region.astype(np.float32), 'SCALAR', 5126, 34962)
        idx = tris.astype(np.uint16 if len(P) < 65536 else np.uint32).reshape(-1)
        prim = {'attributes': attrs, 'indices': self.acc(idx, 'SCALAR', 5123 if idx.dtype == np.uint16 else 5125, 34963), 'mode': 4}
        if material is not None: prim['material'] = material
        me = {'name': name, 'primitives': [prim]}
        if morphs:
            prim['targets'] = [{'POSITION': self.acc(d.astype(np.float32), 'VEC3', 5126, 34962, True)} for d in morphs.values()]
            me['extras'] = {'targetNames': list(morphs)}; me['weights'] = [0.0] * len(morphs)
        self.j['meshes'].append(me)
        node = {'name': name, 'mesh': len(self.j['meshes']) - 1}
        if extras: node['extras'] = extras
        self.j['nodes'].append(node); self.j['scenes'][0]['nodes'].append(len(self.j['nodes']) - 1)

    def save(self, path, extras):
        self.j['scenes'][0]['extras'] = extras
        while len(self.bin) % 4: self.bin.append(0)
        self.j['buffers'][0]['byteLength'] = len(self.bin)
        if not self.j['images']:
            for k in ('images', 'textures', 'samplers'): self.j.pop(k)
        js = json.dumps(self.j, separators=(',', ':')).encode()
        while len(js) % 4: js += b' '
        with open(path, 'wb') as f:
            f.write(struct.pack('<III', 0x46546C67, 2, 12 + 8 + len(js) + 8 + len(self.bin)))
            f.write(struct.pack('<II', len(js), 0x4E4F534A)); f.write(js)
            f.write(struct.pack('<II', len(self.bin), 0x004E4942)); f.write(self.bin)


def tri_normals(P, tris, weld):
    nW = weld.max() + 1
    a, b, c = P[tris[:, 0]], P[tris[:, 1]], P[tris[:, 2]]
    fn = np.cross(b - a, c - a); n = np.zeros((nW, 3))
    for k in range(3): np.add.at(n, weld[tris[:, k]], fn)
    n /= np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-12)
    return n[weld]


def emit_skinned(g, name, s, sex, morph_names=NAMES):
    P = s.pos(SH[sex, 'base']); N = tri_normals(P, s.tris, s.weld)
    morphs = {n: s.pos(SH[sex, n]) - P for n in morph_names}
    uv = s.uv.copy()
    if s.flipv: uv[:, 1] = 1 - uv[:, 1]
    g.mesh(f'{name}_{sex}', P, s.tris, N, uv, s.skin(), s.region, morphs)


def main():
    g = GLB()
    for sex in SEX:
        emit_skinned(g, 'Body', body, sex)
        emit_skinned(g, 'Garment', garment, sex)
        emit_skinned(g, 'Jacket', jacket, sex)
        emit_skinned(g, 'Skirt', skirt, sex)
        emit_skinned(g, 'Shoes', shoes, sex)
        emit_skinned(g, 'Lashes', lashes, sex)
        emit_skinned(g, 'Hijab', hijab, sex)
    log('skinned meshes')
    # eyes: one ball, centred, uvs from MakeHuman (left eye; the right is mirrored in place by humans.js)
    m = np.array([np.sign(p[0]) > 0 for p in e_p])
    tl = [t for t in e_t if m[t[0]]]
    used = sorted({i for t in tl for i in t}); rm = {o: n for n, o in enumerate(used)}
    EP = e_p[used] - eyeL; ET = np.array([[rm[i] for i in t] for t in tl])
    g.mesh('Eye', EP, ET, tri_normals(EP, ET, np.arange(len(EP))), e_uv[used])
    # rigid pieces round a neutral head
    head0 = REST['N'][GBI['head']]
    hb = hairgen.build(NEU, B, SKEL, head0, LM, body_surf=HI, log=log, dec=body)
    for nm, (P, T, UV, N, mat) in hb.items():
        g.mesh(nm, P - head0 if not nm.startswith('Prop_') else P, T, N, UV, extras={'mat': mat})
    for nm, (bone, P, T, UV, N) in props().items():
        g.mesh('Prop_' + nm, P - REST['N'][GBI[bone]], T, N, UV, extras={'bone': bone})
    log('hair and props')
    # textures on marker triangles
    alb, mask, nY, nO = skin_maps(TEX)
    log('skin maps')
    tri = np.array([[0, 0, 0], [0.001, 0, 0], [0, 0.001, 0]], np.float32); tt = np.array([[0, 1, 2]])
    def marker(name, **kw): g.mesh(name, tri, tt, material=g.material(name, **kw))
    marker('T_skin', tex=g.image(alb, 'JPEG', 90)); marker('T_mask', tex=g.image(mask, 'JPEG', 90))
    marker('T_normalYoung', normal=g.image(nY, 'JPEG', 92)); marker('T_normalOld', normal=g.image(nO, 'JPEG', 92))
    for k, im in eye_textures().items(): marker('T_eye_' + k, tex=g.image(im, 'JPEG', 90))
    marker('T_strand', tex=g.image(strand_texture(), 'PNG'))
    # skeleton and anchors
    def L(a): return np.round(np.asarray(a), 5).tolist()
    extras = {'bones': [[b, p] for b, p, _ in GB], 'rest': {s: L(REST[s]) for s in REST},
              'jd': {s: {n: L(JD[s][n]) for n in NAMES} for s in SEX}, 'morphs': NAMES, 'regions': ZONES, 'garments': GAR,
              'eyes': {s: L(EYE_J[s]) for s in SEX}, 'eyesD': {s: {n: L(EYE_JD[s][n]) for n in NAMES} for s in SEX},
              'eyeN': L(eyeL), 'headN': L(head0),
              'headFit': {s: L(head_fit(SH[s, 'base'], REST[s])) for s in SEX},
              'headFitD': {s: {n: L(np.array(head_fit(SH[s, n], JOINTS[s, n])) - np.array(head_fit(SH[s, 'base'], REST[s]))) for n in NAMES} for s in SEX}}
    os.makedirs(os.path.dirname(OUT) or '.', exist_ok=True)
    g.save(OUT, extras)
    log('wrote', OUT, os.path.getsize(OUT) // 1024, 'KB')


def props():
    """Things people carry or wear that move rigidly with one bone, in the neutral standing pose."""
    from hairgen import tube, box, merge as hm
    J = lambda n: REST['N'][GBI[n]]
    out = {}
    hR, hL, ch, nk = J('hand.R'), J('hand.L'), J('chest'), J('neck')
    palm = hR + np.array([0, -0.075, 0.012])
    path = [palm + [0, 0.05, -0.02], palm + [0, 0.065, 0.02], palm + [0, 0.04, 0.045]]
    out['stick'] = ('hand.R', *hm([tube([[palm[0], 0.0, palm[2] + 0.06], palm + [0, 0.03, 0.0]], 0.011, 8), tube([palm + [0, 0.03, 0], *path], 0.011, 8)]))
    bag = hL + np.array([0.01, -0.21, 0.02])
    out['handbag'] = ('hand.L', *hm([box(bag, (0.07, 0.16, 0.24)), tube([bag + [0, 0.08, -0.07], hL + [0, -0.08, -0.02], hL + [0, -0.08, 0.04], bag + [0, 0.08, 0.07]], 0.006, 6)]))
    back = ch + np.array([0, 0.0, -0.19])
    straps = []
    for sx in (1, -1):
        straps.append(tube([back + [sx * 0.08, 0.17, 0.05], ch + [sx * 0.09, 0.2, -0.04], ch + [sx * 0.1, 0.17, 0.11], ch + [sx * 0.11, 0.0, 0.12], back + [sx * 0.1, -0.15, 0.06]], 0.012, 6))
    out['pack'] = ('chest', *hm([box(back, (0.28, 0.38, 0.13))] + straps))
    def surf(x, y, front=True, off=0.03):
        """The body's surface at (x, y), seen from the front or the back, pushed out by off."""
        o = Vector((x, y, 1.0 if front else -1.0)); d = Vector((0, 0, -1.0 if front else 1.0))
        hit = BVH_BODY.ray_cast(o, d, 3.0)[0]
        z = hit.z if hit is not None else (0.12 if front else -0.12)
        return np.array([x, y, z + (off if front else -off)])
    badge = surf(0.055, nk[1] - 0.2, True, 0.03)
    lan = [tube([surf(sx * 0.055, nk[1] + 0.035, False, 0.005) * [1, 1, 0.3] + [0, 0, nk[2] * 0.7], surf(sx * 0.068, nk[1] - 0.02, True, 0.025), surf(sx * 0.045, nk[1] - 0.12, True, 0.03), badge + [sx * 0.006 - 0.003, 0.04, 0]], 0.0035, 5) for sx in (1, -1)]
    out['lanyard'] = ('chest', *hm(lan + [box(badge, (0.055, 0.08, 0.006))]))
    out['badge'] = ('chest', *box(surf(0.085, nk[1] - 0.12, True, 0.022), (0.05, 0.016, 0.006)))
    def ring(y, grow, th, n=25):
        pts = []
        for t in np.linspace(0, 2 * math.pi, n):
            x = math.sin(t) * 0.075; fr = math.cos(t) > 0
            q = surf(x * 0.9, y, fr, th + grow) if abs(math.cos(t)) > 0.35 else np.array([x * (1 + grow * 8), y, nk[2] + math.cos(t) * 0.06])
            pts.append(q)
        return tube(pts, th, 8, closed=True)
    # scarf: a thick roll snug round the neck, knotted at the front with two ends hanging
    nb = np.array([0, nk[1] + 0.015, NECK[2] + 0.005])
    roll = [nb + [math.sin(t) * 0.07, 0.012 * math.cos(t) - 0.008 * math.cos(2 * t), math.cos(t) * 0.066] for t in np.linspace(0, 2 * math.pi, 33)]
    k0 = surf(0.012, nk[1] - 0.03, True, 0.04)
    ends = [tube([k0 + [0, 0.02, -0.01], k0 + [0.01, -0.06, 0.0], surf(0.03, nk[1] - 0.17, True, 0.035), surf(0.035, nk[1] - 0.28, True, 0.03)], [0.026, 0.024, 0.022, 0.02], 8),
            tube([k0 + [0, 0.02, -0.01], k0 + [-0.012, -0.05, 0.004], surf(-0.02, nk[1] - 0.14, True, 0.045), surf(-0.025, nk[1] - 0.23, True, 0.04)], [0.024, 0.022, 0.02, 0.018], 8)]
    out['scarf'] = ('chest', *hm([tube(roll, 0.03, 10, closed=True), tube([k0 + [-0.02, 0, -0.012], k0, k0 + [0.02, 0, -0.012]], 0.026, 10)] + ends))
    hood = [surf(math.sin(t) * 0.12, nk[1] - 0.03 - 0.03 * abs(math.sin(t)), False, 0.02 + 0.03 * math.cos(t - math.pi) ** 2) if abs(math.sin(t)) < 0.9 else
            np.array([math.sin(t) * 0.13, nk[1] - 0.06, nk[2] + 0.0]) for t in np.linspace(math.pi * 0.5, math.pi * 1.5, 15)]
    out['hood'] = ('chest', *tube(hood, np.concatenate([np.linspace(0.018, 0.045, 8), np.linspace(0.045, 0.018, 8)[1:]]), 10))
    out['collar'] = ('chest', *ring(nk[1] + 0.012, 0.004, 0.012))
    return out


HEADV = BODY_VI[NEU[BODY_VI, 1] > REST['N'][GBI['head']][1] - 0.01]


def head_fit(v, J):
    """Per-axis scale and offset taking the neutral head (about its head joint) onto this one (about its own)."""
    x = NEU[HEADV] - REST['N'][GBI['head']]; y = v[HEADV] - J[GBI['head']]
    sc, off = [], []
    for a in range(3):
        A = np.stack([x[:, a], np.ones(len(x))], 1); k, t = np.linalg.lstsq(A, y[:, a], rcond=None)[0]
        sc.append(k); off.append(t)
    return [sc, off]


if __name__ == '__main__':
    main()
