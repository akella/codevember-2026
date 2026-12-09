"""The pile's balls: round, white, short dense plush with a soft frizzy halo, no face of its own.

One bake for every ball of the pile: the page paints each its pastel colour and its face (closed happy eyes, an
open smile, striped blush) onto the fur, at each hair point's own place, so a face is made of fur and can change.
Baked with no floor, seen and lit from all round (as christmasxp's roller): in a pile a ball is lit from below
by the others, and may be turned any way.

A subject module for the cocoon bake, as fluff.py is. A unit is the skin's radius.

  down    90000 short hairs, nearly upright: the plush
  guard   45000 longer, soft, a little curled: the halo
  wisp     5000 longer still, fine and frizzy, standing off the outline

  uv run --with numpy mochi.py          builds data/mochi.npz
"""

import math
import os

import numpy as np

import cocoon as C

NAME = "mochi"
SNOW = False
GROUND = -1.15
C.COCOONS[:] = [dict(c=(0.0, 0.0, 0.0), a=(0.0, -1.0, 0.0), A=1.0, B=1.0, p=2.0, wave=0.1, high=0.0, ring=1.0, pupa=0.0)]
C.NU, C.NV = 256, 128
C.KINDS = ("down", "guard", "wisp")
C.COUNT = dict(down=90_000, guard=45_000, wisp=5_000)
C.POINTS = dict(down=4, guard=6, wisp=7)
C.RADIUS = dict(down=0.0026, guard=0.0024, wisp=0.0016)
TAPER = dict(down=(0.6, 1.6), guard=(0.75, 1.4), wisp=(0.8, 1.2))
SEED = 33

LIGHTS = 4
KNOTS = dict(down=2, guard=3, wisp=3)
ON = C.KINDS
OFF = 4.0
FINE = (256, 512)
SHARE = {"fibre": 0.95, "shell": 0.05}

WHITE, WARM = (0.95, 0.94, 0.945), (0.9, 0.5, 0.6)
HAIR = dict(roughness=0.6, radial=0.9)
EYES = []
EYE_RADIUS, EYE_SUNK = 0.1, 0.0


def crinkle(c, n):
    return np.zeros((C.NV, C.NU), np.float32), np.full((C.NV, C.NU), 0.5, np.float32)


C.crinkle = crinkle


def grow(rng, sh, w, flow, L, e0, e1, P, curl):
    """Hairs [n, P, 3] from root directions w, leaving the skin at e0 and leaning to e1 along `flow`, wandering by `curl`."""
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
    r = np.linalg.norm(p, axis=-1)
    w = p / r[..., None]
    need = C.radial(sh.c, w @ sh.M.T) + 0.004
    return w * np.maximum(r, need)[..., None]


def roots(rng, sh, n):
    return C.even_directions(rng, sh, n, lambda d: np.ones(d.shape[:-1])) @ sh.M


def flow(rng, w, wild):
    return 0.6 * C.noise3(w * 2.0 + 5, 311) + wild * rng.normal(size=w.shape)


def down(rng, sh, n):
    w = roots(rng, sh, n)
    L = 0.10 + 0.07 * rng.random(n)
    return keep_out(sh, grow(rng, sh, w, flow(rng, w, 1.0), L, rng.uniform(1.2, 1.5, n), rng.uniform(0.85, 1.3, n), C.POINTS["down"], rng.uniform(0.2, 0.8, n))), w


def guard(rng, sh, n):
    w = roots(rng, sh, n)
    L = (0.20 + 0.11 * rng.random(n) ** 1.3) * (1 + 0.12 * C.noise(w * 2.4 + 3, 402))
    return keep_out(sh, grow(rng, sh, w, flow(rng, w, 1.1), L, rng.uniform(1.05, 1.45, n), rng.uniform(0.55, 1.2, n), C.POINTS["guard"], rng.uniform(0.4, 1.1, n))), w


def wisp(rng, sh, n):
    w = roots(rng, sh, n)
    L = 0.30 + 0.16 * rng.random(n)
    P = C.POINTS["wisp"]
    p = grow(rng, sh, w, flow(rng, w, 1.6), L, rng.uniform(1.2, 1.5, n), rng.uniform(0.8, 1.4, n), P, rng.uniform(0.6, 1.5, n))
    s = np.linspace(0, 1, P)[None, :, None]
    return keep_out(sh, p + np.cumsum(rng.normal(0, 0.01, (n, P, 3)), 1) * s), w


def build():
    rng = np.random.default_rng(SEED)
    sh = C.Shell(0)
    out = {}
    for kind, make in (("down", down), ("guard", guard), ("wisp", wisp)):
        p, w = make(rng, sh, C.COUNT[kind])
        order = rng.permutation(len(p))
        out[kind], out[f"tone_{kind}"], out[f"tip_{kind}"] = p[order].astype(np.float32), np.zeros(len(p), np.float32), np.zeros(len(p), np.float32)
    return out


def load():
    path = os.path.join(C.HERE, "data", f"{NAME}.npz")
    if not os.path.exists(path):
        os.makedirs(os.path.dirname(path), exist_ok=True)
        np.savez(path, **build())
    z = np.load(path)
    return [C.Shell(0)], {k: z[k] for k in C.KINDS}


def colours():
    z = np.load(os.path.join(C.HERE, "data", f"{NAME}.npz"))
    return np.concatenate([z[f"tone_{k}"] for k in C.KINDS]), np.concatenate([z[f"tip_{k}"] for k in C.KINDS])


C.load = load


# ------------------------------------------------------------------ the face (the page paints the same, src/creature/face.ts)

def face(w):
    """Colour multiplier at unit directions w: ^ ^ eyes, an open smile, striped blush; white elsewhere. Orthographic
    on the face (+z)."""
    x, y, front = w[..., 0], w[..., 1], w[..., 2] > 0.2
    out = np.ones(w.shape[:-1] + (3,))
    ink = np.array([0.10, 0.03, 0.06])
    for sx in (-1, 1):
        # closed happy eyes: the top half of a ring
        cx, cy, r = sx * 0.27, 0.10, 0.10
        d = np.abs(np.hypot(x - cx, y - cy) - r)
        eye = front & (y > cy - 0.01) & (d < 0.022)
        out[eye] = ink
        # blush: an ellipse of diagonal stripes
        bx, by = sx * 0.43, -0.05
        inside = ((x - bx) / 0.085) ** 2 + ((y - by) / 0.05) ** 2 < 1
        stripe = np.sin((x * sx + y) * 2 * math.pi / 0.03) > -0.2
        out[front & inside & stripe] = np.array([1.0, 0.55, 0.62])
    # open smile: the lower half of an ellipse, dark pink, a lighter tongue at its bottom
    mx, my = 0.0, -0.02
    m = ((x - mx) / 0.11) ** 2 + ((y - my) / 0.10) ** 2
    mouth = front & (y < my) & (m < 1)
    out[mouth] = np.array([0.55, 0.12, 0.22])
    tongue = mouth & (((x - mx) / 0.07) ** 2 + ((y - my + 0.085) / 0.04) ** 2 < 1)
    out[tongue] = np.array([0.95, 0.42, 0.5])
    return out


def paint(w):
    return face(w)


def views(n, seed):
    """From every side; a third take in all of it, the rest come close (more of them to the face's side)."""
    rng = np.random.default_rng(seed)
    out = []
    for i in range(n):
        way = C.unit(rng.normal(size=3) + np.array([0, 0, 0.6]))
        kind = rng.random()
        if kind < 0.35:
            r, target = rng.uniform(7.0, 10.0), rng.normal(0, 0.12, 3)
        elif kind < 0.75:
            r, target = rng.uniform(3.8, 5.6), rng.normal(0, 0.4, 3)
        else:
            r, target = rng.uniform(2.3, 3.4), way * 0.75 + rng.normal(0, 0.35, 3)
        eye = target + way * r
        lights = []
        while len(lights) < LIGHTS:
            d = C.unit(rng.normal(size=3))
            if all(d @ o < 0.6 for o in lights):
                lights.append(d)
        out.append(dict(eye=eye.tolist(), target=target.tolist(), lights=[l.tolist() for l in lights]))
    return out


SHOTS = (("front", (0.0, 0.12, 1), 6.5, (0, 0.0, 0)), ("three", (0.6, 0.3, 1), 6.5, (0, 0.0, 0)),
         ("close", (0.1, 0.05, 1), 3.4, (0, 0.0, 0.3)), ("rim", (-0.5, 0.2, -1), 6.5, (0, 0.0, 0)))


def look_lights(scene, R):
    """Soft and bright, as the reference: a big warm-pink key above in front, a lilac rim behind, a pink room."""
    key = R.area_light(scene, "key", 8.0, 2600, (1.0, 0.92, 0.94))
    R.aim(key, C.unit(np.array([0.3, 0.8, 0.6])) * 10, (0, 0, 0))
    rim = R.area_light(scene, "rim", 4.0, 2600, (0.92, 0.85, 1.0))
    R.aim(rim, C.unit(np.array([-0.4, 0.5, -0.8])) * 10, (0, 0, 0))
    return dict(sky=0.8, sky_colour=(1.0, 0.82, 0.9))


if __name__ == "__main__":
    _, sets = load()
    for k, v in sets.items():
        length = np.linalg.norm(np.diff(v, axis=1), axis=-1).sum(1)
        print(f"{k:6s} {v.shape}  length {length.min():.2f}..{length.mean():.2f}..{length.max():.2f}  reach {np.linalg.norm(v, axis=-1).max():.2f}")
    print(f"{sum(len(v) for v in sets.values())} fibres, {sum(v.shape[0] * v.shape[1] for v in sets.values()) / 1e6:.2f}M points")


def parts():
    """Nothing sits on it: the face is painted on the fur."""
    return []
