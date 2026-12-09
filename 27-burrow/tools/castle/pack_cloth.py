"""Pack a Blender cloth bake into a seamless vertex-animation texture for three.js.

Input  (output/castle-bake/): frames/pNNNN.npy, nNNNN.npy  (positions / normals per sim frame, Blender
       space, all garments concatenated) and topology.json (faces, uvs, per-object ranges).
Output (public/castle/): cloth.json + cloth.bin, read by src/clothVat.ts.

Encoding (cloth.bin is one gzip stream, unpacked in the browser with DecompressionStream):
  index u16 | uv f32×2 | pos: per frame, per vertex xyz quantised to u16 over the bake's
  bounds, stored as the change from the previous frame (int16, wrapping) and split into a
  low-byte plane then a high-byte plane | nrm: normal xyz + fold term as u8×4 at half the
  frame rate (lighting only; positions keep every frame), stored as per-frame int8 deltas.
Deltas of smooth motion are small numbers, which gzip packs ~3× better than raw half floats.

Looping: a window of PERIOD frames starting at T0 is cut from the sim. T0 is a whole number of
crank turns (CRANK frames) so the bake stays in step with the pedalling, and is chosen where
the window's end best matches its start. The last FADE frames are cross-faded into the frames
just before T0, so frame PERIOD-1 flows into frame 0.
"""
import json, os, sys, zlib
from pathlib import Path
import numpy as np

ROOT = Path(__file__).resolve().parent.parent.parent  # the day folder (27-burrow)
BAKE = ROOT / "output/castle-bake"
FPS, CRANK = 30, 20
# variants (env): CLOTH_PERIOD frames per loop (a whole number of crank turns dividing the 20 s
# scene loop: 300, 200, 120), CLOTH_POS_STEP keep every n-th position frame, CLOTH_FADE seam
# cross-fade frames, CLOTH_OUT output basename in public/assets
PERIOD = int(os.environ.get("CLOTH_PERIOD", 300))
POS_STEP = int(os.environ.get("CLOTH_POS_STEP", 2))  # 15 fps positions: visually identical, a third smaller
FADE = int(os.environ.get("CLOTH_FADE", 45))
OUT_NAME = os.environ.get("CLOTH_OUT", "cloth")
assert PERIOD % CRANK == 0 and (20 * FPS) % PERIOD == 0 and PERIOD % (2 * POS_STEP) == 0, "bad period/step"

frames = sorted(int(p.stem[1:]) for p in (BAKE / "frames").glob("p*.npy"))
last = frames[-1]
assert frames == list(range(last + 1)), "missing frames"
P = np.stack([np.load(BAKE / f"frames/p{f:04d}.npy") for f in frames])  # [F, V, 3]
Nn = np.stack([np.load(BAKE / f"frames/n{f:04d}.npy") for f in frames])
topo = json.loads((BAKE / "topology.json").read_text())

# --- choose the window
cands = [t for t in range(FADE + 60, last - PERIOD + 1) if t % CRANK == 0]
assert cands, f"sim too short: {last} frames"
def seam(t0):  # mismatch around the seam: end of window vs the frames before its start
    a, b = P[t0 + PERIOD - FADE : t0 + PERIOD], P[t0 - FADE : t0]
    return float(np.sqrt(((a - b) ** 2).sum(-1).mean()))
errs = {t: seam(t) for t in cands}
T0 = min(errs, key=errs.get)
print("window start candidates (rms m):", {k: round(v, 4) for k, v in errs.items()}, "→ T0 =", T0)

# --- cut + cross-fade
t = np.arange(PERIOD)
w = np.clip((t - (PERIOD - FADE)) / FADE, 0, 1)
w = w * w * (3 - 2 * w)
cur, pre = P[T0 + t], P[T0 + t - PERIOD]
pos = cur * (1 - w)[:, None, None] + pre * w[:, None, None]
nc, npre = Nn[T0 + t], Nn[T0 + t - PERIOD]
nrm = nc * (1 - w)[:, None, None] + npre * w[:, None, None]
nrm /= np.linalg.norm(nrm, axis=-1, keepdims=True) + 1e-9
jump = float(np.sqrt(((pos[0] - pos[-1]) ** 2).sum(-1)).max())
step = float(np.sqrt(((pos[1:] - pos[:-1]) ** 2).sum(-1)).max(1).mean())
print(f"seam: max vertex jump last→first {jump*100:.2f} cm (mean max per-frame motion {step*100:.2f} cm)")
_nc = topo["objects"][0]["vCount"]
_sd = lambda a: float(np.linalg.norm(a.std(0), axis=-1).mean()) * 100
print(f"motion (mean per-vertex std): cloak {_sd(pos[:, :_nc]):.1f} cm, scarf {_sd(pos[:, _nc:]):.1f} cm")

# --- fold term per vertex per frame, at the scale of real folds (~10–20 cm, not 2 cm wrinkles):
# how far a vertex sits from a heavily smoothed copy of the surface, along its normal
# (> 0: valley seen from the normal's side), smoothed again, normalised to a robust range.
# Stored in the normal texture's alpha for painted fold shading.
edges = set()
for o in topo["objects"]:
    for f in o["faces"]:
        f = [v + o["vStart"] for v in f]
        for a, b in zip(f, f[1:] + f[:1]):
            edges.add((min(a, b), max(a, b)))
E = np.array(sorted(edges)); ei = np.concatenate([E[:, 0], E[:, 1]]); ej = np.concatenate([E[:, 1], E[:, 0]])
nV0 = pos.shape[1]
deg = np.bincount(ei, minlength=nV0).astype(np.float32)[None, :, None]
def nbr_mean(a):  # a: [F, V, C]
    s = np.zeros_like(a); np.add.at(s, (slice(None), ei), a[:, ej]); return s / np.maximum(deg, 1)
SMOOTH = 8
sm = pos.astype(np.float32)
for _ in range(SMOOTH):
    sm = 0.5 * sm + 0.5 * nbr_mean(sm)
k = ((sm - pos) * nrm).sum(-1)[..., None]
for _ in range(2):
    k = nbr_mean(k)
k = k[..., 0]
fold = np.clip(k / (np.percentile(np.abs(k), 95) + 1e-9) * 0.6, -1, 1)
print(f"fold term: p5 {np.percentile(fold, 5):.2f}  p95 {np.percentile(fold, 95):.2f}")

# --- Blender (x, y, z) → three body space (x, z, −y)
def to3(a):
    return np.stack([a[..., 0], a[..., 2], -a[..., 1]], -1)
pos, nrm = to3(pos).astype(np.float32), to3(nrm)

nF, nV = pos.shape[:2]
idx, groups = [], []
for o in topo["objects"]:
    start = len(idx)
    for f in o["faces"]:
        f = [v + o["vStart"] for v in f]
        for k in range(1, len(f) - 1):
            idx += [f[0], f[k], f[k + 1]]
    groups.append({"name": o["name"], "iStart": start, "iCount": len(idx) - start, "vStart": o["vStart"], "vCount": o["vCount"]})
idx = np.array(idx, np.uint16)
uv = np.array(topo["uv"], np.float32).reshape(-1, 2)
assert len(uv) == nV and idx.max() < nV

NSTEP = max(2, POS_STEP)  # normals/fold every NSTEP-th sim frame (never finer than positions)
nrm, fold = nrm[::NSTEP], fold[::NSTEP]
pos = pos[::POS_STEP]
nF = len(pos)
nrm4 = np.zeros((len(nrm), nV, 4), np.uint8); nrm4[..., :3] = np.round((nrm * 0.5 + 0.5) * 255); nrm4[..., 3] = np.round((fold * 0.5 + 0.5) * 255)
lo, hi = pos.min((0, 1)).astype(np.float64), pos.max((0, 1)).astype(np.float64)
q = np.round((pos - lo) / (hi - lo) * 65535).astype(np.int32)
dq = np.diff(q, axis=0, prepend=np.zeros_like(q[:1])).astype(np.int16)  # wraps mod 2^16
planes = dq.view(np.uint8).reshape(-1, 2)
dn = np.diff(nrm4.astype(np.int16), axis=0, prepend=np.zeros_like(nrm4[:1], dtype=np.int16)).astype(np.int8)

parts, offsets, o = [], {}, 0
def add(name, b):
    global o
    pad = (-o) % 4
    if pad: parts.append(b"\0" * pad); o += pad
    offsets[name] = o; parts.append(b); o += len(b)
add("index", idx.tobytes()); add("uv", uv.tobytes())
add("pos", planes[:, 0].tobytes() + planes[:, 1].tobytes()); add("nrm", dn.tobytes())
raw = b"".join(parts)
gz = zlib.compressobj(9, zlib.DEFLATED, 31)  # wbits 31 → gzip container
out = ROOT / "public/castle"
packed = gz.compress(raw) + gz.flush()
(out / f"{OUT_NAME}.bin").write_bytes(packed)
meta = {"encoding": "delta-gzip-v2", "nVerts": nV, "nFrames": nF, "nNormalFrames": int(len(nrm4)), "fps": FPS / POS_STEP, "period": PERIOD / FPS,
        "nIndices": int(len(idx)), "rawBytes": o, "offsets": offsets, "posMin": lo.tolist(), "posMax": hi.tolist(),
        "objects": groups, "simStart": T0, "crankFrames": CRANK}
(out / f"{OUT_NAME}.json").write_text(json.dumps(meta, indent=1))
o = len(packed)
print(f"wrote {OUT_NAME}.bin {o/1e6:.2f} MB (raw {len(raw)/1e6:.1f} MB): {nV} verts × {nF} frames ({len(nrm4)} normal frames), {len(idx)//3} tris")
