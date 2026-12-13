# posed.py s1,s2,... outprefix: his kept mesh skinned by the page's bones + the baked cloth, at body seconds s
import sys, json, numpy as np
sys.path.insert(0, __import__('os').path.dirname(__import__('os').path.abspath(__file__)))
import os; os.environ.setdefault('HOOD', 'work')
from safetensors.numpy import load_file
from load import load; from seg import segment
H = os.environ['HOOD'] + '/'
CLOTH = os.environ.get('CLOTH', '1') == '1'
hd = json.load(open(H + 'body.json')); nb = len(hd['bones']); n = hd['frames']
M = np.fromfile(H + 'body.bin', dtype=np.float32).reshape(n, nb + 2, 4, 4).transpose(0, 1, 3, 2).astype(np.float64)
binv = np.array(hd['boneInverses']).reshape(nb, 4, 4).transpose(0, 2, 1); bindM = np.array(hd['bind']).reshape(4, 4).T
g, P, Nn, F, J, W, names, IBM = load(H + 'hoodie_rigged.glb')
S = segment(P, Nn, F, J, W, names); keepF = F[(S['legs'] | S['hand'])[F].all(1)]
r = load_file(H + 'bake.safetensors'); CP = r['positions']; steps = r['steps']; CF = r['faces']
byj = {int(s) // 10: i for i, s in enumerate(steps)}
h4 = lambda v: np.concatenate([v, np.ones((len(v), 1))], 1)
def ply(fn, V, T):
    with open(fn, 'w') as fh:
        fh.write(f"ply\nformat ascii 1.0\nelement vertex {len(V)}\nproperty float x\nproperty float y\nproperty float z\nelement face {len(T)}\nproperty list uchar int vertex_indices\nend_header\n")
        for p in V: fh.write(f"{p[0]} {-p[2]} {p[1]}\n")
        for t in T: fh.write(f"3 {t[0]} {t[1]} {t[2]}\n")
for k, s in enumerate(float(x) for x in sys.argv[1].split(',')):
    f = int(round(s * 60)); j = int(round(s * 30))
    skin = M[f, :nb] @ binv
    A = np.einsum('vk,vkij->vij', W, skin[J])
    V = np.einsum('vjk,vk->vj', A, (bindM @ h4(P).T).T)[:, :3]
    C = CP[byj[min(j, max(byj))]] if CLOTH else np.zeros((3,3)); c = V.mean(0) * [1, 0, 1]
    ply(f"{sys.argv[2]}_{k}_body.ply", V - c, keepF); ply(f"{sys.argv[2]}_{k}_cloth.ply", C - c, CF if CLOTH else np.zeros((0,3),int))
print('ok')
