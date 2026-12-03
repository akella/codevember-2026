# blender -b --factory-startup -P blender/passes.py -- renders/passes.exr : region means of Cycles' light passes
import sys
import numpy as np
import OpenImageIO as oiio

path = sys.argv[sys.argv.index("--") + 1]
inp = oiio.ImageInput.open(path)
layers = {}
k = 0
while inp.seek_subimage(k, 0):
    spec = inp.spec()
    name = spec.channelnames[0].split(".")[1]
    layers[name] = inp.read_image(k, 0, 0, 3, oiio.FLOAT).reshape(spec.height, spec.width, 3)
    H = spec.height
    k += 1
def get(p):
    return layers[{"DiffuseCol": "Diffuse Color", "DiffuseDir": "Diffuse Direct", "DiffuseInd": "Diffuse Indirect", "GlossyCol": "Glossy Color", "GlossyDir": "Glossy Direct", "GlossyInd": "Glossy Indirect", "TransmissionCol": "Transmission Color", "TransmissionDir": "Transmission Direct", "TransmissionInd": "Transmission Indirect", "VolumeDir": "Volume Direct", "VolumeInd": "Volume Indirect", "Env": "Environment", "Combined": "Combined"}[p]]
R = dict(leaves_left=(600, 1000, 0, 250), leaves_right=(600, 1000, 800, 1024), behind_nest=(150, 330, 300, 750), nest=(420, 620, 350, 700))
P = {}
for k in ("Diffuse", "Glossy", "Transmission"):
    col = get(f"{k}Col")
    P[k + " direct"] = get(f"{k}Dir") * col
    P[k + " indirect"] = get(f"{k}Ind") * col
P["Volume"] = get("VolumeDir") + get("VolumeInd")
P["Env"] = get("Env")
P["Combined"] = get("Combined")
for name, (y0, y1, x0, x1) in R.items():
    s = H / 1024
    sl = (slice(int(y0 * s), int(y1 * s)), slice(int(x0 * s), int(x1 * s)))
    print(name)
    for k, v in P.items():
        m = v[sl].reshape(-1, 3).mean(0)
        print(f"   {k:22s} {m.round(4)}")
