"""Slim a skinned glb for the web, keeping everything the pages read.

  /usr/bin/python3 tools/slim_glb.py in.glb out.glb [texture_size=1024] [webp_quality=88]

TANGENT goes (our materials do not use it); NORMAL becomes int8 (KHR_mesh_quantization), TEXCOORD_0 unorm16 (only
if it lies in 0..1), WEIGHTS_0 unorm8 with each vertex's sum kept at exactly 255; the base colour image is resized
and stored as WebP (EXT_texture_webp). Loaders decode all of it back to floats, so code reading the geometry sees the
same numbers (to within the steps). One mesh primitive, one image: what our models have.
"""

import io
import json
import struct
import sys

import numpy as np
from PIL import Image

src, dst = sys.argv[1], sys.argv[2]
size = int(sys.argv[3]) if len(sys.argv) > 3 else 1024
quality = int(sys.argv[4]) if len(sys.argv) > 4 else 88

b = open(src, "rb").read()
n = struct.unpack("<I", b[12:16])[0]
j = json.loads(b[20 : 20 + n])
BIN = 20 + n + 8
CT = {5126: np.float32, 5125: np.uint32, 5123: np.uint16, 5122: np.int16, 5121: np.uint8, 5120: np.int8}
NC = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4, "MAT4": 16}


def view_bytes(i):
    v = j["bufferViews"][i]
    o = BIN + v.get("byteOffset", 0)
    return b[o : o + v["byteLength"]]


def read(i):
    a = j["accessors"][i]
    dt = CT[a["componentType"]]
    k = NC[a["type"]]
    v = j["bufferViews"][a["bufferView"]]
    st = v.get("byteStride", 0)
    raw = view_bytes(a["bufferView"])
    off = a.get("byteOffset", 0)
    if st and st != k * np.dtype(dt).itemsize:
        rows = np.frombuffer(raw, np.uint8, a["count"] * st, off).reshape(-1, st)[:, : k * np.dtype(dt).itemsize].copy()
        out = rows.view(dt).reshape(a["count"], k)
    else:
        out = np.frombuffer(raw, dt, a["count"] * k, off).reshape(a["count"], k)
    if a.get("normalized"):
        out = out.astype(np.float32) / np.iinfo(dt).max
    return out


# the new binary: every view, in order, each 4-aligned
chunks, views, used = [], [], set(j.get("extensionsUsed", []))


def add_view(data: bytes, target=None, stride=None):
    pad = (-sum(len(c) for c in chunks)) % 4
    if pad:
        chunks.append(b"\0" * pad)
    v = {"buffer": 0, "byteOffset": sum(len(c) for c in chunks), "byteLength": len(data)}
    if target:
        v["target"] = target
    if stride:
        v["byteStride"] = stride
    chunks.append(data)
    views.append(v)
    return len(views) - 1


old_views = j["bufferViews"]
remap = {}
prim = j["meshes"][0]["primitives"][0]
att = prim["attributes"]
before = len(b)

# geometry
att.pop("TANGENT", None)
nor = read(att["NORMAL"]).astype(np.float32)
nor /= np.maximum(np.linalg.norm(nor, axis=1, keepdims=True), 1e-9)
q = np.round(nor * 127).astype(np.int8)
padded = np.zeros((len(q), 4), np.int8)
padded[:, :3] = q
acc = j["accessors"][att["NORMAL"]]
acc.update({"bufferView": add_view(padded.tobytes(), 34962, 4), "byteOffset": 0, "componentType": 5120, "normalized": True})
acc.pop("min", None), acc.pop("max", None)
used.add("KHR_mesh_quantization")

uv = read(att["TEXCOORD_0"]).astype(np.float64)
uv_ok = uv.min() >= 0 and uv.max() <= 1
if uv_ok:
    acc = j["accessors"][att["TEXCOORD_0"]]
    acc.update({"bufferView": add_view(np.round(uv * 65535).astype(np.uint16).tobytes(), 34962), "byteOffset": 0, "componentType": 5123, "normalized": True})
    acc.pop("min", None), acc.pop("max", None)

w = read(att["WEIGHTS_0"]).astype(np.float64)
w /= np.maximum(w.sum(1, keepdims=True), 1e-9)
wq = np.floor(w * 255).astype(np.int32)
rest = 255 - wq.sum(1)
# (what rounding down lost goes back to the weights that lost the most, so each sum is 255 exactly)
order = np.argsort(-(w * 255 - wq), axis=1)
for r in range(4):
    give = rest > r
    wq[np.arange(len(wq))[give], order[give, r]] += 1
acc = j["accessors"][att["WEIGHTS_0"]]
acc.update({"bufferView": add_view(wq.astype(np.uint8).tobytes(), 34962), "byteOffset": 0, "componentType": 5121, "normalized": True})
acc.pop("min", None), acc.pop("max", None)

ia = j["accessors"][prim["indices"]]
rewritten = [att["NORMAL"], att["WEIGHTS_0"]] + ([att["TEXCOORD_0"]] if uv_ok else [])
if ia["componentType"] == 5125 and read(prim["indices"]).max() < 65535:
    rewritten.append(prim["indices"])
    ia.update({"bufferView": add_view(read(prim["indices"]).astype(np.uint16).tobytes(), 34963), "byteOffset": 0, "componentType": 5123})

# the image
img_def = j["images"][0]
img = Image.open(io.BytesIO(view_bytes(img_def["bufferView"]))).convert("RGB")
if img.size[0] > size:
    img = img.resize((size, size), Image.LANCZOS)
buf = io.BytesIO()
img.save(buf, "WEBP", quality=quality, method=6)
img_def.update({"bufferView": add_view(buf.getvalue()), "mimeType": "image/webp"})
for t in j["textures"]:
    if t.get("source") == 0:
        t.pop("source")
        t.setdefault("extensions", {})["EXT_texture_webp"] = {"source": 0}
used.add("EXT_texture_webp")

# accessors nothing refers to any more (the tangents) lose their data: with no view an accessor is all zeros, and valid
refs = {i for m in j["meshes"] for p in m["primitives"] for i in list(p["attributes"].values()) + [p.get("indices")] + [v for t in p.get("targets", []) for v in t.values()]}
refs |= {s["inverseBindMatrices"] for s in j.get("skins", []) if "inverseBindMatrices" in s}
refs |= {x for an in j.get("animations", []) for sm in an["samplers"] for x in (sm["input"], sm["output"])}
for ai, a in enumerate(j["accessors"]):
    if ai not in refs:
        a.pop("bufferView", None), a.pop("byteOffset", None)
# every other view the accessors still use, copied as it was
new_index_of_old = {}
for ai, a in enumerate(j["accessors"]):
    if "bufferView" not in a or ai in rewritten:
        continue
    ov = a["bufferView"]
    if ov not in new_index_of_old:
        o = old_views[ov]
        new_index_of_old[ov] = add_view(view_bytes(ov), o.get("target"), o.get("byteStride"))
    a["bufferView"] = new_index_of_old[ov]
j["bufferViews"] = views
binary = b"".join(chunks)
binary += b"\0" * ((-len(binary)) % 4)
j["buffers"] = [{"byteLength": len(binary)}]
j["extensionsUsed"] = sorted(used)
j["extensionsRequired"] = sorted(set(j.get("extensionsRequired", [])) | {"KHR_mesh_quantization", "EXT_texture_webp"})
js = json.dumps(j, separators=(",", ":")).encode()
js += b" " * ((-len(js)) % 4)
out = struct.pack("<III", 0x46546C67, 2, 12 + 8 + len(js) + 8 + len(binary)) + struct.pack("<II", len(js), 0x4E4F534A) + js + struct.pack("<II", len(binary), 0x004E4942) + binary
open(dst, "wb").write(out)
print(f"{src}: {before / 1024:.0f} kB -> {dst}: {len(out) / 1024:.0f} kB (image {len(buf.getvalue()) / 1024:.0f} kB at {img.size[0]})")
