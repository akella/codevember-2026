# blender -b --factory-startup -P blender/helix.py -- out.png [width height samples]
# An alternative to descent.html: a thick helicoid ramp, planted with Botaniq flora, a lava tongue running down it. The
# camera rides the ramp just ahead of the front, looking back up it: lush plants in front of the lava, the front burning
# them, then behind it dark crust that mushrooms, grass, flowers, shrubs and at last trees grow back on.
#
# Everything is a function of the AGE a = (front angle - angle of the point), in radians of the helicoid: a < 0 is ahead
# of the front (never burnt), a > 0 was burnt a ago. The helicoid is screw symmetric, so moving the front, the camera and
# the age together along it changes nothing but which plants pass by: with the plant layout periodic in the angle, the
# film loops exactly. This file renders one still (FRONT, the front's angle).
# env LOOK='{"sun":3}' changes values below; CLAY=1 grey materials; ONLY=<species> just one kind of plant
import bpy, sys, os, json, math, time, glob, random
import numpy as np
import mathutils

argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
OUT = argv[0] if argv else "/tmp/helix.png"
W, H, SAMPLES = (int(argv[1]), int(argv[2]), int(argv[3])) if len(argv) > 3 else (720, 1280, 32)
LOOK = dict(
    R0=3.0, R1=10.0, pitch=10.0, thick=1.2,  # the helicoid: inner, outer radius, rise a turn, thickness (m)
    front=0.0,  # the lava front's angle (rad); downstream = increasing angle = down
    lavaT=0.75, crustT=0.25, chan=[0.1, 0.9], headL=0.22, raftS=1.7,  # lava thickness at the front, of the crust; the channel across the ramp
    density=1.0,  # plant counts
    camAhead=0.85, camR=7.0, camH=3.6, lookBack=0.9, lookR=6.0, lookH=0.0, fov=60.0, ember=5.0, cam="over", overR=32.0, overA=0.3, overH=16.0, overLook=[0.0, 0.0, -2.0], overFov=45.0, fstop=1.4, haze=0.002, sunRel=115.0, bgCam=0.55, bg="none", towers=7, giants=9, sunAngle=3.0, real=0, lava=1, split=None, volComp=None, hazeCyl=0.0, hazeAniso=0.55, hazeFront=None, hazeRamp=[-4.0, 8.0], hazeBehind=None, hazeFar2=40.0, hazeWide=40.0, fill=0.0, fillCol=[0.85, 0.95, 1.0], hazeBox=[24, 22, 14], hazeCol=[1.0, 0.86, 0.66], banks=9, bankD=0.05, mossDim=1.0, aerosol=1.0, hazeNear=16.0, hazeFar=70.0, oakA=1.2, oakR=6.3, oakS=0.42, boulders=8, shroomGlow=3.0, vineLen=1.5, pillars=9, mist=0.05, mistTop=-14.0, fgLeaf=1, isoA=0.35, isoEl=32.0, isoScale=30.0, isoLook=-1.5, moonCol=[0.55, 0.66, 1.0], lavaLight=0.0, bgFlat=None, kd={}, transl=0.2, fernDim=0.2, sideR=18.0, sideA=0.45, sideH=8.5, sideLook=[6.5, -0.35, 0.0], sideFov=50.0,
    sun=7.0, sunEl=16.0, sunAz=70.0, sky=1.6, gain=0.8, view="Standard", vlook="Medium High Contrast", exposure=0.0,
    burnW=0.1, sinkA=0.3, clear=1.6,  # how long a plant chars (rad of age) and when it has sunk into the lava
)
LOOK.update(json.loads(os.environ.get("LOOK", "{}")))
t0 = time.time()
rng = random.Random(7)
BQ = os.path.expanduser("~/Library/Application Support/Blender/5.2/scripts/addons/Botaniq/blends_280")
R0, R1, P, TH = LOOK["R0"], LOOK["R1"], LOOK["pitch"], LOOK["thick"]
FRONT = LOOK["front"]


def smooth(a, b, x):
    t = np.clip((np.asarray(x, float) - a) / (b - a), 0.0, 1.0)
    return t * t * (3 - 2 * t)


# ---------------- the ramp ----------------
# height of the ramp's top at (r, angle): the helix, a rim along both edges, a gentle swell; every term periodic in
# the angle (integer frequencies), so the screw symmetry holds
def ground(r, th):
    u = (r - R0) / (R1 - R0)
    z = -P * th / (2 * math.pi)
    z = z + 0.45 * (np.exp(-((u / 0.07) ** 2)) + np.exp(-(((1 - u) / 0.06) ** 2)))
    z = z + 0.12 * np.sin(5 * th + 7.0 * u) + 0.08 * np.sin(11 * th - 13.0 * u + 1.3) + 0.04 * np.sin(23 * th + 29 * u + 0.4)
    return z


def chanw(u):
    c0, c1 = LOOK["chan"]
    return smooth(c0, c0 + 0.08, u) * (1 - smooth(c1 - 0.08, c1, u))


# lava thickness at (u, age): a rounded, lobed front, a bulging hot body, then crust
def lavat(u, a):
    lobe = 0.035 * np.sin(9.0 * u * math.pi + 0.7) + 0.02 * np.sin(23.0 * u + 2.0)
    ae = a + lobe - 0.04 * (1 - chanw(u))  # the front lags at the channel edges
    # a steady wave: a steep incandescent face, a rounded head, then it slumps to a crust
    body = LOOK["crustT"] + (LOOK["lavaT"] - LOOK["crustT"]) * np.exp(-((np.maximum(ae - 0.06, 0) / LOOK["headL"]) ** 1.5))
    return body * np.sqrt(smooth(0.0, 0.07, ae)) * chanw(u)


sc = bpy.context.scene
for o in list(bpy.data.objects):
    bpy.data.objects.remove(o)

# the visible stretch of the ramp: from 1.3 turns behind the front to 0.5 turn ahead
TH0, TH1 = FRONT - 3.2 * math.pi, FRONT + 2.2 * math.pi
NT, NR = 3600, 90


def mesh_from_grid(name, X, Y, Z, closed_v=False, attrs=None):
    ny, nx = X.shape
    co = np.stack([X, Y, Z], -1).reshape(-1).astype(np.float32)
    me = bpy.data.meshes.new(name)
    me.vertices.add(nx * ny)
    me.vertices.foreach_set("co", co)
    nxq = nx if closed_v else nx - 1
    jj, ii = np.meshgrid(np.arange(ny - 1), np.arange(nxq), indexing="ij")
    v0 = jj * nx + ii
    v1 = jj * nx + (ii + 1) % nx
    q = np.stack([v0, v1, v1 + nx, v0 + nx], -1).reshape(-1).astype(np.int32)
    nf = (ny - 1) * nxq
    me.loops.add(nf * 4)
    me.loops.foreach_set("vertex_index", q)
    me.polygons.add(nf)
    me.polygons.foreach_set("loop_start", np.arange(0, nf * 4, 4, dtype=np.int32))
    me.update()
    me.polygons.foreach_set("use_smooth", np.ones(nf, bool))
    for k, v in (attrs or {}).items():
        a = me.attributes.new(k, "FLOAT", "POINT")
        a.data.foreach_set("value", np.asarray(v, np.float32).ravel())
    ob = bpy.data.objects.new(name, me)
    sc.collection.objects.link(ob)
    return ob


# the slab: a closed cross-section (top inner->outer with rounded rims, outer wall, bottom, inner wall) swept along the
# helix
th = np.linspace(TH0, TH1, NT)
uu = np.linspace(0, 1, NR)
rt = R0 + (R1 - R0) * uu
# kind: 0 top, 1 outer wall, 2 bottom, 3 inner wall; a wall hangs from its edge of the top, the bottom follows the helix
sec_r, sec_dz, sec_k = [], [], []
for r in rt:
    sec_r.append(r); sec_dz.append(0.0); sec_k.append(0)
for k in range(1, 8):
    t = k / 8
    sec_r.append(R1 + 0.25 * math.sin(math.pi * t)); sec_dz.append(-(TH + 0.45) * t); sec_k.append(1)
for r in rt[::-1]:
    sec_r.append(r); sec_dz.append(-TH - 0.25 * math.sin(math.pi * (r - R0) / (R1 - R0))); sec_k.append(2)
for k in range(1, 8):
    t = 1 - k / 8
    sec_r.append(R0 - 0.2 * math.sin(math.pi * t)); sec_dz.append(-(TH + 0.45) * t); sec_k.append(3)
sec_r, sec_dz, sec_k = np.array(sec_r), np.array(sec_dz), np.array(sec_k)
T2, SR = np.meshgrid(th, sec_r, indexing="ij")
_, SZ = np.meshgrid(th, sec_dz, indexing="ij")
_, SK = np.meshgrid(th, sec_k, indexing="ij")
ST = (SK == 0).astype(float)
gz_in, gz_out = ground(np.full_like(th, R0), th), ground(np.full_like(th, R1), th)
GZ = np.select([SK == 0, SK == 1, SK == 2], [ground(SR, T2), np.broadcast_to(gz_out[:, None], SR.shape), -P * T2 / (2 * math.pi)], np.broadcast_to(gz_in[:, None], SR.shape))
ramp = mesh_from_grid("ramp", SR * np.cos(T2), SR * np.sin(T2), GZ + SZ, closed_v=True, attrs={"top": ST, "age": (FRONT - T2) if LOOK["lava"] else np.full_like(T2, -1.0)})
print("ramp", len(ramp.data.vertices), round(time.time() - t0, 1), "s")

# the lava: from the far end down to just past the front, over the channel
thl = np.concatenate([np.linspace(TH0, FRONT - 0.6, 900), np.linspace(FRONT - 0.6, FRONT + 0.12, 900)[1:]])
ul = np.linspace(LOOK["chan"][0] - 0.01, LOOK["chan"][1] + 0.01, 160)
TL, UL = np.meshgrid(thl, ul, indexing="ij")
RL = R0 + (R1 - R0) * UL
AL = FRONT - TL
LT = lavat(UL, AL)
ZL = ground(RL, TL) + np.where(LT > 1e-3, LT, -0.03)
lava = mesh_from_grid("lava", RL * np.cos(TL), RL * np.sin(TL), ZL, attrs={"age": AL, "lu": UL, "lt": LT})
lava.hide_render = not LOOK["lava"]
print("lava", len(lava.data.vertices), round(time.time() - t0, 1), "s")


# ---------------- materials ----------------
def node_mat(name):
    mt = bpy.data.materials.new(name)
    mt.use_nodes = True
    mt.node_tree.nodes.clear()
    return mt, mt.node_tree.nodes, mt.node_tree.links


def op(N, L_, o, a, b=None, c=None):
    mm = N.new("ShaderNodeMath")
    mm.operation = o
    for i, v in enumerate([a, b, c]):
        if v is None:
            continue
        if isinstance(v, (int, float)):
            mm.inputs[i].default_value = v
        else:
            L_.new(v, mm.inputs[i])
    return mm.outputs[0]


def attr(N, name, kind="GEOMETRY"):
    a = N.new("ShaderNodeAttribute")
    a.attribute_type = kind
    a.attribute_name = name
    return a.outputs["Fac"]


def ramp_(N, Lk, fac, stops):
    r = N.new("ShaderNodeValToRGB")
    cr = r.color_ramp
    while len(cr.elements) < len(stops):
        cr.elements.new(0.5)
    for el, (p, c) in zip(cr.elements, stops):
        el.position = p
        el.color = (*c, 1)
    Lk.new(fac, r.inputs["Fac"])
    return r.outputs["Color"]


def sstep(N, Lk, x, a_, b_):
    mr = N.new("ShaderNodeMapRange")
    mr.interpolation_type = "SMOOTHSTEP"
    mr.inputs["From Min"].default_value = a_
    mr.inputs["From Max"].default_value = b_
    Lk.new(x, mr.inputs["Value"])
    return mr.outputs["Result"]


def noise(N, Lk, vec, scale, detail=3.0, rough=0.55):
    n = N.new("ShaderNodeTexNoise")
    n.inputs["Scale"].default_value = scale
    n.inputs["Detail"].default_value = detail
    n.inputs["Roughness"].default_value = rough
    if vec is not None:
        Lk.new(vec, n.inputs["Vector"])
    return n


# the ramp: a moss carpet on top, mossy rock on the sides (moss where the face looks up, wet dark rock where it hangs)
mt, N, Lk = node_mat("ramp")
b = N.new("ShaderNodeBsdfPrincipled")
Lk.new(b.outputs[0], N.new("ShaderNodeOutputMaterial").inputs["Surface"])
geo = N.new("ShaderNodeNewGeometry")
pos = geo.outputs["Position"]
n1 = noise(N, Lk, pos, 0.9)
n2 = noise(N, Lk, pos, 7.0, 4.0, 0.6)
n3 = noise(N, Lk, pos, 2.5, 3.0, 0.6)
_md = LOOK["mossDim"]
moss = ramp_(N, Lk, n1.outputs["Fac"], [(0.3, (0.03 * _md, 0.07 * _md, 0.012 * _md)), (0.5, (0.06 * _md, 0.13 * _md, 0.02 * _md)), (0.7, (0.1 * _md, 0.17 * _md, 0.025 * _md))])
rockc = ramp_(N, Lk, n2.outputs["Fac"], [(0.3, (0.035, 0.032, 0.03)), (0.7, (0.09, 0.08, 0.07))])
nz = N.new("ShaderNodeSeparateXYZ")
Lk.new(geo.outputs["Normal"], nz.inputs[0])
upish = op(N, Lk, "ADD", attr(N, "top"), op(N, Lk, "MULTIPLY", sstep(N, Lk, nz.outputs[2], -0.3, 0.4), sstep(N, Lk, n3.outputs["Fac"], 0.4, 0.55)))
mx = N.new("ShaderNodeMix")
mx.data_type = "RGBA"
Lk.new(op(N, Lk, "MINIMUM", upish, 1.0), mx.inputs["Factor"])
Lk.new(rockc, mx.inputs[6])
Lk.new(moss, mx.inputs[7])
# the moss next to the lava is scorched black for a while, then greens again
sc_ = N.new("ShaderNodeMix")
sc_.data_type = "RGBA"
Lk.new(op(N, Lk, "MULTIPLY", sstep(N, Lk, attr(N, "age"), 0.0, 0.08), op(N, Lk, "SUBTRACT", 1.0, sstep(N, Lk, attr(N, "age"), 1.4, 2.6))), sc_.inputs["Factor"])
Lk.new(mx.outputs[2], sc_.inputs[6])
sc_.inputs[7].default_value = (0.015, 0.014, 0.013, 1)
Lk.new(sc_.outputs[2], b.inputs["Base Color"])
b.inputs["Roughness"].default_value = 0.85
bm = N.new("ShaderNodeBump")
bm.inputs["Distance"].default_value = 0.08
Lk.new(n2.outputs["Fac"], bm.inputs["Height"])
Lk.new(bm.outputs[0], b.inputs["Normal"])
ramp.data.materials.append(mt)

# the lava, as in rafts.html: a steady wave whose incandescent face carries dark rafts of crust over bright gaps; behind
# the head the gaps close, the crust goes black and stays black for a long stretch, then moss creeps over it
mt, N, Lk = node_mat("lava")
b = N.new("ShaderNodeBsdfPrincipled")
Lk.new(b.outputs[0], N.new("ShaderNodeOutputMaterial").inputs["Surface"])
age = op(N, Lk, "MAXIMUM", attr(N, "age"), 0.0)
pos = N.new("ShaderNodeNewGeometry").outputs["Position"]
wv = noise(N, Lk, pos, 0.8, 2.0)
wm = N.new("ShaderNodeVectorMath")
wm.operation = "MULTIPLY_ADD"
Lk.new(wv.outputs["Color"], wm.inputs[0])
wm.inputs[1].default_value = (0.5, 0.5, 0.5)
Lk.new(pos, wm.inputs[2])
pw_ = wm.outputs[0]


def vor(vec, scale, feature="DISTANCE_TO_EDGE"):
    v = N.new("ShaderNodeTexVoronoi")
    v.feature = feature
    v.inputs["Scale"].default_value = scale
    Lk.new(vec, v.inputs["Vector"])
    return v


rE, rF = vor(pw_, LOOK["raftS"]), vor(pw_, LOOK["raftS"], "F1")
sE = vor(pw_, LOOK["raftS"] * 2.6)  # rafts break into smaller pieces on the steep face
rnd = N.new("ShaderNodeSeparateColor")
Lk.new(rF.outputs["Color"], rnd.inputs[0])
# the gap between rafts: wide on the face, closing behind the head
gapw = op(N, Lk, "ADD", op(N, Lk, "MULTIPLY", 0.14, op(N, Lk, "EXPONENT", op(N, Lk, "MULTIPLY", age, -1.0 / 0.15))), 0.006)
dE = op(N, Lk, "MINIMUM", rE.outputs["Distance"], op(N, Lk, "MULTIPLY_ADD", sE.outputs["Distance"], 1.0 / 2.6, op(N, Lk, "MULTIPLY", sstep(N, Lk, age, 0.12, 0.3), 1.0)))
raft = sstep(N, Lk, op(N, Lk, "SUBTRACT", dE, gapw), 0.0, 0.025)
raft = op(N, Lk, "MULTIPLY", raft, sstep(N, Lk, age, 0.015, 0.07))  # the face itself is bare
gap_hot = op(N, Lk, "EXPONENT", op(N, Lk, "MULTIPLY", age, -1.0 / 0.1))
mot = noise(N, Lk, pos, 5.0, 5.0, 0.65)
lava_h = op(N, Lk, "MULTIPLY", gap_hot, op(N, Lk, "MULTIPLY_ADD", mot.outputs["Fac"], 0.7, 0.75))
# a raft: dull red when fresh, black soon, a hot rim
rim = op(N, Lk, "SUBTRACT", 1.0, sstep(N, Lk, op(N, Lk, "SUBTRACT", dE, gapw), 0.0, 0.07))
raft_h = op(N, Lk, "MULTIPLY", op(N, Lk, "EXPONENT", op(N, Lk, "MULTIPLY", age, -1.0 / 0.12)), op(N, Lk, "MULTIPLY_ADD", rnd.outputs[1], 0.25, 0.08))
raft_h = op(N, Lk, "ADD", raft_h, op(N, Lk, "MULTIPLY", rim, op(N, Lk, "MULTIPLY", gap_hot, 0.5)))
heat = op(N, Lk, "ADD", lava_h, op(N, Lk, "MULTIPLY", raft, op(N, Lk, "SUBTRACT", raft_h, lava_h)))
col = ramp_(N, Lk, op(N, Lk, "MULTIPLY", heat, 1.0 / 1.2), [(0.0, (0.1, 0.004, 0.002)), (0.22, (0.45, 0.025, 0.008)), (0.42, (0.85, 0.07, 0.015)), (0.62, (1.0, 0.17, 0.025)), (0.82, (1.0, 0.36, 0.05)), (1.0, (1.0, 0.66, 0.12))])
Lk.new(col, b.inputs["Emission Color"])
Lk.new(op(N, Lk, "MULTIPLY", op(N, Lk, "POWER", heat, 1.5), LOOK["gain"] * 6.0), b.inputs["Emission Strength"])
# black crust, then moss creeping over it in patches
mn = noise(N, Lk, pos, 0.7, 3.0, 0.6)
mossy = op(N, Lk, "MULTIPLY", sstep(N, Lk, age, 1.6, 3.2), sstep(N, Lk, op(N, Lk, "ADD", mn.outputs["Fac"], op(N, Lk, "MULTIPLY", sstep(N, Lk, age, 1.6, 4.0), 0.5)), 0.5, 0.62))
bc = N.new("ShaderNodeMix")
bc.data_type = "RGBA"
Lk.new(mossy, bc.inputs["Factor"])
bc.inputs[6].default_value = (0.018, 0.017, 0.016, 1)
Lk.new(ramp_(N, Lk, mot.outputs["Fac"], [(0.3, (0.03, 0.07, 0.012)), (0.7, (0.09, 0.16, 0.025))]), bc.inputs[7])
Lk.new(bc.outputs[2], b.inputs["Base Color"])
Lk.new(op(N, Lk, "MULTIPLY_ADD", raft, 0.25, op(N, Lk, "MULTIPLY_ADD", mossy, 0.3, 0.45)), b.inputs["Roughness"])
lb = N.new("ShaderNodeBump")
lb.inputs["Distance"].default_value = 0.1
Lk.new(op(N, Lk, "ADD", op(N, Lk, "MULTIPLY", raft, 0.6), op(N, Lk, "MULTIPLY", mot.outputs["Fac"], 0.3)), lb.inputs["Height"])
Lk.new(lb.outputs[0], b.inputs["Normal"])
lava.data.materials.append(mt)


# ---------------- the plants ----------------
# kind: (asset files, scale range, count per m^2, age at which it starts growing back, how long it takes)
SPECIES = {
    # a rainforest floor: moss cushions, grass, ferns, big leaves, palms and bamboo; a few mushrooms come up first on the
    # black crust, a few orange flowers
    "mushroom": (["misc/Misc_Mushroom-Boletus_A_spring-summer-autumn-winter", "misc/Misc_Mushroom-Boletus_B_spring-summer-autumn-winter", "misc/Misc_Mushroom-Amanita_A_spring-summer-autumn-winter"], (3.5, 6.0), 0.1, 1.0, 0.2),
    "grass": (["grass/Grass_High_A_spring-summer", "grass/Grass_Basic_A_spring-summer"], (1.0, 1.6), 3.2, 1.25, 0.35),
    "cushion": (["shrubs/Shrub_Buxus-semprevirens_A_spring-summer-autumn", "shrubs/Shrub_Buxus-semprevirens_B_spring-summer-autumn"], (0.3, 0.9), 0.3, 1.35, 0.4),
    "fern": (["plants/Plant_Fern_A_spring-summer-autumn", "plants/Plant_Fern_C_spring-summer-autumn", "plants/Plant_Fern_E_spring-summer-autumn"], (0.8, 1.4), 0.3, 1.5, 0.45),
    "bigleaf": (["plants/Plant_Monstera_A_spring-summer-autumn", "plants/Plant_Aspidistra_A_spring-summer-autumn", "plants/Plant_Areca_A_spring-summer-autumn"], (0.7, 1.2), 0.3, 1.8, 0.5),
    "flower": (["plants/Plant_Hibiscus_A_spring-summer-autumn", "flowers/Flower_Papaver-rhoeas_A_spring-summer-autumn"], (0.7, 1.1), 0.1, 1.7, 0.4),
    "bamboo": (["plants/Tree_Bamboo_A_spring-summer-autumn", "plants/Tree_Bamboo_B_spring-summer-autumn"], (0.8, 1.3), 0.04, 2.1, 0.6),
    "palm": (["tropical/Tree_Areca-catechu_A_spring-summer", "tropical/Tree_Areca-catechu_B_spring-summer"], (0.3, 0.45), 0.025, 2.4, 0.8),
}
EXTRA = {"ivy": ["ivy/Ivy_Hanging_A_spring-summer-autumn", "ivy/Ivy_Hanging_B_spring-summer-autumn"], "pebble": ["rocks/Rock_Pebble_%s_spring-summer-autumn" % c for c in "ABCDE"]}
ONLY = os.environ.get("ONLY")


def burnify(m):
    """char a Botaniq material by the object's `burn` (base colour to soot) and light it with embers by `ember`"""
    if m is None or not m.use_nodes or m.get("burnified") or os.environ.get("NOBURN"):
        return
    m["burnified"] = True
    N, Lk = m.node_tree.nodes, m.node_tree.links
    out = next((n for n in N if n.type == "OUTPUT_MATERIAL" and n.is_active_output), None)
    if out is None or not out.inputs["Surface"].links:
        return
    # every colour that feeds a surface goes to soot with `burn`: Base Color of Botaniq's groups and of plain Principled
    # BSDFs, and the Color of Translucent BSDFs; backlit translucency is turned down (it made ferns glow neon)
    burn = attr(N, "burn", "OBJECT")
    ember = attr(N, "ember", "OBJECT")
    targets = []
    for n in list(N):
        if n.type == "GROUP" and "Translucency Factor" in n.inputs:
            n.inputs["Translucency Factor"].default_value = LOOK["transl"]
        if (n.type in ("GROUP", "BSDF_PRINCIPLED")) and "Base Color" in n.inputs:
            targets.append(n.inputs["Base Color"])
        if n.type == "BSDF_TRANSLUCENT":
            targets.append(n.inputs["Color"])
        if n.type == "MIX_SHADER" and not n.inputs[0].links:
            for k, sock in ((1, n.inputs[1]), (2, n.inputs[2])):
                if sock.links and sock.links[0].from_node.type == "BSDF_TRANSLUCENT":
                    n.inputs[0].default_value = LOOK["transl"] if k == 2 else 1 - LOOK["transl"]
    # Botaniq's ferns are much brighter and yellower than the rest (texture x HSV value 1.35): bring them in line
    dim = LOOK["fernDim"] if "Fern" in m.name else 1.0
    for n in N:
        if n.type == "HUE_SAT" and "Fern" in m.name:
            n.inputs["Value"].default_value = 1.0
            n.inputs["Saturation"].default_value = 0.9
    for bi in targets:
        if dim != 1.0:
            dm = N.new("ShaderNodeMix")
            dm.data_type = "RGBA"
            dm.blend_type = "MULTIPLY"
            dm.inputs["Factor"].default_value = 1.0
            if bi.links:
                Lk.new(bi.links[0].from_socket, dm.inputs[6])
            else:
                dm.inputs[6].default_value = bi.default_value
            dm.inputs[7].default_value = (dim, dim * 1.05, dim * 0.8, 1)
            Lk.new(dm.outputs[2], bi)
        mx = N.new("ShaderNodeMix")
        mx.data_type = "RGBA"
        Lk.new(burn, mx.inputs["Factor"])
        if bi.links:
            Lk.new(bi.links[0].from_socket, mx.inputs[6])
        else:
            mx.inputs[6].default_value = bi.default_value
        mx.inputs[7].default_value = (0.012, 0.01, 0.009, 1)
        Lk.new(mx.outputs[2], bi)
    alpha = next((l.from_socket for l in Lk if l.from_node.type == "TEX_IMAGE" and l.from_socket.name == "Alpha"), None)
    # embers: a hot noise on the charred parts, masked by the leaf cut-out so transparent texels never glow
    gp = N.new("ShaderNodeNewGeometry").outputs["Position"]
    en = noise(N, Lk, gp, 18.0, 3.0, 0.6)
    es = op(N, Lk, "MULTIPLY", op(N, Lk, "POWER", sstep(N, Lk, en.outputs["Fac"], 0.58, 0.8), 3.0), op(N, Lk, "MULTIPLY", ember, LOOK["ember"]))
    if alpha is not None:
        es = op(N, Lk, "MULTIPLY", es, alpha)
    em = N.new("ShaderNodeEmission")
    em.inputs["Color"].default_value = (1.0, 0.22, 0.03, 1)
    Lk.new(es, em.inputs["Strength"])
    add = N.new("ShaderNodeAddShader")
    Lk.new(out.inputs["Surface"].links[0].from_socket, add.inputs[0])
    Lk.new(em.outputs[0], add.inputs[1])
    Lk.new(add.outputs[0], out.inputs["Surface"])


bases = {}
for kind, files in [(k, v[0]) for k, v in SPECIES.items()] + list(EXTRA.items()):
    if ONLY and kind != ONLY:
        continue
    bases[kind] = []
    for f in files:
        p = os.path.join(BQ, f + ".blend")
        with bpy.data.libraries.load(p, link=False) as (src, dst):
            dst.objects = list(src.objects)
        for o in dst.objects:
            if o is not None and o.type == "MESH":
                # the asset's origin may not be at its base: remember the lowest point
                zs = [(o.matrix_world @ mathutils.Vector(c)).z for c in o.bound_box]
                for m in o.data.materials:
                    burnify(m)
                bases[kind].append((o.data, min(zs), max(zs)))
print("assets", {k: len(v) for k, v in bases.items()}, round(time.time() - t0, 1), "s")

# ---------------- export for helix.html (EXPORT=dir): meshes, textures, one turn of plant layout ----------------
if os.environ.get("EXPORT"):
    EXD = os.environ["EXPORT"]
    os.makedirs(os.path.join(EXD, "tex"), exist_ok=True)
    LIMIT = int(os.environ.get("EXPORT_FACES", "9000"))
    meshes, texdone, texalpha = [], {}, {}

    def diffuse_of(m):
        """the material's colour image (name with Diffuse, else any image feeding a colour), and whether it has alpha"""
        if m is None or not m.use_nodes:
            return None
        ims = [n.image for n in m.node_tree.nodes if n.type == "TEX_IMAGE" and n.image]
        d = [i for i in ims if "diffuse" in i.name.lower()] or [i for i in ims if "normal" not in i.name.lower()]
        return max(d, key=lambda i: i.size[0] * i.size[1]) if d else None  # the main texture, not a small helper

    def save_tex(img):
        if img.name in texdone:
            return texdone[img.name]
        nm = os.path.splitext(img.name)[0].replace(" ", "_") + ".png"
        cp = img.copy()
        w, h = cp.size
        sc_ = min(1.0, 512.0 / max(w, h))
        if sc_ < 1.0:
            cp.scale(max(4, int(w * sc_)), max(4, int(h * sc_)))
        cp.filepath_raw = os.path.join(EXD, "tex", nm)
        cp.file_format = "PNG"
        cp.save()
        # cut-outs: the texture really has transparent texels (not judged by the file name)
        cut = False
        if cp.channels == 4:
            al = np.array(cp.pixels[:], np.float32)[3::4]
            cut = bool((al < 0.5).mean() > 0.02)
        texalpha[nm] = cut
        texdone[img.name] = nm
        return nm

    def base_colour(m):
        for n in m.node_tree.nodes:
            if "Base Color" in n.inputs and not n.inputs["Base Color"].links:
                return list(n.inputs["Base Color"].default_value)[:3]
        return [0.08, 0.16, 0.04]

    mesh_index = {}
    for kind, lst in bases.items():
        for vi, (md, zmin, zmax) in enumerate(lst):
            ob = bpy.data.objects.new("x", md)
            sc.collection.objects.link(ob)
            nf = len(md.polygons)
            if nf > LIMIT:
                mo = ob.modifiers.new("dec", "DECIMATE")
                mo.ratio = LIMIT / nf
            mo2 = ob.modifiers.new("tri", "TRIANGULATE")
            dg = bpy.context.evaluated_depsgraph_get()
            me = bpy.data.meshes.new_from_object(ob.evaluated_get(dg))
            me.calc_loop_triangles()
            nt = len(me.loop_triangles)
            uvl = me.uv_layers.active
            # per corner: position, normal, uv (no vertex sharing; simple and exact for the uv seams)
            li = np.zeros(nt * 3, np.int32)
            me.loop_triangles.foreach_get("loops", li)
            vi_ = np.zeros(len(me.loops), np.int32)
            me.loops.foreach_get("vertex_index", vi_)
            co = np.zeros(len(me.vertices) * 3, np.float32)
            me.vertices.foreach_get("co", co)
            co = co.reshape(-1, 3)
            nrm = np.zeros(len(me.loops) * 3, np.float32)
            me.corner_normals.foreach_get("vector", nrm) if hasattr(me, "corner_normals") else me.loops.foreach_get("normal", nrm)
            nrm = nrm.reshape(-1, 3)
            uv = np.zeros(len(me.loops) * 2, np.float32)
            if uvl:
                uvl.data.foreach_get("uv", uv)
            uv = uv.reshape(-1, 2)
            mat = np.zeros(nt, np.int32)
            me.loop_triangles.foreach_get("material_index", mat)
            order = np.argsort(mat, kind="stable")
            tri = li.reshape(-1, 3)[order]
            mat = mat[order]
            P_ = co[vi_[tri.ravel()]]
            N_ = nrm[tri.ravel()]
            U_ = uv[tri.ravel()]
            fn = "%s_%d.bin" % (kind, vi)
            with open(os.path.join(EXD, fn), "wb") as fh:
                fh.write(P_.astype(np.float32).tobytes())
                fh.write(N_.astype(np.float32).tobytes())
                fh.write(U_.astype(np.float32).tobytes())
            groups = []
            for mi, m in enumerate(md.materials):
                sel = np.nonzero(mat == mi)[0]
                if len(sel) == 0:
                    continue
                img = diffuse_of(m)
                groups.append(dict(start=int(sel[0] * 3), count=int(len(sel) * 3), tex=save_tex(img) if img else None, alpha=bool(img and texalpha.get(save_tex(img))), colour=base_colour(m), name=m.name))
            mesh_index[(kind, vi)] = len(meshes)
            meshes.append(dict(kind=kind, file=fn, verts=int(len(P_)), zmin=zmin, zmax=zmax, groups=groups))
            print("export", kind, vi, nf, "->", nt, "tris", [g["tex"] for g in groups])
            bpy.data.objects.remove(ob)
    # one turn of layout (the page repeats it every turn: the screw symmetry)
    rows = []
    area_per_rad = 0.5 * (R1 ** 2 - R0 ** 2)
    KIND = {k: i for i, k in enumerate(SPECIES)}
    for kind, (files, srange, dens, delay, dur) in SPECIES.items():
        if kind not in bases:
            continue
        for i in range(int(dens * LOOK["density"] * LOOK["kd"].get(kind, 1.0) * area_per_rad * 2 * math.pi)):
            thp = rng.uniform(0, 2 * math.pi)
            r = math.sqrt(rng.uniform((R0 + 0.35) ** 2, (R1 - 0.35) ** 2))
            vi = rng.randrange(len(bases[kind]))
            rows.append([mesh_index[(kind, vi)], r, thp, rng.uniform(0, 2 * math.pi), rng.uniform(-0.08, 0.08), rng.uniform(-0.08, 0.08), rng.uniform(*srange), delay * rng.uniform(0.8, 1.3), dur, 0])
    if "ivy" in bases:
        n = int(2 * math.pi * R1 / 2.6)
        for i in range(n):
            thp = (i + rng.uniform(0.0, 0.6)) * 2 * math.pi / n
            vi = rng.randrange(len(bases["ivy"]))
            rows.append([mesh_index[("ivy", vi)], R1 + 0.12, thp, thp + math.pi / 2, 0, 0, rng.uniform(0.8, 1.2), 1.6 * rng.uniform(0.9, 1.2), 0.8, 1])
    if "pebble" in bases:
        for i in range(int(1.2 * LOOK["density"] * area_per_rad * 2 * math.pi * 0.22)):
            thp = rng.uniform(0, 2 * math.pi)
            u = rng.choice([rng.uniform(0.0, 0.11), rng.uniform(0.89, 1.0)])
            vi = rng.randrange(len(bases["pebble"]))
            rows.append([mesh_index[("pebble", vi)], R0 + 0.1 + (R1 - R0 - 0.2) * u, thp, rng.uniform(0, 6.3), rng.uniform(0, 3), rng.uniform(0, 3), rng.uniform(6.0, 18.0), 0, 0, 2])
    inst = np.array(rows, np.float32)
    inst.tofile(os.path.join(EXD, "instances.bin"))
    keep = {k: LOOK[k] for k in ("R0", "R1", "pitch", "thick", "lavaT", "crustT", "chan", "headL", "burnW", "sinkA")}
    json.dump(dict(meshes=meshes, instances=len(rows), stride=10, look=keep), open(os.path.join(EXD, "manifest.json"), "w"), indent=1)
    print("exported", len(meshes), "meshes", len(rows), "instances", len(texdone), "textures to", EXD)
    sys.exit(0)


def plant_state(a, delay, dur):
    """(scale, burn, ember, sink) of a plant `a` radians of age behind the front"""
    if a < 0:
        return 1.0, 0.0, 0.0, 0.0
    bw = LOOK["burnW"]
    if a < LOOK["sinkA"]:
        burn = float(smooth(0.0, bw, a))
        ember = float(smooth(0.0, 0.3 * bw, a) * (1 - smooth(bw, LOOK["sinkA"], a)))
        return 1.0, burn, ember, float(smooth(0.25 * bw, LOOK["sinkA"], a))
    s = float(smooth(delay, delay + dur, a))
    return s, 0.0, 0.0, 0.0


area_per_rad = 0.5 * (R1 ** 2 - R0 ** 2)
n_inst = 0
for kind, (files, srange, dens, delay, dur) in SPECIES.items():
    if kind not in bases:
        continue
    cnt = int(dens * LOOK["density"] * LOOK["kd"].get(kind, 1.0) * area_per_rad * (TH1 - TH0))
    for i in range(cnt):
        thp = rng.uniform(TH0 + 0.2, TH1 - 0.2)
        r = math.sqrt(rng.uniform((R0 + 0.35) ** 2, (R1 - 0.35) ** 2))
        a = (FRONT - thp) if LOOK["lava"] else -1.0
        sc_s, burn, ember, sink = plant_state(a, delay * rng.uniform(0.8, 1.3), dur)
        if sc_s < 0.03 or sink > 0.98:
            continue
        # nothing right in front of the lens
        thc_ = FRONT + LOOK["camAhead"]
        if not os.environ.get("OVERVIEW") and LOOK["cam"] == "ramp" and math.hypot(r * math.cos(thp) - LOOK["camR"] * math.cos(thc_), r * math.sin(thp) - LOOK["camR"] * math.sin(thc_)) < LOOK["clear"] * (1.0 + 2.0 * (kind in ("shrub", "sapling", "tree"))):
            continue
        u = (r - R0) / (R1 - R0)
        z = float(ground(r, thp)) + (float(lavat(u, a)) if a > 0 else 0.0)
        md, zmin, _zmax = rng.choice(bases[kind])
        ob = bpy.data.objects.new(kind, md)
        s = rng.uniform(*srange) * sc_s
        ob.scale = (s, s, s * (1 - 0.85 * sink))
        ob.rotation_euler = (rng.uniform(-0.08, 0.08), rng.uniform(-0.08, 0.08), rng.uniform(0, 2 * math.pi))
        ob.location = (r * math.cos(thp), r * math.sin(thp), z - zmin * s - 0.02 - 0.4 * sink * s)
        ob["burn"] = burn
        ob["ember"] = ember
        sc.collection.objects.link(ob)
        n_inst += 1

# ivy hanging from the outer rim (it burns and grows back like the rest), pebbles along both rims (they stay)
def place(md, loc, rot, s, burn=0.0, ember=0.0, kind="x"):
    ob = bpy.data.objects.new(kind, md)
    ob.scale = (s, s, s)
    ob.rotation_euler = rot
    ob.location = loc
    ob["burn"] = burn
    ob["ember"] = ember
    sc.collection.objects.link(ob)


if "ivy" in bases:
    for i in range(int((TH1 - TH0) * R1 / 2.6)):
        thp = TH0 + (i + rng.uniform(0.0, 0.6)) * 2.6 / R1
        a = (FRONT - thp) if LOOK["lava"] else -1.0
        sc_s, burn, ember, sink = plant_state(a, 1.6 * rng.uniform(0.9, 1.2), 0.8)
        if sc_s < 0.05 or sink > 0.95:
            continue
        md, zmin, zmax = rng.choice(bases["ivy"])
        s = rng.uniform(0.8, 1.2) * (0.3 + 0.7 * sc_s)
        rr = R1 + 0.12
        top = float(ground(R1 - 0.05, thp)) + 0.05
        place(md, (rr * math.cos(thp), rr * math.sin(thp), top - zmax * s), (0, 0, thp + math.pi / 2), s, burn, ember, "ivy")
        n_inst += 1
if "pebble" in bases:
    for i in range(int(1.2 * LOOK["density"] * area_per_rad * (TH1 - TH0) * 0.22)):
        thp = rng.uniform(TH0, TH1)
        u = rng.choice([rng.uniform(0.0, 0.11), rng.uniform(0.89, 1.0)])
        r = R0 + 0.1 + (R1 - R0 - 0.2) * u
        md, zmin, zmax = rng.choice(bases["pebble"])
        s = rng.uniform(6.0, 18.0)
        a = (FRONT - thp) if LOOK["lava"] else -1.0
        sc_b = float(smooth(0.0, 0.1, a) * (1 - smooth(1.4, 2.6, a))) * 0.8  # soot next to the lava for a while
        place(md, (r * math.cos(thp), r * math.sin(thp), float(ground(r, thp)) - zmin * s - 0.3 * (zmax - zmin) * s), (rng.uniform(0, 3), rng.uniform(0, 3), rng.uniform(0, 6.3)), s, sc_b, 0.0, "pebble")
        n_inst += 1

# ---------------- the realistic version (LOOK real=1): character and depth, after the reference of a misty spiral ----------------
# one sculptural tree a turn, mossy boulders, glowing mushrooms up the inner wall, heavy vines on both rims, a misty
# valley of cliffs behind, a big leaf right in front of the lens
if LOOK["real"]:
    def load_one(path):
        p_ = os.path.join(BQ, path + ".blend")
        with bpy.data.libraries.load(p_, link=False) as (src, dst):
            dst.objects = list(src.objects)
        o = next(o for o in dst.objects if o is not None and o.type == "MESH")
        for m in o.data.materials:
            burnify(m)
        zs = [(o.matrix_world @ mathutils.Vector(c)).z for c in o.bound_box]
        return o.data, min(zs), max(zs)

    # the special trees: a live oak, wide and twisted, on the middle of the ramp, one a turn
    oak = load_one("deciduous/Tree_Quercus-agrifolia_A_summer")
    for k in range(-3, 4):
        thp = LOOK["oakA"] + k * 2 * math.pi
        if thp < TH0 + 0.2 or thp > TH1 - 0.2:
            continue
        a = (FRONT - thp) if LOOK["lava"] else -1.0
        sc_s, burn, ember, sink = plant_state(a, 2.4, 1.0)
        if sc_s < 0.03 or sink > 0.98:
            continue
        r = LOOK["oakR"]
        s = LOOK["oakS"] * sc_s
        u = (r - R0) / (R1 - R0)
        z = float(ground(r, thp)) + (float(lavat(u, a)) if a > 0 else 0.0)
        place(oak[0], (r * math.cos(thp), r * math.sin(thp), z - oak[1] * s - 0.1 - 0.5 * sink * s), (0, 0, thp * 1.7 + 0.6), s, burn, ember, "oak")
        n_inst += 1

    # mossy boulders: a granite scan with moss on whatever faces up
    rocks = [load_one("rocks/Rock_Granite-Photoscan_%s_spring-summer-autumn" % c) for c in "ABC"]
    for md, _z0, _z1 in rocks:
        for m in md.materials:
            if m.get("mossy"):
                continue
            m["mossy"] = True
            N_, L_ = m.node_tree.nodes, m.node_tree.links
            tgt = next((n.inputs["Base Color"] for n in N_ if "Base Color" in n.inputs and n.inputs["Base Color"].links), None)
            if tgt is None:
                continue
            src_ = tgt.links[0].from_socket
            geo = N_.new("ShaderNodeNewGeometry")
            sz = N_.new("ShaderNodeSeparateXYZ")
            L_.new(geo.outputs["Normal"], sz.inputs[0])
            nz = N_.new("ShaderNodeTexNoise")
            nz.inputs["Scale"].default_value = 3.0
            nz.inputs["Detail"].default_value = 6.0
            L_.new(geo.outputs["Position"], nz.inputs["Vector"])
            f = N_.new("ShaderNodeMath")
            f.operation = "MULTIPLY_ADD"
            L_.new(sz.outputs[2], f.inputs[0])
            f.inputs[1].default_value = 1.6
            L_.new(nz.outputs["Fac"], f.inputs[2])
            mr = N_.new("ShaderNodeMapRange")
            mr.inputs["From Min"].default_value = 0.9
            mr.inputs["From Max"].default_value = 1.25
            L_.new(f.outputs[0], mr.inputs["Value"])
            mossc = N_.new("ShaderNodeValToRGB")
            mossc.color_ramp.elements[0].color = (0.05, 0.11, 0.015, 1)
            mossc.color_ramp.elements[1].color = (0.16, 0.26, 0.03, 1)
            L_.new(nz.outputs["Fac"], mossc.inputs["Fac"])
            mx = N_.new("ShaderNodeMix")
            mx.data_type = "RGBA"
            L_.new(mr.outputs["Result"], mx.inputs["Factor"])
            L_.new(src_, mx.inputs[6])
            L_.new(mossc.outputs["Color"], mx.inputs[7])
            L_.new(mx.outputs[2], tgt)
    rr_ = random.Random(21)
    for k in range(-3, 4):
        for j in range(LOOK["boulders"]):
            thp = rr_.uniform(0, 2 * math.pi) + k * 2 * math.pi
            r = rr_.uniform(R0 + 0.8, R1 - 0.8)
            s = rr_.uniform(0.18, 0.5)
            rot = (rr_.uniform(-0.3, 0.3), rr_.uniform(-0.3, 0.3), rr_.uniform(0, 6.3))
            md, z0, z1 = rr_.choice(rocks)
            if thp < TH0 or thp > TH1:
                continue
            a = (FRONT - thp) if LOOK["lava"] else -1.0
            sc_b = float(smooth(0.0, 0.1, a) * (1 - smooth(1.4, 2.6, a))) * 0.9
            place(md, (r * math.cos(thp), r * math.sin(thp), float(ground(r, thp)) - z0 * s - 0.35 * (z1 - z0) * s), rot, s, sc_b, 0.0, "boulder")
            n_inst += 1

    # glowing mushrooms up the inner wall, in little tiers
    shroom = bases.get("mushroom", [None])[0]
    if shroom:
        glowed = set()
        for m in shroom[0].materials:
            if m.name in glowed:
                continue
            glowed.add(m.name)
            N_, L_ = m.node_tree.nodes, m.node_tree.links
            out = next(n for n in N_ if n.type == "OUTPUT_MATERIAL" and n.is_active_output)
            em = N_.new("ShaderNodeEmission")
            em.inputs["Color"].default_value = (1.0, 0.55, 0.18, 1)
            em.inputs["Strength"].default_value = LOOK["shroomGlow"]
            ad = N_.new("ShaderNodeAddShader")
            L_.new(out.inputs["Surface"].links[0].from_socket, ad.inputs[0])
            L_.new(em.outputs[0], ad.inputs[1])
            L_.new(ad.outputs[0], out.inputs["Surface"])
        md, z0, z1 = shroom
        thp = TH0 + 0.3
        while thp < TH1 - 0.3:
            a = (FRONT - thp) if LOOK["lava"] else -1.0
            if not (0 < a < 1.2):  # (burnt off the wall for a while behind the front)
                top = float(ground(R0, thp))
                for t_ in range(rr_.randint(2, 4)):
                    s = rr_.uniform(3.5, 6.0)
                    zz = top - rr_.uniform(0.25, 1.3)
                    rr2 = R0 - 0.16 + 0.05 * rr_.random()
                    th2 = thp + rr_.uniform(-0.05, 0.05)
                    place(md, (rr2 * math.cos(th2), rr2 * math.sin(th2), zz - z0 * s), (rr_.uniform(-0.15, 0.15), rr_.uniform(-0.15, 0.15), rr_.uniform(0, 6.3)), s, 0.0, 0.0, "shroom")
                    n_inst += 1
            thp += rr_.uniform(0.35, 0.7)

    # vines hanging from the inner rim too, and longer ones on the outer
    if "ivy" in bases:
        for rim, step, R_ in ((0, 1.7, R0 - 0.1), (1, 1.6, R1 + 0.12)):
            for i in range(int((TH1 - TH0) * R_ / step)):
                thp = TH0 + (i + rr_.uniform(0.0, 0.6)) * step / R_
                a = (FRONT - thp) if LOOK["lava"] else -1.0
                sc_s, burn, ember, sink = plant_state(a, 1.6 * rr_.uniform(0.9, 1.2), 0.8)
                if sc_s < 0.05 or sink > 0.95:
                    continue
                md, z0, z1 = rr_.choice(bases["ivy"])
                s = rr_.uniform(0.9, 1.4) * (0.3 + 0.7 * sc_s)
                top = float(ground(R_ + (0.05 if rim == 0 else -0.05), thp)) + 0.05
                ob = bpy.data.objects.new("ivy", md)
                ob.scale = (s, s, s * LOOK["vineLen"])
                ob.rotation_euler = (0, 0, thp + math.pi / 2)
                ob.location = (R_ * math.cos(thp), R_ * math.sin(thp), top - z1 * s * LOOK["vineLen"])
                ob["burn"], ob["ember"] = burn, ember
                sc.collection.objects.link(ob)
                n_inst += 1

    # the valley: rock pillars in the mist, jungle on their tops
    rock_mat = bpy.data.materials.new("cliff")
    rock_mat.use_nodes = True
    N_, L_ = rock_mat.node_tree.nodes, rock_mat.node_tree.links
    pb = next(n for n in N_ if n.type == "BSDF_PRINCIPLED")
    geo = N_.new("ShaderNodeNewGeometry")
    nz = N_.new("ShaderNodeTexNoise")
    nz.inputs["Scale"].default_value = 0.4
    nz.inputs["Detail"].default_value = 8.0
    L_.new(geo.outputs["Position"], nz.inputs["Vector"])
    cr_ = N_.new("ShaderNodeValToRGB")
    _cc = LOOK.get("cliffCol", [[0.02, 0.025, 0.02], [0.07, 0.09, 0.05]])
    cr_.color_ramp.elements[0].color = (*_cc[0], 1)
    cr_.color_ramp.elements[1].color = (*_cc[1], 1)
    L_.new(nz.outputs["Fac"], cr_.inputs["Fac"])
    L_.new(cr_.outputs["Color"], pb.inputs["Base Color"])
    pb.inputs["Roughness"].default_value = 0.9
    zf = -P * FRONT / (2 * math.pi)
    camAz = FRONT + LOOK["overA"]
    for k in range(LOOK["pillars"]):
        ang = camAz + math.pi + (k / max(LOOK["pillars"] - 1, 1) - 0.5) * 2.0 + rr_.uniform(-0.12, 0.12)
        d = rr_.uniform(*LOOK.get("pillarD", [60.0, 130.0]))
        rad = rr_.uniform(*LOOK.get("pillarRad", [5.0, 11.0]))
        h0, h1 = zf - 90.0, zf + rr_.uniform(-16.0, 2.0)
        bpy.ops.mesh.primitive_cylinder_add(vertices=48, radius=rad, depth=h1 - h0, location=(d * math.cos(ang), d * math.sin(ang), (h0 + h1) / 2))
        pil = bpy.context.active_object
        pil.name = "pillar"
        bpy.ops.object.mode_set(mode="EDIT")
        bpy.ops.mesh.subdivide(number_cuts=24)
        bpy.ops.object.mode_set(mode="OBJECT")
        tx = bpy.data.textures.new("pn%d" % k, "CLOUDS")
        tx.noise_scale = rad * 0.5
        dm = pil.modifiers.new("disp", "DISPLACE")
        dm.texture = tx
        dm.strength = rad * 0.35
        pil.data.materials.append(rock_mat)
        # jungle on top
        for j in range(int(rad * 1.6)):
            md, z0, z1 = rr_.choice(bases.get("bigleaf", []) + bases.get("palm", []))
            q = rr_.uniform(0, rad * 0.8)
            qa = rr_.uniform(0, 6.3)
            s = rr_.uniform(1.0, 2.2) if z1 - z0 < 3 else rr_.uniform(0.4, 0.7)
            place(md, (pil.location.x + q * math.cos(qa), pil.location.y + q * math.sin(qa), h1 - z0 * s - 0.3), (0, 0, rr_.uniform(0, 6.3)), s, 0.0, 0.0, "crown")
print("plants", n_inst, round(time.time() - t0, 1), "s")

if os.environ.get("CLAY"):
    cm = bpy.data.materials.new("clay")
    for o in sc.objects:
        if o.type == "MESH" and o.name in ("ramp", "lava"):
            o.data.materials.clear()
            o.data.materials.append(cm)

# ---------------- light, camera, render ----------------
wd = bpy.data.worlds.new("w")
sc.world = wd
wd.use_nodes = True
WN, WL = wd.node_tree.nodes, wd.node_tree.links
bg = next(n for n in WN if n.type == "BACKGROUND")
gr = WN.new("ShaderNodeTexGradient")
gr.gradient_type = "LINEAR"
tc = WN.new("ShaderNodeTexCoord")
mp = WN.new("ShaderNodeMapping")
mp.inputs["Rotation"].default_value = (0, -math.pi / 2, 0)
WL.new(tc.outputs["Generated"], mp.inputs["Vector"])
WL.new(mp.outputs[0], gr.inputs["Vector"])
skyr = WN.new("ShaderNodeValToRGB")
cr = skyr.color_ramp
cr.elements[0].position, cr.elements[0].color = 0.4, (0.75, 0.55, 0.32, 1)
cr.elements[1].position, cr.elements[1].color = 0.8, (0.55, 0.6, 0.62, 1)
WL.new(gr.outputs["Fac"], skyr.inputs["Fac"])
WL.new(skyr.outputs["Color"], bg.inputs["Color"])
skyOut = skyr.outputs["Color"]
if LOOK["real"]:
    # a physical sky lit by the same sun (set below, once its direction is known)
    skyT = WN.new("ShaderNodeTexSky")
    skyT.sky_type = "MULTIPLE_SCATTERING"
    skyT.sun_disc = False
    skyT.air_density = 1.0
    skyT.aerosol_density = LOOK["aerosol"]
    skyOut = skyT.outputs["Color"]
    WL.new(skyOut, bg.inputs["Color"])
bg.inputs["Strength"].default_value = LOOK["sky"]
# the camera sees its own, dimmer background (the lighting sky would read as a white void once the plants are lit well)
lp = WN.new("ShaderNodeLightPath")
bgc = WN.new("ShaderNodeBackground")
if LOOK["bgFlat"]:
    bgc.inputs["Color"].default_value = (*LOOK["bgFlat"], 1)
else:
    WL.new(skyOut, bgc.inputs["Color"])
bgc.inputs["Strength"].default_value = LOOK["bgCam"]
mxs = WN.new("ShaderNodeMixShader")
WL.new(lp.outputs["Is Camera Ray"], mxs.inputs[0])
WL.new(bg.outputs[0], mxs.inputs[1])
WL.new(bgc.outputs[0], mxs.inputs[2])
WL.new(mxs.outputs[0], next(n for n in WN if n.type == "OUTPUT_WORLD").inputs["Surface"])

sd = bpy.data.lights.new("sun", "SUN")
sd.energy = LOOK["sun"]
sd.angle = math.radians(LOOK["sunAngle"])
sd.color = tuple(LOOK["moonCol"]) if LOOK["cam"] == "iso" else tuple(LOOK.get("sunCol", (1.0, 0.82, 0.62)))
so = bpy.data.objects.new("sun", sd)
sc.collection.objects.link(so)
el, az = math.radians(LOOK["sunEl"]), math.radians(LOOK["sunAz"])
if LOOK["cam"] in ("over", "iso"):
    az = FRONT + LOOK["overA"] + math.radians(LOOK["sunRel"])  # against the light: the sun behind the spiral
so.rotation_euler = (-mathutils.Vector((math.cos(el) * math.cos(az), math.cos(el) * math.sin(az), math.sin(el)))).to_track_quat("-Z", "Y").to_euler()
if LOOK["real"]:
    skyT.sun_elevation = el
    skyT.sun_rotation = math.atan2(math.cos(el) * math.cos(az), math.cos(el) * math.sin(az))  # (from +Y towards +X)

# a soft fill from the camera's side (the bounce off the bright air the reference has), no shadows
if LOOK["fill"] > 0:
    fd = bpy.data.lights.new("fill", "SUN")
    fd.energy = LOOK["fill"]
    fd.angle = math.radians(40)
    fd.color = tuple(LOOK["fillCol"])
    fd.use_shadow = False
    fo = bpy.data.objects.new("fill", fd)
    sc.collection.objects.link(fo)
    fa = FRONT + LOOK["overA"] + 0.5
    fo.rotation_euler = (-mathutils.Vector((math.cos(fa) * 0.8, math.sin(fa) * 0.8, 0.6))).to_track_quat("-Z", "Y").to_euler()
    if hasattr(fo, "visible_volume_scatter"):
        fo.visible_volume_scatter = False  # (the fill lights surfaces only: the shafts stay the sun's)

# the lava's glow thrown on its surroundings (a pool of warm light, like a lamp in a night scene)
if LOOK["lavaLight"] > 0:
    for k, u in enumerate((0.25, 0.5, 0.75)):
        r = R0 + (R1 - R0) * u
        th_ = FRONT - 0.08
        ld = bpy.data.lights.new("lavaglow%d" % k, "POINT")
        ld.energy = LOOK["lavaLight"]
        ld.shadow_soft_size = 1.2
        ld.color = (1.0, 0.38, 0.08)
        lo = bpy.data.objects.new("lavaglow%d" % k, ld)
        lo.location = (r * math.cos(th_), r * math.sin(th_), float(ground(r, th_)) + 1.4)
        sc.collection.objects.link(lo)

# warm haze around everything (the diorama's golden backlit air)
if LOOK["haze"] > 0:
    vm = bpy.data.materials.new("haze")
    vm.use_nodes = True
    VN = vm.node_tree.nodes
    VN.clear()
    pv = VN.new("ShaderNodeVolumePrincipled")
    pv.inputs["Density"].default_value = LOOK["haze"]
    pv.inputs["Color"].default_value = (1.0, 0.85, 0.7, 1)
    pv.inputs["Anisotropy"].default_value = 0.55
    if LOOK["real"] and LOOK.get("hazeRadial"):
        # thin round the spiral (crisp and saturated), deepening with the distance from its axis
        VL_ = vm.node_tree.links
        tcv = VN.new("ShaderNodeTexCoord")
        sxy = VN.new("ShaderNodeSeparateXYZ")
        VL_.new(tcv.outputs["Object"], sxy.inputs[0])
        cxy = VN.new("ShaderNodeCombineXYZ")
        VL_.new(sxy.outputs["X"], cxy.inputs["X"])
        VL_.new(sxy.outputs["Y"], cxy.inputs["Y"])
        ln = VN.new("ShaderNodeVectorMath")
        ln.operation = "LENGTH"
        VL_.new(cxy.outputs[0], ln.inputs[0])
        mr = VN.new("ShaderNodeMapRange")
        mr.inputs["From Min"].default_value = LOOK["hazeNear"]
        mr.inputs["From Max"].default_value = LOOK["hazeFar"]
        mr.inputs["To Min"].default_value = LOOK["haze"] * 0.12
        mr.inputs["To Max"].default_value = LOOK["haze"]
        VL_.new(ln.outputs["Value"], mr.inputs["Value"])
        VL_.new(mr.outputs["Result"], pv.inputs["Density"])
    if LOOK["real"]:
        pv.inputs["Color"].default_value = (*LOOK["hazeCol"], 1)
        pv.inputs["Anisotropy"].default_value = LOOK["hazeAniso"]
    if LOOK["real"] and LOOK["hazeFront"] is not None:
        # density along the line of sight: hazeFront x haze on the camera's side, rising to haze behind the axis
        VL_ = vm.node_tree.links
        ca = FRONT + LOOK["overA"]
        tcv = VN.new("ShaderNodeTexCoord")
        dp = VN.new("ShaderNodeVectorMath")
        dp.operation = "DOT_PRODUCT"
        VL_.new(tcv.outputs["Object"], dp.inputs[0])
        dp.inputs[1].default_value = (math.cos(ca), math.sin(ca), 0.0)
        mr = VN.new("ShaderNodeMapRange")
        mr.interpolation_type = "SMOOTHSTEP"
        mr.inputs["From Min"].default_value = LOOK["hazeRamp"][0]
        mr.inputs["From Max"].default_value = LOOK["hazeRamp"][1]
        mr.inputs["To Min"].default_value = LOOK["haze"]
        mr.inputs["To Max"].default_value = LOOK["haze"] * LOOK["hazeFront"]
        VL_.new(dp.outputs["Value"], mr.inputs["Value"])
        VL_.new(mr.outputs["Result"], pv.inputs["Density"])
    vm.node_tree.links.new(pv.outputs[0], VN.new("ShaderNodeOutputMaterial").inputs["Volume"])
    zc = -P * FRONT / (2 * math.pi)
    hm = bpy.data.meshes.new("haze")
    S_ = 70.0
    vs = [(x, y, z) for x in (-S_, S_) for y in (-S_, S_) for z in (zc - 40, zc + 40)]
    if LOOK["real"]:
        # dense only round the spiral: the bright air the light shafts and the glow come from
        bx, bdn, bup = LOOK["hazeBox"]
        vs = [(x, y, z) for x in (-bx, bx) for y in (-bx, bx) for z in (zc - bdn, zc + bup)]
        if LOOK["hazeBehind"] is not None:
            # only behind the spiral as the camera sees it: from hazeBehind metres in front of the axis, away from the
            # camera, wide; the near half of the spiral stays clear (no sun scattered straight into the lens)
            ca = FRONT + LOOK["overA"]
            dx, dy = math.cos(ca), math.sin(ca)  # towards the camera
            ex, ey = -dy, dx
            vs = []
            for a_ in (LOOK["hazeBehind"], -LOOK["hazeFar2"]):
                for b_ in (-LOOK["hazeWide"], LOOK["hazeWide"]):
                    for z_ in (zc - bdn, zc + bup):
                        vs.append((a_ * dx + b_ * ex, a_ * dy + b_ * ey, z_))
    hm.from_pydata(vs, [], [(0, 1, 3, 2), (4, 6, 7, 5), (0, 4, 5, 1), (2, 3, 7, 6), (0, 2, 6, 4), (1, 5, 7, 3)])
    ho = bpy.data.objects.new("haze", hm)
    hm.materials.append(vm)
    sc.collection.objects.link(ho)
    if LOOK["real"] and LOOK["hazeCyl"]:
        # instead: a cylinder hugging the spiral (the shafts live between and inside the turns; the camera looks through
        # only a metre or two of it before the near rim)
        bpy.data.objects.remove(ho)
        _, bdn, bup = LOOK["hazeBox"]
        bpy.ops.mesh.primitive_cylinder_add(vertices=96, radius=LOOK["hazeCyl"], depth=bdn + bup, location=(0, 0, zc + (bup - bdn) / 2))
        hc = bpy.context.active_object
        hc.name = "haze"
        hc.data.materials.append(vm)

# the camera: ahead of the front on the ramp, looking back up it at the front
thc = FRONT + LOOK["camAhead"]
cpos = mathutils.Vector((LOOK["camR"] * math.cos(thc), LOOK["camR"] * math.sin(thc), float(ground(LOOK["camR"], thc)) + LOOK["camH"]))
thl_ = FRONT - LOOK["lookBack"]
tpos = mathutils.Vector((LOOK["lookR"] * math.cos(thl_), LOOK["lookR"] * math.sin(thl_), float(ground(LOOK["lookR"], thl_)) + LOOK["lookH"]))
cd = bpy.data.cameras.new("cam")
cd.sensor_fit = "VERTICAL"
cd.angle_y = math.radians(LOOK["fov"])
cd.clip_start = 0.05
cd.clip_end = 400
cam = bpy.data.objects.new("cam", cd)
sc.collection.objects.link(cam)
if LOOK["cam"] == "over" and not os.environ.get("OVERVIEW"):
    # outside and above, the whole spiral in view (the composition of the first overview), focused on the front
    zf = -P * FRONT / (2 * math.pi)
    ta = FRONT + LOOK["overA"]
    cpos = mathutils.Vector((LOOK["overR"] * math.cos(ta), LOOK["overR"] * math.sin(ta), zf + LOOK["overH"]))
    lr, la, lh = LOOK["overLook"]
    tpos = mathutils.Vector((lr * math.cos(FRONT + la), lr * math.sin(FRONT + la), zf + lh))
    cd.angle_y = math.radians(LOOK["overFov"])
    fpt = mathutils.Vector((6.5 * math.cos(FRONT), 6.5 * math.sin(FRONT), float(ground(6.5, FRONT))))
    cd.dof.use_dof = LOOK["fstop"] > 0
    cd.dof.focus_distance = (fpt - cpos).length
    cd.dof.aperture_fstop = max(LOOK["fstop"], 0.01)
if LOOK["cam"] == "iso" and not os.environ.get("OVERVIEW"):
    # isometric, orthographic (the game look): the spiral as a block in the dark, looked at from a fixed elevation
    zf = -P * FRONT / (2 * math.pi)
    ta, te = FRONT + LOOK["isoA"], math.radians(LOOK["isoEl"])
    tpos = mathutils.Vector((0.0, 0.0, zf + LOOK["isoLook"]))
    if LOOK.get("isoAt"):  # look at a point on the ramp instead: (radius, angle from the front, height)
        lr, la, lh = LOOK["isoAt"]
        tpos = mathutils.Vector((lr * math.cos(FRONT + la), lr * math.sin(FRONT + la), float(ground(lr, FRONT + la)) + lh))
    cpos = tpos + 80.0 * mathutils.Vector((math.cos(te) * math.cos(ta), math.cos(te) * math.sin(ta), math.sin(te)))
    cd.type = "ORTHO"
    cd.ortho_scale = LOOK["isoScale"]
if LOOK["cam"] == "side" and not os.environ.get("OVERVIEW"):
    # outside the helicoid, a little ahead of the front and above it: the front on this turn, the regrowth on the turn
    # above, the lush turn below
    zf = -P * FRONT / (2 * math.pi)
    ta = FRONT + LOOK["sideA"]
    cpos = mathutils.Vector((LOOK["sideR"] * math.cos(ta), LOOK["sideR"] * math.sin(ta), zf + LOOK["sideH"]))
    lr, la, lh = LOOK["sideLook"]
    tpos = mathutils.Vector((lr * math.cos(FRONT + la), lr * math.sin(FRONT + la), zf + lh))
    cd.angle_y = math.radians(LOOK["sideFov"])
if os.environ.get("OVERVIEW"):
    # a look at the whole thing from outside, for checking the layout
    cpos = mathutils.Vector((32.0 * math.cos(FRONT + 0.3), 32.0 * math.sin(FRONT + 0.3), -P * FRONT / (2 * math.pi) + 16.0))
    tpos = mathutils.Vector((0.0, 0.0, -P * FRONT / (2 * math.pi) - 2.0))
    cd.angle_y = math.radians(45)
cam.location = cpos
cam.rotation_euler = (tpos - cpos).to_track_quat("-Z", "Y").to_euler()
sc.camera = cam

# ---- the realistic version's air: low mist filling the valley (denser downwards), a warm bright sky behind, and a big
# leaf just in front of the lens, out of focus
if LOOK["real"]:
    zf = -P * FRONT / (2 * math.pi)
    vm = bpy.data.materials.new("mist")
    vm.use_nodes = True
    VN, VL = vm.node_tree.nodes, vm.node_tree.links
    VN.clear()
    pv = VN.new("ShaderNodeVolumePrincipled")
    pv.inputs["Color"].default_value = (1.0, 0.95, 0.88, 1)
    pv.inputs["Anisotropy"].default_value = 0.6
    tc_ = VN.new("ShaderNodeTexCoord")
    sp = VN.new("ShaderNodeSeparateXYZ")
    VL.new(tc_.outputs["Object"], sp.inputs[0])
    nz = VN.new("ShaderNodeTexNoise")
    nz.inputs["Scale"].default_value = 0.035
    nz.inputs["Detail"].default_value = 4.0
    VL.new(tc_.outputs["Object"], nz.inputs["Vector"])
    # density: 0 above the mist top, rising below it, broken up by noise into banks
    h = VN.new("ShaderNodeMapRange")
    h.inputs["From Min"].default_value = 0.0
    h.inputs["From Max"].default_value = -14.0
    h.inputs["To Min"].default_value = 0.0
    h.inputs["To Max"].default_value = 1.0
    VL.new(sp.outputs["Z"], h.inputs["Value"])
    nb = VN.new("ShaderNodeMapRange")
    nb.inputs["From Min"].default_value = 0.35
    nb.inputs["From Max"].default_value = 0.7
    VL.new(nz.outputs["Fac"], nb.inputs["Value"])
    m1 = VN.new("ShaderNodeMath")
    m1.operation = "MULTIPLY"
    VL.new(h.outputs["Result"], m1.inputs[0])
    VL.new(nb.outputs["Result"], m1.inputs[1])
    m2 = VN.new("ShaderNodeMath")
    m2.operation = "MULTIPLY"
    VL.new(m1.outputs[0], m2.inputs[0])
    m2.inputs[1].default_value = LOOK["mist"]
    if LOOK.get("mistNoise"):
        VL.new(m2.outputs[0], pv.inputs["Density"])
    else:
        pv.inputs["Density"].default_value = LOOK["mist"]
    VL.new(pv.outputs[0], VN.new("ShaderNodeOutputMaterial").inputs["Volume"])
    mm = bpy.data.meshes.new("mist")
    S_ = 110.0
    top_ = zf + LOOK["mistTop"]
    vs = [(x, y, z) for x in (-S_, S_) for y in (-S_, S_) for z in (top_ - 50, top_)]
    mm.from_pydata(vs, [], [(0, 1, 3, 2), (4, 6, 7, 5), (0, 4, 5, 1), (2, 3, 7, 6), (0, 2, 6, 4), (1, 5, 7, 3)])
    mo = bpy.data.objects.new("mist", mm)
    mo.location = (0, 0, 0)
    mm.materials.append(vm)
    sc.collection.objects.link(mo)
    # (object coordinates: z = 0 at the mist top, so shift the mesh down and the object up)
    for v in mm.vertices:
        v.co.z -= top_
    mo.location.z = top_
    if LOOK["banks"]:
        bm_ = bpy.data.materials.new("bank")
        bm_.use_nodes = True
        BN = bm_.node_tree.nodes
        BN.clear()
        bv = BN.new("ShaderNodeVolumePrincipled")
        bv.inputs["Density"].default_value = LOOK["bankD"]
        bv.inputs["Color"].default_value = (1.0, 0.97, 0.92, 1)
        bv.inputs["Anisotropy"].default_value = 0.5
        bm_.node_tree.links.new(bv.outputs[0], BN.new("ShaderNodeOutputMaterial").inputs["Volume"])
        rb_ = random.Random(9)
        camAz_ = math.atan2(cpos.y, cpos.x)
        for k in range(LOOK["banks"]):
            ang = camAz_ + math.pi + rb_.uniform(-1.3, 1.3)
            d = rb_.uniform(14.0, 70.0)
            bpy.ops.mesh.primitive_uv_sphere_add(segments=24, ring_count=12, radius=1, location=(d * math.cos(ang), d * math.sin(ang), zf + rb_.uniform(-20.0, -6.0)))
            bo = bpy.context.active_object
            bo.name = "bank"
            bo.scale = (rb_.uniform(12, 26), rb_.uniform(10, 22), rb_.uniform(3, 6))
            bo.data.materials.append(bm_)
            bo.visible_shadow = False
    if LOOK["fgLeaf"] and bases.get("bigleaf"):
        md, z0, z1 = bases["bigleaf"][0]
        fwd = (tpos - cpos).normalized()
        right = fwd.cross(mathutils.Vector((0, 0, 1))).normalized()
        up = right.cross(fwd)
        p_ = cpos + fwd * 4.5 - right * 2.2 - up * 1.6
        ob = bpy.data.objects.new("fgleaf", md)
        ob.scale = (1.6, 1.6, 1.6)
        ob.location = p_ - mathutils.Vector((0, 0, z0 * 1.6 + 0.6))
        ob.rotation_euler = (0.3, -0.2, math.atan2(fwd.y, fwd.x) + 2.2)
        ob["burn"], ob["ember"] = 0.0, 0.0
        sc.collection.objects.link(ob)

# ---------------- what is around it ----------------
# towers: the whole spiral (ramp, lava, plants) instanced far off, each turned to another moment of the cycle and lifted
# or lowered, fading into the haze. giant: a few huge out-of-focus leaves around it, so it reads as a miniature.
if LOOK["bg"] in ("towers", "both"):
    col = bpy.data.collections.new("spiral")
    for o in list(sc.collection.objects):
        if o.type == "MESH" and o.name != "haze":
            col.objects.link(o)
    sc.collection.children.link(col)
    rb = random.Random(3)
    camdir = math.atan2(cam.location.y, cam.location.x)
    for k in range(LOOK["towers"]):
        ang = camdir + math.pi + (k / max(LOOK["towers"] - 1, 1) - 0.5) * 0.7 + rb.uniform(-0.05, 0.05)
        d = rb.uniform(60.0, 150.0)
        e = bpy.data.objects.new("tower", None)
        e.instance_type = "COLLECTION"
        e.instance_collection = col
        e.location = (d * math.cos(ang), d * math.sin(ang), rb.uniform(-0.3, 0.15) * d)
        e.rotation_euler = (0, 0, rb.uniform(0, 2 * math.pi))
        s_ = rb.uniform(0.7, 1.2)
        e.scale = (s_, s_, s_)
        sc.collection.objects.link(e)
if LOOK["bg"] in ("giant", "both"):
    rb = random.Random(5)
    camdir = math.atan2(cam.location.y, cam.location.x)
    gk = [b_ for k_ in ("bigleaf", "palm") for b_ in bases.get(k_, [])]
    for k in range(LOOK["giants"]):
        ang = camdir + math.pi + (k / max(LOOK["giants"] - 1, 1) - 0.5) * 0.9 + rb.uniform(-0.05, 0.05)
        d = rb.uniform(40.0, 70.0)
        md, zmin, zmax = rb.choice(gk)
        s_ = rb.uniform(14.0, 26.0) / max(zmax - zmin, 0.5)
        ob = bpy.data.objects.new("giant", md)
        ob.scale = (s_, s_, s_)
        ob.rotation_euler = (rb.uniform(-0.2, 0.2), rb.uniform(-0.2, 0.2), rb.uniform(0, 6.3))
        ob.location = (d * math.cos(ang), d * math.sin(ang), -P * FRONT / (2 * math.pi) - 30.0 - zmin * s_ + rb.uniform(-5, 10))
        ob["burn"] = 0.0
        ob["ember"] = 0.0
        sc.collection.objects.link(ob)

# LOOK leaf=[hue, sat, val]: one grade on every surface colour (Botaniq's greens are teal and dull next to the
# reference's chartreuse moss): a Hue/Saturation node in front of each Base Color / translucent Color
if LOOK.get("leaf"):
    lh, ls, lv = LOOK["leaf"]
    for m in bpy.data.materials:
        if not m.use_nodes or m.name.split(".")[0] in ("haze", "mist", "bank", "lava", "sky") or m.get("leafgraded"):
            continue
        m["leafgraded"] = True
        N_, L_ = m.node_tree.nodes, m.node_tree.links
        for n in list(N_):
            sk = None
            if n.type in ("GROUP", "BSDF_PRINCIPLED") and "Base Color" in n.inputs:
                sk = n.inputs["Base Color"]
            elif n.type == "BSDF_TRANSLUCENT":
                sk = n.inputs["Color"]
            if sk is None:
                continue
            hs = N_.new("ShaderNodeHueSaturation")
            hs.inputs["Hue"].default_value = lh
            hs.inputs["Saturation"].default_value = ls
            hs.inputs["Value"].default_value = lv
            if sk.links:
                L_.new(sk.links[0].from_socket, hs.inputs["Color"])
            else:
                hs.inputs["Color"].default_value = sk.default_value
            L_.new(hs.outputs[0], sk)

sc.render.engine = "CYCLES"
prefs = bpy.context.preferences.addons["cycles"].preferences
prefs.compute_device_type = "METAL"
prefs.get_devices()
for d in prefs.devices:
    d.use = d.type == "METAL"
sc.cycles.device = "GPU"
sc.cycles.samples = SAMPLES
sc.cycles.use_denoising = True
sc.cycles.max_bounces = 6
sc.cycles.volume_step_rate = LOOK.get("volStep", 1.0)
sc.cycles.volume_max_steps = 256
sc.cycles.transparent_max_bounces = 24
sc.render.resolution_x, sc.render.resolution_y = W, H
for vt in (LOOK["view"], "Standard"):
    try:
        sc.view_settings.view_transform = vt
        break
    except TypeError:
        pass
for lk in (LOOK["vlook"], "None"):
    try:
        sc.view_settings.look = lk
        break
    except TypeError:
        pass
sc.view_settings.exposure = LOOK["exposure"]
sc.render.filepath = OUT
if LOOK["real"] and LOOK["volComp"] is not None:
    # the haze's light as its own pass, put back by depth: near surfaces get volComp[0] of it, far ones (beyond
    # volComp[3] m) volComp[1]; the background (no surface) all of it. The front keeps its colour, the shafts stay.
    vl = sc.view_layers[0]
    vl.cycles.use_pass_volume_direct = True
    vl.cycles.use_pass_volume_indirect = True
    vl.use_pass_z = True
    ng = bpy.data.node_groups.new("comp", "CompositorNodeTree")
    sc.compositing_node_group = ng
    G_, GL = ng.nodes, ng.links
    rl = G_.new("CompositorNodeRLayers")
    ng.interface.new_socket("Image", in_out="OUTPUT", socket_type="NodeSocketColor")
    go = G_.new("NodeGroupOutput")

    def mixc(blend, a, b, fac=1.0):
        m = G_.new("ShaderNodeMix")
        m.data_type = "RGBA"
        m.blend_type = blend
        m.clamp_result = False
        if isinstance(fac, float):
            m.inputs["Factor"].default_value = fac
        else:
            GL.new(fac, m.inputs["Factor"])
        GL.new(a, m.inputs[6])
        GL.new(b, m.inputs[7])
        return m.outputs[2]

    vol = mixc("ADD", rl.outputs["Volume Direct"], rl.outputs["Volume Indirect"])
    dn = G_.new("CompositorNodeDenoise")
    GL.new(vol, dn.inputs["Image"])
    vol = dn.outputs[0]
    surf = mixc("SUBTRACT", rl.outputs["Image"], vol)
    k0, k1, d0, d1 = LOOK["volComp"]
    mr = G_.new("ShaderNodeMapRange")
    mr.clamp = True
    mr.inputs["From Min"].default_value = d0
    mr.inputs["From Max"].default_value = d1
    mr.inputs["To Min"].default_value = k0
    mr.inputs["To Max"].default_value = k1
    GL.new(rl.outputs["Depth"], mr.inputs["Value"])
    sv = G_.new("ShaderNodeVectorMath")
    sv.operation = "SCALE"
    GL.new(vol, sv.inputs[0])
    GL.new(mr.outputs["Result"], sv.inputs["Scale"])
    out = mixc("ADD", surf, sv.outputs[0])
    GL.new(out, go.inputs[0])
PIX = int(os.environ.get("PIXEL", "0"))
if PIX:
    # pixel art: render small and crisp (no pixel filter, no lens blur, no haze), keep depth for outlines; pixel.py
    # finishes it (palette, outlines, upscale)
    sc.render.resolution_x, sc.render.resolution_y = W // PIX, H // PIX
    sc.cycles.pixel_filter_type = "BOX"
    sc.cycles.filter_width = 0.01
    cam.data.dof.use_dof = False
    for o in sc.objects:
        if o.name == "haze":
            o.hide_render = True
    bpy.context.view_layer.use_pass_z = True
print("scene built", round(time.time() - t0, 1), "s; rendering", sc.render.resolution_x, sc.render.resolution_y, SAMPLES)
if PIX:
    base = os.path.splitext(OUT)[0]
    sc.render.filepath = base + "_lo.png"
    bpy.ops.render.render(write_still=True)
    # depth, for the outlines: a second render at 1 sample with the compositor passing the Depth pass out (a multilayer
    # EXR from this build drops the passes, and the Viewer node does not run in background mode)
    for vl in sc.view_layers:
        vl.use_pass_z = True
    ng = bpy.data.node_groups.new("depth", "CompositorNodeTree")
    sc.compositing_node_group = ng
    rl = ng.nodes.new("CompositorNodeRLayers")
    ng.interface.new_socket("Image", in_out="OUTPUT", socket_type="NodeSocketColor")
    go = ng.nodes.new("NodeGroupOutput")
    ng.links.new(rl.outputs["Depth"], go.inputs[0])
    sc.cycles.samples = 1
    sc.cycles.use_denoising = False
    ims = sc.render.image_settings
    ims.file_format = "OPEN_EXR"
    ims.color_depth = "32"
    sc.render.filepath = base + "_lo.exr"
    bpy.ops.render.render(write_still=True)
    import subprocess
    subprocess.run([bpy.app.binary_path, "-b", "--factory-startup", "--python", os.path.join(os.path.dirname(os.path.abspath(__file__)), "pixel.py"), "--", base + "_lo.png", base + "_lo.exr", OUT, str(PIX), os.environ.get("PIXCOL", "28"), os.environ.get("PIXOUTL", "0.5")])
elif LOOK["real"] and LOOK["split"]:
    # two renders, each denoised on its own: the scene without its volumes (crisp, full colour) and with them (the
    # shafts and the glowing air), blended by depth: near surfaces mostly the clear one, far ones and the sky the hazy
    # one. (Subtracting the volume passes from one render was grainy: they are not denoised like the image.)
    import OpenImageIO as oiio
    base = os.path.splitext(OUT)[0]
    vols = [o for o in sc.objects if o.type == "MESH" and o.data.materials and o.data.materials[0] and o.data.materials[0].name.split(".")[0] in ("haze", "mist", "bank")]
    sc.render.image_settings.file_format = "OPEN_EXR"
    sc.render.image_settings.color_depth = "32"
    keep_vt = sc.view_settings.view_transform, sc.view_settings.look
    sc.view_settings.view_transform = "Standard"
    sc.view_settings.look = "None"

    def shot(path):
        sc.render.filepath = path
        bpy.ops.render.render(write_still=True)

    for o in vols:
        o.hide_render = True
    shot(base + "_clear.exr")
    for o in vols:
        o.hide_render = False
    shot(base + "_hazy.exr")
    # depth: one sample, compositor Depth out (as the pixel mode)
    for vl in sc.view_layers:
        vl.use_pass_z = True
    ng = bpy.data.node_groups.new("depth", "CompositorNodeTree")
    sc.compositing_node_group = ng
    rl = ng.nodes.new("CompositorNodeRLayers")
    ng.interface.new_socket("Image", in_out="OUTPUT", socket_type="NodeSocketColor")
    go = ng.nodes.new("NodeGroupOutput")
    ng.links.new(rl.outputs["Depth"], go.inputs[0])
    for o in vols:
        o.hide_render = True
    smp, dn = sc.cycles.samples, sc.cycles.use_denoising
    sc.cycles.samples, sc.cycles.use_denoising = 1, False
    shot(base + "_depth.exr")
    sc.cycles.samples, sc.cycles.use_denoising = smp, dn

    def rd(p):
        im = oiio.ImageInput.open(p)
        sp = im.spec()
        a = np.asarray(im.read_image(format=oiio.FLOAT)).reshape(sp.height, sp.width, sp.nchannels)
        im.close()
        return a
    A, Bh, Dz = rd(base + "_clear.exr")[..., :3], rd(base + "_hazy.exr")[..., :3], rd(base + "_depth.exr")[..., 0]
    k0, k1, d0, d1 = LOOK["split"]
    t = np.clip((np.where(np.isfinite(Dz), Dz, 1e9) - d0) / (d1 - d0), 0, 1)
    m = k0 + (k1 - k0) * t * t * (3 - 2 * t)
    C = A + (Bh - A) * m[..., None]
    # the view transform, through Blender: write linear EXR, load it as an image, save with the scene's look
    o = oiio.ImageOutput.create(base + "_mix.exr")
    o.open(base + "_mix.exr", oiio.ImageSpec(C.shape[1], C.shape[0], 3, oiio.FLOAT))
    o.write_image(C.astype(np.float32))
    o.close()
    sc.view_settings.view_transform, sc.view_settings.look = keep_vt
    img = bpy.data.images.load(base + "_mix.exr")
    sc.render.image_settings.file_format = "PNG"
    sc.render.image_settings.color_depth = "8"
    img.save_render(OUT, scene=sc)
else:
    bpy.ops.render.render(write_still=True)
if os.environ.get("SAVE"):
    bpy.ops.wm.save_as_mainfile(filepath=os.environ["SAVE"])
print("done", round(time.time() - t0, 1), "s", OUT)
