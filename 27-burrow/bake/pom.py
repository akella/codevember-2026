"""The pompom at the end of each of the drifter's arms: a small tuft of fluff, longer than it is wide, its hairs
laid over towards its far end and longer there (as a seed head's, or a paintbrush's): turned by the air, it shows
the light a different side.

A subject module for the cocoon bake, as puff.py is (import it before anything else reads cocoon.py: it changes
what that holds). A unit is the radius of its core, which is a tenth of the drifter's body: the fluff stands two
to three units off it. It is a creature of its own to the page, so that each pompom has its own light from the
star (which may be much nearer to one of them than to the body they belong to). No snow under it in the bake; it
is seen and lit from every side.

  down    11000 hairs, the bulk of it
  guard    6500 a little longer, kinked
  tuft      700 long fine ones standing out of it

(A first one had 7,200 hairs in all. That was too few for light to pass from hair to hair as it does in thick fur:
hairs that pointed at the eye stayed dark unless they were lit from in front, and every pompom had a dark middle.)

  uv run --with numpy pom.py           builds data/pom.npz and prints what is in it
"""

import math
import os

import numpy as np

import cocoon as C

NAME = "pom"
SNOW = False
GROUND = -9.0
# (longer than wide: its long axis is +y, the way on from the arm it sits on, which enters at -y)
C.COCOONS[:] = [dict(c=(0.0, 0.0, 0.0), a=(0.0, 1.0, 0.0), A=1.55, B=0.9, p=2.0, wave=0.1, high=0.0, ring=1.0, pupa=0.0)]
AXIS = np.array([0.0, 1.0, 0.0])
SWEEP = 0.55                            # how far its hairs are laid over towards its far end
C.NU, C.NV = 256, 128
C.KINDS = ("down", "guard", "tuft")
C.COUNT = dict(down=11_000, guard=6_500, tuft=700)
C.POINTS = dict(down=5, guard=6, tuft=8)
C.RADIUS = dict(down=0.034, guard=0.034, tuft=0.028)       # (the drifter's hair, in units ten times smaller)
SEED = 53

LIGHTS = 4
KNOTS = dict(down=2, guard=3, tuft=3)
ON = ("down", "guard", "tuft")
OFF = 0.8
FINE = (64, 128)
SHARE = {"fibre": 0.95, "shell": 0.05}
STEP = 2e-4

# (it has no face: export_puff.py asks for these all the same)
EYES = []
EYE_RADIUS, EYE_SUNK = 0.1, 0.0


def crinkle(c, n):
    return np.zeros((C.NV, C.NU), np.float32), np.full((C.NV, C.NU), 0.5, np.float32)


C.crinkle = crinkle


def grow(rng, sh, n, L, P, kink, spread):
    w = C.even_directions(rng, sh, n) @ sh.M
    base = w * C.radial(sh.c, w @ sh.M.T)[:, None]
    nrm = sh.normal(w @ sh.M.T) @ sh.M
    L = L * (0.75 + 0.55 * C.smooth(-1, 1, w @ AXIS))
    out = C.unit(nrm + SWEEP * AXIS + spread * rng.normal(size=w.shape))
    a = C.unit(np.cross(out, rng.normal(size=w.shape)))
    b = np.cross(out, a)
    s = np.linspace(0, 1, P)[None]
    ph = rng.random((n, 1)) * 2 * math.pi
    turns = rng.uniform(0.6, 1.5, (n, 1))
    p = base[:, None] + out[:, None] * (L[:, None] * s)[..., None] \
        + a[:, None] * (kink[:, None] * s * np.sin(2 * math.pi * turns * s + ph))[..., None] \
        + b[:, None] * (kink[:, None] * s * np.cos(2 * math.pi * turns * s + ph) * 0.7)[..., None]
    # (and bent further that way towards their tips)
    p = p + AXIS[None, None] * (0.25 * L[:, None] * s ** 2)[..., None]
    return p, w


def build():
    rng = np.random.default_rng(SEED)
    sh = C.Shell(0)
    out = {}
    lengths = dict(down=(0.8, 1.3), guard=(1.2, 1.8), tuft=(1.6, 2.3))
    kinks = dict(down=(0.05, 0.22), guard=(0.12, 0.4), tuft=(0.05, 0.3))
    for kind in C.KINDS:
        n = C.COUNT[kind]
        p, w = grow(rng, sh, n, rng.uniform(*lengths[kind], n), C.POINTS[kind], rng.uniform(*kinks[kind], n), 0.22 if kind != "tuft" else 0.12)
        tone = 0.08 * C.smooth(-0.3, 0.6, C.noise(w * 2.2 + 3, 606)) + 0.06 * rng.random(n)
        out[kind], out[f"tone_{kind}"], out[f"tip_{kind}"] = p.astype(np.float32), tone.astype(np.float32), np.zeros(n, np.float32)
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


def parts():
    return []


STAR = 9000
SHOTS = (("front", (0.2, 0.12, 1), 17.0, (0, 0.5, 0), (-6.0, -3.0, 5.0)), ("close", (0.25, 0.1, 1), 9.0, (0, 0.6, 0.6), (-6.0, -3.0, 5.0)),
         ("rim", (0.2, 0.12, 1), 17.0, (0, 0.5, 0), (5.0, 1.0, -6.0)), ("end", (0.3, 1, 0.4), 17.0, (0, 0.5, 0), (-6.0, -3.0, 5.0)))


def views(n, seed):
    """From every side; most take in all of it, the rest come close. Lamps anywhere round it."""
    rng = np.random.default_rng(seed)
    out = []
    for i in range(n):
        way = C.unit(rng.normal(size=3))
        if rng.random() < 0.6:
            r, target = rng.uniform(14.0, 18.0), np.array([0, 0.5, 0]) + rng.normal(0, 0.3, 3)
        else:
            r, target = rng.uniform(7.0, 10.5), np.array([0, 0.5, 0]) + rng.normal(0, 1.0, 3)
        eye = target + way * r
        lights = []
        while len(lights) < LIGHTS:
            d = C.unit(rng.normal(size=3))
            if all(d @ o < 0.6 for o in lights):
                lights.append(d)
        out.append(dict(eye=eye.tolist(), target=target.tolist(), lights=[l.tolist() for l in lights]))
    return out


if __name__ == "__main__":
    _, sets = load()
    for k, v in sets.items():
        length = np.linalg.norm(np.diff(v, axis=1), axis=-1).sum(1)
        print(f"{k:6s} {v.shape}  length {length.min():.2f}..{length.mean():.2f}..{length.max():.2f}  reach {np.linalg.norm(v, axis=-1).max():.2f}")
    print(f"{sum(len(v) for v in sets.values())} fibres, {sum(v.shape[0] * v.shape[1] for v in sets.values()) / 1e6:.3f}M points")
