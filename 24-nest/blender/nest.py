# blender -b --factory-startup -P blender/nest.py -- out.png [width height samples]
# A bird nest of strands (blender/nestgeo.py) in a hazel/hornbeam thicket from Botaniq, backlit through morning haze.
# env: MODE=nest (nest alone on grey, quick shape check) | full ; SCALE (strand count multiplier) ; SAVE=path.blend
import bpy, sys, os, time, math
import numpy as np
from mathutils import Vector

t0 = time.time()
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import nestgeo  # noqa: E402

argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
OUT = os.path.abspath(argv[0]) if argv else "/tmp/nest.png"
W, H = (int(argv[1]), int(argv[2])) if len(argv) > 2 else (1024, 1024)
SPP = int(argv[3]) if len(argv) > 3 else 128
MODE = os.environ.get("MODE", "full")
EXPORT = os.environ.get("EXPORT")  # a folder: write the scene for the WebGPU page instead of rendering
PANO = os.environ.get("PANO") == "1"  # render only what is far (wood, haze, sky) as a panorama from the eye
SCALE = float(os.environ.get("SCALE", "1"))
BQ = os.path.expanduser("~/Library/Application Support/Blender/5.2/scripts/addons/Botaniq/blends_280")

bpy.ops.wm.read_factory_settings(use_empty=True)
sc = bpy.context.scene


# ---------- helpers ----------
def nn(N, t, loc=(0, 0), **inp):
    n = N.new(t)
    n.location = loc
    for k, v in inp.items():
        n.inputs[k].default_value = v
    return n


def mat(name):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    return m, m.node_tree.nodes, m.node_tree.links


def bsdf_of(m):
    return next(n for n in m.node_tree.nodes if n.type == "BSDF_PRINCIPLED")


# ---------- nest strands ----------
classes = nestgeo.build(seed=11, scale=SCALE)
MOB = math.radians(float(os.environ.get("MOB", "0")))  # turn the nest's space inside out by this angle on S^3
ALL0 = np.concatenate([np.concatenate(c["strands"]) for c in classes])
if MOB:
    for c in classes:
        c["orig"] = [nestgeo.upsample(s_, 3) for s_ in c["strands"]]
        rr = [nestgeo.upsample(r_[:, None], 3)[:, 0] for r_ in c["radii"]]
        LMAX = float(os.environ.get("LMAX", "8" if c["mat"] == "lining" else "4"))  # fine lining may grow more
        o2, s2, r2, col2 = [], [], [], []
        for s_, r_, cc in zip(c["orig"], rr, c["cols"]):
            Q, lam = nestgeo.mobius(s_, MOB)
            ok = lam < LMAX  # what passes close to the centre blows up: cut it out, keep the runs either side
            runs = np.split(np.arange(len(ok)), np.nonzero(np.diff(ok.astype(int)))[0] + 1)
            for ix in runs:
                if ok[ix[0]] and len(ix) >= 4:
                    o2.append(s_[ix]); s2.append(Q[ix]); r2.append(r_[ix] * lam[ix]); col2.append(cc)
        c["orig"], c["strands"], c["radii"], c["cols"] = o2, s2, r2, np.array(col2).reshape(-1, 3)
    classes = [c for c in classes if len(c["strands"])]
ALL = np.concatenate([np.concatenate(c["strands"]) for c in classes])
print("strands built", round(time.time() - t0, 1), "s")


def strand_material(kind):
    m, N, L = mat("nest_" + kind)
    b = bsdf_of(m)
    a = nn(N, "ShaderNodeAttribute", (-600, 200))
    a.attribute_name = "col"
    ci = nn(N, "ShaderNodeHairInfo", (-800, 0))  # Curves Info: Intercept along strand, Random per strand
    # bark-ish banding along the strand
    tc = nn(N, "ShaderNodeTexCoord", (-800, -200))
    nz = nn(N, "ShaderNodeTexNoise", (-600, -200), Scale=900.0 if kind != "lining" else 400.0, Detail=3.0)
    L.new(tc.outputs["Object"], nz.inputs["Vector"])
    mix = nn(N, "ShaderNodeMix", (-350, 150))
    mix.data_type = "RGBA"
    mix.blend_type = "MULTIPLY"
    mix.inputs["Factor"].default_value = 0.55
    L.new(a.outputs["Color"], mix.inputs["A"])
    ramp = nn(N, "ShaderNodeValToRGB", (-450, -150))
    ramp.color_ramp.elements[0].color = (0.55, 0.55, 0.55, 1)
    ramp.color_ramp.elements[1].color = (1.25, 1.2, 1.15, 1)
    L.new(nz.outputs["Fac"], ramp.inputs["Fac"])
    L.new(ramp.outputs["Color"], mix.inputs["B"])
    L.new(mix.outputs["Result"], b.inputs["Base Color"])
    b.inputs["Roughness"].default_value = 0.62 if kind == "twig" else 0.5
    b.inputs["Specular IOR Level"].default_value = 0.35
    if kind == "grass":  # dry grass lets the backlight through
        b.inputs["Subsurface Weight"].default_value = 0.0
        b.inputs["Transmission Weight"].default_value = 0.0
        tr = nn(N, "ShaderNodeBsdfTranslucent", (-100, -350))
        L.new(mix.outputs["Result"], tr.inputs["Color"])
        mx = nn(N, "ShaderNodeMixShader", (200, 0))
        mx.inputs["Fac"].default_value = 0.3
        out = next(n for n in N if n.type == "OUTPUT_MATERIAL")
        L.new(b.outputs["BSDF"], mx.inputs[1])
        L.new(tr.outputs["BSDF"], mx.inputs[2])
        L.new(mx.outputs["Shader"], out.inputs["Surface"])
    return m


MATS = {k: strand_material(k) for k in ("twig", "grass", "lining")}

nest = bpy.data.collections.new("nest")
sc.collection.children.link(nest)
for c in classes:
    S = c["strands"]
    sizes = [len(s) for s in S]
    cv = bpy.data.hair_curves.new(c["name"])
    cv.add_curves(sizes)
    P = np.concatenate(S).astype(np.float32)
    cv.position_data.foreach_set("vector", P.ravel())
    rad = cv.attributes.new("radius", "FLOAT", "POINT")
    rad.data.foreach_set("value", np.concatenate(c["radii"]).astype(np.float32))
    col = np.repeat(c["cols"], sizes, axis=0)
    # darker toward the inside of the wall, and a little variation along each strand
    d = nestgeo.sdf(np.concatenate(c.get("orig", S)).astype(np.float64))  # depth in the nest's own space
    col = col * np.clip(1.0 + d[:, None] * 40.0, 0.45, 1.1)
    ca = cv.attributes.new("col", "FLOAT_COLOR", "POINT")
    ca.data.foreach_set("color", np.concatenate([col, np.ones((len(col), 1))], 1).astype(np.float32).ravel())
    cv.materials.append(MATS[c["mat"]])
    ob = bpy.data.objects.new(c["name"], cv)
    nest.objects.link(ob)
    print(c["name"], len(S), "strands", len(P), "points")

# hidden dark core (the mud and moss a real nest is packed with), the solid 9 mm in, via VDB -> mesh
import openvdb as vdb  # noqa: E402

VOX = 0.002
gx = np.arange(-0.16, 0.16, VOX)
gz = np.arange(-0.09, 0.08, VOX)
X, Y, Z = np.meshgrid(gx, gx, gz, indexing="ij")
F = nestgeo.sdf(np.stack([X, Y, Z], -1)) + 0.009
grid = vdb.FloatGrid(-0.02)
grid.copyFromArray(np.clip(-F, -0.02, 0.02).astype(np.float32), tolerance=0.0)
grid.name = "density"
grid.transform = vdb.createLinearTransform([[VOX, 0, 0, 0], [0, VOX, 0, 0], [0, 0, VOX, 0], [gx[0], gx[0], gz[0], 1]])
vdb.write("/tmp/nest_core.vdb", grids=[grid])
bpy.ops.object.volume_import(filepath="/tmp/nest_core.vdb")
vol = bpy.context.active_object
ng = bpy.data.node_groups.new("core_gn", "GeometryNodeTree")
ng.interface.new_socket("Geometry", in_out="OUTPUT", socket_type="NodeSocketGeometry")
oi = ng.nodes.new("GeometryNodeObjectInfo")
oi.inputs["Object"].default_value = vol
v2m = ng.nodes.new("GeometryNodeVolumeToMesh")
v2m.inputs["Threshold"].default_value = 0.0
go = ng.nodes.new("NodeGroupOutput")
ng.links.new(oi.outputs["Geometry"], v2m.inputs["Volume"])
ng.links.new(v2m.outputs["Mesh"], go.inputs["Geometry"])
core = bpy.data.objects.new("core", bpy.data.meshes.new("core"))
nest.objects.link(core)
md = core.modifiers.new("v2m", "NODES")
md.node_group = ng
dg = bpy.context.evaluated_depsgraph_get()
cm = bpy.data.meshes.new_from_object(core.evaluated_get(dg))
core.modifiers.clear()
core.data = cm
if MOB:  # the core goes through the same map; the map reverses orientation, so the faces are flipped back
    import bmesh as _bm

    cv_ = np.empty(len(cm.vertices) * 3)
    cm.vertices.foreach_get("co", cv_)
    cm.vertices.foreach_set("co", nestgeo.mobius(cv_.reshape(-1, 3), MOB)[0].ravel())
    b_ = _bm.new()
    b_.from_mesh(cm)
    _bm.ops.reverse_faces(b_, faces=b_.faces)
    b_.to_mesh(cm)
    b_.free()
bpy.data.objects.remove(vol)
cm.materials.clear()
mc, N, L = mat("core")
bsdf_of(mc).inputs["Base Color"].default_value = (0.025, 0.017, 0.011, 1)
bsdf_of(mc).inputs["Roughness"].default_value = 0.9
cm.materials.append(mc)
print("core", len(cm.vertices), "verts", round(time.time() - t0, 1), "s")


# ---------- Botaniq ----------
def append(cat, name):
    path = f"{BQ}/{cat}/{name}.blend"
    with bpy.data.libraries.load(path, link=False) as (src, dst):
        dst.objects = [n for n in src.objects]
    obs = [o for o in dst.objects if o is not None]
    return obs


def place(cat, name, loc, rot=(0, 0, 0), s=1.0, coll=None):
    obs = append(cat, name)
    for o in obs:
        (coll or sc.collection).objects.link(o)
        if o.parent is None:
            o.location = loc
            o.rotation_euler = rot
            o.scale = (s, s, s)
    return obs


# ---------- scene ----------
cam = bpy.data.objects.new("cam", bpy.data.cameras.new("cam"))
sc.collection.objects.link(cam)
sc.camera = cam

if MODE == "nest":
    gnd = bpy.data.objects.new("gnd", bpy.data.meshes.new("gnd"))
    import bmesh

    bm = bmesh.new()
    bmesh.ops.create_grid(bm, x_segments=1, y_segments=1, size=3)
    bm.to_mesh(gnd.data)
    gnd.location.z = -0.072
    sc.collection.objects.link(gnd)
    mg, _, _ = mat("gnd")
    bsdf_of(mg).inputs["Base Color"].default_value = (0.18, 0.18, 0.18, 1)
    gnd.data.materials.append(mg)
    sun = bpy.data.objects.new("sun", bpy.data.lights.new("sun", "SUN"))
    sun.data.energy = 4
    sun.data.angle = math.radians(3)
    sun.rotation_euler = (math.radians(50), 0, math.radians(150))
    sc.collection.objects.link(sun)
    sc.world = bpy.data.worlds.new("w")
    sc.world.use_nodes = True
    bg = next(n for n in sc.world.node_tree.nodes if n.type == "BACKGROUND")
    bg.inputs["Color"].default_value = (0.5, 0.55, 0.62, 1)
    bg.inputs["Strength"].default_value = 0.6
    eye, at, lens = Vector((0.0, -0.36, 0.36)), Vector((0, 0, -0.005)), 50
else:
    import bmesh

    def mesh_world(o):
        v = np.empty(len(o.data.vertices) * 3)
        o.data.vertices.foreach_get("co", v)
        M = np.array(o.matrix_world)
        v = v.reshape(-1, 3) @ M[:3, :3].T + M[:3, 3]
        return v

    def seat(o, off=(0.0, 0.0), sink=0.06):
        """Move shrub o so the top of its crown at bbox-centre+off sits at the nest base, sunk by `sink`."""
        bpy.context.view_layer.update()
        v = mesh_world(o)
        c = (v.min(0) + v.max(0)) / 2
        x, y = c[0] + off[0], c[1] + off[1]
        near = v[(np.abs(v[:, 0] - x) < 0.06) & (np.abs(v[:, 1] - y) < 0.06)]
        top = near[:, 2].max() if len(near) else v[:, 2].max()
        o.location -= Vector((x, y, top - nestgeo.ZC + sink + nestgeo.HB * 0.0))
        bpy.context.view_layer.update()

    def carve(o, margin=0.015, clear_r=0.1):
        """Delete faces in the nest's seat (and over the cup) so no leaf goes through it."""
        v = mesh_world(o)
        if MOB:  # carve where the everted nest is: test each vertex's preimage
            d = nestgeo.sdf(nestgeo.mobius(v, -MOB)[0])
            bad = d < margin
        else:
            d = nestgeo.sdf(v)
            rho = np.linalg.norm(v[:, :2], axis=1)
            bad = (d < margin) | ((rho < clear_r) & (v[:, 2] > nestgeo.ZT - 0.03) & (v[:, 2] < nestgeo.ZT + 0.25))
        if not bad.any():
            return 0
        bm = bmesh.new()
        bm.from_mesh(o.data)
        bm.verts.ensure_lookup_table()
        flower = {i for i, m in enumerate(o.data.materials) if m and m.name.startswith("Flower")}
        kill = set(f for f in bm.faces if f.material_index in flower or any(bad[vv.index] for vv in f.verts))
        # whole islands holding flowers go too (the umbels' stalks), unless an island is most of the shrub
        seen = set()
        for f0 in [f for f in bm.faces if f.material_index in flower]:
            if f0.index in seen:
                continue
            isl, stack = [], [f0]
            seen.add(f0.index)
            while stack:
                f = stack.pop()
                isl.append(f)
                for e in f.edges:
                    for g in e.link_faces:
                        if g.index not in seen:
                            seen.add(g.index)
                            stack.append(g)
            if len(isl) < 0.05 * len(bm.faces):
                kill.update(isl)
        if flower:  # the umbels' stalks: bark within 5 cm of a flower
            from mathutils.kdtree import KDTree

            fl = [f for f in bm.faces if f.material_index in flower]
            kd = KDTree(len(fl))
            for i, f in enumerate(fl):
                kd.insert(f.calc_center_median(), i)
            kd.balance()
            bark = {i for i, m in enumerate(o.data.materials) if m and m.name.startswith("Bark")}
            r = 0.1 / max(o.scale)
            for f in bm.faces:
                if f.material_index in bark and kd.find(f.calc_center_median())[2] < r:
                    kill.add(f)
        kill = list(kill)
        bmesh.ops.delete(bm, geom=kill, context="FACES")
        bm.to_mesh(o.data)
        bm.free()
        return len(kill)

    FOL = [  # (category, asset, rotation z, scale, seat offset xy, sink, extra offset)
        ("shrubs", "Shrub_Corylus-avellana_A_spring-summer", 0.3, 0.9, (0.0, 0.0), 0.08, (0, 0, 0)),
        ("shrubs", "Shrub_Corylus-avellana_B_spring-summer", 1.2, 0.8, (0.1, -0.1), 0.0, (-0.34, -0.26, -0.04)),
        ("shrubs", "Shrub_Corylus-avellana_C_spring-summer", 2.0, 0.8, (0.0, 0.0), 0.0, (0.34, -0.3, -0.04)),
        ("shrubs", "Shrub_Corylus-avellana_D_spring-summer", 4.0, 0.9, (0.0, 0.0), 0.0, (0.15, 0.55, -0.1)),
        ("shrubs", "Shrub_Corylus-avellana_E_spring-summer", 5.0, 0.9, (0.0, 0.0), 0.0, (-0.5, 0.4, -0.12)),
    ]
    fol = bpy.data.collections.new("foliage")
    sc.collection.children.link(fol)
    ONLY = os.environ.get("ONLY")
    for k, (cat, name, rz, s, off, sink, extra) in enumerate(FOL):
        if ONLY is not None and str(k) not in ONLY.split(","):
            continue
        for o in place(cat, name, (0, 0, 0), (0, 0, rz), s, fol):
            if o.type != "MESH":
                continue
            bpy.context.view_layer.update()
            seat(o, off, sink)
            o.location += Vector(extra)
            bpy.context.view_layer.update()
            o.data = o.data.copy()
            if not EXPORT:  # the page carves in its shader, through the eversion
                print(name, "carved", carve(o, float(os.environ.get("CARVE", "-0.01"))), "faces; at", tuple(round(x, 2) for x in o.location))

    TRANSL = float(os.environ.get("TRANSL", "0.75"))
    for m in bpy.data.materials:
        if m.name.startswith("Leaf") and m.node_tree:
            for n in m.node_tree.nodes:
                if n.type == "GROUP" and "Translucency Factor" in n.inputs:
                    n.inputs["Translucency Factor"].default_value = TRANSL

    # morning: sun low behind the nest, warm haze, a hazy wood behind
    SUN_EL, SUN_AZ = math.radians(float(os.environ.get("SUN_EL", "35"))), math.radians(float(os.environ.get("SUN_AZ", "12")))
    sund = Vector((math.sin(SUN_AZ), math.cos(SUN_AZ), math.sin(SUN_EL))).normalized()  # towards the sun
    sun = bpy.data.objects.new("sun", bpy.data.lights.new("sun", "SUN"))
    sun.data.energy = float(os.environ.get("SUN", "5"))
    sun.data.color = (1.0, 0.72, 0.42)
    sun.data.angle = math.radians(2.5)
    sun.rotation_euler = (-sund).to_track_quat("-Z", "Y").to_euler()
    sc.collection.objects.link(sun)

    sc.world = bpy.data.worlds.new("w")
    sc.world.use_nodes = True
    WN, WL = sc.world.node_tree.nodes, sc.world.node_tree.links
    bg = next(n for n in WN if n.type == "BACKGROUND")
    # sky: warm near the sun, green-grey haze elsewhere
    tc = nn(WN, "ShaderNodeTexCoord", (-900, 0))
    dot = nn(WN, "ShaderNodeVectorMath", (-700, 0))
    dot.operation = "DOT_PRODUCT"
    dot.inputs[1].default_value = sund
    WL.new(tc.outputs["Generated"], dot.inputs[0])
    rp = nn(WN, "ShaderNodeValToRGB", (-500, 0))
    rp.color_ramp.elements[0].position = 0.3
    rp.color_ramp.elements[0].color = (0.16, 0.19, 0.15, 1)
    rp.color_ramp.elements[1].position = 1.0
    rp.color_ramp.elements[1].color = (1.6, 1.15, 0.7, 1)
    WL.new(dot.outputs["Value"], rp.inputs["Fac"])
    WL.new(rp.outputs["Color"], bg.inputs["Color"])
    bg.inputs["Strength"].default_value = float(os.environ.get("SKY", "1.0"))

    gnd = bpy.data.objects.new("gnd", bpy.data.meshes.new("gnd"))
    bm = bmesh.new()
    bmesh.ops.create_grid(bm, x_segments=1, y_segments=1, size=80)
    bm.to_mesh(gnd.data)
    gnd.location.z = -4.0
    sc.collection.objects.link(gnd)
    mg, _, _ = mat("gnd")
    bsdf_of(mg).inputs["Base Color"].default_value = (0.03, 0.045, 0.02, 1)
    bsdf_of(mg).inputs["Roughness"].default_value = 1.0
    gnd.data.materials.append(mg)

    if os.environ.get("TREES", "1") == "1":
        bgc = bpy.data.collections.new("wood")
        sc.collection.children.link(bgc)
        G = -4.0
        TREES = [  # behind the nest, in the haze, clear of the sun's path (x ~ 0.2 y)
            ("deciduous", "Tree_Fagus-sylvatica_A_summer", (-5.5, 9, G), 0.0, 1.0),
            ("deciduous", "Tree_Tilia-europaea_A_summer", (8.0, 12, G), 1.0, 1.0),
            ("deciduous", "Tree_Fagus-sylvatica_B_summer", (-10, 16, G), 3.0, 1.0),
            ("deciduous", "Tree_Ulmus-minor_A_summer", (11, 7, G), 4.0, 1.0),
            ("deciduous", "Tree_Fagus-sylvatica_C_summer", (2.5, 30, G), 5.0, 1.2),
            ("deciduous", "Tree_Tilia-europaea_B_summer", (-1.0, 20, G), 1.5, 1.1),
            # the thicket going on behind, below the nest, soft in the depth of field
            ("shrubs", "Shrub_Corylus-avellana_B_spring-summer", (-1.3, 2.2, -1.9), 0.4, 1.3),
            ("shrubs", "Shrub_Corylus-avellana_C_spring-summer", (1.4, 2.6, -2.2), 1.4, 1.4),
            ("shrubs", "Shrub_Corylus-avellana_E_spring-summer", (0.2, 3.6, -2.6), 2.4, 1.5),
            ("shrubs", "Shrub_Carpinus-betulus_B_summer", (-2.6, 5.0, G), 3.4, 1.0),
            ("shrubs", "Shrub_Sambucus-nigra_C_spring-summer-autumn", (3.0, 4.5, -3.2), 4.4, 0.9),
            ("sapling", "Sapling_Fraxinus-excelsior_A_summer", (-0.6, 1.4, -1.6), 0.0, 1.0),
            ("sapling", "Sapling_Acer-pseudoplatanus_B_summer", (1.0, 1.6, -1.9), 1.0, 1.0),
        ]
        for cat, name, loc, rz, s in TREES:
            have = set(os.path.splitext(f)[0] for f in os.listdir(f"{BQ}/{cat}"))
            if name not in have:
                alt = sorted(h for h in have if h.startswith(name.rsplit("_", 2)[0]))
                if not alt:
                    print("no", name)
                    continue
                name = alt[0]
            place(cat, name, loc, (0, 0, rz), s, bgc)
            print("tree", name)

    if EXPORT:
        import webexport

        os.makedirs(EXPORT, exist_ok=True)
        webexport.nest(classes, EXPORT)
        webexport.core(cm, EXPORT)
        webexport.hazel([o for o in fol.objects if o.type == "MESH"], EXPORT, bpy)
        if os.environ.get("TREES", "1") == "1":  # what stands in the sun's way behind: shadows only
            webexport.casters([o for o in bgc.objects if o.type == "MESH"], EXPORT, bpy, sund)
        print("exported", round(time.time() - t0, 1), "s")
        sys.exit(0)

    if os.environ.get("FOG", "1") == "1":
        fog = bpy.data.objects.new("fog", bpy.data.meshes.new("fog"))
        bm = bmesh.new()
        bmesh.ops.create_cube(bm, size=1.0)
        bm.to_mesh(fog.data)
        fog.scale = (60, 40, 22)
        fog.location = (0, 0.6 + 20, 7.0)
        sc.collection.objects.link(fog)
        mf, FN, FL = mat("fog")
        out = next(n for n in FN if n.type == "OUTPUT_MATERIAL")
        FN.remove(bsdf_of(mf))
        pv = nn(FN, "ShaderNodeVolumePrincipled", (0, 0))
        pv.inputs["Density"].default_value = float(os.environ.get("FOGD", "0.06"))
        pv.inputs["Anisotropy"].default_value = 0.65
        pv.inputs["Color"].default_value = (1.0, 0.86, 0.66, 1)
        FL.new(pv.outputs["Volume"], out.inputs["Volume"])
        fog.data.materials.append(mf)
        fog.visible_shadow = False  # haze glows but never blocks the sun

    eye = Vector(tuple(float(x) for x in os.environ.get("EYE", "0,-0.58,0.4").split(",")))
    at, lens = Vector((0, 0.03, -0.01)), float(os.environ.get("LENS", "45"))
    if MOB:  # same view direction, refit to the everted nest
        def fit(A):
            m = np.median(A, 0)
            return m, np.percentile(np.linalg.norm(A - m, axis=1), 97)

        m0, r0 = fit(ALL0)
        m1, r1 = fit(ALL)
        k = r1 / r0
        at = Vector(at) + Vector(m1 - m0)
        eye = at + (eye - Vector((0, 0.03, -0.01))) * k
        print("mobius", round(math.degrees(MOB)), "deg; nest radius", round(r0, 3), "->", round(r1, 3))
    cam.data.dof.use_dof = True
    cam.data.dof.focus_distance = (at - eye).length
    cam.data.dof.aperture_fstop = float(os.environ.get("FSTOP", "4"))

cam.location = eye
cam.data.lens = lens
if PANO:  # equirect about the eye: centre of the picture looks along +y, top is +z
    for o in list(nest.objects) + list(fol.objects):
        o.hide_render = True
    cam.data.type = "PANO"
    cam.data.panorama_type = "EQUIRECTANGULAR"
    cam.data.dof.use_dof = False
    cam.rotation_euler = (math.pi / 2, 0, 0)
    sc.render.image_settings.file_format = "OPEN_EXR"
    sc.render.image_settings.exr_codec = "ZIP"
    sc.render.image_settings.color_depth = "16"
    sc.view_settings.view_transform = "Standard"
    sc.render.film_transparent = False
cam.data.clip_start = 0.01
if not PANO:
    cam.rotation_euler = (at - eye).to_track_quat("-Z", "Y").to_euler()

# ---------- render ----------
sc.render.engine = "CYCLES"
prefs = bpy.context.preferences.addons["cycles"].preferences
prefs.compute_device_type = "METAL"
prefs.get_devices()
for d in prefs.devices:
    d.use = d.type == "METAL"
sc.cycles.device = "GPU"
sc.cycles.samples = SPP
sc.cycles.use_denoising = True
sc.cycles_curves.shape = "THICK"
sc.cycles_curves.subdivisions = 2
sc.render.resolution_x, sc.render.resolution_y = W, H
for vt in ("AgX", "Filmic"):
    try:
        sc.view_settings.view_transform = vt
        break
    except TypeError:
        pass
for lk in (os.environ.get("LOOK", "None"), "Punchy", "None"):
    try:
        sc.view_settings.look = lk
        break
    except TypeError:
        pass
sc.view_settings.exposure = float(os.environ.get("EXPO", "0"))
print("view", sc.view_settings.view_transform, sc.view_settings.look)
if not PANO:
    sc.render.image_settings.color_depth = "16"
if os.environ.get("PASSES") == "1":  # light passes, to calibrate the WebGPU page against
    vl = sc.view_layers[0]
    for k in ("diffuse_direct", "diffuse_indirect", "diffuse_color", "glossy_direct", "glossy_indirect", "glossy_color",
              "transmission_direct", "transmission_indirect", "transmission_color", "environment", "emit"):
        setattr(vl, "use_pass_" + k, True)
    vl.cycles.use_pass_volume_direct = True
    vl.cycles.use_pass_volume_indirect = True
    sc.render.image_settings.media_type = "MULTI_LAYER_IMAGE"
    sc.render.image_settings.file_format = "OPEN_EXR_MULTILAYER"
    sc.render.image_settings.color_depth = "32"
    sc.cycles.use_denoising = False
sc.render.filepath = OUT
print("scene built", round(time.time() - t0, 1), "s; rendering", W, H, SPP)
bpy.ops.render.render(write_still=True)
if os.environ.get("SAVE"):
    bpy.ops.wm.save_as_mainfile(filepath=os.environ["SAVE"])
print("done", round(time.time() - t0, 1), "s", OUT)
