# /usr/bin/python3 tools/regions.py a.png [b.png ...]: linear region means of sRGB-encoded shots (the page's ?only=lit/amb)
import sys
import numpy as np
from PIL import Image
R = dict(leaves_left=(600, 1000, 0, 250), leaves_right=(600, 1000, 800, 1024), behind_nest=(150, 330, 300, 750), nest=(420, 620, 350, 700))
for f in sys.argv[1:]:
    a = np.asarray(Image.open(f).convert("RGB")).astype(np.float64) / 255
    a = np.where(a <= 0.04045, a / 12.92, ((a + 0.055) / 1.055) ** 2.4)
    s = a.shape[0] / 1024
    print(f.rsplit("/", 1)[-1])
    for k, (y0, y1, x0, x1) in R.items():
        print(f"   {k:13s} {a[int(y0*s):int(y1*s), int(x0*s):int(x1*s)].reshape(-1, 3).mean(0).round(4)}")
