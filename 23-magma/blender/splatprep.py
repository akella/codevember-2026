# blender -b --factory-startup -P blender/splatprep.py -- out-dir [asset] [views size spp]
# One Botaniq plant made ready for gaussian splats, two ways:
#  out-dir/train: Cycles renders on a sphere of views (transparent background, soft even sky light: no sun, so the light
#    baked into the splats does not depend on how the plant is turned) + transforms_train.json (NeRF synthetic format,
#    Blender camera matrices as they are) for brush_app;
#  out-dir/converted.ply: splats straight from the mesh (no training): surface samples by area, each a flat disc with the
#    texture's colour (alpha-tested), lit by the same sky, approximated from the normal.
# The plant is scaled to 2 units tall, its base at the origin (the page scales it back: scale.json).
import bpy, sys, os, json, math
import numpy as np
import mathutils

argv = sys.argv[sys.argv.index("--") + 1:]
OUT = argv[0]
ASSET = argv[1] if len(argv) > 1 else "tropical/Tree_Areca-catechu_A_spring-summer"
NV, SIZE, SPP = (int(argv[2]), int(argv[3]), int(argv[4])) if len(argv) > 4 else (160, 800, 64)
BQ = os.path.expanduser("~/Library/Application Support/Blender/5.2/scripts/addons/Botaniq/blends_280")
os.makedirs(os.path.join(OUT, "train"), exist_ok=True)
sc = bpy.context.scene
for o in list(bpy.data.objects):
    bpy.data.objects.remove(o)
with bpy.data.libraries.load(os.path.join(BQ, ASSET + ".blend"), link=False) as (src, dst):
    dst.objects = list(src.objects)
ob = next(o for o in dst.objects if o and o.type == "MESH")
sc.collection.objects.link(ob)
bb = [ob.matrix_world @ mathutils.Vector(c) for c in ob.bound_box]
zmin, zmax = min(v.z for v in bb), max(v.z for v in bb)
S = 2.0 / (zmax - zmin)
ob.scale = (S, S, S)
ob.location = (0, 0, -zmin * S)
bpy.context.view_layer.update()
json.dump(dict(asset=ASSET, scale=1 / S, height=zmax - zmin), open(os.path.join(OUT, "scale.json"), "w"))
# translucency of Botaniq's leaves as in the scene
for m in ob.data.materials:
    for n in m.node_tree.nodes:
        if n.type == "GROUP" and "Translucency Factor" in n.inputs:
            n.inputs["Translucency Factor"].default_value = 0.35

# ---- light: an even sky (bluish top, warm ground bounce), no sun
wd = bpy.data.worlds.new("w")
sc.world = wd
wd.use_nodes = True
WN, WL = wd.node_tree.nodes, wd.node_tree.links
bg = next(n for n in WN if n.type == "BACKGROUND")
gr = WN.new("ShaderNodeTexGradient")
tc = WN.new("ShaderNodeTexCoord")
mp = WN.new("ShaderNodeMapping")
mp.inputs["Rotation"].default_value = (0, -math.pi / 2, 0)
WL.new(tc.outputs["Generated"], mp.inputs["Vector"])
WL.new(mp.outputs[0], gr.inputs["Vector"])
rp = WN.new("ShaderNodeValToRGB")
rp.color_ramp.elements[0].position, rp.color_ramp.elements[0].color = 0.45, (0.25, 0.22, 0.15, 1)
rp.color_ramp.elements[1].position, rp.color_ramp.elements[1].color = 0.6, (0.75, 0.85, 1.0, 1)
WL.new(gr.outputs["Fac"], rp.inputs["Fac"])
WL.new(rp.outputs["Color"], bg.inputs["Color"])
bg.inputs["Strength"].default_value = 1.2

# ---- views on a sphere (fibonacci, elevation -15..80 deg), looking at the middle of the plant
cd = bpy.data.cameras.new("cam")
cd.sensor_fit = "HORIZONTAL"
cd.angle_x = math.radians(40)
cam = bpy.data.objects.new("cam", cd)
sc.collection.objects.link(cam)
sc.camera = cam
ctr = mathutils.Vector((0, 0, 1.0))
R = 1.35 / math.tan(math.radians(20))
frames = []
sc.render.engine = "CYCLES"
prefs = bpy.context.preferences.addons["cycles"].preferences
prefs.compute_device_type = "METAL"
prefs.get_devices()
for d in prefs.devices:
    d.use = d.type == "METAL"
sc.cycles.device = "GPU"
sc.cycles.samples = SPP
sc.cycles.use_denoising = True
sc.cycles.transparent_max_bounces = 32
sc.render.film_transparent = True
sc.render.resolution_x = sc.render.resolution_y = SIZE
sc.render.image_settings.file_format = "PNG"
sc.render.image_settings.color_mode = "RGBA"
sc.view_settings.view_transform = "Standard"
if os.environ.get("SKIP_VIEWS") is None:
    ga = math.pi * (3 - math.sqrt(5))
    for i in range(NV):
        t = (i + 0.5) / NV
        el = math.radians(-15 + 95 * t)
        az = i * ga
        p = ctr + R * mathutils.Vector((math.cos(el) * math.cos(az), math.cos(el) * math.sin(az), math.sin(el)))
        cam.location = p
        cam.rotation_euler = (ctr - p).to_track_quat("-Z", "Y").to_euler()
        bpy.context.view_layer.update()
        fn = "r_%03d" % i
        sc.render.filepath = os.path.join(OUT, "train", fn + ".png")
        bpy.ops.render.render(write_still=True)
        frames.append(dict(file_path="./train/" + fn, transform_matrix=[list(r) for r in cam.matrix_world]))
    json.dump(dict(camera_angle_x=cd.angle_x, frames=frames), open(os.path.join(OUT, "transforms_train.json"), "w"), indent=1)
    print("views", NV)

# ---- the mesh straight to splats
NPTS = int(os.environ.get("NPTS", "120000"))
dg = bpy.context.evaluated_depsgraph_get()
me = ob.evaluated_get(dg).to_mesh()
me.calc_loop_triangles()
nt = len(me.loop_triangles)
li = np.zeros(nt * 3, np.int32)
me.loop_triangles.foreach_get("loops", li)
li = li.reshape(-1, 3)
vi = np.zeros(len(me.loops), np.int32)
me.loops.foreach_get("vertex_index", vi)
co = np.zeros(len(me.vertices) * 3, np.float32)
me.vertices.foreach_get("co", co)
M = np.array(ob.matrix_world)
co = co.reshape(-1, 3) @ M[:3, :3].T + M[:3, 3]
uv = np.zeros(len(me.loops) * 2, np.float32)
me.uv_layers.active.data.foreach_get("uv", uv)
uv = uv.reshape(-1, 2)
mat = np.zeros(nt, np.int32)
me.loop_triangles.foreach_get("material_index", mat)
A, B, C = co[vi[li[:, 0]]], co[vi[li[:, 1]]], co[vi[li[:, 2]]]
cr = np.cross(B - A, C - A)
area = 0.5 * np.linalg.norm(cr, axis=1)
nrm = cr / np.maximum(2 * area[:, None], 1e-12)
rng = np.random.default_rng(3)
pick = rng.choice(nt, NPTS * 2, p=area / area.sum())
r1, r2 = rng.random(len(pick)), rng.random(len(pick))
sq = np.sqrt(r1)
w0, w1, w2 = 1 - sq, sq * (1 - r2), sq * r2
P = A[pick] * w0[:, None] + B[pick] * w1[:, None] + C[pick] * w2[:, None]
UV = uv[li[pick, 0]] * w0[:, None] + uv[li[pick, 1]] * w1[:, None] + uv[li[pick, 2]] * w2[:, None]
Nn = nrm[pick]
col = np.zeros((len(pick), 4), np.float32)
for mi, m in enumerate(ob.data.materials):
    ims = [n.image for n in m.node_tree.nodes if n.type == "TEX_IMAGE" and n.image and "normal" not in n.image.name.lower()]
    sel = mat[pick] == mi
    if not ims or not sel.any():
        col[sel] = (0.2, 0.3, 0.1, 1)
        continue
    im = max(ims, key=lambda i: i.size[0] * i.size[1])  # the leaf texture, not the small tip or bark helper
    w, h = im.size
    px = np.array(im.pixels[:], np.float32).reshape(h, w, im.channels)
    x = (np.mod(UV[sel, 0], 1) * (w - 1)).astype(int)
    y = (np.mod(UV[sel, 1], 1) * (h - 1)).astype(int)
    c = px[y, x]
    col[sel, :3] = c[:, :3]
    col[sel, 3] = c[:, 3] if im.channels == 4 else 1
keep = col[:, 3] > 0.5
P, Nn, col = P[keep][:NPTS], Nn[keep][:NPTS], col[keep][:NPTS]
# the sky light, from the normal (two-sided leaves: |n|), a little darker inside the crown
up = np.abs(Nn[:, 2])
inner = np.clip(1 - np.linalg.norm((P - [0, 0, 1.6]) * [1, 1, 1.4], axis=1) / 1.0, 0, 1)
light = (0.55 + 0.45 * up) * (1 - 0.45 * inner)
# (Blender gives byte textures as stored, sRGB: to linear first)
c0 = col[:, :3]
alb = np.where(c0 <= 0.04045, c0 / 12.92, np.power((c0 + 0.055) / 1.055, 2.4))
lin = alb * light[:, None] * 1.1
srgb = np.where(lin <= 0.0031308, lin * 12.92, 1.055 * np.power(np.maximum(lin, 0), 1 / 2.4) - 0.055)
fdc = (np.clip(srgb, 0, 1) - 0.5) / 0.28209479
rad = math.sqrt(area.sum() * keep.mean() / len(P)) * 0.9
sc_ = np.log(np.stack([np.full(len(P), rad), np.full(len(P), rad), np.full(len(P), rad * 0.08)], 1))
# rotation taking z to the normal (w, x, y, z)
z = np.array([0, 0, 1.0])
ax = np.cross(np.broadcast_to(z, Nn.shape), Nn)
s = np.linalg.norm(ax, axis=1)
cth = Nn[:, 2]
ang = np.arctan2(s, cth)
ax = ax / np.maximum(s[:, None], 1e-9)
q = np.concatenate([np.cos(ang / 2)[:, None], ax * np.sin(ang / 2)[:, None]], 1)
props = ["x", "y", "z", "nx", "ny", "nz", "f_dc_0", "f_dc_1", "f_dc_2", "opacity", "scale_0", "scale_1", "scale_2", "rot_0", "rot_1", "rot_2", "rot_3"]
data = np.concatenate([P, Nn, fdc, np.full((len(P), 1), 3.0), sc_, q], 1).astype(np.float32)
with open(os.path.join(OUT, "converted.ply"), "wb") as fh:
    fh.write(("ply\nformat binary_little_endian 1.0\nelement vertex %d\n" % len(P) + "".join("property float %s\n" % p for p in props) + "end_header\n").encode())
    fh.write(data.tobytes())
print("converted", len(P), "splats, radius", round(rad, 4))
