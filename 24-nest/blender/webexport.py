# Writes the scene nest.py builds into compact binaries for the WebGPU page (public/).
#   nest.bin  : strands. JSON header, then per strand length (u16) and colour+material (u8x4), per point position
#               (i16x3 over +-QN metres) and radius (u16, 0.1 um). Darkening with depth is done in the shader.
#   core.bin  : the dark core mesh, positions f32x3 and indices u32.
#   hazel.bin : the five seated shrubs as one mesh, leaf triangles then bark triangles. Positions i16x3 over the
#               bbox, normals i8x3, uvs u16x2 over their range, indices u32.
# Every file: u32 header length, the JSON header (padded to 4 bytes), then the arrays in the order the header lists.
import json, os, shutil, subprocess
import numpy as np

QN = 0.25  # nest positions span +-QN m
TEXDIR = os.path.expanduser("~/Library/Application Support/Blender/5.2/scripts/addons/Botaniq/textures")


def _write(path, head, arrays):
    head = dict(head)
    head["arrays"] = [[name, str(a.dtype), list(a.shape)] for name, a in arrays]
    js = json.dumps(head).encode()
    js += b" " * ((4 - (len(js) + 4) % 4) % 4)
    with open(path, "wb") as f:
        f.write(np.uint32(len(js)).tobytes())
        f.write(js)
        for _, a in arrays:  # widest first keeps every array aligned to its own size
            b = np.ascontiguousarray(a).tobytes()
            f.write(b)
            f.write(b"\0" * ((4 - len(b) % 4) % 4))
    print("wrote", path, round(os.path.getsize(path) / 1e6, 2), "MB")


def nest(classes, out):
    lens, cols, P, R = [], [], [], []
    MAT = {"twig": 0, "grass": 1, "lining": 2}
    meta = []
    first = 0
    for c in classes:
        for s, r, col in zip(c["strands"], c["radii"], c["cols"]):
            lens.append(len(s))
            cols.append([*np.clip(np.asarray(col) * 255, 0, 255).round(), MAT[c["mat"]]])
            P.append(s)
            R.append(r)
        meta.append(dict(name=c["name"], mat=c["mat"], first=first, count=len(c["strands"])))
        first += len(c["strands"])
    P = np.concatenate(P)
    assert np.abs(P).max() < QN
    R = np.concatenate(R)
    # per point, in the nest's own space (so whatever the turn): how much darker deeper in the wall (as nest.py
    # colours the strands), and how much of the ambient the wall and the cup leave (SDF occlusion along the gradient)
    import nestgeo
    d0 = nestgeo.sdf(P)
    dark = np.clip(1.0 + d0 * 40.0, 0.45, 1.1)
    g = nestgeo.grad(P)
    n = g / np.maximum(np.linalg.norm(g, axis=1, keepdims=True), 1e-9)
    occ = np.zeros(len(P))
    for i in range(1, 6):
        h = 0.004 + 0.012 * i
        occ += np.maximum(h - nestgeo.sdf(P + n * h), 0) * 0.8**i
    occ = np.clip(1.0 + d0 / 0.009, 0.2, 1) * np.clip(1 - occ * 14, 0.12, 1)
    tone = np.stack([np.round(dark / 1.1 * 255), np.round(occ * 255)], 1).astype(np.uint8)
    _write(
        f"{out}/nest.bin",
        dict(strands=len(lens), points=len(P), scale=QN, classes=meta),
        [
            ("pos", np.round(P / QN * 32767).astype(np.int16)),
            ("rad", np.round(R * 1e7).clip(1, 65535).astype(np.uint16)),
            ("len", np.array(lens, np.uint16)),
            ("col", np.array(cols, np.uint8)),
            ("tone", tone),
        ],
    )


def core(me, out):
    v = np.empty(len(me.vertices) * 3, np.float32)
    me.vertices.foreach_get("co", v)
    me.calc_loop_triangles()
    t = np.empty(len(me.loop_triangles) * 3, np.int32)
    me.loop_triangles.foreach_get("vertices", t)
    _write(f"{out}/core.bin", dict(vertices=len(v) // 3), [("pos", v.reshape(-1, 3)), ("index", t.astype(np.uint32).reshape(-1, 3))])


def hazel(objects, out, bpy, name="hazel", texName=lambda kind, role: f"{kind}_{role}"):
    dg = bpy.context.evaluated_depsgraph_get()
    parts = {"leaf": [], "bark": []}
    tex = {}
    for o in objects:
        ev = o.evaluated_get(dg)
        me = ev.to_mesh()
        M = np.array(o.matrix_world)
        nv = len(me.vertices)
        co = np.empty(nv * 3)
        me.vertices.foreach_get("co", co)
        co = co.reshape(-1, 3) @ M[:3, :3].T + M[:3, 3]
        me.calc_loop_triangles()
        nt = len(me.loop_triangles)
        loops = np.empty(nt * 3, np.int32)
        me.loop_triangles.foreach_get("loops", loops)
        poly = np.empty(nt, np.int32)
        me.loop_triangles.foreach_get("polygon_index", poly)
        mi = np.empty(len(me.polygons), np.int32)
        me.polygons.foreach_get("material_index", mi)
        nl = len(me.loops)
        lv = np.empty(nl, np.int32)
        me.loops.foreach_get("vertex_index", lv)
        cn = np.empty(nl * 3)
        me.corner_normals.foreach_get("vector", cn)
        Rm = M[:3, :3] / np.linalg.norm(M[:3, 0])
        cn = cn.reshape(-1, 3) @ Rm.T
        uv = np.empty(nl * 2)
        me.uv_layers["UVMap"].data.foreach_get("uv", uv)
        uv = uv.reshape(-1, 2)
        for k, m in enumerate(me.materials):
            kind = "leaf" if m.name.startswith("Leaf") else "bark" if m.name.startswith("Bark") else None
            if kind is None:
                print("skip material", m.name)
                continue
            for n in m.node_tree.nodes:
                if n.type == "TEX_IMAGE" and n.image:
                    role = "normal" if "Normal" in n.image.name else "diffuse"
                    tex.setdefault((kind, role), os.path.join(TEXDIR, n.image.name.split(".0")[0] if n.image.name.count(".") > 1 else n.image.name))
            sel = (mi[poly] == k)
            L = loops.reshape(-1, 3)[sel].ravel()
            parts[kind].append((co[lv[L]], cn[L], uv[L]))
        ev.to_mesh_clear()
    # one vertex per distinct (position, normal, uv) corner
    allp = {k: [np.concatenate([a[i] for a in v]) for i in range(3)] for k, v in parts.items()}
    lo = np.minimum(allp["leaf"][0].min(0), allp["bark"][0].min(0))
    hi = np.maximum(allp["leaf"][0].max(0), allp["bark"][0].max(0))
    uvlo = np.minimum(allp["leaf"][2].min(0), allp["bark"][2].min(0))
    uvhi = np.maximum(allp["leaf"][2].max(0), allp["bark"][2].max(0))
    Pq, Nq, Uq, I, ranges = [], [], [], [], {}
    base = 0
    tri0 = 0
    for kind in ("leaf", "bark"):
        p, n, u = allp[kind]
        pq = np.round((p - lo) / (hi - lo) * 65535 - 32768).astype(np.int16)
        nq = np.round(n / np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-9) * 127).astype(np.int8)
        uq = np.round((u - uvlo) / (uvhi - uvlo) * 65535).astype(np.uint16)
        key = np.concatenate([pq.view(np.uint16).astype(np.uint64), nq.view(np.uint8).astype(np.uint64), uq.astype(np.uint64)], 1)
        uniq, inv = np.unique(key, axis=0, return_inverse=True)
        inv = inv.ravel()
        first = np.zeros(len(uniq), np.int64)
        first[inv[::-1]] = np.arange(len(inv))[::-1]
        Pq.append(pq[first]); Nq.append(nq[first]); Uq.append(uq[first])
        I.append(inv.ravel().astype(np.uint32) + base)
        ranges[kind] = [tri0 * 3, len(inv)]
        tri0 += len(inv) // 3
        base += len(uniq)
        print(kind, len(inv) // 3, "triangles", len(uniq), "vertices")
    _write(
        f"{out}/{name}.bin",
        dict(vertices=base, lo=lo.tolist(), hi=hi.tolist(), uvlo=uvlo.tolist(), uvhi=uvhi.tolist(), ranges=ranges),
        [("index", np.concatenate(I)), ("pos", np.concatenate(Pq)), ("uv", np.concatenate(Uq)), ("nrm", np.concatenate(Nq))],
    )
    os.makedirs(f"{out}/tex", exist_ok=True)
    for (kind, role), src in tex.items():
        dst = f"{out}/tex/{texName(kind, role)}.webp"
        q = ["-q", "92", "-exact", "-alpha_q", "100"] if role == "diffuse" else ["-q", "90"]
        subprocess.run(["cwebp", "-quiet", *q, src, "-o", dst], check=True)
        print("texture", dst, round(os.path.getsize(dst) / 1e6, 2), "MB")


def casters(objects, out, bpy, sund, centre=(0.0, 0.1, -0.35), reach=1.3, near=0.3, far=8.0):
    """What casts shadows on the near hazel from behind (the thicket, saplings): triangles only, kept where they are
    between the sun and the square `reach` about `centre` across the sun's view. Leaves as whole cards (the page
    counts them at their mean coverage); far shadows are soft, so no alpha."""
    L = np.array(sund, float)
    L /= np.linalg.norm(L)
    up = np.array([0, 0, 1.0]) - L * L[2]
    up /= np.linalg.norm(up)
    side = np.cross(L, up)
    c = np.array(centre)
    dg = bpy.context.evaluated_depsgraph_get()
    tris = {"leaf": [], "bark": []}
    for o in objects:
        me = o.evaluated_get(dg).to_mesh()
        M = np.array(o.matrix_world)
        co = np.empty(len(me.vertices) * 3)
        me.vertices.foreach_get("co", co)
        co = co.reshape(-1, 3) @ M[:3, :3].T + M[:3, 3]
        me.calc_loop_triangles()
        t = np.empty(len(me.loop_triangles) * 3, np.int32)
        me.loop_triangles.foreach_get("vertices", t)
        t = t.reshape(-1, 3)
        poly = np.empty(len(me.loop_triangles), np.int32)
        me.loop_triangles.foreach_get("polygon_index", poly)
        mi = np.empty(len(me.polygons), np.int32)
        me.polygons.foreach_get("material_index", mi)
        kinds = ["leaf" if (m and m.name.startswith(("Leaf", "Flower"))) else "bark" for m in me.materials]
        P = co[t]  # (n, 3, 3)
        m = P.mean(1) - c
        along = m @ L
        keep = (np.abs(m @ up) < reach + 0.2) & (np.abs(m @ side) < reach + 0.2) & (along > near) & (along < far)
        for k, kind in enumerate(kinds):
            sel = keep & (mi[poly] == k)
            tris[kind].append(P[sel])
        o.evaluated_get(dg).to_mesh_clear()
        print("caster", o.name, int(keep.sum()), "of", len(t), "triangles")
    allp = np.concatenate([np.concatenate(v).reshape(-1, 3) for v in tris.values()])
    lo, hi = allp.min(0), allp.max(0)
    q = lambda p: np.round((p.reshape(-1, 3) - lo) / (hi - lo) * 65535 - 32768).astype(np.int16)
    leaf = np.concatenate(tris["leaf"]) if tris["leaf"] else np.zeros((0, 3, 3))
    bark = np.concatenate(tris["bark"]) if tris["bark"] else np.zeros((0, 3, 3))
    _write(f"{out}/casters.bin", dict(lo=lo.tolist(), hi=hi.tolist(), leaf=len(leaf), bark=len(bark)), [("leaf", q(leaf)), ("bark", q(bark))])
