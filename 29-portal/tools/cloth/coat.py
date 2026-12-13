# coat.py: the hooded raincoat, grown from the hoodie (garment.npz, which fits him): the hem carried down to mid-calf
# with a little flare, the sleeves on past the wrist, remeshed, then a split up the front and a vent up the back.
import os, sys, numpy as np, pymeshlab
H = os.environ.get('HOOD', 'work') + '/'
HEM = float(os.environ.get('HEM', 0.36)); FLARE = float(os.environ.get('FLARE', 0.55)); SLEEVE = float(os.environ.get('SLEEVE', 0.07))
SPLIT = float(os.environ.get('SPLIT', 0.74)); VENT = float(os.environ.get('VENT', 0.62)); GAP = 0.003
g = np.load(H + 'garment.npz'); V = g['V'].astype(np.float64); T = g['T'].astype(np.int64)
# the hoodie's ribbed hem pulls in at the waist: below the chest, no point closer to the middle than the chest is
# (by angle round him), so the coat falls straight and then flares
cB = V[(V[:, 1] > 0.80) & (V[:, 1] < 0.86) & (np.abs(V[:, 0]) < 0.3)]; cc0 = cB.mean(0)
ang = lambda P: np.arctan2(P[:, 2] - cc0[2], P[:, 0] - cc0[0])
rad = lambda P: np.hypot(P[:, 0] - cc0[0], P[:, 2] - cc0[2])
bins = np.linspace(-np.pi, np.pi, 37); ref = np.zeros(36)
for i in range(36):
    s = (ang(cB) >= bins[i]) & (ang(cB) < bins[i + 1]); ref[i] = rad(cB[s]).max() if s.any() else np.nan
ref = np.interp(np.arange(36), np.flatnonzero(~np.isnan(ref)), ref[~np.isnan(ref)], period=36)
low = (V[:, 1] < 0.80) & (np.abs(V[:, 0]) < 0.32)
a = ang(V[low]); r = rad(V[low])
want = np.interp((a + np.pi) / (2 * np.pi) * 36 - 0.5, np.arange(36), ref, period=36)
k = np.maximum(want / np.maximum(r, 1e-6), 1)
V[low, 0] = cc0[0] + (V[low, 0] - cc0[0]) * k; V[low, 2] = cc0[2] + (V[low, 2] - cc0[2]) * k
print('eased the waist out by up to %.1f cm' % ((k - 1) * r).max() * 100 if False else 'eased out up to %.1f cm' % (((k - 1) * r).max() * 100))
# boundary loops, oriented as the triangles go
from collections import defaultdict
cnt = defaultdict(int)
for t in T:
    for a, b in ((t[0], t[1]), (t[1], t[2]), (t[2], t[0])): cnt[(a, b)] += 1
nxt = {a: b for (a, b) in cnt if (b, a) not in cnt}
loops, seen = [], set()
for s in nxt:
    if s in seen: continue
    L = [s]; seen.add(s); c = nxt[s]
    while c != s: L.append(c); seen.add(c); c = nxt[c]
    loops.append(np.array(L))
loops.sort(key=len, reverse=True)
for L in loops: print('loop', len(L), 'centre', V[L].mean(0).round(3))
hem = min(loops, key=lambda L: V[L, 1].mean())
cuffs = sorted(loops, key=lambda L: -np.abs(V[L, 0]).mean())[:2]
newV, newT = [V], [T]; nv = len(V)
def grow(L, step):  # rings: step(k, p) gives ring k's points from the loop's; quads in the loop's own turn
    global nv
    prev = L; k = 1
    while True:
        P = step(k, V[L])
        if P is None: break
        idx = np.arange(nv, nv + len(L)); nv += len(L); newV.append(P)
        # boundary edge a->b belongs to a triangle; the new quad runs b->a on its side
        a, b = prev, np.roll(prev, -1); a2, b2 = idx, np.roll(idx, -1)
        newT.append(np.stack([b, a, a2], 1)); newT.append(np.stack([b, a2, b2], 1))
        prev = idx; k += 1
y0 = V[hem, 1].mean(); c0 = V[hem].mean(0); dy = 0.022; n = int(np.ceil((y0 - HEM) / dy))
def hemstep(k, P):
    if k > n: return None
    d = (y0 - HEM) * k / n
    Q = P.copy(); Q[:, 1] = y0 - d
    r = Q[:, [0, 2]] - c0[[0, 2]]; Q[:, [0, 2]] = c0[[0, 2]] + r * (1 + FLARE * d)
    return Q
grow(hem, hemstep)
for L in cuffs:
    sx = np.sign(V[L, 0].mean()); m = int(np.ceil(SLEEVE / 0.02))
    cc = V[L].mean(0)
    def cuffstep(k, P, sx=sx, m=m, cc=cc):
        if k > m: return None
        Q = P.copy(); Q[:, 0] = P[:, 0] + sx * SLEEVE * k / m
        Q[:, 1:] = cc[1:] + (P[:, 1:] - cc[1:]) * (1 - 0.06 * k / m)
        return Q
    grow(L, cuffstep)
V = np.concatenate(newV); T = np.concatenate(newT)
ms = pymeshlab.MeshSet(); ms.add_mesh(pymeshlab.Mesh(V, T))
ms.meshing_merge_close_vertices(threshold=pymeshlab.PureValue(1e-5))
ms.meshing_re_orient_faces_coherently()
ms.meshing_isotropic_explicit_remeshing(targetlen=pymeshlab.PureValue(0.022), iterations=8, featuredeg=60)
m = ms.current_mesh(); V = m.vertex_matrix().copy(); T = m.face_matrix().copy()
# the split and the vent: triangles in the strip are told left from right by their middle; a point on the line whose
# triangles are all in the strip is doubled for the right-hand ones, and the two halves eased apart
def cut(inside):
    global V, T
    C = V[T].mean(1); reg = inside(C); right = C[:, 0] >= 0
    inc = defaultdict(list)
    for i, t in enumerate(T):
        for v in t: inc[v].append(i)
    dup = {}
    for v, ts in inc.items():
        ts = np.array(ts)
        if reg[ts].all() and right[ts].any() and (~right[ts]).any(): dup[v] = len(V) + len(dup)
    add = np.array([V[v] for v in dup]); add[:, 0] += GAP
    for v in dup: V[v, 0] -= GAP
    V = np.concatenate([V, add])
    for i, t in enumerate(T):
        if reg[i] and right[i]: T[i] = [dup.get(v, v) for v in t]
    return len(dup)
print('split points', cut(lambda C: (C[:, 1] < SPLIT) & (C[:, 2] > 0.0) & (np.abs(C[:, 0]) < 0.12)))
print('vent points', cut(lambda C: (C[:, 1] < VENT) & (C[:, 2] < 0.0) & (np.abs(C[:, 0]) < 0.12)))
e = np.sort(np.concatenate([T[:, [0, 1]], T[:, [1, 2]], T[:, [2, 0]]]), 1)
_, c = np.unique(e, axis=0, return_counts=True)
el = np.linalg.norm(V[e[:, 0]] - V[e[:, 1]], axis=1)
print('coat verts', len(V), 'tris', len(T), 'boundary edges', (c == 1).sum(), 'nonmanifold', (c > 2).sum(), 'edge mean %.4f min %.4f max %.4f' % (el.mean(), el.min(), el.max()))
np.savez(H + 'coat.npz', V=V.astype(np.float32), T=T.astype(np.int32))
with open(H + 'coat.ply', 'w') as f:
    f.write(f"ply\nformat ascii 1.0\nelement vertex {len(V)}\nproperty float x\nproperty float y\nproperty float z\nelement face {len(T)}\nproperty list uchar int vertex_indices\nend_header\n")
    for p in V: f.write(f"{p[0]} {-p[2]} {p[1]}\n")
    for t in T: f.write(f"3 {t[0]} {t[1]} {t[2]}\n")
