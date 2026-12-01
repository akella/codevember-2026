# blender -b --factory-startup -P blender/crust.py -- out.png [width height samples]
# A look reference: cracked plates of black lava crust seen from above, a river of yellow lava winding through them and red
# light in the cracks (after the user's second reference image). The rock is one heightfield written here in numpy:
#   three levels of warped voronoi cracks (big plates, the pieces they break into, fine seams), each crack edge either open or
#   closed by a hash of the cell pair, so plates come in irregular sizes; every plate has its own height and tilt, blended
#   across closed edges so fused pieces stay continuous; rounded, chipped shoulders where a crack opens;
#   a crumpled, faceted skin = voronoi distance-to-edge pyramids at three scales with random sign per cell.
# Under it sits one flat sheet of lava whose colour comes from a baked image (hot and yellow in the river and the wide cracks,
# red in the narrow ones, a grey film drifting on the river).
# env GEO='{"res":1400}' (vertices per unit; the field is cached, CACHE=dir), LOOK='{"sun":2}', CAM='{"eye":[..],"at":[..],"lens":50}', CLAY=1
import bpy, sys, os, json, math, time, hashlib
import numpy as np

argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
OUT = argv[0] if argv else "/tmp/crust.png"
W, H, SAMPLES = (int(argv[1]), int(argv[2]), int(argv[3])) if len(argv) > 3 else (800, 1024, 64)
GEO = dict(res=1400, seed=3, L=-0.032, crumple=1.0, boost=2.5, relief=1.5, dome=0.022, domeR=0.03)
GEO.update(json.loads(os.environ.get("GEO", "{}")))
LOOK = dict(sky=0.6, sun=3.0, sunAngle=12.0, glow=0.7, crackGlow=1.0, hot=3.0, seam=0.6, film=0.85, glare=0.5, rockAlb=0.08, rockRough=0.33, micro=1.5, view="Standard", vlook="Medium High Contrast", exposure=0.0, bounces=4)
LOOK.update(json.loads(os.environ.get("LOOK", "{}")))
CAM = dict(eye=[0.5, 0.5, 1.45], at=[0.5, 0.64, 0.0], lens=50)
CAM.update(json.loads(os.environ.get("CAM", "{}")))
CACHE = os.environ.get("CACHE", "/private/tmp/claude-501/crust-cache")
t0 = time.time()
f32 = np.float32

X0, X1, Y0, Y1 = -0.15, 1.15, -0.15, 1.45
L = GEO["L"]  # the lava sheet
ZB = -0.1  # crack bottoms


# ---------------- noise ----------------
def hash_u32(a, b, seed):
    a = (np.asarray(a, np.int64) & 0xFFFFFFFF).astype(np.uint32)
    b = (np.asarray(b, np.int64) & 0xFFFFFFFF).astype(np.uint32)
    h = a * np.uint32(0x8DA6B343) ^ (b * np.uint32(0xD8163841) + np.uint32((seed * 0x9E3779B9) & 0xFFFFFFFF))
    h ^= h >> np.uint32(15)
    h *= np.uint32(0x2C1B3C6D)
    h ^= h >> np.uint32(12)
    h *= np.uint32(0x297A2D39)
    h ^= h >> np.uint32(15)
    return h


def h01(h):
    return (h >> np.uint32(8)).astype(f32) * f32(1.0 / 16777216.0)


def crand(cx, cy, seed):
    return h01(hash_u32(cx, cy, seed))


def vnoise(x, y, seed):
    xi, yi = np.floor(x), np.floor(y)
    fx, fy = (x - xi).astype(f32), (y - yi).astype(f32)
    xi, yi = xi.astype(np.int64), yi.astype(np.int64)
    ux, uy = fx * fx * (3 - 2 * fx), fy * fy * (3 - 2 * fy)
    a, b = crand(xi, yi, seed), crand(xi + 1, yi, seed)
    c, d = crand(xi, yi + 1, seed), crand(xi + 1, yi + 1, seed)
    return (a + (b - a) * ux) * (1 - uy) + (c + (d - c) * ux) * uy


def fbm(x, y, seed, oct=4):
    # in about -1..1
    s, a, f, n = 0.0, 0.5, 1.0, 0.0
    for i in range(oct):
        s = s + a * (vnoise(x * f, y * f, seed + i * 7) - 0.5)
        n += a
        a, f = a * 0.5, f * 2.03
    return s * (2.0 / n) * 1.6


def smoothstep(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def cellpt(cx, cy, seed, jit):
    return 0.5 + jit * (crand(cx, cy, seed) - 0.5), 0.5 + jit * (crand(cx, cy, seed + 101) - 0.5)


def voro(px, py, seed, jit=0.85, gate=0.0, nb=2):
    # voronoi on a jittered grid, in cell units: distance to the nearest edge (any edge: eall, and the nearest OPEN edge: e,
    # an edge being open when the hash of its two cells is >= gate), the cells on either side and where their points are
    ix, iy = np.floor(px), np.floor(py)
    fx, fy = (px - ix).astype(f32), (py - iy).astype(f32)
    ix, iy = ix.astype(np.int64), iy.astype(np.int64)
    best = np.full(px.shape, 1e9, f32)
    bdx = np.zeros(px.shape, np.int64)
    bdy = np.zeros(px.shape, np.int64)
    bx = np.zeros(px.shape, f32)
    by = np.zeros(px.shape, f32)
    for dy in (-1, 0, 1):
        for dx in (-1, 0, 1):
            ox, oy = cellpt(ix + dx, iy + dy, seed, jit)
            ox, oy = ox + dx, oy + dy
            d = (ox - fx) ** 2 + (oy - fy) ** 2
            m = d < best
            best = np.where(m, d, best)
            bdx = np.where(m, dx, bdx)
            bdy = np.where(m, dy, bdy)
            bx = np.where(m, ox, bx)
            by = np.where(m, oy, by)
    ax, ay = ix + bdx, iy + bdy
    eall = np.full(px.shape, 9.0, f32)
    e = np.full(px.shape, 9.0, f32)
    er = np.zeros(px.shape, f32)
    nbx, nby = ax.copy(), ay.copy()
    qx, qy = bx.copy(), by.copy()
    ida = ax * 7919 + ay
    for j in range(-nb, nb + 1):
        for i in range(-nb, nb + 1):
            if i == 0 and j == 0:
                continue
            cbx, cby = ax + i, ay + j
            ox, oy = cellpt(cbx, cby, seed, jit)
            ox, oy = ox + (bdx + i), oy + (bdy + j)
            nx, ny = ox - bx, oy - by
            inv = 1.0 / np.sqrt(nx * nx + ny * ny + 1e-12)
            ed = ((0.5 * (bx + ox) - fx) * nx + (0.5 * (by + oy) - fy) * ny) * inv
            m = ed < eall
            eall = np.where(m, ed, eall)
            nbx = np.where(m, cbx, nbx)
            nby = np.where(m, cby, nby)
            qx = np.where(m, ox, qx)
            qy = np.where(m, oy, qy)
            if np.any(gate > 0):
                idb = cbx * 7919 + cby
                r = crand(ida ^ idb, ida + idb, seed + 33)
                ep = np.where(r >= gate, ed, f32(9.0))
                m = ep < e
                e = np.where(m, ep, e)
                er = np.where(m, (r - gate) / (1 - gate), er)
    if not np.any(gate > 0):
        e = eall
        idb = nbx * 7919 + nby
        er = crand(ida ^ idb, ida + idb, seed + 33)
    return dict(e=e, er=er, eall=eall, ax=ax, ay=ay, bx=nbx, by=nby, ra=(fx - bx, fy - by), rb=(fx - qx, fy - qy))


def shoulder(ec, R, inside):
    # how far the rock top drops near a crack wall: a quarter circle of radius R, then the wall down to `inside`
    t = np.clip(ec, 0, None)
    d = np.where(t < R, R - np.sqrt(np.maximum(R * R - (R - np.minimum(t, R)) ** 2, 0)), 0)
    return np.where(ec < 0, inside, d).astype(f32)


# ---------------- the field ----------------
def build(nx, ny):
    xs = np.linspace(X0, X1, nx, dtype=f32)
    ys = np.linspace(Y0, Y1, ny, dtype=f32)
    X, Y = np.meshgrid(xs, ys)
    sd = GEO["seed"] * 1000
    tt = time.time()

    # the river: a centre line x(y), a half width, signed distance to its banks
    P = np.array([(0.97, 1.6), (0.97, 1.32), (0.66, 1.07), (0.27, 0.8), (0.37, 0.56), (0.45, 0.3), (0.48, 0.0), (0.49, -0.3)])
    yy = np.linspace(-0.3, 1.6, 3000)
    cxx = np.interp(yy, P[::-1, 1], P[::-1, 0])
    k = np.exp(-0.5 * (np.arange(-240, 241) / 80.0) ** 2)
    k /= k.sum()
    cxx = np.convolve(np.pad(cxx, 240, mode="edge"), k, mode="valid")
    sl = np.gradient(cxx, yy)
    cxY = np.interp(Y, yy, cxx).astype(f32)
    slY = np.interp(Y, yy, sl).astype(f32)
    cosf = 1.0 / np.sqrt(1 + slY * slY)
    across = (X - cxY) * cosf
    wc = 0.034 + 0.01 * np.sin(Y * 6.0 + 1.0) + 0.016 * smoothstep(0.95, 1.2, Y) + 0.02 * fbm(X * 9, Y * 9, sd + 1, 3) + 0.006 * fbm(X * 40, Y * 40, sd + 3, 2) + 0.003 * fbm(X * 70, Y * 70, sd + 2, 2)
    ecR = np.abs(across) - wc
    boost = np.exp(-np.maximum(ecR, 0) / 0.07) * GEO["boost"]
    print("river", round(time.time() - tt, 1))

    # warps: big bends, then jags, shared down the levels
    jag = lambda f, a, s: (a * fbm(X * f, Y * f, s, 2), a * fbm(X * f, Y * f, s + 50, 2))
    wa = (0.05 * fbm(X * 2.5, Y * 2.5, sd + 10, 3) + 0.012 * fbm(X * 12, Y * 12, sd + 11, 2), 0.05 * fbm(X * 2.5, Y * 2.5, sd + 12, 3) + 0.012 * fbm(X * 12, Y * 12, sd + 13, 2))
    j1 = jag(70, 0.0025, sd + 14)
    wA = (wa[0] + j1[0], wa[1] + j1[1])
    j2 = jag(140, 0.0012, sd + 16)
    wB = (0.6 * wa[0] + 0.006 * fbm(X * 25, Y * 25, sd + 18, 2) + j2[0], 0.6 * wa[1] + 0.006 * fbm(X * 25, Y * 25, sd + 19, 2) + j2[1])
    j3 = jag(200, 0.0008, sd + 20)
    wC = (wB[0] + j3[0], wB[1] + j3[1])
    print("warps", round(time.time() - tt, 1))

    # regions: where the crust is shattered into pieces and where plates stay whole; how crumbly each plate is
    shat = smoothstep(-0.35, 0.45, fbm(X * 2.2, Y * 2.2, sd + 70, 3))
    # level A: the big plates (scale 5 per unit), almost every edge open; height and tilt per plate
    sA = 5.0
    vA = voro((X + wA[0]) * sA, (Y + wA[1]) * sA, sd + 100, 0.85, 0.1)
    widthA = (0.0012 + 0.008 * vA["er"] ** 3) * (1 + boost)
    RA = 0.014 + 0.022 * crand(vA["ax"], vA["ay"], sd + 107)
    ecA = vA["e"] / sA - widthA / 2 + 0.005 * fbm(X * 30, Y * 30, sd + 31, 3) + 0.002 * fbm(X * 90, Y * 90, sd + 34, 2)

    def plate(v, s, off, tilt, wb):
        def val(cx, cy, r):
            o = off[0] + off[1] * crand(cx, cy, s + 1) ** 1.5
            tx = tilt * (crand(cx, cy, s + 2) - 0.5) * 2
            ty = tilt * (crand(cx, cy, s + 3) - 0.5) * 2
            return o + tx * r[0] + ty * r[1]

        va, vb = val(v["ax"], v["ay"], v["ra"]), val(v["bx"], v["by"], v["rb"])
        return va + (vb - va) * 0.5 * (1 - smoothstep(0, wb, v["eall"]))

    topA = plate(vA, sd + 110, (0.004, 0.028), 0.012, 0.15)
    print("A", round(time.time() - tt, 1))

    # level B: the pieces they break into, about half the edges open
    sB = 13.0
    vB = voro((X + wB[0]) * sB, (Y + wB[1]) * sB, sd + 200, 0.85, 0.92 - 0.75 * shat)
    widthB = (0.0007 + 0.0035 * vB["er"] ** 2) * (1 + 0.6 * boost)
    RB = 0.005 + 0.01 * crand(vB["ax"], vB["ay"], sd + 207)
    ecB = vB["e"] / sB - widthB / 2 + 0.0025 * fbm(X * 60, Y * 60, sd + 32, 2)
    topB = plate(vB, sd + 210, (-0.006, 0.012), 0.003, 0.12)
    del vB
    print("B", round(time.time() - tt, 1))

    # level C: fine shallow seams
    sC = 34.0
    vC = voro((X + wC[0]) * sC, (Y + wC[1]) * sC, sd + 300, 0.85, 0.97 - 0.45 * shat)
    widthC = 0.0004 + 0.0008 * vC["er"]
    ecC = vC["e"] / sC - widthC / 2 + 0.0005 * fbm(X * 160, Y * 160, sd + 33, 2)
    del vC
    print("C", round(time.time() - tt, 1))

    # crumpled faceted skin: voronoi distance-to-edge pyramids, some cells pushed in
    crum = np.zeros(X.shape, f32)
    # how crumbly: per big plate, per piece, and in patches; smooth plates keep big flat broken faces instead
    detail = np.clip(0.5 + 0.35 * crand(vA["ax"], vA["ay"], sd + 130) ** 1.5 + 0.3 * fbm(X * 6, Y * 6, sd + 131, 3) + 0.15 * shat, 0.25, 1.2)
    v = voro((X + 0.6 * wa[0]) * 9.0, (Y + 0.6 * wa[1]) * 9.0, sd + 350, 0.9, 0.0, 1)
    r = crand(v["ax"], v["ay"], sd + 351)
    crum += 0.022 * np.where(r < 0.4, -0.6, 1.0) * (0.3 + 0.7 * crand(v["ax"], v["ay"], sd + 352)) * v["eall"] * (1.25 - 0.8 * np.minimum(detail, 1))
    del v
    for s, amp, sdd in ((26.0, 0.009, 400), (65.0, 0.0055, 500), (160.0, 0.002, 600)):
        wq = 0.4 / s
        v = voro((X + wq * fbm(X * s * 0.5, Y * s * 0.5, sd + sdd + 5, 2)) * s, (Y + wq * fbm(X * s * 0.5, Y * s * 0.5, sd + sdd + 6, 2)) * s, sd + sdd, 0.9, 0.0, 1)
        r = crand(v["ax"], v["ay"], sd + sdd + 7)
        sign = np.where(r < 0.3, -0.7, 1.0)
        crum += amp * sign * (0.4 + 0.6 * crand(v["ax"], v["ay"], sd + sdd + 8)) * v["eall"] * (0.2 + 1.1 * detail)
        del v
    crum *= GEO["crumple"]
    print("crumple", round(time.time() - tt, 1))

    base = 0.008 * fbm(X * 3, Y * 3, sd + 41, 3) + 0.004 * fbm(X * 11, Y * 11, sd + 42, 3)
    # every piece bulges like a clod, rising away from its nearest open crack
    ecm = np.maximum(np.minimum(np.minimum(ecA, ecB), ecR), 0)
    dome = GEO["dome"] * (1 - np.exp(-ecm / GEO["domeR"])) * (0.7 + 0.6 * crand(vA["ax"], vA["ay"], sd + 140))
    top = (base + topA + topB) * GEO["relief"] + dome + crum
    drop = np.maximum.reduce([shoulder(ecA, RA, 1.0), shoulder(ecB, RB, 1.0), shoulder(ecC, 0.001, 0.0045), shoulder(ecR, 0.012, 1.0)])
    h = np.maximum(top - drop, ZB).astype(f32)

    # heat of the lava under each point: the river hot, cooler at its banks, wide cracks orange, narrow ones red
    openw = np.maximum(np.where(ecA < 0, widthA, 0), np.where(ecB < 0, widthB, 0))
    hc = 0.2 + 0.36 * np.clip((openw - 0.002) / 0.012, 0, 1) ** 0.8 + 0.12 * np.minimum(boost, 1.5)
    acr = across / wc
    veins = 1 - np.abs(fbm(acr * 2.5 + 0.4 * fbm(X * 8, Y * 8, sd + 51, 2), Y * 7, sd + 52, 4))
    veins = np.clip(veins, 0, 1) ** 8
    wq = 0.5 * fbm(X * 30, Y * 30, sd + 58, 2)
    fine = np.clip(1 - np.abs(fbm(acr * 7 + wq, Y * 22 + wq, sd + 59, 3)), 0, 1) ** 6
    veins = np.maximum(veins, 0.7 * fine)
    hr = 0.62 + 0.36 * smoothstep(0, 0.75, -ecR / wc) - 0.3 * veins + 0.1 * fbm(acr * 5, Y * 2.5, sd + 57, 3)
    hr = np.where(ecR < 0, hr, 0.6 * np.exp(-ecR / 0.015))
    heat = np.maximum(hc, hr) * (0.92 + 0.08 * fbm(X * 20, Y * 20, sd + 53, 2))
    film = smoothstep(0.15, 0.55, fbm(acr * 1.6, Y * 1.6 + 0.3 * fbm(X * 6, Y * 6, sd + 54, 2), sd + 55, 4)) * (ecR < 0)
    film = film * (0.5 + 0.5 * smoothstep(0.2, 0.6, fbm(X * 30, Y * 6, sd + 56, 3) * 0.5 + 0.5))

    # the rock glows red just above the lava, and in the fine seams
    hot = np.clip(1 - (h - L) / 0.008, 0, 1) ** 2 * smoothstep(0.003, 0.008, drop)
    seam = (0.2 + 0.8 * shat) * np.clip(1 - (ecC + widthC / 2) / 0.0008, 0, 1) * (ecA > 0) * (ecB > 0) * (0.35 + 0.65 * np.minimum(boost, 1))
    tone = np.clip(0.55 * crand(vA["ax"], vA["ay"], sd + 120) ** 2 + 0.25 * topB / 0.012 + 0.3 * (0.5 + 0.5 * fbm(X * 9, Y * 9, sd + 121, 3)), 0, 1)
    print("field", round(time.time() - tt, 1), "h range", float(h.min()), float(h.max()))
    return dict(h=h, heat=heat.astype(f32), film=film.astype(f32), veins=veins.astype(f32), hot=hot.astype(f32), seam=seam.astype(f32), tone=tone.astype(f32), detail=detail.astype(f32))


res = GEO["res"]
nx, ny = int((X1 - X0) * res) + 1, int((Y1 - Y0) * res) + 1
os.makedirs(CACHE, exist_ok=True)
key = hashlib.md5((json.dumps(GEO, sort_keys=True) + open(__file__).read().split("# ---------------- the field")[1].split("res = GEO")[0]).encode()).hexdigest()[:10]
cpath = os.path.join(CACHE, f"crust-{key}.npz")
if os.path.exists(cpath):
    F = dict(np.load(cpath))
    print("cached field", cpath)
else:
    F = build(nx, ny)
    np.savez(cpath, **F)
print("field", nx, ny, round(time.time() - t0, 1), "s")

# ---------------- meshes ----------------
sc = bpy.context.scene
for o in list(bpy.data.objects):
    bpy.data.objects.remove(o)

xs = np.linspace(X0, X1, nx, dtype=f32)
ys = np.linspace(Y0, Y1, ny, dtype=f32)
Xg, Yg = np.meshgrid(xs, ys)
co = np.stack([Xg, Yg, F["h"]], -1).reshape(-1)
me = bpy.data.meshes.new("rock")
me.vertices.add(nx * ny)
me.vertices.foreach_set("co", co)
jj, ii = np.meshgrid(np.arange(ny - 1), np.arange(nx - 1), indexing="ij")
v0 = (jj * nx + ii).ravel()
quads = np.stack([v0, v0 + 1, v0 + 1 + nx, v0 + nx], -1).ravel().astype(np.int32)
nf = (nx - 1) * (ny - 1)
me.loops.add(nf * 4)
me.loops.foreach_set("vertex_index", quads)
me.polygons.add(nf)
me.polygons.foreach_set("loop_start", np.arange(0, nf * 4, 4, dtype=np.int32))
me.update()
me.polygons.foreach_set("use_smooth", np.ones(nf, bool))
for nm in ("hot", "seam", "tone", "detail"):
    a = me.attributes.new(nm, "FLOAT", "POINT")
    a.data.foreach_set("value", F[nm].ravel().astype(f32))
rock = bpy.data.objects.new("rock", me)
sc.collection.objects.link(rock)
del co, quads, v0, jj, ii
print("rock mesh", len(me.vertices), len(me.polygons), round(time.time() - t0, 1), "s")

# the lava sheet, coloured by a baked image (R heat, G film, B veins)
ipath = os.path.join(CACHE, f"heat-{key}.exr")
if not os.path.exists(ipath):
    img = bpy.data.images.new("heatbake", nx, ny, alpha=True, float_buffer=True)
    rgba = np.stack([F["heat"], F["film"], F["veins"], np.ones_like(F["heat"])], -1)
    img.pixels.foreach_set(rgba.ravel())
    img.filepath_raw = ipath
    img.file_format = "OPEN_EXR"
    img.save()
    bpy.data.images.remove(img)
heatimg = bpy.data.images.load(ipath)
heatimg.colorspace_settings.name = "Non-Color"
lm = bpy.data.meshes.new("lava")
lm.from_pydata([(X0, Y0, L), (X1, Y0, L), (X1, Y1, L), (X0, Y1, L)], [], [(0, 1, 2, 3)])
uv = lm.uv_layers.new()
for i, u in enumerate([(0, 0), (1, 0), (1, 1), (0, 1)]):
    uv.data[i].uv = u
lava = bpy.data.objects.new("lava", lm)
sc.collection.objects.link(lava)


# ---------------- materials ----------------
def node_mat(name):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    nt.nodes.clear()
    return m, nt.nodes, nt.links


def nn(N, t, **inputs):
    nd = N.new(t)
    for k, v in inputs.items():
        nd.inputs[k].default_value = v
    return nd


def op(N, L_, o, a, b=None, c=None):
    m = N.new("ShaderNodeMath")
    m.operation = o
    for i, v in enumerate([a, b, c]):
        if v is None:
            continue
        if isinstance(v, (int, float)):
            m.inputs[i].default_value = v
        else:
            L_.new(v, m.inputs[i])
    return m.outputs[0]


def attr(N, name):
    a = N.new("ShaderNodeAttribute")
    a.attribute_name = name
    return a.outputs["Fac"]


def ramp(N, Lk, fac, stops):
    r = N.new("ShaderNodeValToRGB")
    cr = r.color_ramp
    while len(cr.elements) < len(stops):
        cr.elements.new(0.5)
    for el, (p, c) in zip(cr.elements, stops):
        el.position = p
        el.color = (*c, 1)
    Lk.new(fac, r.inputs["Fac"])
    return r.outputs["Color"]


# lava: emission from the baked heat, a grey drifting film, a little sky sheen
m, N, Lk = node_mat("lava")
b = nn(N, "ShaderNodeBsdfPrincipled")
Lk.new(b.outputs[0], nn(N, "ShaderNodeOutputMaterial").inputs["Surface"])
tex = N.new("ShaderNodeTexImage")
tex.image = heatimg
tex.extension = "EXTEND"
sep = N.new("ShaderNodeSeparateColor")
Lk.new(tex.outputs["Color"], sep.inputs[0])
heat, film = sep.outputs[0], sep.outputs[1]
fn = nn(N, "ShaderNodeTexNoise", Scale=60.0, Detail=6.0, Roughness=0.6)
filmn = op(N, Lk, "MULTIPLY", film, LOOK["film"])
filmn = op(N, Lk, "MULTIPLY", filmn, op(N, Lk, "ADD", 0.6, op(N, Lk, "MULTIPLY", fn.outputs["Fac"], 0.8)))
filmn = op(N, Lk, "MINIMUM", filmn, 1.0)
col = ramp(N, Lk, heat, [(0.0, (0.05, 0.002, 0.0)), (0.22, (0.55, 0.012, 0.0)), (0.45, (1.0, 0.07, 0.0)), (0.68, (1.0, 0.3, 0.01)), (0.86, (1.0, 0.55, 0.03)), (1.0, (1.0, 0.75, 0.08))])
Lk.new(col, b.inputs["Emission Color"])
es = op(N, Lk, "MULTIPLY", op(N, Lk, "POWER", heat, 1.5), LOOK["glow"] * 1.6)
es = op(N, Lk, "MULTIPLY", es, op(N, Lk, "SUBTRACT", 1.0, op(N, Lk, "MULTIPLY", filmn, 0.75)))
Lk.new(es, b.inputs["Emission Strength"])
fc = N.new("ShaderNodeMix")
fc.data_type = "RGBA"
Lk.new(filmn, fc.inputs["Factor"])
fc.inputs[6].default_value = (0.02, 0.01, 0.008, 1)
fc.inputs[7].default_value = (0.22, 0.21, 0.21, 1)
Lk.new(fc.outputs[2], b.inputs["Base Color"])
Lk.new(op(N, Lk, "MULTIPLY_ADD", filmn, 0.35, 0.15), b.inputs["Roughness"])
b.inputs["Specular IOR Level"].default_value = 0.35
lb = nn(N, "ShaderNodeBump", Strength=0.25, Distance=0.002)
Lk.new(fn.outputs["Fac"], lb.inputs["Height"])
Lk.new(lb.outputs[0], b.inputs["Normal"])
lava.data.materials.append(m)

# rock: matte blue-grey basalt, darker in its creases, red-hot just above the lava and in the seams
m, N, Lk = node_mat("rock")
b = nn(N, "ShaderNodeBsdfPrincipled")
Lk.new(b.outputs[0], nn(N, "ShaderNodeOutputMaterial").inputs["Surface"])
a0 = LOOK["rockAlb"]
tone = attr(N, "tone")
tc = N.new("ShaderNodeTexCoord")


def warped(scale, amt, seed):
    # object position pushed around by a noise, so the small cells are irregular
    wn = nn(N, "ShaderNodeTexNoise", Scale=scale, Detail=2.0)
    wn.noise_dimensions = "4D"
    wn.inputs["W"].default_value = seed
    Lk.new(tc.outputs["Object"], wn.inputs["Vector"])
    mx = N.new("ShaderNodeVectorMath")
    mx.operation = "MULTIPLY_ADD"
    Lk.new(wn.outputs["Color"], mx.inputs[0])
    mx.inputs[1].default_value = (amt, amt, amt)
    Lk.new(tc.outputs["Object"], mx.inputs[2])
    return mx.outputs[0]


def vor(vec, scale, feature):
    v = N.new("ShaderNodeTexVoronoi")
    v.feature = feature
    v.inputs["Scale"].default_value = scale
    v.inputs["Randomness"].default_value = 0.9
    Lk.new(vec, v.inputs["Vector"])
    return v


# fine facets: voronoi distance-to-edge pyramids at three small scales (the mesh carries the bigger ones), some cells
# pushed in; the facet a point is on also shifts its tone and roughness a little
hgt, facet = None, None
dmul = op(N, Lk, "MULTIPLY_ADD", attr(N, "detail"), 1.1, 0.15)
for sc_, k, amt, sdw in ((180.0, 0.24, 0.004, 1.0), (430.0, 0.2, 0.0018, 2.0), (1000.0, 0.14, 0.0008, 3.0)):
    vec = warped(sc_ * 0.35, amt, sdw)
    ve = vor(vec, sc_, "DISTANCE_TO_EDGE")
    vc = vor(vec, sc_, "F1")
    sign = op(N, Lk, "MULTIPLY_ADD", op(N, Lk, "GREATER_THAN", vc.outputs["Color"], 0.33), 1.7, -0.7)
    term = op(N, Lk, "MULTIPLY", op(N, Lk, "MULTIPLY", ve.outputs["Distance"], sign), k / sc_ * LOOK["micro"])
    term = op(N, Lk, "MULTIPLY", term, dmul)
    hgt = term if hgt is None else op(N, Lk, "ADD", hgt, term)
    if facet is None:
        facet = vc.outputs["Color"]
# hairline cracks (dark, no glow), only where a noise lets them through
vk = vor(warped(40.0, 0.006, 4.0), 75.0, "DISTANCE_TO_EDGE")
km = nn(N, "ShaderNodeTexNoise", Scale=18.0, Detail=3.0)
Lk.new(tc.outputs["Object"], km.inputs["Vector"])
line = op(N, Lk, "SUBTRACT", 1.0, op(N, Lk, "MINIMUM", op(N, Lk, "MULTIPLY", vk.outputs["Distance"], 28.0), 1.0))
line = op(N, Lk, "MULTIPLY", line, op(N, Lk, "GREATER_THAN", km.outputs["Fac"], 0.52))
line = op(N, Lk, "MULTIPLY", line, op(N, Lk, "MULTIPLY", attr(N, "detail"), 0.8))
hgt = op(N, Lk, "SUBTRACT", hgt, op(N, Lk, "MULTIPLY", line, 0.0007 * LOOK["micro"]))
gr = nn(N, "ShaderNodeTexNoise", Scale=2600.0, Detail=2.0, Roughness=0.6)
Lk.new(tc.outputs["Object"], gr.inputs["Vector"])
hgt = op(N, Lk, "MULTIPLY_ADD", gr.outputs["Fac"], 0.00008 * LOOK["micro"], hgt)
fl = nn(N, "ShaderNodeTexNoise", Scale=320.0, Detail=4.0, Roughness=0.65)
Lk.new(tc.outputs["Object"], fl.inputs["Vector"])

c = ramp(N, Lk, tone, [(0.0, (a0 * 0.5, a0 * 0.53, a0 * 0.6)), (1.0, (a0 * 1.75, a0 * 1.78, a0 * 1.85))])
ao = N.new("ShaderNodeAmbientOcclusion")
ao.only_local = True
ao.samples = 8
ao.inputs["Distance"].default_value = 0.01
shade = op(N, Lk, "MULTIPLY_ADD", ao.outputs["AO"], 0.85, 0.15)
shade = op(N, Lk, "MULTIPLY", shade, op(N, Lk, "SUBTRACT", 1.0, op(N, Lk, "MULTIPLY", line, 0.45)))
shade = op(N, Lk, "MULTIPLY", shade, op(N, Lk, "MULTIPLY_ADD", facet, 0.3, 0.85))
shade = op(N, Lk, "MULTIPLY", shade, op(N, Lk, "MULTIPLY_ADD", fl.outputs["Fac"], 0.7, 0.65))
dk = N.new("ShaderNodeMix")
dk.data_type = "RGBA"
dk.blend_type = "MULTIPLY"
dk.inputs["Factor"].default_value = 1.0
Lk.new(c, dk.inputs[6])
Lk.new(shade, dk.inputs[7])
Lk.new(dk.outputs[2], b.inputs["Base Color"])
rgh = op(N, Lk, "MULTIPLY_ADD", facet, 0.22, op(N, Lk, "MULTIPLY_ADD", attr(N, "detail"), 0.14, LOOK["rockRough"] - 0.2))
Lk.new(op(N, Lk, "MULTIPLY_ADD", fl.outputs["Fac"], 0.12, op(N, Lk, "SUBTRACT", rgh, 0.06)), b.inputs["Roughness"])
b.inputs["Specular IOR Level"].default_value = 0.5
rb_ = nn(N, "ShaderNodeBump", Strength=1.0, Distance=1.0)
Lk.new(hgt, rb_.inputs["Height"])
Lk.new(rb_.outputs[0], b.inputs["Normal"])
hot = op(N, Lk, "MULTIPLY", op(N, Lk, "POWER", attr(N, "hot"), 2.0), LOOK["hot"])
seam = op(N, Lk, "MULTIPLY", attr(N, "seam"), LOOK["seam"])
Lk.new(op(N, Lk, "ADD", hot, seam), b.inputs["Emission Strength"])
b.inputs["Emission Color"].default_value = (1.0, 0.09, 0.01, 1)
rock.data.materials.append(m)

if os.environ.get("CLAY"):
    cm = bpy.data.materials.new("clay")
    cm.use_nodes = True
    next(n for n in cm.node_tree.nodes if n.type == "BSDF_PRINCIPLED").inputs["Base Color"].default_value = (0.3, 0.3, 0.3, 1)
    rock.data.materials.clear()
    rock.data.materials.append(cm)

# ---------------- light, camera, render ----------------
wd = bpy.data.worlds.new("w")
sc.world = wd
wd.use_nodes = True
bg = next(n for n in wd.node_tree.nodes if n.type == "BACKGROUND")
bg.inputs["Color"].default_value = (0.42, 0.52, 0.72, 1)
bg.inputs["Strength"].default_value = LOOK["sky"]
import mathutils

sd_ = bpy.data.lights.new("sun", "SUN")
sd_.energy = LOOK["sun"]
sd_.angle = math.radians(LOOK["sunAngle"])
sd_.color = (1.0, 0.97, 0.93)
so = bpy.data.objects.new("sun", sd_)
sc.collection.objects.link(so)
so.rotation_euler = mathutils.Vector((0.6, -0.75, -0.5)).to_track_quat("-Z", "Y").to_euler()

cd = bpy.data.cameras.new("cam")
cd.lens = CAM["lens"]
cd.sensor_fit = "HORIZONTAL"
cd.sensor_width = 36
cam = bpy.data.objects.new("cam", cd)
sc.collection.objects.link(cam)
cam.location = CAM["eye"]
cam.rotation_euler = mathutils.Vector(np.array(CAM["at"]) - np.array(CAM["eye"])).to_track_quat("-Z", "Y").to_euler()
sc.camera = cam

sc.render.engine = "CYCLES"
prefs = bpy.context.preferences.addons["cycles"].preferences
prefs.compute_device_type = "METAL"
prefs.get_devices()
for d in prefs.devices:
    d.use = d.type == "METAL"
sc.cycles.device = "GPU"
sc.cycles.samples = SAMPLES
sc.cycles.use_denoising = True
sc.cycles.max_bounces = int(LOOK["bounces"])
sc.render.resolution_x, sc.render.resolution_y = W, H
for vt in (LOOK["view"], "AgX"):
    try:
        sc.view_settings.view_transform = vt
        break
    except TypeError:
        pass
for lk in (LOOK["vlook"], "None"):
    try:
        sc.view_settings.look = lk
        break
    except TypeError:
        pass
sc.view_settings.exposure = LOOK["exposure"]
sc.render.filepath = OUT
# a soft glow around the lava
if LOOK["glare"] > 0:
    try:
        ng = bpy.data.node_groups.new("comp", "CompositorNodeTree")
        sc.compositing_node_group = ng
        rl = ng.nodes.new("CompositorNodeRLayers")
        gl = ng.nodes.new("CompositorNodeGlare")
        go = ng.nodes.new("NodeGroupOutput")
        ng.interface.new_socket("Image", in_out="OUTPUT", socket_type="NodeSocketColor")
        for k, v in (("Type", "Bloom"), ("Quality", "High"), ("Threshold", 0.8), ("Strength", LOOK["glare"]), ("Size", 0.7)):
            if k in gl.inputs:
                gl.inputs[k].default_value = v
        ng.links.new(rl.outputs["Image"], gl.inputs["Image"])
        ng.links.new(gl.outputs["Image"], go.inputs[0])
        print("glare inputs", [i.name for i in gl.inputs])
    except Exception as ex:
        print("glare failed", ex)
print("scene built", round(time.time() - t0, 1), "s; rendering", W, H, SAMPLES)
bpy.ops.render.render(write_still=True)
if os.environ.get("SAVE"):
    bpy.ops.wm.save_as_mainfile(filepath=os.environ["SAVE"])
print("done", round(time.time() - t0, 1), "s", OUT)
