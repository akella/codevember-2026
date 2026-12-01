# blender -b -P blender/bloom.py -- in.png out.png [strength] : a glow around the bright parts (multi-scale blur added back), after the view transform
import bpy, sys
import numpy as np
a_, b_ = sys.argv[sys.argv.index("--") + 1:][:2]
s = float(sys.argv[-1]) if len(sys.argv[sys.argv.index("--") + 1:]) > 2 else 0.5
img = bpy.data.images.load(a_)
w, h = img.size
px = np.array(img.pixels[:], dtype=np.float32).reshape(h, w, 4)
lin = px[..., :3] ** 2.2
bright = np.clip(lin - 0.2, 0, None)
def blur(x, r):
    # separable gaussian by FFT-free cumulative box passes
    for _ in range(3):
        for ax in (0, 1):
            k = max(1, int(r * 0.9))
            c = np.cumsum(np.pad(x, [(k + 1, k) if i == ax else (0, 0) for i in range(3)], mode="edge"), axis=ax)
            sl = lambda a, b: tuple(slice(a, b) if i == ax else slice(None) for i in range(3))
            n = x.shape[ax]
            x = (c[sl(2 * k + 1, 2 * k + 1 + n)] - c[sl(0, n)]) / (2 * k + 1)
    return x
glow = sum(blur(bright, r) * wt for r, wt in ((3, 1.0), (9, 0.8), (27, 0.7), (81, 0.6)))
o = np.clip(lin + glow * s, 0, 1) ** (1 / 2.2)
px[..., :3] = o
out = bpy.data.images.new("o", w, h, alpha=False)
out.pixels = px.ravel().tolist()
out.filepath_raw = b_
out.file_format = "PNG"
out.save()
