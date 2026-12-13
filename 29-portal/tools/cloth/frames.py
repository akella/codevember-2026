# frames.py rollout.safetensors scene.safetensors outprefix f1,f2,...: cloth + body at saved frames as PLY (y-up -> z-up)
import sys, numpy as np
from safetensors.numpy import load_file
r = load_file(sys.argv[1]); sc = load_file(sys.argv[2]); pre = sys.argv[3]; fr = [int(x) for x in sys.argv[4].split(',')]
P = r['positions']; F = r['faces']; steps = r['steps']
BV = sc['body.vertices']; BT = sc['body.body_triangles']; bt = sc['body.timestamps']
for f in fr:
    t = steps[f] / 300.0
    i = min(np.searchsorted(bt, t), len(bt)-1)
    body = BV[i]
    c = P[f].mean(0)
    for name, V, T in [('cloth', P[f], F), ('body', body, BT)]:
        V = V - np.array([c[0], 0, c[2]])
        with open(f"{pre}_{f}_{name}.ply", 'w') as fh:
            fh.write(f"ply\nformat ascii 1.0\nelement vertex {len(V)}\nproperty float x\nproperty float y\nproperty float z\nelement face {len(T)}\nproperty list uchar int vertex_indices\nend_header\n")
            for p in V: fh.write(f"{p[0]} {-p[2]} {p[1]}\n")
            for t3 in T: fh.write(f"3 {t3[0]} {t3[1]} {t3[2]}\n")
