# blender -b --factory-startup -P blender/fall.py -- out.png [width height samples]
# A look reference for folds.html: a small lava fall in a crack between slabs of dark slate (after the user's reference photo).
# Lava and rock are implicit surfaces written here in numpy (lobes as a soft max of round bumps, so their creases are pinched;
# drapes over the lip as tapering capsules on a thin sheet; folds piled in arcs where the fall lands), meshed through a VDB
# volume, and rendered in Cycles. The lava glows from its creases (local AO), from the thin sheet of the fall and the foot.
# env LOOK='{"key":40}' changes values below; CAM='{"eye":[x,y,z],"at":[x,y,z],"lens":45}'; VOXEL=0.005
# CLAY=1 grey materials; HEATVIEW=lheat shows the lava's glow attribute alone; HSTAT=1 prints glow terms; PROBE=1|pool; SAVE=x.blend
# NB vertex attributes must not be named "heat" (Cycles reserves it for smoke and the Attribute node reads 0)
import bpy, sys, os, json, math, time
import numpy as np
import openvdb as vdb

argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
OUT = argv[0] if argv else "/tmp/fall.png"
W, H, SAMPLES = (int(argv[1]), int(argv[2]), int(argv[3])) if len(argv) > 3 else (640, 1000, 64)
LOOK = dict(key=35.0, top=2.0, front=14.0, glow=0.6, base=0.1, crease=0.0, heat=1.0, cav=0.7, aoDist=0.03, cavLo=0.4, cavHi=0.85, curtain=0.06, curtainHeat=0.6, coatRough=0.13, streak=0.45, rope=0.005, ropeL=0.05, keySize=0.18, view="Standard", vlook="Medium High Contrast", rockAlb=0.05, rockRough=0.6, rockCoat=0.06, facet=1.0, coat=1.0, lavaRough=0.25, exposure=0.0, hot=1.0, splash=0.8, veins=0.55, fold=0.9, keyY=1.3, keyZ=2.2)
LOOK.update(json.loads(os.environ.get("LOOK", "{}")))
CAM = dict(eye=[0.02, -0.66, 0.55], at=[0.0, 0.14, -0.25], lens=40)
CAM.update(json.loads(os.environ.get("CAM", "{}")))
VOX = float(os.environ.get("VOXEL", "0.005"))
rng = np.random.default_rng(7)
t0 = time.time()

# ---------------- the shape of the crack ----------------
YF = 0.1  # the lip of the fall
ZU, ZL = -0.09, -0.5  # bed of the upper channel, of the slot below
DROP = 0.34  # from the upper lava down to the pool
ZP = -0.075 - DROP


def cx(y):
    return 0.05 * np.sin(1.8 * y + 0.6) + 0.025 * np.sin(4.3 * y + 1.2)


def vnoise(x, y, seed=0.0):
    # smooth value noise in 2D (numpy)
    xi, yi = np.floor(x), np.floor(y)
    fx, fy = x - xi, y - yi
    ux, uy = fx * fx * (3 - 2 * fx), fy * fy * (3 - 2 * fy)

    def h(a, b):
        return np.modf(np.sin(a * 127.1 + b * 311.7 + seed * 74.7) * 43758.5453)[0] % 1.0

    return (h(xi, yi) * (1 - ux) + h(xi + 1, yi) * ux) * (1 - uy) + (h(xi, yi + 1) * (1 - ux) + h(xi + 1, yi + 1) * ux) * uy


def fbm(x, y, seed=0.0, oct=4):
    s, a, f = 0.0, 0.5, 1.0
    for i in range(oct):
        s = s + a * vnoise(x * f, y * f, seed + i * 3.1)
        a, f = a * 0.5, f * 2.03
    return s


def lipY(x):
    return YF + 0.018 * np.sin(x * 17 + 1.0) + 0.01 * np.sin(x * 41 + 0.3)


def halfw(x, y):
    upper = 0.2 + 0.03 * np.sin(2.7 * y + 0.4)
    lower = 0.16 + 0.025 * np.sin(3.5 * y)
    t = np.clip((y - (YF - 0.02)) / 0.04, 0, 1)
    w = lower + (upper - lower) * t
    return w + 0.035 * (fbm(x * 7, y * 7, 1.0, 3) - 0.5)  # broken edges


def vmax(*a):
    out = a[0]
    for b in a[1:]:
        out = np.maximum(out, b)
    return out


def smin(a, b, k):
    h = np.clip(0.5 + 0.5 * (b - a) / k, 0, 1)
    return b + (a - b) * h - k * h * (1 - h)


def smax(a, b, k):
    return -smin(-a, -b, k)


# ---------------- rock: big slabs of slate, broken into blocks at different heights, the crack carved through ----------------
pc = rng.uniform([-0.85, -1.0], [0.85, 1.75], size=(36, 2))
ph = -0.004 - 0.075 * rng.random(36) ** 1.5
ptilt = rng.normal(0, 0.06, size=(36, 2))


def h2(a, b, seed):
    return np.modf(np.abs(np.sin(a * 127.1 + b * 311.7 + seed * 74.7) * 43758.5453))[0]


def vor_edge(x, y, sc, seed, jit=0.85):
    # voronoi on a jittered grid: distance to the nearest cell edge (piecewise linear = pyramids with planar faces), a per-cell random
    px, py = x * sc, y * sc
    ix, iy = np.floor(px), np.floor(py)
    best = np.full(np.shape(px), 9.0)
    bfx, bfy, bcx, bcy = (np.zeros(np.shape(px)) for _ in range(4))
    for dx in (-1, 0, 1):
        for dy in (-1, 0, 1):
            cx_, cy_ = ix + dx, iy + dy
            fx = cx_ + 0.5 + jit * (h2(cx_, cy_, seed) - 0.5)
            fy = cy_ + 0.5 + jit * (h2(cx_, cy_, seed + 1) - 0.5)
            d = (fx - px) ** 2 + (fy - py) ** 2
            m = d < best
            best = np.where(m, d, best)
            bfx, bfy = np.where(m, fx, bfx), np.where(m, fy, bfy)
            bcx, bcy = np.where(m, cx_, bcx), np.where(m, cy_, bcy)
    e = np.full(np.shape(px), 9.0)
    for dx in (-1, 0, 1):
        for dy in (-1, 0, 1):
            if dx == 0 and dy == 0:
                continue
            cx_, cy_ = bcx + dx, bcy + dy
            fx = cx_ + 0.5 + jit * (h2(cx_, cy_, seed) - 0.5)
            fy = cy_ + 0.5 + jit * (h2(cx_, cy_, seed + 1) - 0.5)
            nx_, ny_ = fx - bfx, fy - bfy
            ln = np.sqrt(nx_ * nx_ + ny_ * ny_) + 1e-9
            dd = (((bfx + fx) * 0.5 - px) * nx_ + ((bfy + fy) * 0.5 - py) * ny_) / ln
            e = np.minimum(e, dd)
    return e / sc, h2(bcx, bcy, seed + 2)


def facets(x, y, amp=1.0):
    # crumpled faceted relief: pyramids of voronoi cells at three scales, each cell pushed up or down at random
    out = 0.0
    for sc, a, seed in ((12.0, 0.01, 51.0), (30.0, 0.004, 52.0)):
        e, r = vor_edge(x, y, sc, seed)
        out = out + a * amp * np.minimum(e * sc, 0.5) * (2.0 * r - 0.6)
    return out


def plates(x, y):
    # nearest and second nearest slab centre (a warped voronoi), the slab's height and tilt; chipped rounded edges, a crack between
    wx = x + 0.07 * (fbm(x * 3, y * 3, 5.0, 3) - 0.5) + 0.012 * (fbm(x * 22, y * 22, 6.0, 2) - 0.5)
    wy = y + 0.07 * (fbm(x * 3, y * 3, 9.0, 3) - 0.5) + 0.012 * (fbm(x * 22, y * 22, 7.0, 2) - 0.5)
    d1 = np.full(np.shape(x), 9.0)
    d2 = np.full(np.shape(x), 9.0)
    top = np.zeros(np.shape(x))
    for i in range(len(pc)):
        d = np.hypot((wx - pc[i, 0]) * 1.0, (wy - pc[i, 1]) * 0.8)
        nearer = d < d1
        d2 = np.where(nearer, d1, np.minimum(d2, d))
        top = np.where(nearer, ph[i] + ptilt[i, 0] * (x - pc[i, 0]) + ptilt[i, 1] * (y - pc[i, 1]), top)
        d1 = np.where(nearer, d, d1)
    border = (d2 - d1) * 0.5 + 0.006 * (fbm(x * 45, y * 45, 8.0, 3) - 0.5)
    R = 0.014  # a rounded, chipped shoulder, then down into the crack
    b = np.clip(border, 0, R)
    shoulder = R - np.sqrt(np.maximum(R * R - (R - b) ** 2, 0))
    crack = 0.05 * np.clip(1 - border / 0.003, 0, 1)
    lump = 0.008 * (fbm(x * 5, y * 5, 12.0, 3) - 0.5)
    return top + lump + facets(x, y) - shoulder - crack, border


def rock_sdf(x, y, z):
    top, _ = plates(x, y)
    slab = z - top
    # the walls of the crack chipped into ledges (noise across y and z)
    w = halfw(x, y) + 0.016 * (fbm(y * 16, z * 16, 41.0, 3) - 0.5)
    bed = np.where(y > lipY(x), ZU, ZL)
    chan = np.maximum(np.abs(x - cx(y)) - w, bed - z)
    r = smax(slab, -chan, 0.012)
    return np.maximum(r, -0.64 - z)


# ---------------- lava ----------------
def lobe_field(x, y, pts, k=0.0025):
    # soft max of round bumps: rounded lobes meeting in pinched creases; also how close the two highest are (= crease)
    b1 = np.full(np.shape(x), -0.02)
    b2 = np.full(np.shape(x), -0.02)
    acc = np.zeros(np.shape(x))
    for (px, py, r, e, hh) in pts:
        dy = (y - py) / (r * e)
        dy = np.where(dy < 0, dy * 2.2, dy)  # steep downstream front, long gentle back: tongues pushed over each other
        d2 = ((x - px) / r) ** 2 + dy * dy
        b = hh * (1 - d2)
        b = np.maximum(b, -0.02)
        acc = acc + np.exp((b - 0.03) / k)
        hi = b > b1
        b2 = np.where(hi, b1, np.maximum(b2, b))
        b1 = np.where(hi, b, b1)
    return k * np.log(acc + 1e-30) + 0.03, b1 - b2


def make_lobes(n, y0, y1, rr, e, hh, seed):
    g = np.random.default_rng(seed)
    out = []
    for _ in range(n):
        y = g.uniform(y0, y1)
        a = g.uniform(-1.0, 1.0)
        x = float(cx(y) + a * 0.2)
        out.append((x, y, g.uniform(*rr), g.uniform(*e), g.uniform(*hh)))
    return out


UP = make_lobes(30, YF + 0.02, 1.7, (0.05, 0.11), (2.0, 4.5), (0.015, 0.04), 3) + make_lobes(40, YF + 0.02, 1.7, (0.02, 0.04), (2.0, 4.0), (0.003, 0.008), 5)
LO = make_lobes(40, -1.0, YF - 0.05, (0.035, 0.08), (0.8, 2.2), (0.015, 0.035), 4) + make_lobes(60, -0.45, YF - 0.05, (0.02, 0.045), (0.9, 2.0), (0.008, 0.02), 6)
# drapes over the lip: x, radius at top, radius at the tip, how far down, how far they lean out
g = np.random.default_rng(11)
XL = float(cx(YF))
WL = 0.19
DR = []  # dicts: x, half width, half thickness, tip z, lean out, where it starts (z), fold phase
xa = -WL * 0.95
while True:
    w = g.uniform(0.018, 0.05)  # nearly 3x range of widths: narrow tongues and wide sheets
    px = xa + w
    if px + w * 0.6 > WL * 0.95:
        break
    DR.append(dict(x=XL + px, w=w, th=g.uniform(0.015, 0.024), zend=g.uniform(ZP - 0.01, ZP + 0.2), lean=g.uniform(0.04, 0.08), z0=-0.068, ph=g.uniform(0, 1)))
    if w > 0.034:  # a wide sheet tears into fingers lower down
        DR[-1]["zend"] = g.uniform(-0.24, -0.18)
        nf = 2 if w < 0.043 else 3
        for k in range(nf):
            fx = px + w * (-0.7 + 1.4 * (k + 0.5) / nf) + g.uniform(-0.003, 0.003)
            DR.append(dict(x=XL + fx, w=w / nf * g.uniform(0.9, 1.25), th=g.uniform(0.012, 0.02), zend=g.uniform(ZP - 0.01, ZP + 0.12), lean=g.uniform(0.05, 0.08), z0=-0.16, ph=g.uniform(0, 1)))
    xa = px + w + g.uniform(-0.006, 0.012)  # overlapping (merged) or with a glowing gap
FOOT = np.array([XL, YF - 0.06])
print("drapes", len(DR))


def capsule(x, y, z, a, b, ra, rb, sx=0.72):
    # a tapering capsule, flattened: wider across (x) than it is thick
    px, py, pz = x - a[0], y - a[1], z - a[2]
    ba = np.array(b) - np.array(a)
    t = np.clip((px * ba[0] + py * ba[1] + pz * ba[2]) / ba.dot(ba), 0, 1)
    d = np.sqrt(((px - ba[0] * t) * sx) ** 2 + (py - ba[1] * t) ** 2 + (pz - ba[2] * t) ** 2)
    return d - (ra + (rb - ra) * t)


def drape_one(x, y, z, P):
    # one hanging sheet, sliced horizontally: an ellipse (wide across x, thin in y) whose centre leans out over the lip and
    # then hangs; it tapers and ends in a round tip. Folds: rolls across it that sag at the middle (arcs), the wavelength
    # stretching as it falls, |sin| so crests are round and the creases between them pinched; and creases down its length.
    yp = float(lipY(P["x"]))
    D = -0.068 - z  # depth below the lip
    yc = yp + 0.025 - (0.025 + P["lean"]) * (1 - np.exp(-np.maximum(D, 0) / 0.03))
    xc = P["x"] + 0.025 * D + 0.004 * np.sin(D * 31 + P["ph"] * 6.3)
    L = max(-0.068 - P["zend"], 0.02)
    t = np.clip(D / L, 0, 1)
    w = P["w"] * (1 - 0.5 * t ** 1.5)
    th = P["th"] * (1.15 - 0.4 * t)
    q = (x - xc) / w
    lam_ph = np.log1p(1.6 * np.maximum(D, 0)) / 1.6 / 0.024  # rolls, wavelength 0.024 growing downward
    sag = 0.25 * P["w"] * (1 - np.clip(q * q, 0, 1))
    wob = 1.2 * vnoise(q * 1.5 + P["ph"] * 9, D * 18, 71.0) + 0.6 * vnoise(q * 4 + P["ph"] * 5, D * 40, 72.0)  # irregular rolls
    roll = np.abs(np.sin(np.pi * (lam_ph - sag / 0.024 + P["ph"] + wob)))
    rfade = np.clip((vnoise(q * 2 + P["ph"] * 7, D * 12, 73.0) - 0.25) / 0.4, 0, 1)  # rolls come and go
    roll = 1 - (1 - roll) * rfade
    lengthwise = np.abs(np.sin(np.pi * (q * P["w"] / 0.02 + P["ph"] * 3.0)))
    th = th * (0.74 + 0.36 * roll) * (0.86 + 0.18 * lengthwise)
    w = w * (0.96 + 0.06 * roll)
    tl = 0.025  # round tip
    f = np.sqrt(np.clip(1 - ((P["zend"] + tl - z) / tl) ** 2, 0, 1))
    f = np.where(z > P["zend"] + tl, 1.0, f)
    ftop = np.sqrt(np.clip(1 - ((z - P["z0"]) / 0.014) ** 2, 0, 1))  # a round top just under the upper surface
    f = np.where(z > P["z0"], ftop, f)
    e = np.sqrt(((x - xc) / (w * f + 1e-4)) ** 2 + ((y - yc) / (th * f + 1e-4)) ** 2)
    d = (e - 1) * np.minimum(th, w) * np.maximum(f, 0.05)
    d = np.where(f > 0, d, 0.05)
    trough = (1 - np.clip(roll / 0.3, 0, 1)) * np.clip(1 - np.abs(q), 0, 1) * (D > 0.02)
    return d, np.maximum(trough, 0.6 * (1 - np.clip(lengthwise / 0.25, 0, 1)) * (D > 0.04))


DBOX = (XL - WL - 0.06, XL + WL + 0.06, YF - 0.2, YF + 0.06, ZP - 0.04, -0.03)


def drapes(x, y, z, want=False):
    shape = np.broadcast_shapes(np.shape(x), np.shape(y), np.shape(z))
    d = np.full(shape, 0.05)
    cr = np.zeros(shape)
    X, Y, Z = (np.broadcast_to(a, shape) for a in (x, y, z))
    m = (X > DBOX[0]) & (X < DBOX[1]) & (Y > DBOX[2]) & (Y < DBOX[3]) & (Z > DBOX[4]) & (Z < DBOX[5])
    if m.any():
        xs_, ys_, zs_ = X[m], Y[m], Z[m]
        dd = np.full(xs_.shape, 0.05)
        cc = np.zeros(xs_.shape)
        for P in DR:
            di, ci = drape_one(xs_, ys_, zs_, P)
            cc = np.where(di < dd, ci, cc)
            dd = smin(dd, di, 0.006)
        d[m] = dd
        cr[m] = cc
    return (d, cr) if want else d


def folds(x, y):
    # arcs piled where the fall lands, wavelength growing outward; |sin| = round crests, pinched troughs
    rx, ry = (x - FOOT[0]) * 0.85, FOOT[1] - y
    r = np.sqrt(rx * rx + np.maximum(ry, 0) ** 2 + 1e-9)
    r = r + 0.025 * (fbm(x * 9, y * 9, 13.0, 3) - 0.5)
    lam0, grow = 0.022, 0.05
    ph = np.log1p(grow / lam0 * r) / grow * math.pi
    env = np.clip((r - 0.04) / 0.05, 0, 1) * np.exp(-r / 0.5) * (ry > -0.02)
    s = np.abs(np.sin(ph))
    br = np.clip((fbm(x * 14, y * 5, 21.0, 3) - 0.3) / 0.3, 0, 1)  # the ropes break and fade along their length
    return 0.014 * env * br * (s - 0.5), env * br * (1 - np.clip(s / 0.25, 0, 1))


def ropes(x, y, a):
    # pahoehoe ropes across the upper flow: arcs bowed downstream, round crests and pinched troughs, broken along their length
    yb = y + 0.05 * (1 - np.clip(a * a, 0, 1)) + 0.02 * (fbm(x * 6, y * 3, 31.0, 3) - 0.5)
    ph = yb / LOOK["ropeL"] * math.pi  # (phase broken by noise below)
    s = np.abs(np.sin(ph + 2.0 * fbm(x * 8, y * 3, 37.0, 2)))
    br = np.clip((fbm(x * 10, y * 4, 33.0, 3) - 0.35) / 0.25, 0, 1) * np.clip(1 - np.abs(a) * 0.9, 0, 1)
    return LOOK["rope"] * br * (s - 0.5)


def lava(x, y, z, want=False):
    a = (x - cx(y)) / halfw(x, y)
    aa = np.abs(a)
    crown = 0.018 * np.clip(1 - a * a, 0, 1) - 0.045 * np.clip((aa - 0.72) / 0.28, 0, 1) ** 2  # a meniscus below the rock lip
    lu, cu = lobe_field(x, y, UP)
    near_lip = np.clip((y - YF) / 0.35, 0, 1)
    # lower than the slabs, then rolling over the lip as one smooth curtain down to the pool (convex above, concave below)
    yl = lipY(x)
    rid = np.zeros(np.shape(x))
    for P in DR:
        if P["z0"] > -0.1:
            rid = np.maximum(rid, np.clip(1 - ((x - P["x"]) / (P["w"] * 1.1)) ** 2, 0, 1))
    u = np.clip((yl + 0.012 + 0.02 * (1 - rid) - y) / LOOK["curtain"], 0, 1)
    drop = DROP * u * u * (3 - 2 * u)
    calm = np.clip(1 - 2.5 * u, 0, 1)  # the lobes stretch out and smooth away as it speeds up over the lip
    band = np.exp(-((y - (yl + 0.04)) / 0.06) ** 2)
    zu = -0.075 + crown * (0.4 + 0.6 * calm) + (lu + ropes(x, y, a) * near_lip) * (0.15 + 0.85 * near_lip) * calm - drop + 0.012 * band * (np.sqrt(rid) - 0.5)
    w = halfw(x, y) + 0.006
    side = np.abs(x - cx(y)) - (w - 0.03 * np.sin(np.pi * np.clip(u * 1.2, 0, 1)))  # the curtain's sides draw in
    up = vmax(smax(z - zu, side, 0.02), np.where(y > yl, ZU, ZL) - 0.05 - z)
    dr, dcr = drapes(x, y, z, True)
    top = smin(up, dr, 0.02)
    ll, cl = lobe_field(x, y, LO, 0.002)
    fo, cf = folds(x, y)
    zl = ZP + crown * 1.2 + ll * 1.0 + fo + 0.015 * np.exp(-((x - FOOT[0]) ** 2 + (y - FOOT[1]) ** 2) / 0.012)
    lo = vmax(z - zl, np.abs(x - cx(y)) - w, y - (yl + 0.006), ZL - 0.05 - z)
    d = smin(top, lo, 0.03)
    if not want:
        return d
    # what drives the glow: crease (between lobes, in fold troughs), the stretched curtain between the tongues, the foot
    crease = np.where(y > YF, np.clip(1 - cu / 0.008, 0, 1), np.maximum(np.clip(1 - cl / 0.008, 0, 1) * 0.7, cf))
    stretch = np.sin(np.pi * u) * (u > 0) * (u < 1)
    thin = stretch * np.clip((dr - 0.002) / 0.01, 0, 1)
    foot = np.exp(-((x - FOOT[0]) ** 2 + (y - FOOT[1] + 0.02) ** 2) / 0.005) * (z < ZP + 0.08)
    # where the drapes land: a bright broken band along the foot of the fall
    splash = np.exp(-((y - (yl - 0.11)) / 0.05) ** 2) * (z < ZP + 0.07) * np.clip((fbm(x * 18, y * 18, 61.0, 3) - 0.4) / 0.25, 0, 1)
    # veins of hot lava between the pool's lobes, broken along their length
    pool = (y < yl - 0.03) * (z < ZP + 0.08)
    veins = pool * np.clip(1 - cl / 0.008, 0, 1) * np.clip((fbm(x * 7, y * 7, 63.0, 3) - 0.42) / 0.2, 0, 1)
    fold = dcr * np.clip((-0.07 - z) / 0.03, 0, 1) * (dr < 0.004)
    heat = np.clip(LOOK["curtainHeat"] * thin + 0.3 * foot + LOOK["splash"] * splash + LOOK["veins"] * veins + LOOK["fold"] * fold, 0, 1.2)
    if os.environ.get("HSTAT") and np.ndim(x) == 1:
        sel = (y < 0.0) & (y > -0.12) & (z > -0.4)
        print("  y<0 verts", sel.sum(), "z pct", np.percentile(z[sel], [5, 50, 95]))
        for nm, v in (("thin", thin), ("foot", foot), ("splash", splash), ("veins", veins), ("fold", fold), ("pool", pool * 1.0), ("cl", cl)):
            v = np.broadcast_to(v, np.shape(x))[sel]
            print(f"  {nm}: mean {v.mean():.3f} p90 {np.percentile(v, 90):.3f} max {v.max():.3f}")
    return d, heat, crease


if os.environ.get("PROBE") == "pool":
    X, Y = np.meshgrid(np.linspace(-0.15, 0.15, 61), np.linspace(-0.3, 0.05, 36))
    ll, cl = lobe_field(X, Y, LO, 0.002)
    print("ll range", ll.min(), ll.max(), "cl<0.014 frac", (cl < 0.014).mean())
    for r in range(0, 36, 3):
        print("".join("#" if c < 0.005 else ("+" if c < 0.014 else ".") for c in cl[r, ::1]), f"{ll[r].min():.3f}..{ll[r].max():.3f}")
    sys.exit(0)
if os.environ.get("PROBE"):
    # a vertical line through the fall between two tongues, and a horizontal one along y at mid height
    xp = XL + 0.5 * (DR[1][0] + DR[2][0]) - XL
    for yy in np.linspace(float(lipY(xp)) + 0.03, float(lipY(xp)) - 0.12, 16):
        row = []
        for zz in (-0.1, -0.15, -0.2, -0.25):
            d, h, c = lava(np.array([xp]), np.array([yy]), np.array([zz]), True)
            row.append(f"{d[0]:+.3f}/{h[0]:.2f}")
        print(f"y {yy - float(lipY(xp)):+.3f}", " ".join(row))
    sys.exit(0)

# ---------------- grid -> VDB -> mesh ----------------
B0 = np.array([-0.62, -0.95, -0.6])
B1 = np.array([0.62, 1.75, 0.04])
n = np.ceil((B1 - B0) / VOX).astype(int) + 1
gx = B0[0] + np.arange(n[0]) * VOX
gy = B0[1] + np.arange(n[1]) * VOX
gz = B0[2] + np.arange(n[2]) * VOX
print("grid", n, n.prod() / 1e6, "M")


def bake(fn, name, band=0.03):
    out = np.empty(n, np.float32)
    X2, Y2 = np.meshgrid(gx, gy, indexing="ij")
    step = 48
    for j in range(0, n[1], step):
        xs_, ys_ = X2[:, j:j + step, None], Y2[:, j:j + step, None]
        out[:, j:j + step, :] = np.clip(-fn(xs_, ys_, gz[None, None, :]), -band, band)
    grid = vdb.FloatGrid(-band)
    grid.copyFromArray(out, tolerance=0.0)
    grid.name = "density"
    grid.transform = vdb.createLinearTransform([[VOX, 0, 0, 0], [0, VOX, 0, 0], [0, 0, VOX, 0], [B0[0], B0[1], B0[2], 1]])
    path = f"/tmp/fall_{name}.vdb"
    vdb.write(path, grids=[grid])
    print(name, "baked", round(time.time() - t0, 1), "s")
    return path


def to_mesh(path, name):
    bpy.ops.object.volume_import(filepath=path)
    vol = bpy.context.active_object
    vol.name = name + "_vol"
    me = bpy.data.meshes.new(name)
    ob = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(ob)
    ng = bpy.data.node_groups.new(name + "_gn", "GeometryNodeTree")
    ng.interface.new_socket("Geometry", in_out="OUTPUT", socket_type="NodeSocketGeometry")
    N = ng.nodes
    oi = N.new("GeometryNodeObjectInfo")
    oi.inputs["Object"].default_value = vol
    v2m = N.new("GeometryNodeVolumeToMesh")
    v2m.inputs["Threshold"].default_value = 0.0
    out = N.new("NodeGroupOutput")
    ng.links.new(oi.outputs["Geometry"], v2m.inputs["Volume"])
    ng.links.new(v2m.outputs["Mesh"], out.inputs["Geometry"])
    md = ob.modifiers.new("v2m", "NODES")
    md.node_group = ng
    sm = ob.modifiers.new("smooth", "SMOOTH")
    sm.factor, sm.iterations = 0.5, 2
    dg = bpy.context.evaluated_depsgraph_get()
    m2 = bpy.data.meshes.new_from_object(ob.evaluated_get(dg))
    ob.modifiers.clear()
    ob.data = m2
    bpy.data.objects.remove(vol)
    m2.shade_smooth()
    v = np.empty(len(m2.vertices) * 3)
    m2.vertices.foreach_get("co", v)
    print(name, len(m2.vertices), "verts", round(time.time() - t0, 1), "s")
    return ob, v.reshape(-1, 3)


bpy.ops.wm.read_factory_settings(use_empty=True)
sc = bpy.context.scene
rock, rv = to_mesh(bake(rock_sdf, "rock"), "rock")
lav, lv = to_mesh(bake(lava, "lava"), "lava")
_, heat, crease = lava(lv[:, 0], lv[:, 1], lv[:, 2], True)
hot = np.clip(1 - np.abs(lava(rv[:, 0], rv[:, 1], rv[:, 2])) / 0.03, 0, 1)


def put(ob, nm, vals):
    a = ob.data.attributes.new(nm, "FLOAT", "POINT")
    a.data.foreach_set("value", np.asarray(vals, np.float32).ravel())


put(lav, "lheat", heat)  # not "heat": Cycles reserves it for smoke, the node then reads 0
put(lav, "lcrease", crease)
put(rock, "hot", hot)
if os.environ.get("HSTAT"):
    hv = np.empty(len(lav.data.vertices), np.float32)
    lav.data.attributes["lheat"].data.foreach_get("value", hv)
    print("  attr heat", len(hv), heat.shape, hv.mean(), np.percentile(hv, [50, 90, 99]))


# ---------------- materials ----------------
def node_mat(name):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    nt.nodes.clear()
    return m, nt, nt.nodes, nt.links


def nn(N, t, loc=(0, 0), **inputs):
    nd = N.new(t)
    nd.location = loc
    for k, v in inputs.items():
        nd.inputs[k].default_value = v
    return nd


def math_node(N, L, op, a, b=None, loc=(0, 0)):
    m = N.new("ShaderNodeMath")
    m.operation = op
    m.location = loc
    for i, v in enumerate([a, b]):
        if v is None:
            continue
        if isinstance(v, (int, float)):
            m.inputs[i].default_value = v
        else:
            L.new(v, m.inputs[i])
    return m.outputs[0]


# lava: glossy crimson with a clear coat, glowing from its creases, thin sheets and the foot
m, nt, N, L = node_mat("lava")
bsdf = nn(N, "ShaderNodeBsdfPrincipled", (300, 0))
outn = nn(N, "ShaderNodeOutputMaterial", (700, 0))
L.new(bsdf.outputs[0], outn.inputs["Surface"])
tc = nn(N, "ShaderNodeTexCoord", (-1400, 0))
mp = nn(N, "ShaderNodeMapping", (-1200, 0))
mp.inputs["Scale"].default_value = (55, 14, 14)
L.new(tc.outputs["Object"], mp.inputs["Vector"])
streak = nn(N, "ShaderNodeTexNoise", (-1000, 0))
streak.inputs["Scale"].default_value = 1.0
streak.inputs["Detail"].default_value = 8
streak.inputs["Roughness"].default_value = 0.6
L.new(mp.outputs[0], streak.inputs["Vector"])
blot = nn(N, "ShaderNodeTexNoise", (-1000, -250))
blot.inputs["Scale"].default_value = 9
blot.inputs["Detail"].default_value = 4
L.new(tc.outputs["Object"], blot.inputs["Vector"])
bump = nn(N, "ShaderNodeBump", (0, -300))
bump.inputs["Strength"].default_value = LOOK["streak"]
bump.inputs["Distance"].default_value = 0.002
L.new(streak.outputs["Fac"], bump.inputs["Height"])
L.new(bump.outputs[0], bsdf.inputs["Normal"])
L.new(bump.outputs[0], bsdf.inputs["Coat Normal"])
base = nn(N, "ShaderNodeValToRGB", (-500, 300))
cr = base.color_ramp
cr.elements[0].color = (0.1, 0.003, 0.006, 1)
cr.elements[1].color = (0.38, 0.012, 0.02, 1)
L.new(blot.outputs["Fac"], base.inputs["Fac"])
L.new(base.outputs["Color"], bsdf.inputs["Base Color"])
bsdf.inputs["Roughness"].default_value = LOOK["lavaRough"]
bsdf.inputs["Coat Weight"].default_value = LOOK["coat"]
bsdf.inputs["Coat Roughness"].default_value = LOOK["coatRough"]
bsdf.inputs["Subsurface Weight"].default_value = 0.0
bsdf.inputs["Subsurface Radius"].default_value = (1.0, 0.12, 0.06)
bsdf.inputs["Subsurface Scale"].default_value = 0.01
ao = nn(N, "ShaderNodeAmbientOcclusion", (-1000, 400))
ao.only_local = True
ao.samples = 8
ao.inputs["Distance"].default_value = LOOK["aoDist"]
ah = nn(N, "ShaderNodeAttribute", (-1000, 650))
ah.attribute_name = "lheat"
ac = nn(N, "ShaderNodeAttribute", (-1000, 850))
ac.attribute_name = "lcrease"
cav = math_node(N, L, "SUBTRACT", 1.0, ao.outputs["AO"], (-800, 400))
mr = N.new("ShaderNodeMapRange")
mr.location = (-650, 400)
mr.interpolation_type = "SMOOTHSTEP"
mr.inputs["From Min"].default_value = LOOK["cavLo"]
mr.inputs["From Max"].default_value = LOOK["cavHi"]
L.new(cav, mr.inputs["Value"])
cav = mr.outputs["Result"]
gsum = math_node(N, L, "MULTIPLY", ac.outputs["Fac"], LOOK["crease"], (-650, 750))
gsum = math_node(N, L, "MULTIPLY_ADD", ah.outputs["Fac"], LOOK["heat"], (-500, 750))
L.new(math_node(N, L, "MULTIPLY", ac.outputs["Fac"], LOOK["crease"], (-650, 850)), gsum.node.inputs[2])
cavw = math_node(N, L, "MULTIPLY", cav, LOOK["cav"], (-500, 400))
gsum = math_node(N, L, "ADD", gsum, cavw, (-350, 650))
gl = math_node(N, L, "MINIMUM", gsum, 1.3, (-50, 650))
ramp = nn(N, "ShaderNodeValToRGB", (100, 650))
r = ramp.color_ramp
r.elements[0].position, r.elements[0].color = 0.0, (1.0, 0.012, 0.01, 1)
r.elements[1].position, r.elements[1].color = 0.6, (1.0, 0.1, 0.01, 1)
e = r.elements.new(1.0)
e.color = (1.0, 0.42, 0.06, 1)
L.new(gl, ramp.inputs["Fac"])
L.new(ramp.outputs["Color"], bsdf.inputs["Emission Color"])
strength = math_node(N, L, "POWER", gl, 2.0, (100, 450))
strength = math_node(N, L, "MULTIPLY", strength, 14.0 * LOOK["glow"], (250, 450))
strength = math_node(N, L, "ADD", strength, 0.2 * LOOK["base"], (400, 450))
L.new(strength, bsdf.inputs["Emission Strength"])
lav.data.materials.clear()
lav.data.materials.append(m)

# rock: dark blue-grey slate, matte; crumpled facets (voronoi pyramids pushed up or down per cell) at three scales in the bump,
# sparse fine cracks, red-hot seams where it touches the lava
m, nt, N, L = node_mat("rock")
bsdf = nn(N, "ShaderNodeBsdfPrincipled", (300, 0))
outn = nn(N, "ShaderNodeOutputMaterial", (700, 0))
L.new(bsdf.outputs[0], outn.inputs["Surface"])
tc = nn(N, "ShaderNodeTexCoord", (-1600, 0))
wn = nn(N, "ShaderNodeTexNoise", (-1400, 200))
wn.inputs["Scale"].default_value = 4
L.new(tc.outputs["Object"], wn.inputs["Vector"])
mix = nn(N, "ShaderNodeMix", (-1250, 300))
mix.data_type = "VECTOR"
mix.inputs["Factor"].default_value = 0.08
L.new(tc.outputs["Object"], mix.inputs[4])
L.new(wn.outputs["Color"], mix.inputs[5])
P = mix.outputs[1]
hsum = None
for i, (scl, wgt) in enumerate(((38.0, 1.0), (105.0, 0.8), (260.0, 0.6))):
    ve = nn(N, "ShaderNodeTexVoronoi", (-1000, -200 - 300 * i))
    ve.feature = "DISTANCE_TO_EDGE"
    ve.inputs["Scale"].default_value = scl
    vf = nn(N, "ShaderNodeTexVoronoi", (-1000, -350 - 300 * i))
    vf.inputs["Scale"].default_value = scl
    L.new(P, ve.inputs["Vector"])
    L.new(P, vf.inputs["Vector"])
    sep = nn(N, "ShaderNodeSeparateColor", (-850, -350 - 300 * i))
    L.new(vf.outputs["Color"], sep.inputs[0])
    sg = math_node(N, L, "MULTIPLY_ADD", sep.outputs[0], 2.0, (-700, -350 - 300 * i))
    sg.node.inputs[2].default_value = -0.6
    dmin = math_node(N, L, "MINIMUM", ve.outputs["Distance"], 0.5, (-700, -200 - 300 * i))
    hi = math_node(N, L, "MULTIPLY", dmin, sg, (-550, -250 - 300 * i))
    hi = math_node(N, L, "MULTIPLY", hi, 0.8 * wgt / scl, (-450, -250 - 300 * i))
    hsum = hi if hsum is None else math_node(N, L, "ADD", hsum, hi, (-350, -250 - 300 * i))
v1 = nn(N, "ShaderNodeTexVoronoi", (-1000, 400))
v1.feature = "DISTANCE_TO_EDGE"
v1.inputs["Scale"].default_value = 6
L.new(P, v1.inputs["Vector"])
big = nn(N, "ShaderNodeTexNoise", (-1000, 650))
big.inputs["Scale"].default_value = 3
big.inputs["Detail"].default_value = 3
L.new(tc.outputs["Object"], big.inputs["Vector"])
grain = nn(N, "ShaderNodeTexNoise", (-1000, 100))
grain.inputs["Scale"].default_value = 600
grain.inputs["Detail"].default_value = 4
# sparse fine cracks: voronoi edges, only where a big noise lets them through
c1 = math_node(N, L, "MULTIPLY", v1.outputs["Distance"], 120.0, (-800, 400))
c1 = math_node(N, L, "ADD", c1, math_node(N, L, "MULTIPLY", math_node(N, L, "SUBTRACT", big.outputs["Fac"], 0.45, (-900, 500)), 40.0, (-850, 500)), (-700, 400))
c1 = math_node(N, L, "MAXIMUM", c1, 0.0, (-650, 400))
c1 = math_node(N, L, "MINIMUM", c1, 1.0, (-600, 400))
hgt = math_node(N, L, "MULTIPLY_ADD", c1, 0.0015, (-250, -100))
L.new(hsum, hgt.node.inputs[2])
hgt = math_node(N, L, "MULTIPLY_ADD", grain.outputs["Fac"], 0.0002, (-150, -100))
L.new(math_node(N, L, "ADD", hsum, math_node(N, L, "MULTIPLY", c1, 0.0015, (-250, -200)), (-200, -150)), hgt.node.inputs[2])
bump = nn(N, "ShaderNodeBump", (0, -300))
bump.inputs["Strength"].default_value = min(1.0, 0.9 * LOOK["facet"])
bump.inputs["Distance"].default_value = 1.0
L.new(hgt, bump.inputs["Height"])
L.new(bump.outputs[0], bsdf.inputs["Normal"])
L.new(bump.outputs[0], bsdf.inputs["Coat Normal"])
col = nn(N, "ShaderNodeValToRGB", (-300, 400))
cr = col.color_ramp
a0 = LOOK["rockAlb"]
cr.elements[0].color = (a0 * 0.55, a0 * 0.6, a0 * 0.7, 1)
cr.elements[1].color = (a0 * 1.3, a0 * 1.35, a0 * 1.5, 1)
L.new(big.outputs["Fac"], col.inputs["Fac"])
dark = nn(N, "ShaderNodeMix", (0, 400))
dark.data_type = "RGBA"
dark.blend_type = "MULTIPLY"
dark.inputs["Factor"].default_value = 1.0
L.new(col.outputs["Color"], dark.inputs[6])
cc = nn(N, "ShaderNodeCombineColor", (-150, 550))
cdk = math_node(N, L, "MULTIPLY_ADD", c1, 0.7, (-300, 550))
cdk.node.inputs[2].default_value = 0.3
for k in range(3):
    L.new(cdk, cc.inputs[k])
L.new(cc.outputs[0], dark.inputs[7])
L.new(dark.outputs[2], bsdf.inputs["Base Color"])
rr = math_node(N, L, "MULTIPLY_ADD", big.outputs["Fac"], 0.25, (-200, -500))
rr.node.inputs[2].default_value = LOOK["rockRough"] - 0.12
L.new(rr, bsdf.inputs["Roughness"])
bsdf.inputs["Coat Weight"].default_value = LOOK["rockCoat"]
bsdf.inputs["Coat Roughness"].default_value = 0.3
ahot = nn(N, "ShaderNodeAttribute", (-400, 800))
ahot.attribute_name = "hot"
hp = math_node(N, L, "POWER", ahot.outputs["Fac"], 4.0, (-200, 800))
hp = math_node(N, L, "MULTIPLY", hp, 6.0 * LOOK["hot"], (-50, 800))
# thin red seams: the fine cracks glow close to the lava
seam = math_node(N, L, "SUBTRACT", 1.0, c1, (-300, 950))
seam = math_node(N, L, "MULTIPLY", seam, math_node(N, L, "POWER", ahot.outputs["Fac"], 1.5, (-300, 1050)), (-150, 950))
hp = math_node(N, L, "MULTIPLY_ADD", seam, 4.0 * LOOK["hot"], (50, 900))
L.new(math_node(N, L, "MULTIPLY", math_node(N, L, "POWER", ahot.outputs["Fac"], 4.0, (-200, 700)), 6.0 * LOOK["hot"], (-50, 700)), hp.node.inputs[2])
L.new(hp, bsdf.inputs["Emission Strength"])
bsdf.inputs["Emission Color"].default_value = (1.0, 0.07, 0.015, 1)
rock.data.materials.clear()
rock.data.materials.append(m)

if os.environ.get("HEATVIEW"):  # the lava shows only its heat attribute (white = 1)
    hm, _, HN, HL = node_mat("heatview")
    em = nn(HN, "ShaderNodeEmission", (0, 0))
    at = nn(HN, "ShaderNodeAttribute", (-300, 0))
    at.attribute_name = os.environ["HEATVIEW"]
    HL.new(at.outputs["Fac"], em.inputs["Strength"])
    HL.new(em.outputs[0], nn(HN, "ShaderNodeOutputMaterial", (300, 0)).inputs["Surface"])
    lav.data.materials.clear()
    lav.data.materials.append(hm)
if os.environ.get("CLAY"):
    for ob, c in ((lav, (0.5, 0.25, 0.2, 1)), (rock, (0.3, 0.3, 0.3, 1))):
        cm = bpy.data.materials.new("clay")
        cm.diffuse_color = c
        cm.use_nodes = True
        cm.node_tree.nodes.get("Principled BSDF").inputs["Base Color"].default_value = c
        ob.data.materials.clear()
        ob.data.materials.append(cm)

# ---------------- light, camera, render ----------------
wd = bpy.data.worlds.new("w")
sc.world = wd
wd.use_nodes = True
wd.node_tree.nodes["Background"].inputs["Color"].default_value = (0.0, 0.0, 0.0, 1)


def area(name, loc, at, size, power, color=(1, 1, 1)):
    ld = bpy.data.lights.new(name, "AREA")
    ld.shape = "RECTANGLE"
    ld.size, ld.size_y = size
    ld.energy = power
    ld.color = color
    o = bpy.data.objects.new(name, ld)
    sc.collection.objects.link(o)
    o.location = loc
    d = np.array(at) - np.array(loc)
    o.rotation_euler = __import__("mathutils").Vector(d).to_track_quat("-Z", "Y").to_euler()
    return o


# a big soft box behind and above: it puts the sheen on the slate and the highlights on the wet lava
area("key", (0.2, LOOK["keyY"], LOOK["keyZ"]), (0.0, 0.2, -0.1), (2.0 * LOOK["keySize"], 0.6 * LOOK["keySize"]), LOOK["key"], (0.92, 0.95, 1.0))
area("top", (-0.3, 0.0, 2.2), (0.0, 0.0, 0.0), (1.5, 1.5), LOOK["top"], (0.9, 0.93, 1.0))
area("front", (-0.5, -1.3, 1.0), (0.0, YF, -0.18), (0.5, 0.3), LOOK["front"], (1.0, 0.97, 0.95))

cd = bpy.data.cameras.new("cam")
cd.lens = CAM["lens"]
cam = bpy.data.objects.new("cam", cd)
sc.collection.objects.link(cam)
cam.location = CAM["eye"]
dvec = np.array(CAM["at"]) - np.array(CAM["eye"])
cam.rotation_euler = __import__("mathutils").Vector(dvec).to_track_quat("-Z", "Y").to_euler()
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
sc.cycles.max_bounces = 6
sc.render.resolution_x, sc.render.resolution_y = W, H
sc.render.film_transparent = False
for vt in (LOOK["view"], "AgX", "Filmic"):
    try:
        sc.view_settings.view_transform = vt
        break
    except TypeError:
        pass
for lk in (LOOK["vlook"], "AgX - Punchy", "Punchy", "None"):
    try:
        sc.view_settings.look = lk
        break
    except TypeError:
        pass
sc.view_settings.exposure = LOOK["exposure"]
print("view", sc.view_settings.view_transform, sc.view_settings.look)
sc.render.filepath = OUT
print("scene built", round(time.time() - t0, 1), "s; rendering", W, H, SAMPLES)
bpy.ops.render.render(write_still=True)
if os.environ.get("SAVE"):
    bpy.ops.wm.save_as_mainfile(filepath=os.environ["SAVE"])
print("done", round(time.time() - t0, 1), "s", OUT)
