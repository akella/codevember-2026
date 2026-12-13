import sys; sys.path.insert(0, __import__('os').path.dirname(__import__('os').path.abspath(__file__)))
from load import load; from seg import segment, weld
import numpy as np
g,P,N,F,J,W,names,IBM = load(__import__('os').environ.get('HOOD', 'work') + '/hoodie_rigged.glb')
S = segment(P,N,F,J,W,names)
first, inv = weld(P)
G = inv[F[S['keepF']]]
used = np.unique(G); remap = -np.ones(inv.max()+1, int); remap[used] = np.arange(len(used))
V = P[first][used]; T = remap[G]
np.savez(__import__('os').environ.get('HOOD', 'work') + '/garment_raw.npz', V=V, T=T)
with open(__import__('os').environ.get('HOOD', 'work') + '/garment_raw.ply','w') as f:
    f.write(f"ply\nformat ascii 1.0\nelement vertex {len(V)}\nproperty float x\nproperty float y\nproperty float z\nelement face {len(T)}\nproperty list uchar int vertex_indices\nend_header\n")
    for p in V: f.write(f"{p[0]} {-p[2]} {p[1]}\n")
    for t in T: f.write(f"3 {t[0]} {t[1]} {t[2]}\n")
print(len(V), len(T))
