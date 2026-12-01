# blender -b --factory-startup --python blender/splitmix.py -- base out.png [veil0 veil1 d0 d1 rays blur warm]
# Re-blend the split renders of helix.py (LOOK split): base_clear.exr (no volumes), base_hazy.exr, base_depth.exr.
#   veil: how much of the haze's smooth light (the pale veil) to keep, veil0 near .. veil1 beyond d1 (depth d0..d1 m)
#   rays: how much of its fine detail (the shafts: the haze's extra light minus its blur over `blur` px) to keep near
#   warm: tint of the shafts towards gold
# GRADES='[{...}, ...]' (env) writes one PNG per grade, out_<i>.png, each a dict of (all optional):
#   mix: [veil0 veil1 d0 d1 rays blur warm]   overrides the blend
#   exp: stops; sat: saturation (1 = as is); vib: extra saturation for the dull colours only
#   con: contrast in log space around 0.18; shadow/high: [r,g,b] gains for the dark / bright end (split toning)
#   green: [r,g,b] gain where the colour is green (pushes the foliage towards chartreuse), look: AgX look name
import sys, os, json, numpy as np, bpy
import OpenImageIO as oiio
a = sys.argv[sys.argv.index("--") + 1:]
base, out = a[0], a[1]
MIX = [float(x) for x in (a[2:9] if len(a) > 8 else (0.15, 1.0, 18, 32, 1.2, 24, 0.3))]


def rd(p):
    im = oiio.ImageInput.open(p); sp = im.spec()
    x = np.asarray(im.read_image(format=oiio.FLOAT)).reshape(sp.height, sp.width, sp.nchannels); im.close(); return x


A, Hz, Dz = rd(base + "_clear.exr")[..., :3], rd(base + "_hazy.exr")[..., :3], rd(base + "_depth.exr")[..., 0]
Dz = np.where(np.isfinite(Dz), Dz, 1e9)


def box(x, r):
    r = int(r)
    c = np.cumsum(np.pad(x, ((r + 1, r), (0, 0), (0, 0)), mode="edge"), 0)
    x = (c[2 * r + 1:] - c[:-2 * r - 1]) / (2 * r + 1)
    c = np.cumsum(np.pad(x, ((0, 0), (r + 1, r), (0, 0)), mode="edge"), 1)
    return (c[:, 2 * r + 1:] - c[:, :-2 * r - 1]) / (2 * r + 1)


Dl = Hz - A
LW = np.array([0.2126, 0.7152, 0.0722])
_lows = {}


def blend(v0, v1, d0, d1, rays, blur, warm, vt=(1, 1, 1), sky=1.0, cap=None, skyCap=None):
    if blur not in _lows:
        _lows[blur] = box(box(Dl, blur), blur)
    high = np.maximum(Dl - _lows[blur], 0)  # only the bright streaks
    t = np.clip((Dz - d0) / (d1 - d0), 0, 1)
    t = t * t * (3 - 2 * t)
    veil = (v0 + (v1 - v0) * t)[..., None]
    tint = np.array([1 + warm, 1.0, 1 - warm * 0.6])
    # vt: colour of the veil (the smooth haze light); sky: gain on what is far (cliffs, sky) in the clear render
    # cap: the veil rolls off towards this luminance on surfaces (sky excluded): 60-90 m of backlit haze adds ~30x a
    # cliff's own light, so without it every cliff goes white; with it they stay mid tones, lighter with distance
    far = np.where(Dz > 1e8, sky, 1.0)[..., None]
    Dv = veil * Dl * np.array(vt)
    if cap:
        Lv = np.maximum(Dv @ LW, 0)[..., None]
        Dv = np.where((Dz < 1e8)[..., None], Dv / (1 + Lv / cap), Dv / (1 + Lv / skyCap) if skyCap else Dv)
    return A * far + Dv + (1 - t)[..., None] * rays * high * tint


def grade(C, g):
    C = np.maximum(C, 0) * 2.0 ** g.get("exp", 0.0)
    L = (C @ LW)[..., None] + 1e-6
    if "con" in g:  # contrast on log luminance, colour ratios kept
        L2 = 0.18 * (L / 0.18) ** g["con"]
        C, L = C * (L2 / L), L2
    if "shadow" in g or "high" in g:  # split toning by log luminance: -1 at 1/64 of mid grey .. +1 at 8x it
        s = np.clip((np.log2(L / 0.18) + 2.0) / 5.0, 0, 1)
        sh, hi = np.array(g.get("shadow", [1, 1, 1])), np.array(g.get("high", [1, 1, 1]))
        C = C * (sh + (hi - sh) * s)
        L = (C @ LW)[..., None] + 1e-6
    if "green" in g:  # where green dominates: the foliage
        gm = np.clip((C[..., 1:2] - np.maximum(C[..., 0:1], C[..., 2:3])) / L * 2.5, 0, 1)
        C = C * (1 + (np.array(g["green"]) - 1) * gm)
        L = (C @ LW)[..., None] + 1e-6
    sat = g.get("sat", 1.0)
    if "vib" in g:
        chroma = np.clip((C.max(-1, keepdims=True) - C.min(-1, keepdims=True)) / (C.max(-1, keepdims=True) + 1e-6), 0, 1)
        sat = sat * (1 + g["vib"] * (1 - chroma))
    return np.maximum(L + (C - L) * sat, 0)


sc = bpy.context.scene
sc.view_settings.view_transform = "AgX"
sc.render.image_settings.file_format = "PNG"
grades = json.loads(os.environ.get("GRADES", "[{}]"))
for i, g in enumerate(grades):
    C = grade(blend(*g.get("mix", MIX), vt=g.get("vt", (1, 1, 1)), sky=g.get("sky", 1.0), cap=g.get("cap"), skyCap=g.get("skyCap")), g)
    tmp = base + "_mix.exr"
    o = oiio.ImageOutput.create(tmp)
    o.open(tmp, oiio.ImageSpec(C.shape[1], C.shape[0], 3, oiio.FLOAT)); o.write_image(C.astype(np.float32)); o.close()
    sc.view_settings.look = g.get("look", "AgX - Punchy")
    img = bpy.data.images.load(tmp, check_existing=False)
    p = out if len(grades) == 1 else os.path.splitext(out)[0] + "_%d.png" % i
    img.save_render(p, scene=sc)
    bpy.data.images.remove(img)
    print("mixed", p)
