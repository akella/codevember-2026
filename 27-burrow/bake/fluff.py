"""The burrow's creature: a round ball of white cotton fluff, blushing, with big glossy eyes, a tiny nose and a
":3" mouth, and on its crown a spray of thin pink stalks that branch and end in fuzzy pink bobbles.

A subject module for the cocoon bake (as christmasxp's puff.py, whose pipeline this is): the body is one of
cocoon.py's star-shaped shells, so everything that bake knows about a shell's (u, v) carries over. Import it
before anything else reads cocoon.py: it changes what that holds.

Coordinates are three.js's (y up, the face looks along +z). A unit is the skin's radius; the fluff stands
about half a unit off it. It sits on the ground at y = GROUND.

  down    70000 short hairs standing off the skin: the undercoat that hides it
  guard   62000 long soft ones, standing out, curling a little: the cotton
  wisp     6000 longer, finer, frizzier: the halo at the outline
  stalk      30 thin pink stems and their branches, from the crown
  bob     10000 hairs in fuzzy balls at the ends of the stalks (and a few buds along them)

  uv run --with numpy fluff.py          builds data/fluff.npz and prints what is in it
"""

import math
import os

import numpy as np

import cocoon as C

NAME = "fluff"
SNOW = True
GROUND = -0.94
C.COCOONS[:] = [dict(c=(0.0, 0.0, 0.0), a=(0.0, -1.0, 0.0), A=1.04, B=1.0, p=2.0, wave=0.1, high=0.0, ring=1.0, pupa=0.0)]
C.NU, C.NV = 256, 128
C.KINDS = ("down", "guard", "wisp", "stalk", "bob")
C.COUNT = dict(down=70_000, guard=62_000, wisp=6_000, stalk=0, bob=0)     # stalks and bobs: as many as grow
C.POINTS = dict(down=4, guard=7, wisp=8, stalk=16, bob=4)
C.RADIUS = dict(down=0.0026, guard=0.0026, wisp=0.0017, stalk=0.0115, bob=0.0021)
TAPER = dict(down=(0.72, 1.6), guard=(0.72, 1.6), wisp=(0.8, 1.2), stalk=(0.35, 2.0), bob=(0.55, 1.4))
SEED = 27

# what train_hero.py asks of a subject
LIGHTS = 4
KNOTS = dict(down=2, guard=3, wisp=3, stalk=6, bob=2)
ON = C.KINDS
OFF = 3.0
FINE = (256, 512)
SHARE = {"fibre": 0.95, "shell": 0.05}

# colours (render_puff.py reads these): `tone` mixes white to pink
WHITE, WARM = (0.94, 0.925, 0.93), (0.90, 0.36, 0.48)
FLOOR = (0.93, 0.66, 0.74)
LOOK = os.environ.get("LOOK", "")       # for the look pictures only: "ref" lights it as the reference; "pink" also pinkens the fur
if LOOK == "pink":
    WHITE = (0.95, 0.86, 0.89)
HAIR = dict(roughness=0.55, radial=0.85)
STEMS = ("stalk", "bob")                # drawn as a pink surface, not as hair

# the face, as world directions from the middle
FACE = C.unit(np.array([0.0, -0.10, 1.0]))
EYES = [C.unit(np.array([sx * 0.34, -0.07, 0.94])) for sx in (-1.0, 1.0)]
EYE_RADIUS, EYE_SUNK = 0.165, -0.06          # (sunk < 0: it stands out of the skin, into the short fur round it)
NOSE = C.unit(np.array([0.0, -0.165, 1.0]))
CHEEKS = [C.unit(np.array([sx * 0.56, -0.25, 0.80])) for sx in (-1.0, 1.0)]
CROWN = C.unit(np.array([0.0, 1.0, -0.12]))


def crinkle(c, n):
    """Skin has no relief."""
    return np.zeros((C.NV, C.NU), np.float32), np.full((C.NV, C.NU), 0.5, np.float32)


C.crinkle = crinkle


def angle(w, to):
    return np.arccos(np.clip(w @ to, -1, 1))


def eye_angle(w):
    return np.minimum.reduce([angle(w, e) for e in EYES])


def face(w):
    """(may grow here, how long the fur is: 0..1). Bare on the eyes; short over the face, shortest round the eyes
    and the nose; full a way off."""
    near = eye_angle(w)
    bare = near > 0.150
    short = 0.20 + 0.80 * np.minimum.reduce([C.smooth(0.14, 0.44, near), C.smooth(0.03, 0.30, angle(w, NOSE)), 0.32 + 0.68 * C.smooth(0.40, 0.95, angle(w, FACE))])
    return bare, short


def grow(rng, sh, w, flow, L, e0, e1, P, curl):
    """Hairs [n, P, 3] from world root directions w: they leave the skin at e0 above it and lean over to e1,
    heading along `flow` (world), wandering by `curl`."""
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


def keep_out(sh, p, eyes=True):
    """No hair inside the body, the eyes, or under the ground."""
    r = np.linalg.norm(p, axis=-1)
    w = p / r[..., None]
    need = C.radial(sh.c, w @ sh.M.T) + 0.004
    p = w * np.maximum(r, need)[..., None]
    if eyes:
        for c in eye_centres(sh):
            v = p - c
            dist = np.linalg.norm(v, axis=-1)
            inside = dist < EYE_RADIUS + 0.006
            p[inside] = c + v[inside] / dist[inside][:, None] * (EYE_RADIUS + 0.006)
    p[..., 1] = np.maximum(p[..., 1], GROUND + 0.012)
    return p


def eye_centres(sh):
    return [d * (C.radial(sh.c, d @ sh.M.T) - EYE_SUNK) for d in EYES]


def roots(rng, sh, n, weight):
    """World directions spread evenly over the skin that is above the ground, by `weight` of a world direction."""
    own = lambda d: weight(d @ sh.M) * ((d @ sh.M)[..., 1] * C.radial(sh.c, d) > GROUND - 0.03)
    return C.even_directions(rng, sh, n, own) @ sh.M


def flow_field(rng, w, wild):
    """Mostly any way (cotton has no lie), a little down and back from the face, turning slowly."""
    away = -(FACE - (w @ FACE)[:, None] * w)
    return C.unit(away) * 0.45 + np.array([0.0, -0.30, 0.0]) + 0.55 * C.noise3(w * 2.3 + 5, 311) + wild * rng.normal(size=w.shape)


def down(rng, sh, n):
    w = roots(rng, sh, n, lambda w: face(w)[0] * 1.0)
    _, short = face(w)
    L = (0.13 + 0.12 * rng.random(n)) * (0.40 + 0.60 * short)
    p = grow(rng, sh, w, flow_field(rng, w, 1.2), L, rng.uniform(1.1, 1.45, n), rng.uniform(0.6, 1.1, n), C.POINTS["down"], rng.uniform(0.3, 1.1, n))
    return keep_out(sh, p), w


def guard(rng, sh, n):
    w = roots(rng, sh, n, lambda w: face(w)[0] * (0.35 + 0.65 * C.smooth(0.15, 0.42, eye_angle(w))))
    _, short = face(w)
    # fuller low on the cheeks and the flanks than on the crown, in soft swells
    full = 1.0 + 0.12 * C.smooth(0.3, -0.5, w[:, 1]) + 0.16 * C.noise(w * 2.8 + 3, 402)
    L = (0.36 + 0.22 * rng.random(n) ** 1.2) * full * short
    P = C.POINTS["guard"]
    p = grow(rng, sh, w, flow_field(rng, w, 0.9), L, rng.uniform(1.0, 1.4, n), rng.uniform(0.45, 1.0, n), P, rng.uniform(0.3, 0.9, n))
    # soft tufts: each hair leans a little on the nearest of a few thousand, towards its tip
    lead = min(3000, n // 6)
    near = np.concatenate([(w[a:a + 4096] @ w[:lead].T).argmax(1) for a in range(0, n, 4096)])
    s = np.linspace(0, 1, P)[None, :, None]
    base = p[:, :1]
    target = p[near] + (base - base[near]) * (1 - 0.7 * s ** 0.8)
    pull = (rng.uniform(0.1, 0.45, (n, 1, 1)) * s ** 1.3) * (near != np.arange(n))[:, None, None]
    return keep_out(sh, p * (1 - pull) + target * pull), w


def wisp(rng, sh, n):
    w = roots(rng, sh, n, lambda w: face(w)[0] * C.smooth(0.25, 0.7, eye_angle(w)))
    _, short = face(w)
    L = (0.50 + 0.28 * rng.random(n)) * short
    P = C.POINTS["wisp"]
    p = grow(rng, sh, w, flow_field(rng, w, 1.6), L, rng.uniform(1.15, 1.5, n), rng.uniform(0.7, 1.3, n), P, rng.uniform(0.6, 1.6, n))
    # frizz towards the tip
    s = np.linspace(0, 1, P)[None, :, None]
    p = p + np.cumsum(rng.normal(0, 0.012, (n, P, 3)), 1) * s
    return keep_out(sh, p), w


# ------------------------------------------------------------------ stalks

def bezier(p0, p1, p2, p3, P):
    s = np.linspace(0, 1, P)[:, None]
    return (1 - s) ** 3 * p0 + 3 * (1 - s) ** 2 * s * p1 + 3 * (1 - s) * s ** 2 * p2 + s ** 3 * p3


def stalks(rng, sh):
    """The stems, as lines of POINTS["stalk"], and where their bobbles go, with radii. Seven from the crown,
    leaning out more the further from its middle; most branch once; some carry a bud."""
    P = C.POINTS["stalk"]
    lines, bobs = [], []
    up = np.array([0.0, 1.0, 0.0])
    # where they rise from, in a loose ring round the crown and one in the middle
    spots = [(0.3, 0.06, 1.45)] + [(a, 0.36 + 0.10 * rng.random(), 1.30 - 0.30 * rng.random()) for a in np.linspace(0, 2 * math.pi, 8)[:-1] + rng.uniform(-0.3, 0.3, 7)]
    spots += [(a, 0.55, 0.70) for a in (0.9, 3.9)]
    for k, (az, tilt, length) in enumerate(spots):
        side = np.array([math.sin(az), 0.0, math.cos(az)])
        w = C.unit(CROWN * math.cos(tilt) + side * math.sin(tilt))
        root = w * (C.radial(sh.c, w @ sh.M.T) - 0.01)
        out = C.unit(w + side * (0.5 + 1.2 * tilt))
        L = length * rng.uniform(0.9, 1.08)
        twist = C.unit(np.cross(up, side) + 1e-6) * rng.uniform(-0.18, 0.18)
        tip = root + C.unit(up * 1.0 + side * (0.15 + 1.9 * tilt) + twist) * L
        line = bezier(root, root + w * L * 0.42, tip - C.unit(up + side * 0.9 * tilt + twist * 2) * L * 0.38, tip, P)
        lines.append(line)
        bobs.append((tip, rng.uniform(0.078, 0.095) if length > 0.8 else 0.065))
        # a branch, from a little past halfway, leaning off to a side, and a bud on a short spur
        if length > 0.8:
            for j in range(1 + (rng.random() < 0.45)):
                s0 = rng.uniform(0.42, 0.72)
                at = int(s0 * (P - 1))
                b0 = line[at]
                along = C.unit(line[at + 1] - line[at - 1])
                off = C.unit(np.cross(along, rng.normal(size=3)))
                bl = L * rng.uniform(0.26, 0.42)
                bt = b0 + C.unit(along * 0.75 + off * 0.75 + side * 0.3) * bl
                lines.append(bezier(b0, b0 + along * bl * 0.4, bt - C.unit(along + off * 0.3) * bl * 0.35, bt, P))
                bobs.append((bt, rng.uniform(0.055, 0.072)))
            if rng.random() < 0.6:
                at = int(rng.uniform(0.25, 0.5) * (P - 1))
                b0 = line[at]
                along = C.unit(line[at + 1] - line[at - 1])
                off = C.unit(np.cross(along, rng.normal(size=3)))
                bt = b0 + C.unit(along * 0.5 + off) * rng.uniform(0.07, 0.11)
                lines.append(bezier(b0, b0 + along * 0.03, bt - off * 0.03, bt, P))
                bobs.append((bt, rng.uniform(0.03, 0.038)))
    return np.array(lines), bobs


def bobbles(rng, bobs, most=520):
    """Fuzzy balls: short hairs from a small core out to the bobble's radius, a little curled; denser per area as
    they get smaller, so the small ones are not see-through."""
    P = C.POINTS["bob"]
    parts = []
    for c, r in bobs:
        n = int(most * (r / 0.075) ** 1.5)
        d = C.unit(rng.normal(size=(n, 3)))
        core = r * 0.35
        L = r * rng.uniform(0.55, 0.85, n)
        bend = C.unit(np.cross(d, rng.normal(size=(n, 3)))) * rng.uniform(0.0, 0.5, (n, 1))
        s = np.linspace(0, 1, P)[None, :, None]
        p = c + d[:, None] * core + (d[:, None] + bend[:, None] * s) * (L[:, None, None] * s)
        parts.append(p)
    return np.concatenate(parts)


def build():
    rng = np.random.default_rng(SEED)
    sh = C.Shell(0)
    out = {}
    lines, bobs = stalks(rng, sh)
    made = {"down": down(rng, sh, C.COUNT["down"]), "guard": guard(rng, sh, C.COUNT["guard"]), "wisp": wisp(rng, sh, C.COUNT["wisp"])}
    bp = bobbles(rng, bobs)
    made["stalk"] = (lines, C.unit(lines[:, 0]))
    made["bob"] = (bp, C.unit(bp[:, 0]))
    for kind in C.KINDS:
        p, w = made[kind]
        if kind in ("down", "guard", "wisp"):
            # a breath of pink low down and in soft patches, the cheeks blushing, the tips of the wisps paler
            blush = np.maximum.reduce([C.smooth(0.34, 0.08, angle(w, c)) for c in CHEEKS])
            tone = 0.10 * C.smooth(0.0, -0.8, w[:, 1]) + 0.06 * C.smooth(-0.2, 0.7, C.noise(w * 2.1 + 9, 501)) + 0.80 * blush + 0.04 * rng.random(len(w))
        elif kind == "stalk":
            tone = np.full(len(p), 0.86)
        else:
            tone = rng.uniform(0.55, 0.80, len(p))
        # shuffled: any first part of a kind is an even thinning of it, for the page to draw fewer far away
        order = rng.permutation(len(p)) if kind not in ("stalk",) else np.arange(len(p))
        out[kind], out[f"tone_{kind}"], out[f"tip_{kind}"] = p[order].astype(np.float32), tone[order].astype(np.float32), np.zeros(len(p), np.float32)
    out["bob_at"] = np.array([np.r_[c, r] for c, r in bobs], np.float32)
    return out


def load():
    """(shells, fibres by kind), as cocoon.load."""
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
    """What sits on the body and is no fur (not learnt; the page draws these itself)."""
    sh = C.Shell(0)
    out = [dict(name=f"eye{i}", kind="eye", at=c, way=C.unit(EYES[i] + np.array([0, 0.02, 0.15])), radius=EYE_RADIUS, flat=0.92,
                colour=(0.008, 0.003, 0.004), iris=(0.10, 0.022, 0.03), rough=0.03) for i, c in enumerate(eye_centres(sh))]
    nose_at = NOSE * (C.radial(sh.c, NOSE @ sh.M.T) + 0.115)
    out.append(dict(name="nose", kind="nose", at=nose_at, way=NOSE, radius=0.03, flat=0.55, colour=(0.035, 0.02, 0.02), rough=0.3))
    return out


def mouth():
    """The ":3" under the nose: two small arcs meeting under it, as a line of points."""
    sh = C.Shell(0)
    t = np.linspace(-1, 1, 25)
    x = 0.075 * t
    y = -0.235 - 0.024 * np.sin(np.abs(t) * math.pi)
    d = C.unit(np.stack([x, y, np.ones_like(t)], -1))
    return d * (C.radial(sh.c, d @ sh.M.T) + 0.105)[:, None]


def views(n, seed):
    """From above the ground, all round: a third take in all of it, the rest come close (half of them the face)."""
    rng = np.random.default_rng(seed)
    out = []
    for i in range(n):
        az = rng.uniform(0, 2 * math.pi) if rng.random() < 0.6 else rng.normal(0, 0.7)
        el = math.radians(2 + 70 * rng.random() ** 1.7)
        way = np.array([math.sin(az) * math.cos(el), math.sin(el), math.cos(az) * math.cos(el)])
        kind = rng.random()
        if kind < 0.35:
            r, target = rng.uniform(7.0, 10.0), np.array([0, 0.5, 0]) + rng.normal(0, 0.2, 3)
        elif kind < 0.72:
            r, target = rng.uniform(3.8, 5.8), np.array([0, 0.3, 0]) + rng.normal(0, 0.5, 3)
        else:
            r, target = rng.uniform(2.2, 3.4), way * 0.7 + rng.normal(0, 0.4, 3)
            if rng.random() < 0.3:
                target = np.array([0, 1.6, 0]) + rng.normal(0, 0.35, 3)       # the stalks
        target[1] = max(target[1], GROUND + 0.25)
        eye = target + way * r
        eye[1] = max(eye[1], GROUND + 0.25)
        lights = []
        while len(lights) < LIGHTS:
            d = C.unit(rng.normal(size=3))
            if d[1] > 0.02 and all(d @ o < 0.6 for o in lights):
                lights.append(d)
        out.append(dict(eye=eye.tolist(), target=target.tolist(), lights=[l.tolist() for l in lights]))
    return out


# ------------------------------------------------------------------ the look pictures (render_puff.py look)

SHOTS = (("front", (0.0, 0.10, 1), 9.0, (0, 0.45, 0)), ("three", (0.55, 0.16, 1), 9.0, (0, 0.45, 0)),
         ("face", (0.1, 0.05, 1), 4.6, (0, -0.05, 0.4)), ("rim", (-0.7, 0.12, -0.45), 9.0, (0, 0.45, 0)))


def look_lights(scene, R):
    import bpy

    """The reference's light: a pink haze all round, a soft warm-white key high behind on the left, a rosy fill."""
    if LOOK:
        # harder: a smaller key further behind, so the outline glows and the front falls off; less fill; a deep pink room and floor
        key = R.area_light(scene, "key", 3.5, 3800, (1.0, 0.95, 0.94))
        R.aim(key, C.unit(np.array([-0.45, 0.62, -0.75])) * 10, (0, 0.3, 0))
        fill = R.area_light(scene, "fill", 9.0, 140, (1.0, 0.75, 0.84))
        R.aim(fill, C.unit(np.array([0.45, 0.25, 1.0])) * 10, (0, 0.2, 0))
        floor = bpy.data.materials.get("snow")
        if floor:
            next(n for n in floor.node_tree.nodes if n.type == "BSDF_PRINCIPLED").inputs["Base Color"].default_value = (0.95, 0.48, 0.62, 1)
        return dict(sky=0.75, sky_colour=(1.0, 0.66, 0.78))
    key = R.area_light(scene, "key", 7.0, 2600, (1.0, 0.96, 0.95))
    R.aim(key, C.unit(np.array([-0.55, 0.75, -0.55])) * 10, (0, 0.3, 0))
    fill = R.area_light(scene, "fill", 9.0, 420, (1.0, 0.82, 0.88))
    R.aim(fill, C.unit(np.array([0.45, 0.25, 1.0])) * 10, (0, 0.2, 0))
    return dict(sky=0.9, sky_colour=(1.0, 0.84, 0.88))


if __name__ == "__main__":
    _, sets = load()
    for k, v in sets.items():
        length = np.linalg.norm(np.diff(v, axis=1), axis=-1).sum(1)
        print(f"{k:6s} {v.shape}  length {length.min():.2f}..{length.mean():.2f}..{length.max():.2f}  reach {np.linalg.norm(v, axis=-1).max():.2f}")
    print(f"{sum(len(v) for v in sets.values())} fibres, {sum(v.shape[0] * v.shape[1] for v in sets.values()) / 1e6:.2f}M points")
