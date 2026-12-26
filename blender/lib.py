"""Shared helpers for the Blender build scripts.

Everything is modelled in three.js space (Y up, +Z towards the customers) so the numbers match web/scene.js.
Meshes are converted to Blender space (Z up) when they become objects, and the glTF exporter converts them back.
"""
import math
import bpy  # before bmesh: the bpy module sets it up
import bmesh
import numpy as np
from mathutils import Matrix, Vector

TAU = math.pi * 2
C = Matrix(((1, 0, 0, 0), (0, 0, -1, 0), (0, 1, 0, 0), (0, 0, 0, 1)))   # three.js -> Blender
RX90 = Matrix.Rotation(-math.pi / 2, 4, 'X')                              # Blender primitive (+Z) -> three.js (+Y)


def T(x=0, y=0, z=0): return Matrix.Translation((x, y, z))
def RX(a): return Matrix.Rotation(a, 4, 'X')
def RY(a): return Matrix.Rotation(a, 4, 'Y')
def RZ(a): return Matrix.Rotation(a, 4, 'Z')
def S(x, y=None, z=None): return Matrix.Diagonal((x, x if y is None else y, x if z is None else z, 1))


def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    sc = bpy.context.scene
    sc.render.engine = 'CYCLES'
    sc.cycles.device = 'CPU'
    sc.cycles.seed = 7
    return sc


# ---------- colour ----------
def lin(h):
    """sRGB hex -> linear RGBA, the way three.js treats material colours."""
    out = []
    for s in ((h >> 16) & 255, (h >> 8) & 255, h & 255):
        c = s / 255
        out.append(c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4)
    return (*out, 1.0)


# ---------- primitives (three.js space) ----------
# Each primitive sets its own smooth/sharp edges, which survive joining. Curved surfaces are smooth; creases over ~70 degrees
# are sharp; a bevelled box keeps its big faces flat (the edges round them are sharp) so only the bevel itself is rounded.
def _sharp(bm, ang=1.2):
    bm.normal_update()
    for f in bm.faces: f.smooth = True
    for e in bm.edges:
        e.smooth = not (len(e.link_faces) != 2 or e.calc_face_angle(0) > ang)
    return bm


def _sharp_box(bm):
    bm.normal_update()
    for f in bm.faces: f.smooth = True
    for e in bm.edges:
        flat = any(max(abs(f.normal.x), abs(f.normal.y), abs(f.normal.z)) > 0.9995 for f in e.link_faces)
        e.smooth = not (flat or len(e.link_faces) != 2 or e.calc_face_angle(0) > 1.2)
    return bm


def bevel_sharp(bm, off, seg=2, ang=0.5):
    es = [e for e in bm.edges if len(e.link_faces) == 2 and e.calc_face_angle(0) > ang]
    if es and off > 0:
        bmesh.ops.bevel(bm, geom=es, offset=off, segments=seg, affect='EDGES', profile=0.5, clamp_overlap=True)
    return bm


def box(w, h, d, bev=0.0, seg=2):
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.scale(bm, vec=(w, h, d), verts=bm.verts)
    if bev > 0:
        bmesh.ops.bevel(bm, geom=list(bm.edges), offset=min(bev, w / 2.2, h / 2.2, d / 2.2), segments=seg,
                        affect='EDGES', profile=0.5, clamp_overlap=True)
    return _sharp_box(bm)


def cyl(rt, rb, h, seg=24, bev=0.0, caps=True):
    """Like THREE.CylinderGeometry: along Y, centred."""
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=caps, cap_tris=False, segments=seg, radius1=rb, radius2=rt, depth=h)
    bm.transform(RX90)
    if bev > 0: bevel_sharp(bm, bev, 2, 0.9)
    return _sharp(bm)


def grid(fn, us, vs, close_u=False, close_v=False):
    """A quad grid from fn(u, v) -> (x, y, z), u and v in 0..1."""
    bm = bmesh.new()
    nu, nv = us + (0 if close_u else 1), vs + (0 if close_v else 1)
    vv = [[bm.verts.new(fn(i / us, j / vs)) for i in range(nu)] for j in range(nv)]
    for j in range(vs if close_v else vs):
        if not close_v and j >= nv - 1: break
        for i in range(us):
            if not close_u and i >= nu - 1: break
            a, b = vv[j][i], vv[j][(i + 1) % nu]
            c, d = vv[(j + 1) % nv][(i + 1) % nu], vv[(j + 1) % nv][i]
            if len({a, b, c, d}) == 4:
                try: bm.faces.new((a, b, c, d))
                except ValueError: pass
            elif len({a, b, c, d}) == 3:
                try: bm.faces.new(tuple(dict.fromkeys((a, b, c, d))))
                except ValueError: pass
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-6)
    return _sharp(bm)


def sphere(r, ws=24, hs=16, phi0=0.0, phil=TAU, th0=0.0, thl=math.pi):
    """Like THREE.SphereGeometry, including the partial-sphere arguments."""
    def f(u, v):
        ph, th = phi0 + u * phil, th0 + v * thl
        return (-r * math.cos(ph) * math.sin(th), r * math.cos(th), r * math.sin(ph) * math.sin(th))
    bm = grid(f, ws, hs, close_u=abs(phil - TAU) < 1e-6)
    _flip_out(bm)
    return _sharp(bm)


def torus(R, r, rs=10, ts=40, arc=TAU):
    """Like THREE.TorusGeometry: in the XY plane, around Z."""
    def f(u, v):
        a, b = u * arc, v * TAU
        return ((R + r * math.cos(b)) * math.cos(a), (R + r * math.cos(b)) * math.sin(a), r * math.sin(b))
    bm = grid(f, ts, rs, close_u=abs(arc - TAU) < 1e-6, close_v=True)
    _flip_out(bm)
    return _sharp(bm)


def lathe(pts, seg=24):
    """Like THREE.LatheGeometry: pts are (radius, y), swept around Y."""
    n = len(pts) - 1
    def f(u, v):
        k = v * n; i = min(int(k), n - 1); t = k - i
        r = pts[i][0] + (pts[i + 1][0] - pts[i][0]) * t
        y = pts[i][1] + (pts[i + 1][1] - pts[i][1]) * t
        a = u * TAU
        return (r * math.sin(a), y, r * math.cos(a))
    bm = grid(f, seg, n, close_u=True)
    _flip_out(bm)
    return _sharp(bm)


def _flip_out(bm):
    """Point faces away from the centre of the vertices (good enough for convex-ish shells)."""
    if not bm.faces: return
    c = sum((v.co for v in bm.verts), Vector()) / len(bm.verts)
    for f in bm.faces:
        if f.normal.dot(f.calc_center_median() - c) < 0: f.normal_flip()


def plane(w, h):
    """Like THREE.PlaneGeometry: XY, facing +Z, UVs 0..1 with v up."""
    bm = bmesh.new()
    uv = bm.loops.layers.uv.new('uv0')
    vs = [bm.verts.new((x * w / 2, y * h / 2, 0)) for x, y in ((-1, -1), (1, -1), (1, 1), (-1, 1))]
    f = bm.faces.new(vs)
    for lp, (u, v) in zip(f.loops, ((0, 0), (1, 0), (1, 1), (0, 1))): lp[uv].uv = (u, v)
    return _sharp(bm)


def sweep(path, prof, closed=False, prof_closed=True, up=Vector((0, 1, 0)), caps=True):
    """Sweep a 2D profile [(x, y)] along a 3D path [Vector]. Profile x goes along the side vector, y along the up vector."""
    bm = bmesh.new()
    n = len(path)
    rings = []
    for i in range(n):
        p = Vector(path[i])
        a = Vector(path[(i - 1) % n] if (closed or i > 0) else path[i])
        b = Vector(path[(i + 1) % n] if (closed or i < n - 1) else path[i])
        t = (b - a).normalized()
        u = up - t * up.dot(t)
        if u.length < 1e-5: u = Vector((0, 0, 1)) - t * t.z
        u.normalize(); s = t.cross(u).normalized()
        rings.append([bm.verts.new(p + s * x + u * y) for x, y in prof])
    m = len(prof)
    for i in range(n if closed else n - 1):
        r0, r1 = rings[i], rings[(i + 1) % n]
        for j in range(m if prof_closed else m - 1):
            try: bm.faces.new((r0[j], r0[(j + 1) % m], r1[(j + 1) % m], r1[j]))
            except ValueError: pass
    if caps and not closed and prof_closed:
        try: bm.faces.new(list(reversed(rings[0])))
        except ValueError: pass
        try: bm.faces.new(rings[-1])
        except ValueError: pass
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return _sharp(bm)


def circle(r, n=12):
    return [(r * math.cos(i / n * TAU), r * math.sin(i / n * TAU)) for i in range(n)]


def rect(w, h, bev=0.0):
    if bev <= 0: return [(-w / 2, -h / 2), (w / 2, -h / 2), (w / 2, h / 2), (-w / 2, h / 2)]
    pts = []
    for cx, cy, a0 in ((w / 2 - bev, -h / 2 + bev, -90), (w / 2 - bev, h / 2 - bev, 0), (-w / 2 + bev, h / 2 - bev, 90), (-w / 2 + bev, -h / 2 + bev, 180)):
        for k in range(3):
            a = math.radians(a0 + k * 45)
            pts.append((cx + bev * math.cos(a), cy + bev * math.sin(a)))
    return pts


def extrude(poly, depth, bev=0.0):
    """A flat polygon [(x, y)] in XY, extruded along Z (centred)."""
    bm = bmesh.new()
    f0 = bm.faces.new([bm.verts.new((x, y, -depth / 2)) for x, y in poly])
    r = bmesh.ops.extrude_face_region(bm, geom=[f0])
    vs = [g for g in r['geom'] if isinstance(g, bmesh.types.BMVert)]
    bmesh.ops.translate(bm, vec=(0, 0, depth), verts=vs)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    if bev > 0: bevel_sharp(bm, bev, 2, 0.5)
    return _sharp(bm, 0.6)


def join(*bms):
    out = bmesh.new()
    for b in bms:
        me = bpy.data.meshes.new('_j'); b.to_mesh(me); out.from_mesh(me); bpy.data.meshes.remove(me); b.free()
    return out


def xf(bm, M):
    bm.transform(M); return bm


# ---------- textures ----------
def pnoise(n, res, octaves=4, seed=0, persist=0.5):
    """Tileable fractal value noise, n x n, values about 0..1."""
    rng = np.random.default_rng(seed)
    out = np.zeros((n, n), np.float32); amp, tot = 1.0, 0.0
    for o in range(octaves):
        L = res * 2 ** o
        lat = rng.random((L, L)).astype(np.float32)
        c = np.arange(n, dtype=np.float32) * L / n
        i0 = np.floor(c).astype(int); t = c - i0; t = t * t * (3 - 2 * t)
        i0 %= L; i1 = (i0 + 1) % L
        a = lat[np.ix_(i0, i0)]; b = lat[np.ix_(i0, i1)]; cc = lat[np.ix_(i1, i0)]; d = lat[np.ix_(i1, i1)]
        tx = t[None, :]; ty = t[:, None]
        out += amp * ((a * (1 - tx) + b * tx) * (1 - ty) + (cc * (1 - tx) + d * tx) * ty)
        tot += amp; amp *= persist
    return out / tot


def hexrgb(h): return np.array([((h >> 16) & 255) / 255, ((h >> 8) & 255) / 255, (h & 255) / 255], np.float32)


def image(name, arr, fmt='JPEG'):
    """arr: H x W x 3 float sRGB 0..1, row 0 at the top. Returns a packed Blender image."""
    h, w = arr.shape[:2]
    img = bpy.data.images.new(name, w, h, alpha=False)
    px = np.ones((h, w, 4), np.float32); px[..., :3] = np.clip(arr, 0, 1)
    img.pixels.foreach_set(px[::-1].ravel())
    img.file_format = fmt
    img.pack()
    return img


# ---------- materials ----------
_out_group = None


def gltf_output_group():
    global _out_group
    if _out_group: return _out_group
    g = bpy.data.node_groups.new('glTF Material Output', 'ShaderNodeTree')
    g.interface.new_socket('Occlusion', in_out='INPUT', socket_type='NodeSocketFloat')
    g.nodes.new('NodeGroupInput'); g.nodes.new('NodeGroupOutput')
    _out_group = g
    return g


def material(name, color=0xffffff, rough=0.8, metal=0.0, tex=None, emissive=None, emissive_strength=1.0, alpha=None, ao=None, double=False):
    m = bpy.data.materials.new(name)
    m.use_backface_culling = not double
    m['tex'] = tex is not None
    nt = m.node_tree; nt.nodes.clear()
    out = nt.nodes.new('ShaderNodeOutputMaterial')
    p = nt.nodes.new('ShaderNodeBsdfPrincipled')
    nt.links.new(p.outputs['BSDF'], out.inputs['Surface'])
    p.inputs['Roughness'].default_value = rough
    p.inputs['Metallic'].default_value = metal
    if tex is not None:
        uvn = nt.nodes.new('ShaderNodeUVMap'); uvn.uv_map = 'uv0'
        ti = nt.nodes.new('ShaderNodeTexImage'); ti.image = tex
        nt.links.new(uvn.outputs['UV'], ti.inputs['Vector'])
        if color != 0xffffff:
            mix = nt.nodes.new('ShaderNodeMix'); mix.data_type = 'RGBA'; mix.blend_type = 'MULTIPLY'
            mix.inputs['Factor'].default_value = 1.0
            ia = [s for s in mix.inputs if s.name == 'A' and s.type == 'RGBA'][0]
            ib = [s for s in mix.inputs if s.name == 'B' and s.type == 'RGBA'][0]
            ro = [s for s in mix.outputs if s.type == 'RGBA'][0]
            nt.links.new(ti.outputs['Color'], ia)
            ib.default_value = lin(color)
            nt.links.new(ro, p.inputs['Base Color'])
        else:
            nt.links.new(ti.outputs['Color'], p.inputs['Base Color'])
    else:
        p.inputs['Base Color'].default_value = lin(color)
    if emissive is not None:
        p.inputs['Emission Color'].default_value = lin(emissive)
        p.inputs['Emission Strength'].default_value = emissive_strength
    if alpha is not None:
        p.inputs['Alpha'].default_value = alpha
        m.surface_render_method = 'BLENDED'
    if ao is not None:
        uv1 = nt.nodes.new('ShaderNodeUVMap'); uv1.uv_map = 'lm'
        ai = nt.nodes.new('ShaderNodeTexImage'); ai.image = ao; ai.name = 'AO'
        ai.image.colorspace_settings.name = 'Non-Color'
        nt.links.new(uv1.outputs['UV'], ai.inputs['Vector'])
        sep = nt.nodes.new('ShaderNodeSeparateColor')
        nt.links.new(ai.outputs['Color'], sep.inputs['Color'])
        g = nt.nodes.new('ShaderNodeGroup'); g.node_tree = gltf_output_group()
        nt.links.new(sep.outputs['Red'], g.inputs['Occlusion'])
        nt.nodes.active = ai
    return m


# ---------- turning bmeshes into objects ----------
def box_uv(bm, scale=1.0):
    """World-space box projection into the 'uv0' layer (three.js space: x, y up, z)."""
    uv = bm.loops.layers.uv.get('uv0') or bm.loops.layers.uv.new('uv0')
    for f in bm.faces:
        n = f.normal; ax = max(range(3), key=lambda i: abs(n[i]))
        for lp in f.loops:
            p = lp.vert.co
            if ax == 1: u, v = p.x, -p.z
            elif ax == 0: u, v = (-p.z if n.x > 0 else p.z), p.y
            else: u, v = (p.x if n.z > 0 else -p.x), p.y
            lp[uv].uv = (u * scale, v * scale)


def make_object(name, bm, mats, parent=None, loc=(0, 0, 0), rot_y=0.0, uv_scale=None, keep_uv=False, uv0=None):
    """bm in three.js space, relative to loc. Returns a Blender object (Z up) whose transform mirrors three.js.
    uv0=False leaves out texture coordinates (untextured materials), which keeps the file small."""
    mats = mats if isinstance(mats, (list, tuple)) else [mats]
    if uv0 is None: uv0 = any(m.get('tex') for m in mats)
    if keep_uv: pass
    elif uv0: box_uv(bm, 1.0 if uv_scale is None else uv_scale)
    else:
        for l in list(bm.loops.layers.uv): bm.loops.layers.uv.remove(l)
    bm.transform(C)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me); bm.free()
    for m in mats: me.materials.append(m)
    ob = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(ob)
    if parent is not None: ob.parent = parent
    ob.location = (loc[0], -loc[2], loc[1])
    ob.rotation_euler = (0, 0, rot_y)
    return ob


def empty(name, parent=None, loc=(0, 0, 0), rot_y=0.0):
    ob = bpy.data.objects.new(name, None)
    bpy.context.scene.collection.objects.link(ob)
    if parent is not None: ob.parent = parent
    ob.location = (loc[0], -loc[2], loc[1]); ob.rotation_euler = (0, 0, rot_y)
    return ob


class Acc:
    """Collects many parts into one mesh per (group, material) so the hall is a few dozen draw calls."""
    def __init__(self): self.d = {}

    def add(self, group, mat, bm, M=None):
        if M is not None: bm.transform(M)
        key = (group, mat)
        if key not in self.d: self.d[key] = bmesh.new()
        me = bpy.data.meshes.new('_a'); bm.to_mesh(me); self.d[key].from_mesh(me); bpy.data.meshes.remove(me); bm.free()

    def build(self, groups, uvscale):
        obs = []
        for (g, m), bm in self.d.items():
            ob = make_object(f'{g}_{m.name}', bm, m, parent=groups[g], uv_scale=uvscale.get(m.name, 1.0), uv0=bool(m.get('tex')))
            obs.append(ob)
        return obs


def export(path, objects=None, vcol=False):
    kw = dict(filepath=path, export_format='GLB', export_apply=True, export_yup=True, export_texcoords=True,
              export_normals=True, export_materials='EXPORT', export_image_format='JPEG', export_jpeg_quality=86,
              export_cameras=False, export_lights=False, export_extras=False, export_animations=False,
              export_skins=False, export_morph=False)
    if vcol: kw['export_vertex_color'] = 'ACTIVE'
    if objects is not None:
        for o in bpy.context.scene.objects: o.select_set(o in objects)
        kw['use_selection'] = True
    bpy.ops.export_scene.gltf(**kw)
