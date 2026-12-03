# /usr/bin/python3 blender/grade.py in.png out.jpg [strength]
# Film-ish finish for the Cycles render: bloom from the highlights, warm highlights / teal-green shadows, vignette, grain.
import sys
import numpy as np
from PIL import Image, ImageFilter

src, dst = sys.argv[1], sys.argv[2]
k = float(sys.argv[3]) if len(sys.argv) > 3 else 1.0

im = Image.open(src)
a = np.asarray(im).astype(np.float32)
a = a / (65535.0 if a.max() > 255 else 255.0)
a = a[..., :3]
H, W, _ = a.shape

# bloom: blurred highlights at two radii, added back
hi = np.clip((a - 0.55) / 0.45, 0, 1) ** 2 * a


def blur(x, r):
    out = []
    for c in range(3):
        ch = Image.fromarray((np.clip(x[..., c], 0, 1) * 255).astype(np.uint8))
        out.append(np.asarray(ch.filter(ImageFilter.GaussianBlur(r))).astype(np.float32) / 255)
    return np.stack(out, -1)


bloom = 0.55 * blur(hi, W * 0.012) + 0.45 * blur(hi, W * 0.045)
a = a + k * 0.35 * bloom * np.array([1.0, 0.85, 0.6])

# split tone by luminance
L = (a @ np.array([0.2126, 0.7152, 0.0722]))[..., None]
shadow = np.array([0.93, 1.0, 1.02])
light = np.array([1.06, 1.0, 0.88])
t = np.clip(L * 1.6, 0, 1)
a = a * (shadow * (1 - t) + light * t) ** k

# gentle S-curve
a = np.clip(a, 0, 1)
a = a + k * 0.12 * (a - a * a) * (2 * a - 1) * -1  # lift mids, hold ends
a = np.clip(a, 0, 1)

# vignette
y, x = np.mgrid[0:H, 0:W]
r = np.hypot((x - W / 2) / (W / 2), (y - H / 2) / (H / 2))
a = a * (1 - k * 0.28 * np.clip(r - 0.45, 0, 1) ** 1.6)[..., None]

# grain
rng = np.random.default_rng(1)
a = a + k * rng.normal(0, 0.008, a.shape) * (0.5 + 0.5 * (1 - L))

Image.fromarray((np.clip(a, 0, 1) * 255 + 0.5).astype(np.uint8)).save(dst, quality=94)
print("graded", dst)
