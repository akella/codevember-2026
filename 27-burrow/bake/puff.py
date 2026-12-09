"""The creature: a round snow-white ball of fluff with ear tufts, a tail, two bead eyes and a small beak.

A subject module for the cocoon bake (as spitevember/20-cocoon's hero.py): the body is one of cocoon.py's
star-shaped shells, nearly a sphere, a little wider below, so everything that bake knows how to do with a
shell's (u, v) carries over. Import this before anything else reads cocoon.py: it changes what that holds.

Coordinates are three.js's (y up, the face looks along +z). A unit is the body's radius; it sits in snow
whose surface is at y = GROUND.

  down    48000 short hairs standing off the skin: the undercoat that hides it
  guard   40000 long soft hairs, swept back from the face and down, gathered into locks
  tuft     2000 longer ones: two ear tufts with dark tips, and a tail

  uv run --with numpy puff.py          builds data/puff.npz and prints what is in it
"""

import math
import os

import numpy as np

import cocoon as C

GROUND = -0.74
C.COCOONS[:] = [dict(c=(0.0, 0.0, 0.0), a=(0.0, -1.0, 0.0), A=0.92, B=1.0, p=2.0, wave=0.1, high=0.0, ring=1.0, pupa=0.0)]
C.NU, C.NV = 256, 128
C.KINDS = ("down", "guard", "tuft")
C.COUNT = dict(down=48_000, guard=40_000, tuft=2_000)
C.POINTS = dict(down=5, guard=8, tuft=10)
C.RADIUS = dict(down=0.0029, guard=0.0034, tuft=0.0038)
SEED = 7

# what train_hero.py asks of a subject
LIGHTS = 4                              # lamps outside; the fifth light group is the sky (see render_puff.py)
KNOTS = dict(down=2, guard=3, tuft=4)
ON = ("down", "guard", "tuft")
OFF = 3.0                               # the fur stands up to a radius off the skin: cocoon silk, a twelfth of that
FINE = (256, 512)
SHARE = {"fibre": 0.94, "shell": 0.06}

# the face, as world directions from the middle
EYES = [C.unit(np.array([sx * 0.40, 0.17, 0.86])) for sx in (-1.0, 1.0)]
EYE_RADIUS, EYE_SUNK = 0.13, 0.03
BEAK = C.unit(np.array([0.0, -0.07, 1.0]))
BEAK_RADIUS, BEAK_LENGTH = 0.075, 0.19
EARS = [C.unit(np.array([sx * 0.44, 0.86, 0.10])) for sx in (-1.0, 1.0)]
TAIL = C.unit(np.array([0.0, -0.22, -1.0]))


def crinkle(c, n):
    """Skin has no relief."""
    return np.zeros((C.NV, C.NU), np.float32), np.full((C.NV, C.NU), 0.5, np.float32)


C.crinkle = crinkle


def angle(w, to):
    return np.arccos(np.clip(w @ to, -1, 1))


def face(w):
    """Fur length about the face: none on the eyes and the beak, short round them, full a way off."""
    near = np.minimum.reduce([angle(w, e) for e in EYES])
    bare = (near > 0.150) & (angle(w, BEAK) > 0.085)
    short = 0.16 + 0.84 * np.minimum(C.smooth(0.15, 0.58, near), C.smooth(0.08, 0.42, angle(w, BEAK)))
    return bare, short


def grow(rng, sh, w, flow, L, e0, e1, P, curl):
    """Hairs [n, P, 3] from world root directions w: they leave the skin at e0 above it and lean over
    to e1, heading along `flow` (world), wandering by `curl`."""
    d = w @ sh.M.T
    base = w * C.radial(sh.c, d)[:, None]
    nrm = sh.normal(d) @ sh.M
    t1 = C.unit(flow - (flow * nrm).sum(-1, keepdims=True) * nrm + 1e-6)
    t2 = np.cross(nrm, t1)
    n = len(w)
    s = np.linspace(0, 1, P)[None]
    el = e0[:, None] + (e1 - e0)[:, None] * s ** 0.7
    psi = curl[:, None] * (np.sin(2 * math.pi * (s * rng.uniform(0.4, 1.3, (n, 1)) + rng.random((n, 1)))) + rng.normal(0, 0.6, (n, 1)) * s)
    psi = psi - psi[:, :1]
    step = L[:, None] / (P - 1)
    q = [np.cos(el) * np.cos(psi) * step, np.cos(el) * np.sin(psi) * step, np.sin(el) * step]
    x, y, z = (np.cumsum(a, 1) - a for a in q)
    return base[:, None] + t1[:, None] * x[..., None] + t2[:, None] * y[..., None] + nrm[:, None] * z[..., None]


def keep_out(sh, p):
    """No hair inside the body or under the snow."""
    r = np.linalg.norm(p, axis=-1)
    w = p / r[..., None]
    need = C.radial(sh.c, w @ sh.M.T) + 0.004
    p = w * np.maximum(r, need)[..., None]
    p[..., 1] = np.maximum(p[..., 1], GROUND + 0.012)
    return p


def roots(rng, sh, n, weight):
    """World directions spread evenly over the skin that is above the snow, by `weight` of a world direction."""
    own = lambda d: weight(d @ sh.M) * ((d @ sh.M)[..., 1] * C.radial(sh.c, d) > GROUND - 0.03)
    return C.even_directions(rng, sh, n, own) @ sh.M


def flow_field(rng, w):
    """Back from the beak and down, turning slowly from place to place."""
    away = -(BEAK - (w @ BEAK)[:, None] * w)
    return C.unit(away) * 0.75 + np.array([0.0, -0.55, -0.1]) + 0.40 * C.noise3(w * 2.1 + 5, 311) + 0.22 * rng.normal(size=w.shape)


def down(rng, sh, n):
    w = roots(rng, sh, n, lambda w: face(w)[0] * 1.0)
    _, short = face(w)
    L = (0.10 + 0.13 * rng.random(n)) * (0.45 + 0.55 * short)
    flow = flow_field(rng, w) + 0.9 * rng.normal(size=w.shape)
    p = grow(rng, sh, w, flow, L, rng.uniform(1.0, 1.4, n), rng.uniform(0.5, 0.95, n), C.POINTS["down"], rng.uniform(0.3, 1.1, n))
    return keep_out(sh, p), w


def guard(rng, sh, n):
    w = roots(rng, sh, n, lambda w: face(w)[0] * (0.25 + 0.75 * C.smooth(0.16, 0.5, np.minimum.reduce([angle(w, e) for e in EYES]))))
    _, short = face(w)
    # fuller on the cheeks, the chest and the flanks than on the crown
    full = 1.0 + 0.30 * C.smooth(0.5, -0.5, w[:, 1]) + 0.22 * C.noise(w * 2.6 + 3, 402)
    L = (0.30 + 0.30 * rng.random(n) ** 1.3) * full * short
    P = C.POINTS["guard"]
    p = grow(rng, sh, w, flow_field(rng, w), L, rng.uniform(0.85, 1.15, n), rng.uniform(0.18, 0.44, n), P, rng.uniform(0.15, 0.55, n))
    # locks: every hair leans in on the nearest of the first few thousand, more towards its tip
    lead = min(2200, n // 6)
    near = np.concatenate([(w[a:a + 4096] @ w[:lead].T).argmax(1) for a in range(0, n, 4096)])
    s = np.linspace(0, 1, P)[None, :, None]
    base = p[:, :1]
    target = p[near] + (base - base[near]) * (1 - 0.8 * s ** 0.8)
    pull = (rng.uniform(0.30, 0.9, (n, 1, 1)) * s ** 1.2) * (near != np.arange(n))[:, None, None]
    return keep_out(sh, p * (1 - pull) + target * pull), w


def tuft(rng, sh, n):
    P, per = C.POINTS["tuft"], n * 5 // 16
    parts, where, tips = [], [], []
    for at in EARS:
        w = C.unit(at + 0.105 * rng.normal(size=(per, 3)))
        mid = 1 - np.clip(angle(w, at) / 0.26, 0, 1) ** 1.5
        L = (0.30 + 0.62 * mid) * rng.uniform(0.8, 1.1, per)
        flow = np.array([at[0] * 0.55, 1.0, -0.22]) + 0.12 * rng.normal(size=w.shape)
        parts.append(grow(rng, sh, w, flow, L, rng.uniform(1.15, 1.4, per), rng.uniform(0.75, 1.1, per), P, rng.uniform(0.05, 0.22, per)))
        where.append(w)
        tips.append(np.ones(per))
    k = n - 2 * per
    w = C.unit(TAIL + 0.17 * rng.normal(size=(k, 3)))
    mid = 1 - np.clip(angle(w, TAIL) / 0.4, 0, 1) ** 1.5
    L = (0.42 + 0.60 * mid) * rng.uniform(0.8, 1.1, k)
    flow = np.array([0.0, 1.0, -0.1]) + 0.25 * rng.normal(size=w.shape)
    parts.append(grow(rng, sh, w, flow, L, rng.uniform(0.9, 1.25, k), rng.uniform(0.55, 1.0, k), P, rng.uniform(0.1, 0.4, k)))
    where.append(w)
    tips.append(np.full(k, 0.55))
    return keep_out(sh, np.concatenate(parts)), np.concatenate(where), np.concatenate(tips)


def build():
    rng = np.random.default_rng(SEED)
    sh = C.Shell(0)
    out = {}
    for kind, make in (("down", down), ("guard", guard), ("tuft", tuft)):
        got = make(rng, sh, C.COUNT[kind])
        p, w = got[0], got[1]
        # a warm grey wash over the crown and the back, in soft patches; the front stays white
        tone = 0.62 * C.smooth(-0.15, 0.75, 0.55 * C.noise(w * 1.7 + 9, 501) + w @ np.array([0.0, 0.42, -0.72])) + 0.10 * rng.random(len(w))
        tip = got[2] if len(got) > 2 else np.zeros(len(w))
        if kind == "tuft":
            tone = np.maximum(tone, 0.45)
        # shuffled: any first part of a kind is an even thinning of it, for the page to draw fewer far away
        order = rng.permutation(len(p))
        out[kind], out[f"tone_{kind}"], out[f"tip_{kind}"] = p[order].astype(np.float32), tone[order].astype(np.float32), tip[order].astype(np.float32)
    return out


def load():
    """(shells, fibres by kind), as cocoon.load."""
    path = os.path.join(C.HERE, "data", "puff.npz")
    if not os.path.exists(path):
        os.makedirs(os.path.dirname(path), exist_ok=True)
        np.savez(path, **build())
    z = np.load(path)
    return [C.Shell(0)], {k: z[k] for k in C.KINDS}


def colours():
    """Per fibre, all kinds in order: how far towards warm grey, and how dark its tip."""
    z = np.load(os.path.join(C.HERE, "data", "puff.npz"))
    return np.concatenate([z[f"tone_{k}"] for k in C.KINDS]), np.concatenate([z[f"tip_{k}"] for k in C.KINDS])


C.load = load


def views(n, seed):
    """From above the snow, all round: a third take in all of it, the rest come close."""
    rng = np.random.default_rng(seed)
    out = []
    for i in range(n):
        az, el = rng.uniform(0, 2 * math.pi), math.radians(4 + 74 * rng.random() ** 1.6)
        way = np.array([math.sin(az) * math.cos(el), math.sin(el), math.cos(az) * math.cos(el)])
        kind = rng.random()
        if kind < 0.35:
            r, target = rng.uniform(6.6, 9.5), np.array([0, 0.12, 0]) + rng.normal(0, 0.15, 3)
        elif kind < 0.75:
            r, target = rng.uniform(3.6, 5.6), rng.normal(0, 0.42, 3)
        else:
            r, target = rng.uniform(2.3, 3.4), way * 0.65 + rng.normal(0, 0.38, 3)
        target[1] = max(target[1], GROUND + 0.25)
        eye = target + way * r
        eye[1] = max(eye[1], GROUND + 0.3)
        lights = []
        while len(lights) < LIGHTS:
            d = C.unit(rng.normal(size=3))
            # above the snow; none of a view's lights close to another, so that each is heard
            if d[1] > 0.02 and all(d @ o < 0.6 for o in lights):
                lights.append(d)
        out.append(dict(eye=eye.tolist(), target=target.tolist(), lights=[l.tolist() for l in lights]))
    return out


if __name__ == "__main__":
    _, sets = load()
    for k, v in sets.items():
        length = np.linalg.norm(np.diff(v, axis=1), axis=-1).sum(1)
        print(f"{k:6s} {v.shape}  length {length.min():.2f}..{length.mean():.2f}..{length.max():.2f}  reach {np.linalg.norm(v, axis=-1).max():.2f}")
    print(f"{sum(len(v) for v in sets.values())} fibres, {sum(v.shape[0] * v.shape[1] for v in sets.values()) / 1e6:.2f}M points")
