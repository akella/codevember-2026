# blender -b --factory-startup -P blender/pano_web.py -- in.exr out.webp
# The far panorama for the page: linear radiance, log-encoded into 8 bits with dither, y = log(1 + x/X0) / log(1 + K/X0).
import bpy, sys, subprocess, os
import numpy as np

X0, K = 0.02, 16.0
src, dst = sys.argv[sys.argv.index("--") + 1:][:2]
im = bpy.data.images.load(os.path.abspath(src))
w, h = im.size
a = np.empty(w * h * 4, np.float32)
im.pixels.foreach_get(a)
a = a.reshape(h, w, 4)[::-1, :, :3]  # top row first
y = np.log1p(np.clip(a, 0, K) / X0) / np.log1p(K / X0)
rng = np.random.default_rng(1)
y = y * 255 + rng.uniform(-0.5, 0.5, y.shape) + rng.uniform(-0.5, 0.5, y.shape)  # triangular dither
q = np.clip(np.round(y), 0, 255).astype(np.uint8)
print("max radiance", float(a.max()), "mean", float(a.mean()))
# irradiance as 9 spherical harmonics (Ramamoorthi & Hanrahan), already convolved with the cosine lobe.
# Directions as the panorama is: centre of the picture +y, right +x, top +z.
import json
st = 4
b = a[::st, ::st]
hh, ww = b.shape[:2]
lat = (0.5 - (np.arange(hh) + 0.5) / hh) * np.pi
lon = ((np.arange(ww) + 0.5) / ww - 0.5) * 2 * np.pi
LON, LAT = np.meshgrid(lon, lat)
x, y, z = np.cos(LAT) * np.sin(LON), np.cos(LAT) * np.cos(LON), np.sin(LAT)
dw = (2 * np.pi / ww) * (np.pi / hh) * np.cos(LAT)
Y = [0.282095 + 0 * x, 0.488603 * y, 0.488603 * z, 0.488603 * x, 1.092548 * x * y, 1.092548 * y * z, 0.315392 * (3 * z * z - 1), 1.092548 * x * z, 0.546274 * (x * x - y * y)]
A = [np.pi] + [2 * np.pi / 3] * 3 + [np.pi / 4] * 5
sh = [(A[i] * (b * (Y[i] * dw)[..., None]).sum((0, 1))).tolist() for i in range(9)]
json.dump(dict(x0=X0, k=K, sh=sh), open(os.path.splitext(dst)[0] + ".json", "w"))
print("sh", [round(v, 3) for v in sh[0]])
ppm = dst + ".ppm"
with open(ppm, "wb") as f:
    f.write(f"P6 {w} {h} 255\n".encode())
    f.write(q.tobytes())
subprocess.run(["magick", ppm, "-quality", "90", "-define", "webp:method=6", dst], check=True)
os.remove(ppm)
print("wrote", dst, round(os.path.getsize(dst) / 1e6, 2), "MB")
