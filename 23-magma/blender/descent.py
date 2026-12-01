# blender -b --factory-startup -P blender/descent.py -- dump-dir out.png [width height samples]
# A Cycles look reference for descent.html, on exactly its geometry: scratchpad/dump-descent.mjs writes the page's surface at
# a phase of the loop on the grid of its mesh (across the flow x NL levels), and this builds the rock and the lava from it,
# with the rock material of crust.py (small facets, hairline cracks, flecks, driven by the page's own tile coordinates, so
# they grow with the distance downstream as they do there) and a molten pahoehoe lava (after Desktop/20030816-1741_DAS_large.jpg)
# shaded per pixel from the folds' phases (c.bin, d.bin), two octaves finer than the page's added here.
# env LOOK='{"sun":3}' changes values below; CLAY=1 grey materials; STEP=2 takes every 2nd vertex (faster)
import bpy, sys, os, json, math, time
import numpy as np

argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
DUMP = argv[0]
OUT = argv[1] if len(argv) > 1 else "/tmp/descent.png"
W, H, SAMPLES = (int(argv[2]), int(argv[3]), int(argv[4])) if len(argv) > 4 else (720, 1280, 64)
LOOK = dict(lavaBase=[0.045, 0.0015, 0.002], molten=0.98, skin=0.6, hotPatch=0.5, dark=0.0, lineW=0.045, hotLine=0.55, hotW=0.07, trough=0.75, crest=-1.0, mottle=0.45, crackle=0.1, crackScale=800.0, octW=[0.7, 0.6, 0.6, 0.7, 0.7], lineK=[1.0, 0.85, 0.8, 0.75, 0.65], octs=5, fineW=1.3, stretchHeat=0.25, footHeat=0.15, lean=None, creaseP=None, sun=1.0, sunAngle=8.0, sky=0.2, gain=1.05, rockAlb=0.08, rockRough=0.5, micro=1.5, hot=3.0, seam=0.6, lavaRough=0.45, coat=0.15, coatRough=0.2, cycle=0.0, plateA=40.0, plateL=1.0, ageMax=0.75, breakUp=0.35, cGrow=[0.02, 0.26], cTear=[0.62, 0.86], rafts=0.08, ragged=0.09, flatten=0.75, warpP=0.6, subCrack=0.3, tearAt=[0.5, 0.78], seamW=0.03, tearW=0.1, crustCrack=0.7, crustRough=0.42, crustHot=0.45, seamHot=0.35, crustT=0.04, crustCol=[0.055, 0.05, 0.048], skyCol=[0.42, 0.52, 0.72], glint=0.0, glintRough=0.12, pits=0.0, pitScale=900.0, hotRock=0.0, view="Standard", vlook="Medium High Contrast", exposure=0.0, bounces=6, mist=0.0)
LOOK.update(json.loads(os.environ.get("LOOK", "{}")))
STEP = int(os.environ.get("STEP", "1"))
t0 = time.time()
f32 = np.float32

meta = json.load(open(os.path.join(DUMP, "meta.json")))
DW, DRL, NL, i0, m, SMAX, SIG = meta["DW"], meta["DRL"], meta["NL"], meta["i0"], meta["m"], meta["SMAX"], meta["SIG"]
DH = DRL * NL
A = np.fromfile(os.path.join(DUMP, "a.bin"), f32).reshape(DH, DW, 4)[::STEP, ::STEP]
B = np.fromfile(os.path.join(DUMP, "b.bin"), np.uint8).reshape(DH, DW, 4)[::STEP, ::STEP].astype(f32) / 255.0
C = np.fromfile(os.path.join(DUMP, "c.bin"), f32).reshape(DH, DW, 4)[::STEP, ::STEP]
Dd = np.fromfile(os.path.join(DUMP, "d.bin"), f32).reshape(DH, DW, 4)[::STEP, ::STEP]
ny, nx = A.shape[:2]
relief = meta["look"]["relief"]

# the grid in the world: s across (x = s y), rho along (y = 2^(m rho)), heights z = y Z
cols = np.arange(0, DW, STEP, dtype=f32)
rows = np.arange(0, DH, STEP, dtype=f32)
S = (cols / (DW - 1) * 2 - 1) * SMAX
RHO = i0 + rows / DRL
s2, r2 = np.meshgrid(S, RHO)
y2 = np.exp2(m * r2).astype(f32)
x2 = s2 * y2
# the page's tile coordinates (crust.py units), along the flow unwrapped here (one still, no need to repeat)
tile = np.stack([s2 / SIG, r2 * 0.693147 * m / SIG], -1).astype(f32)
print("dump", nx, ny, round(time.time() - t0, 1), "s")

sc = bpy.context.scene
for o in list(bpy.data.objects):
    bpy.data.objects.remove(o)


def grid_mesh(name, z):
    co = np.stack([x2, y2, z], -1).reshape(-1).astype(f32)
    me = bpy.data.meshes.new(name)
    me.vertices.add(nx * ny)
    me.vertices.foreach_set("co", co)
    jj, ii = np.meshgrid(np.arange(ny - 1), np.arange(nx - 1), indexing="ij")
    v0 = (jj * nx + ii).ravel()
    q = np.stack([v0, v0 + 1, v0 + 1 + nx, v0 + nx], -1).ravel().astype(np.int32)
    nf = (nx - 1) * (ny - 1)
    me.loops.add(nf * 4)
    me.loops.foreach_set("vertex_index", q)
    me.polygons.add(nf)
    me.polygons.foreach_set("loop_start", np.arange(0, nf * 4, 4, dtype=np.int32))
    me.update()
    me.polygons.foreach_set("use_smooth", np.ones(nf, bool))
    ob = bpy.data.objects.new(name, me)
    sc.collection.objects.link(ob)
    return ob


def put(ob, nm, vals, kind="FLOAT"):
    a = ob.data.attributes.new(nm, kind, "POINT")
    a.data.foreach_set("vector" if kind == "FLOAT_VECTOR" else "value", np.asarray(vals, f32).ravel())


zr, zl = A[..., 0], A[..., 1]
rock = grid_mesh("rock", y2 * zr)
lava = grid_mesh("lava", y2 * zl)
t3 = np.concatenate([tile, ((y2 * zr) / y2 / SIG)[..., None]], -1)
put(rock, "tile", t3, "FLOAT_VECTOR")
put(rock, "yv", y2)
put(rock, "tone", B[..., 0])
put(rock, "cav", B[..., 1])
put(rock, "det", B[..., 2] * 1.2)
put(rock, "seam", B[..., 3])
put(rock, "over", (zr - zl) / (SIG * relief))
put(lava, "lheat", A[..., 2])
put(lava, "occ", A[..., 3])
put(lava, "tile", np.concatenate([tile, zl[..., None] / SIG], -1), "FLOAT_VECTOR")
put(lava, "ue", C[..., :3], "FLOAT_VECTOR")
put(lava, "rr", Dd[..., :3], "FLOAT_VECTOR")
put(lava, "lam", C[..., 3])
put(lava, "str", Dd[..., 3])
put(lava, "yv", y2)
put(lava, "fl", r2 - np.floor(r2))
print("meshes", len(rock.data.vertices), round(time.time() - t0, 1), "s")


# ---------------- materials ----------------
def node_mat(name):
    mt = bpy.data.materials.new(name)
    mt.use_nodes = True
    mt.node_tree.nodes.clear()
    return mt, mt.node_tree.nodes, mt.node_tree.links


def nn(N, t, **inputs):
    nd = N.new(t)
    for k, v in inputs.items():
        nd.inputs[k].default_value = v
    return nd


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


def attr(N, name, vec=False):
    a = N.new("ShaderNodeAttribute")
    a.attribute_name = name
    return a.outputs["Vector" if vec else "Fac"]


def ramp(N, Lk, fac, stops):
    r = N.new("ShaderNodeValToRGB")
    cr = r.color_ramp
    while len(cr.elements) < len(stops):
        cr.elements.new(0.5)
    for el, (p, c) in zip(cr.elements, stops):
        el.position = p
        el.color = (*c, 1)
    Lk.new(fac, r.inputs["Fac"])
    return r.outputs["Color"]


# rock: crust.py's, on the page's tile coordinates
mt, N, Lk = node_mat("rock")
b = nn(N, "ShaderNodeBsdfPrincipled")
Lk.new(b.outputs[0], nn(N, "ShaderNodeOutputMaterial").inputs["Surface"])
TC = attr(N, "tile", True)
a0 = LOOK["rockAlb"]


def warped(scale, amt, seed):
    wn = N.new("ShaderNodeTexNoise")
    wn.noise_dimensions = "4D"
    wn.inputs["Scale"].default_value = scale
    wn.inputs["Detail"].default_value = 2.0
    wn.inputs["W"].default_value = seed
    Lk.new(TC, wn.inputs["Vector"])
    mx = N.new("ShaderNodeVectorMath")
    mx.operation = "MULTIPLY_ADD"
    Lk.new(wn.outputs["Color"], mx.inputs[0])
    mx.inputs[1].default_value = (amt, amt, amt)
    Lk.new(TC, mx.inputs[2])
    return mx.outputs[0]


def vor(vec, scale, feature):
    v = N.new("ShaderNodeTexVoronoi")
    v.feature = feature
    v.inputs["Scale"].default_value = scale
    v.inputs["Randomness"].default_value = 0.9
    Lk.new(vec, v.inputs["Vector"])
    return v


det = attr(N, "det")
dmul = op(N, Lk, "MULTIPLY_ADD", det, 1.1, 0.15)
hgt, facet = None, None
for sc_, k, amt, sdw in ((180.0, 0.24, 0.004, 1.0), (430.0, 0.2, 0.0018, 2.0), (1000.0, 0.14, 0.0008, 3.0)):
    vec = warped(sc_ * 0.35, amt, sdw)
    ve = vor(vec, sc_, "DISTANCE_TO_EDGE")
    vc = vor(vec, sc_, "F1")
    sign = op(N, Lk, "MULTIPLY_ADD", op(N, Lk, "GREATER_THAN", vc.outputs["Color"], 0.33), 1.7, -0.7)
    term = op(N, Lk, "MULTIPLY", op(N, Lk, "MULTIPLY", ve.outputs["Distance"], sign), k / sc_ * LOOK["micro"])
    term = op(N, Lk, "MULTIPLY", term, dmul)
    hgt = term if hgt is None else op(N, Lk, "ADD", hgt, term)
    if facet is None:
        facet = vc.outputs["Color"]
vk = vor(warped(40.0, 0.006, 4.0), 75.0, "DISTANCE_TO_EDGE")
km = nn(N, "ShaderNodeTexNoise", Scale=18.0, Detail=3.0)
Lk.new(TC, km.inputs["Vector"])
line = op(N, Lk, "SUBTRACT", 1.0, op(N, Lk, "MINIMUM", op(N, Lk, "MULTIPLY", vk.outputs["Distance"], 28.0), 1.0))
line = op(N, Lk, "MULTIPLY", line, op(N, Lk, "GREATER_THAN", km.outputs["Fac"], 0.52))
line = op(N, Lk, "MULTIPLY", line, op(N, Lk, "MULTIPLY", det, 0.8))
hgt = op(N, Lk, "SUBTRACT", hgt, op(N, Lk, "MULTIPLY", line, 0.0007 * LOOK["micro"]))
fl = nn(N, "ShaderNodeTexNoise", Scale=320.0, Detail=4.0, Roughness=0.65)
Lk.new(TC, fl.outputs["Fac"].node.inputs["Vector"])
# tile units to the world: x SIG x relief x y
# vesicles: small round pits (gas bubbles opened at the surface), black at the bottom, at two sizes
pit = None
for ps_, pr_ in ((LOOK["pitScale"], 0.3), (LOOK["pitScale"] * 2.7, 0.33)):
    pv = nn(N, "ShaderNodeTexVoronoi", Scale=ps_, Randomness=1.0)
    Lk.new(TC, pv.inputs["Vector"])
    pd = op(N, Lk, "MULTIPLY", op(N, Lk, "MAXIMUM", op(N, Lk, "SUBTRACT", 1.0, op(N, Lk, "DIVIDE", pv.outputs["Distance"], pr_)), 0.0), op(N, Lk, "GREATER_THAN", pv.outputs["Color"], 0.45))
    pit = pd if pit is None else op(N, Lk, "MAXIMUM", pit, pd)
pit = op(N, Lk, "MULTIPLY", op(N, Lk, "POWER", pit, 0.5), LOOK["pits"])
hgt = op(N, Lk, "SUBTRACT", hgt, op(N, Lk, "MULTIPLY", pit, 0.25 / LOOK["pitScale"]))
hw = op(N, Lk, "MULTIPLY", op(N, Lk, "MULTIPLY", hgt, SIG * relief), attr(N, "yv"))
bump = nn(N, "ShaderNodeBump", Strength=1.0, Distance=1.0)
Lk.new(hw, bump.inputs["Height"])
Lk.new(bump.outputs[0], b.inputs["Normal"])
c = ramp(N, Lk, attr(N, "tone"), [(0.0, (a0 * 0.5, a0 * 0.53, a0 * 0.6)), (1.0, (a0 * 1.75, a0 * 1.78, a0 * 1.85))])
shade = op(N, Lk, "MULTIPLY_ADD", attr(N, "cav"), 0.85, 0.15)
shade = op(N, Lk, "MULTIPLY", shade, op(N, Lk, "SUBTRACT", 1.0, op(N, Lk, "MULTIPLY", line, 0.45)))
shade = op(N, Lk, "MULTIPLY", shade, op(N, Lk, "MULTIPLY_ADD", facet, 0.3, 0.85))
shade = op(N, Lk, "MULTIPLY", shade, op(N, Lk, "MULTIPLY_ADD", fl.outputs["Fac"], 0.7, 0.65))
shade = op(N, Lk, "MULTIPLY", shade, op(N, Lk, "SUBTRACT", 1.0, op(N, Lk, "MULTIPLY", pit, 0.9)))
dk = N.new("ShaderNodeMix")
dk.data_type = "RGBA"
dk.blend_type = "MULTIPLY"
dk.inputs["Factor"].default_value = 1.0
Lk.new(c, dk.inputs[6])
Lk.new(shade, dk.inputs[7])
Lk.new(dk.outputs[2], b.inputs["Base Color"])
rgh = op(N, Lk, "MULTIPLY_ADD", facet, 0.22, op(N, Lk, "MULTIPLY_ADD", det, 0.14, LOOK["rockRough"] - 0.2))
rgh = op(N, Lk, "MULTIPLY_ADD", fl.outputs["Fac"], 0.12, op(N, Lk, "SUBTRACT", rgh, 0.06))
# glints: tiny glassy facets (broken vesicle walls, the glass rind) in a rough grainy skin
gn = nn(N, "ShaderNodeTexVoronoi", Scale=2200.0, Randomness=1.0)
Lk.new(TC, gn.inputs["Vector"])
gm = op(N, Lk, "MULTIPLY", op(N, Lk, "GREATER_THAN", gn.outputs["Color"], 1.0 - 0.25 * LOOK["glint"]), 1.0)
Lk.new(op(N, Lk, "MULTIPLY_ADD", gm, op(N, Lk, "SUBTRACT", LOOK["glintRough"], rgh), rgh), b.inputs["Roughness"])
b.inputs["Specular IOR Level"].default_value = 0.5
hot = op(N, Lk, "POWER", op(N, Lk, "MAXIMUM", op(N, Lk, "SUBTRACT", 1.0, op(N, Lk, "DIVIDE", attr(N, "over"), 0.008)), 0.0), 4.0)
warm = op(N, Lk, "EXPONENT", op(N, Lk, "MULTIPLY", op(N, Lk, "MAXIMUM", attr(N, "over"), 0.0), -1.0 / 0.05))
Lk.new(op(N, Lk, "ADD", op(N, Lk, "ADD", op(N, Lk, "MULTIPLY", hot, LOOK["hot"]), op(N, Lk, "MULTIPLY", attr(N, "seam"), LOOK["seam"])), op(N, Lk, "MULTIPLY", warm, LOOK["hotRock"])), b.inputs["Emission Strength"])
b.inputs["Emission Color"].default_value = (1.0, 0.09, 0.01, 1)
rock.data.materials.append(mt)

# lava: molten, after a pahoehoe photo: an orange glowing skin, darker where it is folded into the creases of the ropes
# (per pixel from the folds' phases, so the lines are smooth), cooler patches of thicker skin, yellow where the descent
# stretches it thin, and the creases' pinch laid on as a bump over the rounded ropes of the mesh
mt, N, Lk = node_mat("lava")
b = nn(N, "ShaderNodeBsdfPrincipled")
Lk.new(b.outputs[0], nn(N, "ShaderNodeOutputMaterial").inputs["Surface"])
lk = meta["look"]
lean = LOOK["lean"] if LOOK["lean"] is not None else lk["lean"]
cP = LOOK["creaseP"] if LOOK["creaseP"] is not None else lk["creaseP"]
pw = math.log(0.5) / math.log(0.5 - 0.35 * lean)
TCl = attr(N, "tile", True)


def sep(v):
    sx = N.new("ShaderNodeSeparateXYZ")
    Lk.new(v, sx.inputs[0])
    return sx.outputs


def sstep(x, a_, b_):
    mr = N.new("ShaderNodeMapRange")
    mr.interpolation_type = "SMOOTHSTEP"
    mr.inputs["From Min"].default_value = a_
    mr.inputs["From Max"].default_value = b_
    Lk.new(x, mr.inputs["Value"])
    return mr.outputs["Result"]


UE, RR = sep(attr(N, "ue", True)), sep(attr(N, "rr", True))
lam, yv = attr(N, "lam"), attr(N, "yv")
bumpH, dark, hotl, prof = None, None, None, None
cd_ = N.new("ShaderNodeCameraData")
for k in range(int(LOOK["octs"])):
    if k < 3:
        uk, rk = UE[k], RR[k]
    else:
        # finer wrinkles than the page has: octave 2's phase doubled, with a wander of its own, fading out when a
        # wavelength gets near a few pixels
        wn_ = nn(N, "ShaderNodeTexNoise", Scale=40.0 * 2 ** (k - 3), Detail=2.0)
        wn_.noise_dimensions = "4D"
        wn_.inputs["W"].default_value = 10.0 + k
        Lk.new(TCl, wn_.inputs["Vector"])
        uk = op(N, Lk, "MULTIPLY_ADD", UE[2], 2.0 ** (k - 2), op(N, Lk, "MULTIPLY", op(N, Lk, "SUBTRACT", wn_.outputs["Fac"], 0.5), 1.8))
        wl = op(N, Lk, "DIVIDE", op(N, Lk, "MULTIPLY", lam, op(N, Lk, "MULTIPLY", yv, 1.0 / 2 ** k)), op(N, Lk, "MULTIPLY", cd_.outputs["View Distance"], 0.0012))
        rk = op(N, Lk, "MULTIPLY", op(N, Lk, "MULTIPLY", RR[2], LOOK["fineW"]), sstep(wl, 3.0, 8.0))
    fr = op(N, Lk, "FRACT", uk)
    s1 = op(N, Lk, "SUBTRACT", 1.0, fr)
    swp = op(N, Lk, "POWER", op(N, Lk, "MAXIMUM", s1, 1e-5), pw)
    hs = op(N, Lk, "POWER", op(N, Lk, "MAXIMUM", op(N, Lk, "SINE", op(N, Lk, "MULTIPLY", swp, math.pi)), 1e-6), cP)
    hc = op(N, Lk, "MULTIPLY_ADD", op(N, Lk, "COSINE", op(N, Lk, "MULTIPLY", s1, 2 * math.pi)), -0.5, 0.5)
    amp = op(N, Lk, "MULTIPLY", op(N, Lk, "MULTIPLY", rk, lam), op(N, Lk, "MULTIPLY", yv, 2.0 / 2 ** k))
    t_ = op(N, Lk, "MULTIPLY", amp, op(N, Lk, "SUBTRACT", hs, hc))
    bumpH = t_ if bumpH is None else op(N, Lk, "ADD", bumpH, t_)
    gate = sstep(rk, 0.03, 0.2)
    dc = op(N, Lk, "DIVIDE", op(N, Lk, "MINIMUM", s1, fr), LOOK["lineW"])
    line = op(N, Lk, "MULTIPLY", op(N, Lk, "EXPONENT", op(N, Lk, "MULTIPLY", op(N, Lk, "MULTIPLY", dc, dc), -1.0)), gate)
    line = op(N, Lk, "MULTIPLY", line, (1.0, 0.85, 0.7, 0.6, 0.5)[k])
    dark = line if dark is None else op(N, Lk, "MAXIMUM", dark, line)
    dh = op(N, Lk, "DIVIDE", op(N, Lk, "MINIMUM", s1, fr), LOOK["hotW"])
    core = op(N, Lk, "MULTIPLY", op(N, Lk, "EXPONENT", op(N, Lk, "MULTIPLY", op(N, Lk, "MULTIPLY", dh, dh), -1.0)), op(N, Lk, "MULTIPLY", gate, LOOK["lineK"][k]))
    hotl = core if hotl is None else op(N, Lk, "MAXIMUM", hotl, core)
    # crest > 0: the crests glow brighter; < 0: the crests are cooler crust and the creases between them hot
    pk = op(N, Lk, "MULTIPLY_ADD", op(N, Lk, "MULTIPLY", op(N, Lk, "SUBTRACT", hs, 0.5), gate), LOOK["crest"] * LOOK["trough"] * LOOK["octW"][k], 1.0)
    prof = pk if prof is None else op(N, Lk, "MULTIPLY", prof, pk)
# cooler patches of thicker skin
pn = nn(N, "ShaderNodeTexNoise", Scale=5.0, Detail=4.0, Roughness=0.6)
Lk.new(TCl, pn.inputs["Vector"])
patch = sstep(pn.outputs["Fac"], 0.45, 0.68)
hn = nn(N, "ShaderNodeTexNoise", Scale=11.0, Detail=3.0, Roughness=0.55)
hn.noise_dimensions = "4D"
hn.inputs["W"].default_value = 3.0
Lk.new(TCl, hn.inputs["Vector"])
body = op(N, Lk, "MULTIPLY", op(N, Lk, "MULTIPLY_ADD", patch, -LOOK["skin"], op(N, Lk, "MULTIPLY_ADD", sstep(hn.outputs["Fac"], 0.5, 0.72), LOOK["hotPatch"], 1.0)), LOOK["molten"])
# the skin's mottle (grain of thicker and thinner crust) and a crackle of cracks glowing through it, cells drawn out
# along the ropes (across the flow)
mo = nn(N, "ShaderNodeTexNoise", Scale=700.0, Detail=4.0, Roughness=0.7)
Lk.new(TCl, mo.inputs["Vector"])
mott = op(N, Lk, "MULTIPLY_ADD", op(N, Lk, "SUBTRACT", mo.outputs["Fac"], 0.5), 2.0 * LOOK["mottle"], 1.0)
cm_ = N.new("ShaderNodeMapping")
cm_.inputs["Scale"].default_value = (LOOK["crackScale"] * 0.5, LOOK["crackScale"] * 1.4, LOOK["crackScale"])
Lk.new(warped(60.0, 0.003, 7.0) if False else TCl, cm_.inputs["Vector"])
cv = N.new("ShaderNodeTexVoronoi")
cv.feature = "DISTANCE_TO_EDGE"
cv.inputs["Scale"].default_value = 1.0
Lk.new(cm_.outputs[0], cv.inputs["Vector"])
cn = nn(N, "ShaderNodeTexNoise", Scale=30.0, Detail=2.0)
Lk.new(TCl, cn.inputs["Vector"])
crack = op(N, Lk, "MULTIPLY", op(N, Lk, "EXPONENT", op(N, Lk, "MULTIPLY", cv.outputs["Distance"], -1.0 / 0.025)), sstep(cn.outputs["Fac"], 0.42, 0.62))
heat = op(N, Lk, "MULTIPLY", op(N, Lk, "MULTIPLY", op(N, Lk, "MULTIPLY", body, prof), mott), op(N, Lk, "MULTIPLY_ADD", dark, -LOOK["dark"], 1.0))
heat = op(N, Lk, "ADD", heat, op(N, Lk, "MULTIPLY", crack, LOOK["crackle"]))
# yellow where the descent stretches the skin thin, streaked along the flow
sm_ = N.new("ShaderNodeMapping")
sm_.inputs["Scale"].default_value = (260.0, 14.0, 1.0)
Lk.new(TCl, sm_.inputs["Vector"])
stk = nn(N, "ShaderNodeTexNoise", Detail=3.0, Roughness=0.55)
stk.inputs["Scale"].default_value = 1.0
Lk.new(sm_.outputs[0], stk.inputs["Vector"])
sv = attr(N, "str")
heat = op(N, Lk, "ADD", heat, op(N, Lk, "MULTIPLY", op(N, Lk, "MULTIPLY", sv, sv), op(N, Lk, "MULTIPLY", sstep(stk.outputs["Fac"], 0.35, 0.7), LOOK["stretchHeat"])))
fl_ = attr(N, "fl")
foot = op(N, Lk, "ADD", op(N, Lk, "EXPONENT", op(N, Lk, "MULTIPLY", fl_, -1 / 0.07)), op(N, Lk, "MULTIPLY", op(N, Lk, "EXPONENT", op(N, Lk, "MULTIPLY", op(N, Lk, "SUBTRACT", 1.0, fl_), -1 / 0.04)), 0.6))
heat = op(N, Lk, "ADD", heat, op(N, Lk, "MULTIPLY", foot, LOOK["footHeat"]))
heat = op(N, Lk, "ADD", heat, op(N, Lk, "MULTIPLY", hotl, LOOK["hotLine"]))
# ---- the skin's life cycle along each level (cycle=1): the foot's fresh ropes cool into a crust of plates over the
# plateau, the plates pull apart at the lip (the seams widen and blaze), only rafts ride the bright fall, and the next
# foot folds it fresh again. The plates ride the folds' own phase (ue x), so they travel with the flow and stretch
# where it stretches.
mask = None
if LOOK["cycle"] > 0:
    grow = sstep(fl_, *LOOK["cGrow"])
    tear = sstep(fl_, *LOOK["cTear"])
    cov = op(N, Lk, "MULTIPLY", grow, op(N, Lk, "MULTIPLY_ADD", tear, -(1.0 - LOOK["rafts"]), 1.0))
    age = sstep(fl_, 0.03, 0.45)
    pc_ = N.new("ShaderNodeCombineXYZ")
    Lk.new(op(N, Lk, "MULTIPLY", sep(TCl)[0], LOOK["plateA"]), pc_.inputs[0])
    Lk.new(op(N, Lk, "MULTIPLY", UE[0], LOOK["plateL"]), pc_.inputs[1])
    pwv = nn(N, "ShaderNodeTexNoise", Scale=1.5, Detail=2.0)
    Lk.new(pc_.outputs[0], pwv.inputs["Vector"])
    pvec = N.new("ShaderNodeVectorMath")
    pvec.operation = "MULTIPLY_ADD"
    Lk.new(pwv.outputs["Color"], pvec.inputs[0])
    pvec.inputs[1].default_value = (LOOK["warpP"], LOOK["warpP"], 0.0)
    Lk.new(pc_.outputs[0], pvec.inputs[2])
    # ragged edges: a finer wander on top
    rw = nn(N, "ShaderNodeTexNoise", Scale=7.0, Detail=3.0, Roughness=0.6)
    Lk.new(pvec.outputs[0], rw.inputs["Vector"])
    pv2 = N.new("ShaderNodeVectorMath")
    pv2.operation = "MULTIPLY_ADD"
    Lk.new(rw.outputs["Color"], pv2.inputs[0])
    pv2.inputs[1].default_value = (LOOK["ragged"], LOOK["ragged"], 0.0)
    Lk.new(pvec.outputs[0], pv2.inputs[2])
    pvec = pv2
    vE = nn(N, "ShaderNodeTexVoronoi", Randomness=1.0)
    vE.feature = "DISTANCE_TO_EDGE"
    vE.inputs["Scale"].default_value = 1.0
    Lk.new(pvec.outputs[0], vE.inputs["Vector"])
    vF = nn(N, "ShaderNodeTexVoronoi", Randomness=1.0)
    vF.inputs["Scale"].default_value = 1.0
    Lk.new(pvec.outputs[0], vF.inputs["Vector"])
    rnd = sep(vF.outputs["Color"])[0]
    dE = vE.outputs["Distance"]
    # a second level of cracks splits some plates (a noise picks which), so the plates come in many sizes
    sv2 = N.new("ShaderNodeVectorMath")
    sv2.operation = "SCALE"
    Lk.new(pvec.outputs[0], sv2.inputs[0])
    sv2.inputs["Scale"].default_value = 2.3
    vE2 = nn(N, "ShaderNodeTexVoronoi", Randomness=1.0)
    vE2.feature = "DISTANCE_TO_EDGE"
    vE2.inputs["Scale"].default_value = 1.0
    Lk.new(sv2.outputs[0], vE2.inputs["Vector"])
    gn2 = nn(N, "ShaderNodeTexNoise", Scale=0.7, Detail=1.0)
    Lk.new(pc_.outputs[0], gn2.inputs["Vector"])
    # (more of them toward the lip: the plates break up as the flow speeds into the descent)
    open2 = op(N, Lk, "GREATER_THAN", gn2.outputs["Fac"], op(N, Lk, "MULTIPLY_ADD", sstep(fl_, 0.42, 0.66), -LOOK["breakUp"], 0.5 + 0.3 * (1.0 - 2.0 * LOOK["subCrack"])))
    d2 = op(N, Lk, "ADD", op(N, Lk, "MULTIPLY", vE2.outputs["Distance"], 1.0 / 2.3), op(N, Lk, "MULTIPLY", op(N, Lk, "SUBTRACT", 1.0, open2), 10.0))
    dE = op(N, Lk, "MINIMUM", dE, op(N, Lk, "MULTIPLY_ADD", d2, 1.0, 0.004))
    w_ = op(N, Lk, "MULTIPLY_ADD", sstep(fl_, *LOOK["tearAt"]), LOOK["tearW"], LOOK["seamW"])
    alive = op(N, Lk, "LESS_THAN", rnd, cov)
    edgeIn = sstep(op(N, Lk, "SUBTRACT", dE, w_), 0.0, 0.02)
    mask = op(N, Lk, "MULTIPLY", alive, edgeIn)
    # the crust: dull red when young, black when old, each plate its own; a hot rim along its edge
    rim = op(N, Lk, "SUBTRACT", 1.0, sstep(op(N, Lk, "SUBTRACT", dE, w_), 0.0, 0.12))
    ch_ = op(N, Lk, "MULTIPLY", op(N, Lk, "MULTIPLY", op(N, Lk, "MULTIPLY_ADD", age, -LOOK["ageMax"], 1.0), op(N, Lk, "MULTIPLY_ADD", sep(vF.outputs["Color"])[1], 0.9, 0.4)), LOOK["crustHot"])
    ch_ = op(N, Lk, "ADD", ch_, op(N, Lk, "MULTIPLY", rim, 0.3))
    # hairline cracks glowing through the crust, more on young plates
    hv = nn(N, "ShaderNodeTexVoronoi", Randomness=1.0)
    hv.feature = "DISTANCE_TO_EDGE"
    hv.inputs["Scale"].default_value = 7.0
    Lk.new(pvec.outputs[0], hv.inputs["Vector"])
    hn2 = nn(N, "ShaderNodeTexNoise", Scale=3.0, Detail=2.0)
    Lk.new(pvec.outputs[0], hn2.inputs["Vector"])
    hair = op(N, Lk, "MULTIPLY", op(N, Lk, "EXPONENT", op(N, Lk, "MULTIPLY", hv.outputs["Distance"], -1.0 / 0.035)), sstep(hn2.outputs["Fac"], 0.45, 0.6))
    ch_ = op(N, Lk, "ADD", ch_, op(N, Lk, "MULTIPLY", hair, op(N, Lk, "MULTIPLY_ADD", age, -0.5 * LOOK["crustCrack"], LOOK["crustCrack"])))
    # the molten lava between the plates is the freshly exposed inside: hotter where plates are near
    # (fading with the distance from the plate's edge, so a cell's own border never shows)
    gap = op(N, Lk, "MULTIPLY", op(N, Lk, "MULTIPLY", alive, op(N, Lk, "SUBTRACT", 1.0, edgeIn)), op(N, Lk, "EXPONENT", op(N, Lk, "MULTIPLY", op(N, Lk, "MAXIMUM", op(N, Lk, "SUBTRACT", w_, dE), 0.0), -1.0 / 0.035)))
    seam = op(N, Lk, "MULTIPLY", op(N, Lk, "MULTIPLY", grow, gap), LOOK["seamHot"])
    hm = op(N, Lk, "ADD", heat, seam)
    heat = op(N, Lk, "ADD", hm, op(N, Lk, "MULTIPLY", mask, op(N, Lk, "SUBTRACT", ch_, hm)))
    # the plates stand a little proud of the melt, with a rough top
    pr = nn(N, "ShaderNodeTexNoise", Scale=900.0, Detail=5.0, Roughness=0.7)
    Lk.new(TCl, pr.inputs["Vector"])
    dome = op(N, Lk, "POWER", sstep(op(N, Lk, "SUBTRACT", dE, w_), 0.0, 0.18), 0.6)
    crustH = op(N, Lk, "MULTIPLY", op(N, Lk, "MULTIPLY", dome, alive), op(N, Lk, "MULTIPLY", op(N, Lk, "MULTIPLY", lam, yv), op(N, Lk, "MULTIPLY_ADD", pr.outputs["Fac"], 0.5, LOOK["crustT"])))
    # a plate floats over the ropes and flattens them
    bumpH = op(N, Lk, "ADD", op(N, Lk, "MULTIPLY", bumpH, op(N, Lk, "MULTIPLY_ADD", op(N, Lk, "MULTIPLY", dome, alive), -LOOK["flatten"], 1.0)), crustH)
col = ramp(N, Lk, op(N, Lk, "MULTIPLY", heat, 1.0 / 1.2), [(0.0, (0.1, 0.004, 0.002)), (0.22, (0.45, 0.025, 0.008)), (0.42, (0.85, 0.07, 0.015)), (0.62, (1.0, 0.17, 0.025)), (0.82, (1.0, 0.36, 0.05)), (1.0, (1.0, 0.66, 0.12))])
Lk.new(col, b.inputs["Emission Color"])
Lk.new(op(N, Lk, "MULTIPLY", op(N, Lk, "POWER", op(N, Lk, "MAXIMUM", heat, 0.0), 1.5), LOOK["gain"]), b.inputs["Emission Strength"])
# the cooled skin: dark, satin, a little rougher in the creases
b.inputs["Base Color"].default_value = LOOK["lavaBase"] + [1]
lr = op(N, Lk, "MULTIPLY_ADD", dark, 0.2, LOOK["lavaRough"])
b.inputs["Coat Weight"].default_value = LOOK["coat"]
if mask is not None:
    bc = N.new("ShaderNodeMix")
    bc.data_type = "RGBA"
    Lk.new(mask, bc.inputs["Factor"])
    bc.inputs[6].default_value = LOOK["lavaBase"] + [1]
    bc.inputs[7].default_value = LOOK["crustCol"] + [1]
    Lk.new(bc.outputs[2], b.inputs["Base Color"])
    lr = op(N, Lk, "MULTIPLY_ADD", mask, LOOK["crustRough"] - LOOK["lavaRough"], lr)
    Lk.new(op(N, Lk, "MULTIPLY_ADD", mask, -LOOK["coat"], LOOK["coat"]), b.inputs["Coat Weight"])
Lk.new(lr, b.inputs["Roughness"])
b.inputs["Coat Roughness"].default_value = LOOK["coatRough"]
st = N.new("ShaderNodeTexNoise")
st.inputs["Scale"].default_value = 400.0
st.inputs["Detail"].default_value = 6.0
Lk.new(TCl, st.inputs["Vector"])
fine = op(N, Lk, "MULTIPLY", op(N, Lk, "MULTIPLY", st.outputs["Fac"], yv), 0.0004)
lb = nn(N, "ShaderNodeBump", Strength=1.0, Distance=1.0)
Lk.new(op(N, Lk, "ADD", bumpH, fine), lb.inputs["Height"])
Lk.new(lb.outputs[0], b.inputs["Normal"])
Lk.new(lb.outputs[0], b.inputs["Coat Normal"])
if os.environ.get("FDEBUG") == "2" and mask is not None:
    cd2 = N.new("ShaderNodeCombineXYZ")
    Lk.new(cov, cd2.inputs[0])
    Lk.new(mask, cd2.inputs[1])
    Lk.new(gap, cd2.inputs[2])
    Lk.new(cd2.outputs[0], b.inputs["Emission Color"])
    for l_ in list(b.inputs["Emission Strength"].links):
        Lk.remove(l_)
    b.inputs["Emission Strength"].default_value = 1.0
elif os.environ.get("FDEBUG"):
    # the cycle's position f as a hue band, cut into tenths
    dbg = ramp(N, Lk, fl_, [(0.0, (1, 0, 0)), (0.2, (1, 1, 0)), (0.4, (0, 1, 0)), (0.6, (0, 1, 1)), (0.8, (0, 0, 1)), (1.0, (1, 0, 1))])
    Lk.new(dbg, b.inputs["Emission Color"])
    b.inputs["Emission Strength"].default_value = 1.0
    for l_ in list(b.inputs["Emission Strength"].links):
        Lk.remove(l_)
lava.data.materials.append(mt)

if os.environ.get("CLAY"):
    for ob, cc in ((lava, (0.5, 0.25, 0.2, 1)), (rock, (0.3, 0.3, 0.3, 1))):
        cm = bpy.data.materials.new("clay")
        cm.use_nodes = True
        next(n for n in cm.node_tree.nodes if n.type == "BSDF_PRINCIPLED").inputs["Base Color"].default_value = cc
        ob.data.materials.clear()
        ob.data.materials.append(cm)

# ---------------- light, camera, render ----------------
import mathutils

wd = bpy.data.worlds.new("w")
sc.world = wd
wd.use_nodes = True
WN, WL = wd.node_tree.nodes, wd.node_tree.links
bg = next(n for n in WN if n.type == "BACKGROUND")
bg.inputs["Color"].default_value = (*LOOK["skyCol"], 1)
bg.inputs["Strength"].default_value = LOOK["sky"]
# the camera sees a dark red-brown haze, everything else is lit by the sky
lp = WN.new("ShaderNodeLightPath")
dark = WN.new("ShaderNodeBackground")
dark.inputs["Color"].default_value = (0.035, 0.008, 0.004, 1)
dark.inputs["Strength"].default_value = 0.5
mix = WN.new("ShaderNodeMixShader")
WL.new(lp.outputs["Is Camera Ray"], mix.inputs[0])
WL.new(bg.outputs[0], mix.inputs[1])
WL.new(dark.outputs[0], mix.inputs[2])
WL.new(mix.outputs[0], next(n for n in WN if n.type == "OUTPUT_WORLD").inputs["Surface"])

sd = bpy.data.lights.new("sun", "SUN")
sd.energy = LOOK["sun"]
sd.angle = math.radians(LOOK["sunAngle"])
sd.color = (1.0, 0.97, 0.93)
so = bpy.data.objects.new("sun", sd)
sc.collection.objects.link(so)
so.rotation_euler = (-mathutils.Vector(meta["sun"][:3])).to_track_quat("-Z", "Y").to_euler()

cd = bpy.data.cameras.new("cam")
cd.sensor_fit = "VERTICAL"
cd.angle_y = math.radians(meta["fov"])
cd.clip_start = 0.002
cd.clip_end = 200
cam = bpy.data.objects.new("cam", cd)
sc.collection.objects.link(cam)
cam.location = meta["eye"]
cam.rotation_euler = mathutils.Vector(meta["dir"]).to_track_quat("-Z", "Y").to_euler()
sc.camera = cam

sc.render.engine = "CYCLES"
prefs = bpy.context.preferences.addons["cycles"].preferences
prefs.compute_device_type = "METAL"
prefs.get_devices()
for d in prefs.devices:
    d.use = d.type == "METAL"
sc.cycles.device = "GPU"
sc.cycles.samples = SAMPLES
sc.cycles.use_denoising = True
sc.cycles.max_bounces = int(LOOK["bounces"])
sc.render.resolution_x, sc.render.resolution_y = W, H
for vt in (LOOK["view"], "AgX"):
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
print("scene built", round(time.time() - t0, 1), "s; rendering", W, H, SAMPLES)
bpy.ops.render.render(write_still=True)
if os.environ.get("SAVE"):
    bpy.ops.wm.save_as_mainfile(filepath=os.environ["SAVE"])
print("done", round(time.time() - t0, 1), "s", OUT)
