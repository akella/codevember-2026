# Pixel-art finish for a low-resolution render (run inside Blender's Python, which has OpenImageIO and numpy):
#   blender -b --factory-startup --python blender/pixel.py -- in.png in.exr out.png [k colours outline]
# in.png: the render through the view transform; in.exr: the same frame as multilayer EXR, for its depth (Z) pass.
# A palette of `colours` from the frame itself (k-means) plus fixed lava colours so the glow keeps its oranges; every
# pixel snaps to it; a pixel nearer than a neighbour by more than a few percent of its depth is a silhouette and gets a
# darker shade of its own colour (a soft outline); then k x nearest-neighbour upscale.
import sys, os
import numpy as np
import OpenImageIO as oiio

argv = sys.argv[sys.argv.index("--") + 1:]
PNG, EXR, OUT = argv[:3]
K = int(argv[3]) if len(argv) > 3 else 4
NC = int(argv[4]) if len(argv) > 4 else 28
OUTL = float(argv[5]) if len(argv) > 5 else 0.5
JUMP = float(os.environ.get("PIXJUMP", "1.25"))  # a silhouette: the neighbour is this much farther
SAT = float(os.environ.get("PIXSAT", "1.25"))


def read(p):
    im = oiio.ImageInput.open(p)
    spec = im.spec()
    px = im.read_image(format=oiio.FLOAT)
    names = list(spec.channelnames)
    im.close()
    return np.asarray(px).reshape(spec.height, spec.width, spec.nchannels), names


rgb, _ = read(PNG)
rgb = rgb[..., :3]
# a little more colour before the palette (pixel art lives on clear hues)
lum = (rgb * np.array([0.3, 0.55, 0.15])).sum(-1, keepdims=True)
rgb = np.clip(lum + (rgb - lum) * SAT, 0, 1)
H, W = rgb.shape[:2]
z = None
if os.path.exists(EXR):
    ex, names = read(EXR)
    zi = next((i for i, n in enumerate(names) if n.endswith(".Z") or n.endswith("Depth.Z") or n == "Z"), 0)
    if zi is not None:
        z = ex[..., zi]

# palette: k-means on the frame (weighted towards hue differences a little), then the lava's own colours
LAVA = np.array([[0.30, 0.03, 0.02], [0.62, 0.08, 0.03], [0.92, 0.28, 0.05], [1.0, 0.55, 0.12], [1.0, 0.85, 0.45], [0.04, 0.035, 0.035]])
X = rgb.reshape(-1, 3)
rs = np.random.default_rng(1)
C = X[rs.choice(len(X), NC, replace=False)].copy()
for it in range(25):
    d = ((X[:, None, :] - C[None]) ** 2).sum(-1)
    lab = d.argmin(1)
    for c in range(NC):
        m = lab == c
        if m.any():
            C[c] = X[m].mean(0)
P = np.concatenate([C, LAVA], 0)
if os.environ.get("PIXPAL"):  # the palette, for helix.html
    import json
    json.dump(np.round(P, 4).tolist(), open(os.environ["PIXPAL"], "w"))
# ordered (Bayer 4x4) dithering: a fixed threshold pattern added before snapping, so gradients become checker patterns
DITH = float(os.environ.get("PIXDITHER", "0"))
if DITH > 0:
    B4 = np.array([[0, 8, 2, 10], [12, 4, 14, 6], [3, 11, 1, 9], [15, 7, 13, 5]]) / 16.0 - 0.47
    th = np.tile(B4, (H // 4 + 1, W // 4 + 1))[:H, :W]
    X = (rgb + DITH * th[..., None] * (0.15 + rgb)).reshape(-1, 3)
d = ((X[:, None, :] - P[None]) ** 2 * np.array([1.0, 1.3, 0.7])).sum(-1)
Q = P[d.argmin(1)].reshape(H, W, 3)

# outlines where the depth jumps (the nearer pixel of the pair carries the line)
if z is not None and OUTL > 0:
    z = np.where(np.isfinite(z) & (z < 1e9), z, 1e4)
    edge = np.zeros((H, W), bool)
    for dy, dx in ((0, 1), (1, 0), (0, -1), (-1, 0)):
        zn = np.roll(np.roll(z, dy, 0), dx, 1)
        edge |= zn > z * JUMP + 0.3
    edge[0, :] = edge[-1, :] = False
    edge[:, 0] = edge[:, -1] = False
    Q = np.where(edge[..., None], Q * OUTL, Q)

big = np.repeat(np.repeat(Q, K, 0), K, 1)
o = oiio.ImageOutput.create(OUT)
o.open(OUT, oiio.ImageSpec(W * K, H * K, 3, oiio.UINT8))
o.write_image(np.clip(big, 0, 1).astype(np.float32))
o.close()
print("pixel", W, H, "x", K, "palette", len(P), "->", OUT)
