"""A creature (puff.py, or the module SUBJECT names: roller.py) in Cycles, the way spitevember/20-cocoon's
render_hero.py renders a cocoon.

  blender -b -P render_puff.py -- look                      -> data/puff_look: pictures, lit as the page will light it
  blender -b -P render_puff.py -- data --views 1000         -> data/puff/NNNN.exr (a view that is there is left out)
  blender -b -P render_puff.py -- smooth --views 8          -> data/puff_test: ordinary pictures of views never trained on
  SUBJECT=roller blender -b -P render_puff.py -- look       the same for the roller, into data/roller*

For learning, every sample goes through the middle of its pixel, so a pixel holds one known hair (or place on the
skin); and each view has five lightings for the price of one, each in a light group of its own: four softboxes in
random places above the snow, and an even white sky. Snow lies under it in every one of them, so what the snow
throws back up into the fur is part of each. (A subject with SNOW = False has none, and its lamps and its views are
all round it: the roller, which has no fixed way up.)
"""

import importlib
import json
import os
import sys
import time

import bmesh
import bpy
import numpy as np
from mathutils import Matrix

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
NAME = os.environ.get("SUBJECT", "fluff")
H = importlib.import_module(NAME)  # noqa: E402  (first: it changes what cocoon holds)
import cocoon as C  # noqa: E402
import render as R  # noqa: E402

SPP = 48
WHITE, WARM, DARK = (0.93, 0.92, 0.90), (0.50, 0.38, 0.27), (0.045, 0.035, 0.03)
SKIN, SNOW = (0.72, 0.68, 0.64), (0.86, 0.87, 0.90)
WHITE, WARM = getattr(H, "WHITE", WHITE), getattr(H, "WARM", WARM)
SNOW = getattr(H, "FLOOR", SNOW)
SKY = 1.0                               # the sky's strength: a white wall under it comes out about 1, as under a softbox


def zero_aovs(g, but=()):
    for name in ("fibre", "along", "solid", "u", "v"):
        if name not in but:
            g.aov(name)


def fur_material(painted=False):
    g = R.Nodes("fur")
    hair = g.add("ShaderNodeBsdfHairPrincipled", model="CHIANG", parametrization="COLOR")
    hr = getattr(H, "HAIR", {})
    for name, value in (("Roughness", hr.get("roughness", 0.42)), ("Radial Roughness", hr.get("radial", 0.70)), ("Coat", 0.0), ("Random Color", 0.0), ("Random Roughness", 0.0)):
        if name in hair.inputs:
            hair.inputs[name].default_value = value
    along = g.add("ShaderNodeHairInfo").outputs["Intercept"]
    base = g.mix_colour(g.attr("tone"), WHITE, WARM)
    ramp = g.add("ShaderNodeMapRange", interpolation_type="SMOOTHSTEP")
    g.links.new(along, ramp.inputs["Value"])
    ramp.inputs["From Min"].default_value, ramp.inputs["From Max"].default_value = 0.15, 0.75
    tipped = g.add("ShaderNodeMix", data_type="RGBA")
    g.links.new(g.math("MULTIPLY", ramp.outputs["Result"], g.attr("tip")), tipped.inputs["Factor"])
    g.links.new(base, tipped.inputs["A"])
    tipped.inputs["B"].default_value = (*DARK, 1)
    colour = tipped.outputs["Result"]
    if painted:
        # for the pictures only: the coat the page will paint on (it multiplies the white fur's light)
        rgb = g.add("ShaderNodeCombineColor")
        for i, c in enumerate("rgb"):
            g.links.new(g.attr(f"paint_{c}"), rgb.inputs[i])
        mixed = g.add("ShaderNodeMix", data_type="RGBA", blend_type="MULTIPLY")
        mixed.inputs["Factor"].default_value = 1
        g.links.new(colour, mixed.inputs["A"])
        g.links.new(rgb.outputs[0], mixed.inputs["B"])
        colour = mixed.outputs["Result"]
    g.links.new(colour, hair.inputs["Color"])
    g.surface(hair.outputs[0])
    g.aov("fibre", g.attr("fibre"))
    g.aov("along", along)
    zero_aovs(g, ("fibre", "along"))
    return g.mat


def stem_material():
    """Stalks and their bobbles: a soft pink surface, not hair (a hair this thin hardly tints the light through it)."""
    g = R.Nodes("stem")
    b = g.add("ShaderNodeBsdfPrincipled")
    g.links.new(g.mix_colour(g.attr("tone"), WHITE, WARM), b.inputs["Base Color"])
    b.inputs["Roughness"].default_value = 0.55
    if "Sheen Weight" in b.inputs:
        b.inputs["Sheen Weight"].default_value = 0.6
    g.surface(b.outputs[0])
    g.aov("fibre", g.attr("fibre"))
    g.aov("along", g.add("ShaderNodeHairInfo").outputs["Intercept"])
    zero_aovs(g, ("fibre", "along"))
    return g.mat


def skin_material():
    g = R.Nodes("skin")
    d = g.add("ShaderNodeBsdfDiffuse")
    d.inputs["Color"].default_value = (*SKIN, 1)
    g.surface(d.outputs[0])
    for name in ("solid", "u", "v"):
        g.aov(name, g.attr(name))
    zero_aovs(g, ("solid", "u", "v"))
    return g.mat


def plain_material(name, colour, roughness):
    """Things the networks don't learn (eyes, beak, snow): no number in any of the passes that say what a pixel holds."""
    g = R.Nodes(name)
    b = g.add("ShaderNodeBsdfPrincipled")
    b.inputs["Base Color"].default_value = (*colour, 1)
    b.inputs["Roughness"].default_value = roughness
    g.surface(b.outputs[0])
    zero_aovs(g)
    return g.mat


def eye_material(part):
    """A glossy bead: black pupil in the middle of its front, a dark red iris round it, dark behind."""
    g = R.Nodes(part["name"])
    b = g.add("ShaderNodeBsdfPrincipled")
    b.inputs["Roughness"].default_value = part["rough"]
    if "Coat Weight" in b.inputs:
        b.inputs["Coat Weight"].default_value = 1.0
        b.inputs["Coat Roughness"].default_value = 0.02
    tc = g.add("ShaderNodeTexCoord")
    sep = g.add("ShaderNodeSeparateXYZ")
    g.links.new(tc.outputs["Object"], sep.inputs[0])
    ramp = g.add("ShaderNodeValToRGB")
    g.links.new(g.math("DIVIDE", sep.outputs["Z"], part["radius"]), ramp.inputs[0])
    els = ramp.color_ramp.elements
    els[0].position, els[0].color = 0.40, (*[c * 0.35 for c in part["iris"]], 1)
    els[1].position, els[1].color = 0.72, (*part["iris"], 1)
    e = els.new(0.86)
    e.color = (*[c * 0.7 for c in part["iris"]], 1)
    e = els.new(0.90)
    e.color = (*part["colour"], 1)
    g.links.new(ramp.outputs["Color"], b.inputs["Base Color"])
    g.surface(b.outputs[0])
    zero_aovs(g)
    return g.mat


def solid(scene, name, bm, mat, smooth=True):
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    if smooth:
        mesh.polygons.foreach_set("use_smooth", np.ones(len(mesh.polygons), bool))
    mesh.materials.append(mat)
    o = bpy.data.objects.new(name, mesh)
    scene.collection.objects.link(o)
    return o


def legs(scene):
    """For the pictures: the subject's legs as it stands (H.stance), each a thin tube bent at a knee."""
    mat = plain_material("leg", H.LEG_COLOUR, 0.4)
    for i, (hip, knee, foot) in enumerate(H.stance()):
        a, b = knee + (hip - knee) * 0.14, knee + (foot - knee) * 0.05
        t = np.linspace(0, 1, 12)[:, None]
        bend = a * (1 - t) ** 2 + knee * 2 * t * (1 - t) + b * t ** 2
        # (the thigh leaves the body sideways and bends up to the knee)
        side = C.unit(np.array([hip[0], 0, hip[2]]))
        thigh = hip + (a - hip) * np.linspace(0, 1, 10)[:-1, None] + side * (0.55 * np.sin(np.linspace(0, 1, 10)[:-1] * np.pi) ** 0.8)[:, None]
        shin = b + (foot - b) * np.linspace(0, 1, 24)[1:, None]
        # (a shin so long bows a little under the body's weight)
        out = C.unit(np.array([foot[0] - hip[0], 0, foot[2] - hip[2]]))
        shin = shin + out * (0.35 * np.sin(np.linspace(0, 1, 24)[1:] * np.pi))[:, None]
        pts = np.concatenate([thigh, bend, shin])
        far = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(pts, axis=0), axis=1))])
        radius = 0.078 - 0.05 * (far / far[-1]) ** 0.8
        cu = bpy.data.curves.new(f"leg{i}", "CURVE")
        cu.dimensions, cu.bevel_depth, cu.bevel_resolution, cu.use_fill_caps = "3D", 1.0, 4, True
        sp = cu.splines.new("POLY")
        sp.points.add(len(pts) - 1)
        for q, x, r in zip(sp.points, C.to_blender(pts), radius):
            q.co, q.radius = (*x, 1), r
        cu.materials.append(mat)
        scene.collection.objects.link(bpy.data.objects.new(f"leg{i}", cu))
        bm = bmesh.new()
        bmesh.ops.create_uvsphere(bm, u_segments=24, v_segments=12, radius=0.105)
        solid(scene, f"knee{i}", bm, mat).location = C.to_blender(bend[6])


def build(scene, snow=True, looking=False):
    shells, sets = H.load()
    sh = shells[0]
    nu, nv = 512, 256
    u, v = np.meshgrid(np.arange(nu) / nu, np.arange(nv + 1) / nv, indexing="xy")
    R.grid_mesh("skin", sh.world(sh.at(C.direction(u, v))), dict(solid=np.ones(u.shape), u=u, v=v), skin_material())

    painted = looking and hasattr(H, "paint")
    fur = fur_material(painted)
    stem = stem_material()
    tone, tip = H.colours()
    first = 0
    for kind in C.KINDS:
        p = sets[kind]
        n, P = p.shape[:2]
        ta, tb = getattr(H, "TAPER", {}).get(kind, (0.72, 1.6))
        taper = 1 - ta * np.linspace(0, 1, P) ** tb
        cu = bpy.data.hair_curves.new(kind)
        cu.add_curves([P] * n)
        cu.points.foreach_set("position", C.to_blender(p).astype(np.float32).ravel())
        cu.points.foreach_set("radius", np.tile(C.RADIUS[kind] * taper, n).astype(np.float32))
        own = [("fibre", first + np.arange(n) + 1), ("tone", tone[first:first + n]), ("tip", tip[first:first + n])]
        if painted:
            paint = H.paint(C.unit(p[:, 0]))
            own += [(f"paint_{c}", paint[:, i]) for i, c in enumerate("rgb")]
        for name, values in own:
            cu.attributes.new(name, "FLOAT", "CURVE").data.foreach_set("value", np.asarray(values, np.float32))
        cu.materials.append(stem if kind in getattr(H, "STEMS", ()) else fur)
        scene.collection.objects.link(bpy.data.objects.new(kind, cu))
        first += n

    if hasattr(H, "parts"):
        # balls, flattened along the way they face
        for part in H.parts():
            bm = bmesh.new()
            bmesh.ops.create_uvsphere(bm, u_segments=48, v_segments=24, radius=part["radius"])
            o = solid(scene, part["name"], bm, eye_material(part) if "iris" in part else plain_material(part["name"], part["colour"], part["rough"]))
            R.aim(o, part["at"], np.asarray(part["at"]) - np.asarray(part["way"]))      # its +z along `way`
            o.matrix_world = o.matrix_world @ Matrix.Diagonal((1, 1, part["flat"], 1))
    else:
        eye = plain_material("eye", (0.012, 0.012, 0.014), 0.06)
        for i, d in enumerate(H.EYES):
            bm = bmesh.new()
            bmesh.ops.create_uvsphere(bm, u_segments=48, v_segments=24, radius=H.EYE_RADIUS)
            o = solid(scene, f"eye{i}", bm, eye)
            o.location = C.to_blender(d * (C.radial(sh.c, d @ sh.M.T) - H.EYE_SUNK))
        bm = bmesh.new()
        bmesh.ops.create_cone(bm, cap_ends=True, segments=32, radius1=H.BEAK_RADIUS, radius2=0.004, depth=H.BEAK_LENGTH)
        o = solid(scene, "beak", bm, plain_material("beak", (0.10, 0.075, 0.055), 0.35))
        R.aim(o, H.BEAK * (C.radial(sh.c, H.BEAK @ sh.M.T) + H.BEAK_LENGTH * 0.32), H.BEAK * 5)
        o.matrix_world = o.matrix_world @ Matrix.Rotation(np.pi, 4, "X")       # the cone's point is at +z; aim() turns -z towards the target

    if hasattr(H, "mouth"):
        pts = H.mouth()
        cu = bpy.data.curves.new("mouth", "CURVE")
        cu.dimensions, cu.bevel_depth, cu.bevel_resolution = "3D", 0.0075, 3
        sp = cu.splines.new("POLY")
        sp.points.add(len(pts) - 1)
        for q, x in zip(sp.points, C.to_blender(pts)):
            q.co = (*x, 1)
        cu.materials.append(plain_material("mouth", (0.04, 0.02, 0.02), 0.4))
        scene.collection.objects.link(bpy.data.objects.new("mouth", cu))
    if looking and hasattr(H, "stance"):
        legs(scene)
    if looking and hasattr(H, "extras"):
        # what the page will add to it and the bake does not hold (the drifter's arms and pompoms), as plain hair
        for name, p, radius in H.extras():
            n, P = p.shape[:2]
            cu = bpy.data.hair_curves.new(name)
            cu.add_curves([P] * n)
            cu.points.foreach_set("position", C.to_blender(p).astype(np.float32).ravel())
            cu.points.foreach_set("radius", np.tile(radius * (1 - 0.72 * np.linspace(0, 1, P) ** 1.6), n).astype(np.float32))
            own = [("fibre", np.zeros(n)), ("tone", np.full(n, 0.05)), ("tip", np.zeros(n))]
            if painted:
                own += [(f"paint_{c}", np.full(n, v)) for c, v in zip("rgb", (1.0, 0.92, 0.82))]
            for key, values in own:
                cu.attributes.new(key, "FLOAT", "CURVE").data.foreach_set("value", np.asarray(values, np.float32))
            cu.materials.append(fur)
            scene.collection.objects.link(bpy.data.objects.new(name, cu))
    if snow:
        bm = bmesh.new()
        bmesh.ops.create_grid(bm, x_segments=1, y_segments=1, size=80)
        solid(scene, "snow", bm, plain_material("snow", SNOW, 0.9), smooth=False).location = C.to_blender(np.array([0, H.GROUND, 0]))
    print(f"[build] {first} fibres, {sum(v.shape[0] * v.shape[1] for v in sets.values()) / 1e6:.2f}M points", flush=True)


def sky(scene, strength, colour=(1, 1, 1), group=None):
    bg = next(n for n in scene.world.node_tree.nodes if n.type == "BACKGROUND")
    bg.inputs["Strength"].default_value = strength
    bg.inputs["Color"].default_value = (*colour, 1)
    if group:
        scene.world.lightgroup = group


def look(scene, args):
    """A star low beside it, a moon behind, a blue night: what the page is after."""
    out = os.path.join(C.HERE, "data", f"{NAME}_look" + (f"_{os.environ['LOOK']}" if os.environ.get("LOOK") else ""))
    os.makedirs(out, exist_ok=True)
    cam = R.camera(scene)
    scene.view_settings.view_transform = "AgX"
    scene.cycles.samples, scene.cycles.use_denoising = args.spp or 160, True
    if hasattr(H, "look_lights"):
        got = H.look_lights(scene, R)
        sky(scene, got["sky"], got["sky_colour"])
        for name, way, r, tgt in H.SHOTS:
            if args.only and name not in args.only.split(","):
                continue
            t = time.time()
            R.aim(cam, np.array(tgt) + C.unit(np.array(way, float)) * r, tgt)
            scene.render.resolution_x = scene.render.resolution_y = args.res or 900
            scene.render.image_settings.file_format = "PNG"
            scene.render.filepath = os.path.join(out, name)
            bpy.ops.render.render(write_still=True)
            print(f"[look] {name} {time.time() - t:.0f}s", flush=True)
        return
    sky(scene, 0.035, (0.35, 0.5, 1.0))
    star = bpy.data.lights.new("star", "POINT")
    star.energy, star.color, star.shadow_soft_size = getattr(H, "STAR", 2600), (1.0, 0.56, 0.2), 0.5
    so = bpy.data.objects.new("star", star)
    scene.collection.objects.link(so)
    moon = R.area_light(scene, "moon", 3.0, 300, (0.55, 0.72, 1.0))
    R.aim(moon, C.unit(np.array([-0.38, 0.36, -0.85])) * 9, (0, 0, 0))
    shots = (("front", (0.25, 0.22, 1), 7.6, (0, 0.2, 0), (-3.6, 0.3, 2.2)), ("side", (1, 0.3, 0.45), 7.6, (0, 0.2, 0), (2.4, 0.3, 3.4)),
             ("back", (-0.5, 0.35, -1), 7.6, (0, 0.2, 0), (-3.0, 0.3, 2.6)), ("close", (0.3, 0.2, 1), 3.2, (0.1, 0.35, 0.6), (-3.6, 0.3, 2.2)),
             ("rim", (0.2, 0.18, 1), 7.6, (0, 0.2, 0), (1.6, 0.4, -4.0)))
    for name, way, r, tgt, at in getattr(H, "SHOTS", shots):
        if args.only and name not in args.only.split(","):
            continue
        t = time.time()
        R.aim(cam, np.array(tgt) + C.unit(np.array(way, float)) * r, tgt)
        so.location = C.to_blender(np.array(at, float))
        scene.render.resolution_x = scene.render.resolution_y = args.res or 900
        scene.render.image_settings.file_format = "PNG"
        scene.render.filepath = os.path.join(out, name)
        bpy.ops.render.render(write_still=True)
        print(f"[look] {name} {time.time() - t:.0f}s", flush=True)


def main():
    args = R.parse_args()
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    # (the pictures for looking at have snow under it either way: that is how the page will show it)
    build(scene, getattr(H, "SNOW", True) or args.what == "look", args.what == "look")
    R.setup(scene)
    if args.what == "look":
        return look(scene, args)
    smooth = args.what == "smooth"
    out = os.path.join(C.HERE, "data", f"{NAME}_test" if smooth else NAME)
    os.makedirs(out, exist_ok=True)
    cam = R.camera(scene)
    layer = scene.view_layers[0]
    for name in ("fibre", "along", "solid", "u", "v"):
        a = layer.aovs.add()
        a.name, a.type = name, "VALUE"
    groups = [layer.lightgroups.add(name=f"l{i}").name for i in range(H.LIGHTS + 1)]
    boxes = [R.area_light(scene, f"box{i}", R.LIGHT_SIZE, R.LIGHT_POWER, group=groups[i]) for i in range(H.LIGHTS)]
    sky(scene, SKY, group=groups[H.LIGHTS])
    R.exr_output(scene)
    c = scene.cycles
    c.use_denoising = False
    c.samples = args.spp or (512 if smooth else SPP)
    c.pixel_filter_type = "BLACKMAN_HARRIS" if smooth else "GAUSSIAN"
    c.filter_width = 1.5 if smooth else 0.01
    scene.render.resolution_x = scene.render.resolution_y = args.res or (800 if smooth else 512)
    views = H.views(args.views, 991 if smooth else 7)
    json.dump(views, open(os.path.join(out, "views.json"), "w"))

    # the progress bar over Claude Code's prompt, where there is one (the Mac; not the render PC)
    report = os.path.expanduser("~/.claude/progress/progress.mjs")
    tick = (lambda done: os.system(f'node "{report}" {NAME}_render {done} {len(views)} "{NAME} views" > /dev/null 2>&1')) if os.path.exists(report) and not smooth else (lambda done: None)

    t, done = time.time(), 0
    for i, view in enumerate(views):
        path = os.path.join(out, f"{i:04d}")
        if i < args.first or os.path.exists(path + ".exr"):
            continue
        R.aim(cam, view["eye"], view["target"])
        for o, d in zip(boxes, view["lights"]):
            R.aim(o, np.array(d) * R.LIGHT_FAR, (0, 0, 0))
        c.seed = i
        scene.render.filepath = path
        t1 = time.time()
        bpy.ops.render.render(write_still=True)
        done += 1
        if done <= 8 or done % 20 == 0:
            print(f"[data] {i + 1}/{len(views)} {time.time() - t:.0f}s, this one {time.time() - t1:.1f}s", flush=True)
            tick(len([f for f in os.listdir(out) if f.endswith(".exr")]))
    if os.path.exists(report) and not smooth and all(os.path.exists(os.path.join(out, f"{i:04d}.exr")) for i in range(len(views))):
        os.system(f'node "{report}" {NAME}_render finish > /dev/null 2>&1')


if __name__ == "__main__":
    main()
