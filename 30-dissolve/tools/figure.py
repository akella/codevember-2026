# The figure for wrap.html, baked from any model of a body:
#   Blender -b --factory-startup -P tools/figure.py -- model.glb public/figure.bin [height m] [voxel m] [verts] [smooth]
# The model is made one watertight smooth skin (voxel remesh), stood on y 0 facing +z, and written with what the
# page needs to crawl strands over it: its field of distances on a grid (8 bit, finer near the skin), and balls that
# lie inside it touching the skin, which grown a little are the shell the strands are marched in (skin.ts).
import bpy, sys, json, struct, math, time
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree

args = sys.argv[sys.argv.index("--") + 1 :]
src, out = args[0], args[1]
HEIGHT = float(args[2]) if len(args) > 2 else 1.86
VOXEL = float(args[3]) if len(args) > 3 else 0.0025
VERTS = int(args[4]) if len(args) > 4 else 140000
SMOOTH = int(args[5]) if len(args) > 5 else 2  # passes over the voxel skin: enough to take its steps off, no more
CELL = 0.008  # the field's grid
FAR, DEEP = 0.16, 0.13  # how far out and in the field is kept
SLACK = 0.03  # a ball covers the skin within its radius + this of its centre

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=src)
meshes = [o for o in bpy.context.scene.objects if o.type == "MESH" and not o.name.startswith("Icosphere")]
bpy.ops.object.select_all(action="DESELECT")
for o in meshes:
    o.select_set(True)
bpy.context.view_layer.objects.active = meshes[0]
if len(meshes) > 1:
    bpy.ops.object.join()
ob = bpy.context.view_layer.objects.active
bpy.ops.object.parent_clear(type="CLEAR_KEEP_TRANSFORM")
bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
co = np.array([v.co[:] for v in ob.data.vertices])
lo, hi = co.min(0), co.max(0)
s = HEIGHT / (hi[2] - lo[2])
ob.scale = (s, s, s)
ob.location = (-(lo[0] + hi[0]) / 2 * s, -(lo[1] + hi[1]) / 2 * s, -lo[2] * s)
bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)

m = ob.modifiers.new("r", "REMESH")
m.mode = "VOXEL"
m.voxel_size = VOXEL
m.adaptivity = 0
bpy.ops.object.modifier_apply(modifier="r")
if SMOOTH > 0:
    m = ob.modifiers.new("s", "SMOOTH")
    m.factor = 0.5
    m.iterations = SMOOTH
    bpy.ops.object.modifier_apply(modifier="s")
n0 = len(ob.data.vertices)
m = ob.modifiers.new("d", "DECIMATE")
m.ratio = min(1, VERTS / n0)
bpy.ops.object.modifier_apply(modifier="d")
m = ob.modifiers.new("t", "TRIANGULATE")
bpy.ops.object.modifier_apply(modifier="t")
me = ob.data
print("FIGURE verts", n0, "->", len(me.vertices), "tris", len(me.polygons))

# Blender (x, y, z up) to the page (x, y up, z): (x, z, -y)
P = np.array([v.co[:] for v in me.vertices], dtype=np.float64)
P = np.stack([P[:, 0], P[:, 2], -P[:, 1]], 1)
N = np.array([v.normal[:] for v in me.vertices], dtype=np.float64)
N = np.stack([N[:, 0], N[:, 2], -N[:, 1]], 1)
I = np.array([p.vertices[:] for p in me.polygons], dtype=np.uint32)
lo, hi = P.min(0), P.max(0)

# the field
t0 = time.time()
bvh = BVHTree.FromPolygons([tuple(p) for p in P], [tuple(int(i) for i in t) for t in I])
glo = lo - FAR
dims = np.ceil((hi + FAR - glo) / CELL).astype(int) + 1
D = np.empty(dims[::-1], dtype=np.float32)  # [z][y][x]
find = bvh.find_nearest
for k in range(dims[2]):
    z = glo[2] + k * CELL
    for j in range(dims[1]):
        y = glo[1] + j * CELL
        row = D[k, j]
        for i in range(dims[0]):
            p = Vector((glo[0] + i * CELL, y, z))
            loc, nrm, idx, dist = find(p, 0.4)
            if loc is None:
                row[i] = FAR
            else:
                row[i] = dist if (p - loc).dot(nrm) >= 0 else -dist
print("FIELD", dims, "in", round(time.time() - t0, 1), "s", "inside", int((D < 0).sum()))
D = np.clip(D, -DEEP, FAR)
# 8 bits, finer near the skin: the square root of the distance, signed
V = np.sign(D) * np.sqrt(np.abs(D) / FAR)
vlo = -math.sqrt(DEEP / FAR)
Q = np.clip(np.round((V - vlo) / (1 - vlo) * 255), 0, 255).astype(np.uint8)
Dq = (Q.astype(np.float32) / 255 * (1 - vlo) + vlo)
Dq = np.sign(Dq) * Dq * Dq * FAR


def field(p):  # trilinear, of the field as the page will have it
    g = (p - glo) / CELL
    g = np.clip(g, 0, dims - 1.001)
    i = np.floor(g).astype(int)
    f = g - i
    x, y, z = i[:, 0], i[:, 1], i[:, 2]
    fx, fy, fz = f[:, 0], f[:, 1], f[:, 2]
    c = lambda a, b, d: Dq[z + d, y + b, x + a]
    return (
        (c(0, 0, 0) * (1 - fx) + c(1, 0, 0) * fx) * (1 - fy) * (1 - fz)
        + (c(0, 1, 0) * (1 - fx) + c(1, 1, 0) * fx) * fy * (1 - fz)
        + (c(0, 0, 1) * (1 - fx) + c(1, 0, 1) * fx) * (1 - fy) * fz
        + (c(0, 1, 1) * (1 - fx) + c(1, 1, 1) * fx) * fy * fz
    )


err = field(P)
print("FIELD at the vertices: mean |d|", float(np.abs(err).mean()), "max", float(np.abs(err).max()))

# balls inside, touching the skin: from a place not yet covered, in along its normal as far as the ball still touches
# there (or 0.11 m), and everything within its radius + SLACK of its centre is covered
rng = np.random.default_rng(7)
S = P[rng.choice(len(P), min(len(P), 40000), replace=False)]
Sn = np.zeros_like(S)
covered = np.zeros(len(S), bool)
taus = np.arange(0.004, 0.112, 0.004)
balls = []
# the normals at the samples, from the field
e = 0.004
for d in range(3):
    o = np.zeros(3)
    o[d] = e
    Sn[:, d] = field(S + o) - field(S - o)
Sn /= np.linalg.norm(Sn, axis=1, keepdims=True) + 1e-9
# every sample's ball first: in along the normal for as long as the ball still touches at the sample
last = np.zeros(len(S), int)
alive = np.ones(len(S), bool)
rad = np.full(len(S), 0.002)
cen = S - Sn * taus[0]
for a, tau in enumerate(taus):
    c = S - Sn * tau
    rho = -field(c)
    alive &= rho > tau * 0.8
    cen[alive] = c[alive]
    rad[alive] = np.maximum(rho[alive], 0.002)
# the biggest first
for q in np.argsort(-rad):
    if covered[q]:
        continue
    cc, r = cen[q], float(rad[q])
    balls.append((cc[0], cc[1], cc[2], r))
    covered |= np.linalg.norm(S - cc, axis=1) < r + SLACK
B = np.array(balls, dtype=np.float32)
print("BALLS", len(B), "radius", float(B[:, 3].min()), float(B[:, 3].mean()), float(B[:, 3].max()))

# written: a header (json), then the parts, each on a 4 byte boundary
Pq = np.clip(np.round((P - lo) / (hi - lo) * 65535), 0, 65535).astype(np.uint16)
parts = [("pos", Pq.tobytes()), ("idx", I.tobytes()), ("sdf", Q.tobytes()), ("balls", B.tobytes())]
head = {
    "verts": int(len(P)),
    "tris": int(len(I)),
    "lo": [float(x) for x in lo],
    "hi": [float(x) for x in hi],
    "grid": {"lo": [float(x) for x in glo], "cell": CELL, "dims": [int(x) for x in dims], "far": FAR, "deep": DEEP},
    "balls": int(len(B)),
    "parts": {},
}
ofs = 0
for name, b in parts:
    head["parts"][name] = [ofs, len(b)]
    ofs += (len(b) + 3) & ~3
hj = json.dumps(head).encode()
hj += b" " * ((4 - len(hj) % 4) % 4)
with open(out, "wb") as f:
    f.write(struct.pack("<I", len(hj)))
    f.write(hj)
    for name, b in parts:
        f.write(b)
        f.write(b"\0" * ((4 - len(b) % 4) % 4))
print("WROTE", out, 4 + len(hj) + ofs, "bytes")
