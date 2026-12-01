# blender -b -P blender/scene.py -- dump.json out.png [width height samples]
# The particle lava of particles.html, rendered in Cycles: the particles become a smooth surface (points -> SDF -> mesh),
# each vertex takes the heat and crust-coordinate offset of the particles near it, and the material lays the plates (voronoi in
# the coordinates the crust carries) with hot cracks, in the colour of a blackbody. The rock is the sim's height field.
import bpy, bmesh, json, base64, sys, math
import numpy as np
from mathutils import Vector

argv = sys.argv[sys.argv.index("--") + 1:]
src, out = argv[0], argv[1]
W, H, SAMPLES = (int(argv[2]), int(argv[3]), int(argv[4])) if len(argv) > 4 else (540, 960, 48)
CAM = json.loads(__import__("os").environ.get("CAM", "{}"))
LOOK = dict(plates=20, crackW=0.0016, crackT=0.95, plateDim=0.55, crustT=0.6, kmin=700, kmax=1330, gain=1.0, voxel=0.0016, radius=0.0064)
LOOK.update(json.loads(__import__("os").environ.get("LOOK", "{}")))

d = json.load(open(src))
f32 = lambda s: np.frombuffer(base64.b64decode(s), dtype=np.float32)
cap, TX, TY = d["cap"], d["tx"], d["ty"]
pos = f32(d["pos"]).reshape(-1, 4)
mtl = f32(d["mtl"]).reshape(-1, 4)
vel = f32(d["vel"]).reshape(-1, 4)
hgt = f32(d["hgt"]).reshape(TY, TX)
alive = (pos[:, 0] > -5) & (vel[:, 3] > 0.45)
P, T, M, F = pos[alive, :3].astype(np.float64), pos[alive, 3].astype(np.float64), mtl[alive, :2].astype(np.float64), mtl[alive, 3].astype(np.float64)
print("particles", len(P), "frozen", int(F.sum()))

# ---- smooth the fields the particles carry: heat, the crust's coordinate offset, how much of it is crust ----
cell = 0.006
lo = P.min(0) - 0.03
idx = np.floor((P - lo) / cell).astype(int)
shape = tuple(idx.max(0) + 4)
def box(g, passes):
    for _ in range(passes):
        for a in range(3):
            g = (np.roll(g, 1, a) + g + np.roll(g, -1, a)) / 3.0
    return g
def spl(vals, weights, passes):
    num = np.zeros(shape)
    den = np.zeros(shape)
    np.add.at(num, tuple(idx.T), vals * weights)
    np.add.at(den, tuple(idx.T), weights)
    num, den = box(num, passes), box(den, passes)
    return num, den
one = np.ones(len(P))
tn, td = spl(T, one, 1)
Ts = (tn / np.maximum(td, 1e-9))[tuple(idx.T)]
fn_, fd = spl(F, one, 2)
Fs = (fn_ / np.maximum(fd, 1e-9))[tuple(idx.T)]
O = M - P[:, :2]
ox_n, ox_d = spl(O[:, 0], F, 2)
oy_n, _ = spl(O[:, 1], F, 2)
ok = ox_d > 1e-6
Ox = np.where(ok[tuple(idx.T)], (ox_n / np.maximum(ox_d, 1e-9))[tuple(idx.T)], 0.0)
Oy = np.where(ok[tuple(idx.T)], (oy_n / np.maximum(ox_d, 1e-9))[tuple(idx.T)], 0.0)

# ---- scene ----
bpy.ops.wm.read_factory_settings(use_empty=True)
sc = bpy.context.scene
sc.render.engine = "CYCLES"
sc.cycles.samples = SAMPLES
sc.cycles.use_denoising = True
sc.cycles.max_bounces = 6
sc.render.resolution_x, sc.render.resolution_y = W, H
try:
    prefs = bpy.context.preferences.addons["cycles"].preferences
    prefs.compute_device_type = "METAL"
    prefs.get_devices()
    for dev in prefs.devices:
        dev.use = True
    sc.cycles.device = "GPU"
except Exception as e:
    print("gpu:", e)

def mesh_obj(name, verts, faces=None):
    me = bpy.data.meshes.new(name)
    me.from_pydata(verts, [], faces or [])
    ob = bpy.data.objects.new(name, me)
    sc.collection.objects.link(ob)
    return ob, me

# the rock: the sim's height field
xs = (np.arange(TX) + 0.5) / TX
ys = (np.arange(TY) + 0.5) / TX
gx, gy = np.meshgrid(xs, ys)
rv = np.stack([gx.ravel(), gy.ravel(), hgt.ravel()], 1)
ii = np.arange(TX * TY).reshape(TY, TX)
quad = np.stack([ii[:-1, :-1].ravel(), ii[:-1, 1:].ravel(), ii[1:, 1:].ravel(), ii[1:, :-1].ravel()], 1)
rock, rme = mesh_obj("Rock", rv.tolist(), quad.tolist())
for p in rme.polygons:
    p.use_smooth = True

# the particles: only carriers of attributes, never rendered
pts, pme = mesh_obj("Points", P.tolist())
for name, arr in (("T", Ts), ("ox", Ox), ("oy", Oy), ("crust", Fs)):
    a = pme.attributes.new(name, "FLOAT", "POINT")
    a.data.foreach_set("value", arr.astype(np.float32))
pts.hide_render = True
pts.hide_viewport = True

# the lava: points -> signed distance field -> smoothed -> mesh, then the particles' fields sampled onto it
lava, _ = mesh_obj("Lava", [(0, 0, 0)])
ng = bpy.data.node_groups.new("LavaSurface", "GeometryNodeTree")
ng.interface.new_socket("Geometry", in_out="INPUT", socket_type="NodeSocketGeometry")
ng.interface.new_socket("Geometry", in_out="OUTPUT", socket_type="NodeSocketGeometry")
N = ng.nodes
L = ng.links
gin = N.new("NodeGroupInput")
gout = N.new("NodeGroupOutput")
oi = N.new("GeometryNodeObjectInfo")
oi.inputs["Object"].default_value = pts
oi.transform_space = "RELATIVE" if hasattr(oi, "transform_space") else None
sdf = N.new("GeometryNodePointsToSDFGrid")
sdf.inputs["Radius"].default_value = LOOK["radius"]
sdf.inputs["Voxel Size"].default_value = LOOK["voxel"]
mean = N.new("GeometryNodeSDFGridMean")
mean.inputs["Width"].default_value = 2
mean.inputs["Iterations"].default_value = 2
g2m = N.new("GeometryNodeGridToMesh")
g2m.inputs["Threshold"].default_value = 0.0
g2m.inputs["Adaptivity"].default_value = 0.0
L.new(oi.outputs["Geometry"], sdf.inputs["Points"])
L.new(sdf.outputs["SDF Grid"], mean.inputs["Grid"])
L.new(mean.outputs["Grid"], g2m.inputs["Grid"])
near = N.new("GeometryNodeSampleNearest")
near.domain = "POINT"
L.new(oi.outputs["Geometry"], near.inputs["Geometry"])
pos_in = N.new("GeometryNodeInputPosition")
L.new(pos_in.outputs["Position"], near.inputs["Sample Position"])
cur = g2m.outputs["Mesh"]
for name in ("T", "ox", "oy", "crust"):
    si = N.new("GeometryNodeSampleIndex")
    si.data_type = "FLOAT"
    si.domain = "POINT"
    L.new(oi.outputs["Geometry"], si.inputs["Geometry"])
    nm = N.new("GeometryNodeInputNamedAttribute")
    nm.data_type = "FLOAT"
    nm.inputs["Name"].default_value = name
    L.new(nm.outputs["Attribute"], si.inputs["Value"])
    L.new(near.outputs["Index"], si.inputs["Index"])
    st = N.new("GeometryNodeStoreNamedAttribute")
    st.data_type = "FLOAT"
    st.domain = "POINT"
    st.inputs["Name"].default_value = name
    L.new(cur, st.inputs["Geometry"])
    L.new(si.outputs["Value"], st.inputs["Value"])
    cur = st.outputs["Geometry"]
sm = N.new("GeometryNodeSetShadeSmooth")
L.new(cur, sm.inputs["Geometry"])
smat = N.new("GeometryNodeSetMaterial")
L.new(sm.outputs["Geometry"], smat.inputs["Geometry"])
L.new(smat.outputs["Geometry"], gout.inputs["Geometry"])
mod = lava.modifiers.new("Surface", "NODES")
mod.node_group = ng

# ---- materials ----
def mat(name):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    nt.nodes.clear()
    return m, nt

def node(nt, t, **kw):
    n = nt.nodes.new(t)
    for k, v in kw.items():
        setattr(n, k, v)
    return n

def lnk(nt, a, b):
    nt.links.new(a, b)

# lava
lm, nt = mat("Lava")
out_ = node(nt, "ShaderNodeOutputMaterial")
attr = lambda n: node(nt, "ShaderNodeAttribute", attribute_name=n, attribute_type="GEOMETRY")
aT, aox, aoy, acr = attr("T"), attr("ox"), attr("oy"), attr("crust")
geo = node(nt, "ShaderNodeNewGeometry")
sep = node(nt, "ShaderNodeSeparateXYZ")
lnk(nt, geo.outputs["Position"], sep.inputs["Vector"])
mx = node(nt, "ShaderNodeMath", operation="ADD")
my = node(nt, "ShaderNodeMath", operation="ADD")
lnk(nt, sep.outputs["X"], mx.inputs[0]); lnk(nt, aox.outputs["Fac"], mx.inputs[1])
lnk(nt, sep.outputs["Y"], my.inputs[0]); lnk(nt, aoy.outputs["Fac"], my.inputs[1])
comb = node(nt, "ShaderNodeCombineXYZ")
scl = node(nt, "ShaderNodeVectorMath", operation="SCALE")
scl.inputs["Scale"].default_value = LOOK["plates"]
lnk(nt, mx.outputs[0], comb.inputs["X"]); lnk(nt, my.outputs[0], comb.inputs["Y"])
lnk(nt, comb.outputs["Vector"], scl.inputs[0])
vor = node(nt, "ShaderNodeTexVoronoi", voronoi_dimensions="2D", feature="DISTANCE_TO_EDGE")
vor.inputs["Randomness"].default_value = 0.85
vor.inputs["Scale"].default_value = 1.0
# a little wobble so the cracks aren't straight
wob = node(nt, "ShaderNodeTexNoise", noise_dimensions="3D")
wob.inputs["Scale"].default_value = 90
wob.inputs["Detail"].default_value = 3
lnk(nt, geo.outputs["Position"], wob.inputs["Vector"])
vadd = node(nt, "ShaderNodeVectorMath", operation="ADD")
vmul = node(nt, "ShaderNodeVectorMath", operation="SCALE")
vmul.inputs["Scale"].default_value = 0.12
lnk(nt, wob.outputs["Color"], vmul.inputs[0])
lnk(nt, scl.outputs["Vector"], vadd.inputs[0]); lnk(nt, vmul.outputs["Vector"], vadd.inputs[1])
lnk(nt, vadd.outputs["Vector"], vor.inputs["Vector"])
# crack profile: gaussian of the distance in plate units (a crack's width in the crust's own coordinates)
wcp = LOOK["crackW"] * LOOK["plates"]
sq = node(nt, "ShaderNodeMath", operation="MULTIPLY")
lnk(nt, vor.outputs["Distance"], sq.inputs[0]); lnk(nt, vor.outputs["Distance"], sq.inputs[1])
ng_ = node(nt, "ShaderNodeMath", operation="MULTIPLY")
ng_.inputs[1].default_value = -1.0 / (wcp * wcp)
lnk(nt, sq.outputs[0], ng_.inputs[0])
prof = node(nt, "ShaderNodeMath", operation="EXPONENT")
lnk(nt, ng_.outputs[0], prof.inputs[0])
# where there is a crust at all: the particles' crust share, and cold enough
cold = node(nt, "ShaderNodeMapRange", clamp=True)
cold.inputs["From Min"].default_value = LOOK["crustT"] + 0.3
cold.inputs["From Max"].default_value = LOOK["crustT"]
cold.inputs["To Min"].default_value = 0.0
cold.inputs["To Max"].default_value = 1.0
lnk(nt, aT.outputs["Fac"], cold.inputs["Value"])
crust = node(nt, "ShaderNodeMath", operation="MULTIPLY")
lnk(nt, cold.outputs["Result"], crust.inputs[0]); crust.inputs[1].default_value = 1.0
# temperature seen: plates dimmed by the crust, cracks at the core's
dim = node(nt, "ShaderNodeMapRange", clamp=True)
dim.inputs["To Min"].default_value = 1.0
dim.inputs["To Max"].default_value = LOOK["plateDim"]
lnk(nt, crust.outputs[0], dim.inputs["Value"])
tp = node(nt, "ShaderNodeMath", operation="MULTIPLY")
lnk(nt, aT.outputs["Fac"], tp.inputs[0]); lnk(nt, dim.outputs["Result"], tp.inputs[1])
cm = node(nt, "ShaderNodeMath", operation="MULTIPLY")
lnk(nt, prof.outputs[0], cm.inputs[0]); lnk(nt, crust.outputs[0], cm.inputs[1])
Tv = node(nt, "ShaderNodeMix", data_type="FLOAT")
lnk(nt, cm.outputs[0], Tv.inputs["Factor"])
lnk(nt, tp.outputs[0], Tv.inputs["A"])
Tv.inputs["B"].default_value = LOOK["crackT"]
# kelvin, then the blackbody colour and a strength that climbs steeply with it
kel = node(nt, "ShaderNodeMapRange", clamp=False)
kel.inputs["To Min"].default_value = LOOK["kmin"]
kel.inputs["To Max"].default_value = LOOK["kmax"]
lnk(nt, Tv.outputs["Result"], kel.inputs["Value"])
bbn = node(nt, "ShaderNodeBlackbody")
lnk(nt, kel.outputs["Result"], bbn.inputs["Temperature"])
rel = node(nt, "ShaderNodeMath", operation="DIVIDE")
lnk(nt, kel.outputs["Result"], rel.inputs[0]); rel.inputs[1].default_value = 1330.0
pw = node(nt, "ShaderNodeMath", operation="POWER")
lnk(nt, rel.outputs[0], pw.inputs[0]); pw.inputs[1].default_value = LOOK.get("pow", 12.0)
stg = node(nt, "ShaderNodeMath", operation="MULTIPLY")
lnk(nt, pw.outputs[0], stg.inputs[0]); stg.inputs[1].default_value = LOOK["gain"]
em = node(nt, "ShaderNodeEmission")
lnk(nt, bbn.outputs["Color"], em.inputs["Color"]); lnk(nt, stg.outputs[0], em.inputs["Strength"])
# the skin: a dark, rough basalt glass
nz = node(nt, "ShaderNodeTexNoise", noise_dimensions="3D")
nz.inputs["Scale"].default_value = 160
nz.inputs["Detail"].default_value = 8
nz.inputs["Roughness"].default_value = 0.65
lnk(nt, geo.outputs["Position"], nz.inputs["Vector"])
bump = node(nt, "ShaderNodeBump")
bump.inputs["Strength"].default_value = 0.6
bump.inputs["Distance"].default_value = 0.004
lnk(nt, nz.outputs["Fac"], bump.inputs["Height"])
pb = node(nt, "ShaderNodeBsdfPrincipled")
pb.inputs["Base Color"].default_value = (0.012, 0.011, 0.011, 1)
pb.inputs["Roughness"].default_value = 0.42
lnk(nt, bump.outputs["Normal"], pb.inputs["Normal"])
add = node(nt, "ShaderNodeAddShader")
lnk(nt, pb.outputs["BSDF"], add.inputs[0]); lnk(nt, em.outputs["Emission"], add.inputs[1])
lnk(nt, add.outputs["Shader"], out_.inputs["Surface"])
smat.inputs["Material"].default_value = lm

# rock: black, ropes (folds from the height) and fine grain
rm, nt = mat("Rock")
out_ = node(nt, "ShaderNodeOutputMaterial")
geo = node(nt, "ShaderNodeNewGeometry")
sep = node(nt, "ShaderNodeSeparateXYZ")
lnk(nt, geo.outputs["Position"], sep.inputs["Vector"])
wave = node(nt, "ShaderNodeTexWave", wave_type="BANDS", bands_direction="Z", wave_profile="SIN")
wave.inputs["Scale"].default_value = 190.0
wave.inputs["Distortion"].default_value = 2.2
wave.inputs["Detail"].default_value = 3
wave.inputs["Detail Scale"].default_value = 1.5
lnk(nt, geo.outputs["Position"], wave.inputs["Vector"])
nz = node(nt, "ShaderNodeTexNoise", noise_dimensions="3D")
nz.inputs["Scale"].default_value = 70
nz.inputs["Detail"].default_value = 8
mixh = node(nt, "ShaderNodeMath", operation="ADD")
lnk(nt, wave.outputs["Fac"], mixh.inputs[0]); lnk(nt, nz.outputs["Fac"], mixh.inputs[1])
lnk(nt, geo.outputs["Position"], nz.inputs["Vector"])
bump = node(nt, "ShaderNodeBump")
bump.inputs["Strength"].default_value = 0.8
bump.inputs["Distance"].default_value = 0.01
lnk(nt, mixh.outputs[0], bump.inputs["Height"])
pb = node(nt, "ShaderNodeBsdfPrincipled")
pb.inputs["Base Color"].default_value = (0.06, 0.055, 0.055, 1)
pb.inputs["Roughness"].default_value = 0.6
lnk(nt, bump.outputs["Normal"], pb.inputs["Normal"])
lnk(nt, pb.outputs["BSDF"], out_.inputs["Surface"])
rock.data.materials.append(rm)

# world and light: the lava lights the rock; a faint cold sky behind
world = bpy.data.worlds.new("W")
world.use_nodes = True
bg = world.node_tree.nodes["Background"]
bg.inputs["Color"].default_value = (0.02, 0.025, 0.04, 1)
bg.inputs["Strength"].default_value = LOOK.get("world", 0.4)
sc.world = world
sun = bpy.data.lights.new("Sun", "SUN")
sun.energy = LOOK.get('sun', 1.2)
sun.color = (0.55, 0.65, 1.0)
sun.angle = 0.1
so = bpy.data.objects.new("Sun", sun)
so.rotation_euler = (math.radians(55), 0, math.radians(-60))
sc.collection.objects.link(so)

# camera: as the page's
cam = bpy.data.cameras.new("Cam")
eye = Vector(CAM.get("eye", [0.5, 0.22, 0.85]))
tgt = Vector(CAM.get("target", [0.5, 1.0, 0.3]))
cam.sensor_fit = "VERTICAL"
cam.angle_y = math.radians(CAM.get("fov", 40))
cam.clip_start, cam.clip_end = 0.01, 20
co = bpy.data.objects.new("Cam", cam)
sc.collection.objects.link(co)
co.location = eye
co.rotation_euler = (tgt - eye).to_track_quat("-Z", "Y").to_euler()
sc.camera = co

if __import__("os").environ.get("DEBUG"):
    dg = bpy.context.evaluated_depsgraph_get()
    ev = lava.evaluated_get(dg).to_mesh()
    print("lava verts", len(ev.vertices), [a.name for a in ev.attributes])
    for n in ("T", "ox", "crust"):
        if n in ev.attributes:
            v = np.zeros(len(ev.vertices), dtype=np.float32); ev.attributes[n].data.foreach_get("value", v)
            print(n, v.min(), v.mean(), v.max())
sc.view_settings.view_transform = "AgX"
try:
    sc.view_settings.look = "AgX - High Contrast"
except Exception:
    pass
sc.view_settings.exposure = float(CAM.get("exposure", 0.0))
sc.render.filepath = out
sc.render.image_settings.file_format = "PNG"
bpy.ops.render.render(write_still=True)
print("done", out)
