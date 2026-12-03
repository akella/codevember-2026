# Procedural bird nest: strands walking on level sets of a bowl SDF.
# Pure numpy, no bpy: build() returns a list of strand classes, each with points, radii, colours.
import numpy as np

# ---------- the solid ----------
R, HB, ZC = 0.13, 0.072, 0.0  # outer half width, half height, centre z
ZT = 0.048  # rim top
RI, DI, ZI = 0.09, 0.074, 0.058  # cup radius, depth, centre z

_rng = np.random.default_rng(3)
_WAVES = [(_rng.normal(size=3) * f, _rng.uniform(0, 6.283), a) for f, a in [(9, 0.006), (15, 0.004), (31, 0.002), (55, 0.0012)]]


def smax(a, b, k):
    h = np.clip(0.5 - 0.5 * (b - a) / k, 0, 1)
    return a + (b - a) * (1 - h) + k * h * (1 - h)  # mix(b, a, h) + k h (1-h)


def sd_ellip(p, c, ax):
    q = (p - c) / ax
    k0 = np.linalg.norm(q, axis=-1)
    k1 = np.linalg.norm(q / ax, axis=-1)
    return k0 * (k0 - 1) / np.maximum(k1, 1e-9)


def lumps(p):
    s = 0.0
    for k, ph, a in _WAVES:
        s = s + a * np.sin(p @ k + ph)
    return s


def sdf(p):
    o = sd_ellip(p, np.array([0, 0, ZC]), np.array([R, R * 0.96, HB]))
    o = smax(o, p[..., 2] - ZT - 0.004 * np.sin(np.arctan2(p[..., 1], p[..., 0]) * 3 + 1), 0.035)  # rim, gently wavy
    cup = sd_ellip(p, np.array([0.004, -0.003, ZI]), np.array([RI, RI * 0.97, DI]))
    f = smax(o, -cup, 0.028)
    return f + lumps(p)


def grad(p, e=6e-4):
    g = np.empty_like(p)
    for i in range(3):
        d = np.zeros(3)
        d[i] = e
        g[..., i] = (sdf(p + d) - sdf(p - d)) / (2 * e)
    return g


def project(p, target, it=3):
    for _ in range(it):
        g = grad(p)
        f = sdf(p) - target
        p = p - (f / np.maximum((g * g).sum(-1), 1e-9))[:, None] * g
    return p


def nrm(v):
    return v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-9)


def rotate(v, axis, ang):  # Rodrigues, axis unit
    c, s = np.cos(ang)[:, None], np.sin(ang)[:, None]
    return v * c + np.cross(axis, v) * s + axis * (axis * v).sum(-1, keepdims=True) * (1 - c)


# ---------- walkers ----------
def walk(rng, n, steps, step, start, depth0, wave_a, wave_l, tilt_sd, tilt_drift, pers, noise, kink_p, kink_a, spin=None):
    """Every walker keeps depth(t) = depth0 + wave_a sin(...) below the surface, steering round the axis."""
    P = project(start, -depth0)
    spin = rng.choice([-1.0, 1.0], n) if spin is None else spin
    tilt = rng.normal(0, tilt_sd, n)
    phase = rng.uniform(0, 6.283, n)
    lam = rng.uniform(*wave_l, n)
    D = None
    out = np.empty((n, steps, 3))
    for t in range(steps):
        n_ = nrm(grad(P))
        eth = np.stack([-P[:, 1], P[:, 0], np.zeros(n)], -1) * spin[:, None]
        rho = np.linalg.norm(P[:, :2], axis=-1)
        eth = nrm(eth - (eth * n_).sum(-1, keepdims=True) * n_)
        b = np.cross(n_, eth)
        pref = eth * np.cos(tilt)[:, None] + b * np.sin(tilt)[:, None]
        w = np.clip(rho / 0.03, 0, 1)[:, None]  # near the axis there is no "round"
        if D is None:
            D = nrm(pref + rng.normal(0, 0.3, (n, 3)))
        D = pers * D + (1 - pers) * (w * pref + (1 - w) * D) + rng.normal(0, noise, (n, 3))
        D = nrm(D - (D * n_).sum(-1, keepdims=True) * n_)
        k = rng.random(n) < kink_p
        if k.any():
            D[k] = rotate(D[k], n_[k], rng.normal(0, kink_a, k.sum()))
        P = P + D * step
        dep = depth0 + wave_a * np.sin(t * step / lam * 6.283 + phase)
        P = project(P, -dep, 2)
        out[:, t] = P
        tilt += rng.normal(0, tilt_drift, n)
        tilt = np.clip(tilt, -0.9, 0.9)
    return out


def extend(rng, pts, prob, lmin, lmax, step, out_bias, droop):
    """Twig ends leave the surface and carry on straight, a little outward and drooping."""
    n, s, _ = pts.shape
    res = []
    for end in (0, 1):
        a, b = (pts[:, 1], pts[:, 0]) if end == 0 else (pts[:, -2], pts[:, -1])
        d = nrm(b - a)
        nn = nrm(grad(b))
        d = nrm(d + nn * out_bias * rng.uniform(0.3, 1.5, (n, 1)))
        L = np.where(rng.random(n) < prob, rng.uniform(lmin, lmax, n), 0.0)
        m = int(np.ceil(lmax / step))
        tt = np.arange(1, m + 1) * step
        ext = b[:, None] + d[:, None] * tt[None, :, None]
        ext[..., 2] -= droop * (tt[None, :] ** 2)[..., None][..., 0] * rng.uniform(0, 1, (n, 1))
        res.append((ext, np.minimum((L / step).astype(int), m)))
    return res


def assemble(pts, ext, rng, lmin_frac):
    """Concatenate start-extension + body + end-extension, then trim each strand to a random length."""
    (e0, k0), (e1, k1) = ext
    strands = []
    n = len(pts)
    for i in range(n):
        body = pts[i]
        # random sub-span of the body so lengths vary
        s = len(body)
        L = int(s * rng.uniform(lmin_frac, 1.0))
        o = rng.integers(0, s - L + 1)
        body = body[o:o + L]
        a = e0[i, :k0[i]][::-1] if o == 0 else np.empty((0, 3))
        c = e1[i, :k1[i]] if o + L == s else np.empty((0, 3))
        strands.append(np.concatenate([a, body, c]))
    return strands


def jitter(strands, rng, amp):
    """Fine bends: each strand gets a small smooth random offset so nothing lies perfectly on the level set."""
    out = []
    for s in strands:
        m = len(s)
        if m < 4:
            out.append(s)
            continue
        f = rng.normal(0, 1, (max(3, m // 6), 3))
        x = np.linspace(0, len(f) - 1, m)
        off = np.stack([np.interp(x, np.arange(len(f)), f[:, j]) for j in range(3)], -1)
        out.append(s + off * amp)
    return out


def starts_outer(rng, n, zlo=-0.07, zhi=0.05):
    th = rng.uniform(0, 6.283, n)
    z = rng.uniform(zlo, zhi, n)
    return np.stack([0.2 * np.cos(th), 0.2 * np.sin(th), z], -1)


def starts_cup(rng, n):
    th = rng.uniform(0, 6.283, n)
    r = np.sqrt(rng.uniform(0.0, 1, n)) * 0.08
    return np.stack([r * np.cos(th), r * np.sin(th), np.full(n, ZT + 0.01)], -1)


def arc(rng, n, step):
    """Loose twigs lying across the rim, sagging a little over the cup."""
    out = []
    for _ in range(n):
        a = rng.uniform(0, 6.283)
        b = a + rng.uniform(0.6, 1.6) * rng.choice([-1, 1])
        ra, rb = rng.uniform(0.07, 0.12, 2)
        p0 = np.array([ra * np.cos(a), ra * np.sin(a), ZT + 0.01])
        p1 = np.array([rb * np.cos(b), rb * np.sin(b), ZT + 0.01])
        L = np.linalg.norm(p1 - p0)
        m = max(4, int(L * 1.3 / step))
        t = np.linspace(-0.15, 1.15, m)
        p = p0[None] + (p1 - p0)[None] * t[:, None]
        p[:, 2] += 0.02 * np.sin(np.pi * np.clip(t, 0, 1)) * rng.uniform(-0.3, 1) - 0.004
        # lift wherever it would go into the solid
        f = sdf(p)
        p[:, 2] += np.maximum(-f + 0.002, 0)
        out.append(p)
    return out


# ---------- colours ----------
def palette(rng, kind, n):
    if kind == "twig":
        base = np.array([[0.11, 0.06, 0.032], [0.16, 0.095, 0.05], [0.07, 0.042, 0.026], [0.2, 0.13, 0.075], [0.14, 0.065, 0.03], [0.26, 0.18, 0.1]])
        w = np.array([3, 3, 2, 1.5, 2, 0.8])
    elif kind == "grass":
        base = np.array([[0.4, 0.27, 0.12], [0.28, 0.18, 0.08], [0.52, 0.38, 0.18], [0.16, 0.09, 0.04], [0.34, 0.22, 0.09]])
        w = np.array([2, 2, 1, 1.5, 1.5])
    else:  # lining: dark rootlets and hair, some straw
        base = np.array([[0.05, 0.03, 0.018], [0.085, 0.05, 0.028], [0.13, 0.08, 0.045], [0.26, 0.17, 0.08]])
        w = np.array([3, 3, 2, 0.7])
    idx = rng.choice(len(base), n, p=w / w.sum())
    c = base[idx] * rng.uniform(0.75, 1.25, (n, 1))
    return c


# ---------- build ----------
def build(seed=11, scale=1.0):
    rng = np.random.default_rng(seed)
    q = lambda k: max(1, int(k * scale))
    classes = []

    def add(name, strands, r0, r1, cols, tip=0.45, mat="twig"):
        n = len(strands)
        radii = []
        for i, s in enumerate(strands):
            m = len(s)
            t = np.linspace(0, 1, m)
            r = np.full(m, rng.uniform(r0, r1)) * (1 - tip * t)  # thick end to thin end
            r[-1] *= 0.6
            radii.append(r)
        classes.append(dict(name=name, strands=strands, radii=radii, cols=cols, mat=mat))

    # 1. structural twigs of the outer wall: kinked, ends sticking out
    n = q(1400)
    st = 0.004
    pts = walk(rng, n, 90, st, starts_outer(rng, n), rng.uniform(0.0, 0.012, n), 0.0035, (0.04, 0.1), 0.3, 0.008, 0.95, 0.012, 0.04, 0.3)
    ext = extend(rng, pts, 0.55, 0.01, 0.1, st, 0.3, 0.8)
    s = jitter(assemble(pts, ext, rng, 0.35), rng, 0.0004)
    add("twigs", s, 0.00035, 0.0009, palette(rng, "twig", n))
    thick = rng.random(n) < 0.08
    for i in np.nonzero(thick)[0]:
        classes[-1]["radii"][i] *= 1.8

    # 2. loose outer layer: fewer, longer, further out, messier
    n = q(260)
    pts = walk(rng, n, 110, st, starts_outer(rng, n, -0.05, 0.05), rng.uniform(-0.016, -0.003, n), 0.005, (0.05, 0.12), 0.45, 0.012, 0.94, 0.02, 0.05, 0.4)
    ext = extend(rng, pts, 0.8, 0.03, 0.15, st, 0.45, 0.8)
    s = jitter(assemble(pts, ext, rng, 0.3), rng, 0.0008)
    add("loose", s, 0.0004, 0.0009, palette(rng, "twig", n))

    # 3. dry grass wound in the wall: flexible, smooth, paler
    n = q(1200)
    st = 0.003
    pts = walk(rng, n, 110, st, starts_outer(rng, n, -0.05, 0.055), rng.uniform(-0.002, 0.008, n), 0.0025, (0.03, 0.07), 0.25, 0.006, 0.96, 0.012, 0.0, 0.0)
    ext = extend(rng, pts, 0.35, 0.01, 0.06, st, 0.2, 3.0)
    s = jitter(assemble(pts, ext, rng, 0.4), rng, 0.0003)
    add("grass", s, 0.0002, 0.0004, palette(rng, "grass", n), tip=0.6, mat="grass")

    # 4. cup lining: fine dark fibres, wound neatly round
    n = q(3200)
    st = 0.0025
    pts = walk(rng, n, 110, st, starts_cup(rng, n), rng.uniform(-0.001, 0.004, n), 0.0012, (0.02, 0.05), 0.12, 0.004, 0.97, 0.01, 0.0, 0.0)
    s = jitter(assemble(pts, extend(rng, pts, 0.0, 0, 0.001, st, 0, 0), rng, 0.4), rng, 0.0002)
    add("lining", s, 0.00015, 0.0003, palette(rng, "lining", n), tip=0.3, mat="lining")

    # 4b. felted pad on the cup floor: short fibres crossing every way
    n = q(1600)
    th = rng.uniform(0, 6.283, n)
    r = np.sqrt(rng.uniform(0, 1, n)) * 0.05
    st0 = np.stack([r * np.cos(th), r * np.sin(th), np.full(n, ZT)], -1)
    pts = walk(rng, n, 45, st, st0, rng.uniform(-0.0015, 0.002, n), 0.001, (0.015, 0.03), 0.9, 0.02, 0.96, 0.02, 0.0, 0.0)
    s = jitter(assemble(pts, extend(rng, pts, 0.0, 0, 0.001, st, 0, 0), rng, 0.5), rng, 0.0002)
    add("pad", s, 0.00015, 0.0003, palette(rng, "lining", n), tip=0.3, mat="lining")

    # 5. a few twigs lying across the rim
    s = arc(rng, q(14), 0.004)
    add("arcs", jitter(s, rng, 0.0015), 0.0007, 0.0014, palette(rng, "twig", len(s)))
    return classes


# ---------- turning space inside out ----------
MOB_C = np.array([0.0, 0.0, 0.02])  # centre: the air of the cup
MOB_S = 0.085  # radius of the sphere that maps to the equator of S^3


def mobius(p, alpha, c=MOB_C, s=MOB_S):
    """Stereographic lift to S^3, rotate by alpha in the (z, w) plane, project back.
    alpha = 0 is the identity; alpha = pi is u -> reflect_z(u) / |u|^2 (inversion and flip).
    The point sent to infinity comes down the axis from above, through the open cup, so the nest never tears.
    Returns mapped points and the conformal scale (multiply radii by it)."""
    u = (p - c) / s
    q = (u * u).sum(-1, keepdims=True)
    X = np.concatenate([2 * u, q - 1], -1) / (q + 1)
    ca, sa = np.cos(alpha), np.sin(alpha)
    X3 = ca * X[..., 2] - sa * X[..., 3]
    X4 = sa * X[..., 2] + ca * X[..., 3]
    den = np.maximum(1 - X4, 1e-9)[..., None]
    v = np.concatenate([X[..., :2], X3[..., None]], -1) / den
    lam = (1 + (v * v).sum(-1)) / (1 + q[..., 0])
    return c + s * v, lam


def upsample(s, k):
    """k-1 extra points per segment, so straight segments can become the arcs a Mobius map makes of them."""
    m = len(s)
    if m < 2 or k <= 1:
        return s
    t = np.linspace(0, m - 1, (m - 1) * k + 1)
    return np.stack([np.interp(t, np.arange(m), s[:, j]) for j in range(s.shape[1])], -1)
