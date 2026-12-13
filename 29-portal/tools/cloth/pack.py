import sys, json, numpy as np
sys.path.insert(0, __import__('os').path.dirname(__import__('os').path.abspath(__file__)))
from safetensors.numpy import load_file
from load import load; from seg import segment
H = __import__('os').environ.get('HOOD', 'work') + '/'
K = int(sys.argv[1]) if len(sys.argv) > 1 else 96
out = sys.argv[2] if len(sys.argv) > 2 else H + 'hoodie-cloth.bin'
r = load_file(H + __import__('os').environ.get('BAKE', 'bake') + '.safetensors'); P = r['positions'].astype(np.float64); steps = r['steps']; TRI = r['faces'].astype(np.uint32)
root = np.load(H + 'root.npy').astype(np.float64)  # 60 Hz, row-major, moving frame; body time 0 = loop -2 s
nv = P.shape[1]
assert np.all(steps % 10 == 0)
byj = {int(s) // 10: i for i, s in enumerate(steps)}
def local(j):
    p = P[byj[j]]; tau = j / 30.0; R = np.linalg.inv(root[int(round(tau * 60))])
    return p @ R[:3, :3].T + R[:3, 3]
LOOP = int(__import__('os').environ.get('LOOP', 36))  # the page's loop, seconds (vast: 54)
FR = LOOP * 30; A0 = (LOOP + 2) * 30; B0 = (2 * LOOP + 2) * 30
D = max(k for k in range(FR) if (B0 + k) in byj)
print('saved frames', len(steps), 'fade over', D, 'frames')
X = np.empty((FR, nv * 3))
for k in range(FR):
    a = local(A0 + k)
    if k < D:
        w = k / D; w = w * w * (3 - 2 * w)
        a = local(B0 + k) * (1 - w) + a * w
    X[k] = a.ravel()
# the seam: last frame against the first, and a typical step
step = np.abs(X[1:] - X[:-1]).reshape(FR - 1, nv, 3); seam = np.abs(X[0] - X[-1]).reshape(nv, 3)
print('per-frame move: median %.4f max %.4f; at the seam median %.4f max %.4f' % (np.median(np.linalg.norm(step, axis=2)), np.linalg.norm(step, axis=2).max(), np.median(np.linalg.norm(seam, axis=1)), np.linalg.norm(seam, axis=1).max()))
mean = X.mean(0); U, S, Vt = np.linalg.svd(X - mean, full_matrices=False)
basis = Vt[:K]; coef = U[:, :K] * S[:K]
Y = coef @ basis + mean
err = np.linalg.norm((Y - X).reshape(FR, nv, 3), axis=2)
print('K %d: error median %.2f mm, p99 %.2f mm, max %.2f mm' % (K, np.median(err) * 1e3, np.percentile(err, 99) * 1e3, err.max() * 1e3))
# normals: each point's triangles
inc = [[] for _ in range(nv)]
for t, tri in enumerate(TRI):
    for v in tri: inc[v].append(t)
csrOff = np.zeros(nv + 1, np.uint32); csrOff[1:] = np.cumsum([len(x) for x in inc]); csrTri = np.array([t for x in inc for t in x], np.uint32)
# his own mesh: what stays (trousers, shoes, hands, under the hem)
g, Pg, Ng, Fg, Jg, Wg, names, IBM = load(H + 'hoodie_rigged.glb')
Sg = segment(Pg, Ng, Fg, Jg, Wg, names)
stay = eval(__import__('os').environ.get('KEEP', "Sg['legs'] | Sg['hand'] | Sg['under']"))
bodyKeep = np.flatnonzero(stay[Fg].all(1)).astype(np.uint32)
print('his own triangles kept', len(bodyKeep), 'of', len(Fg))
blocks = {}; parts = []; off = 0
def add(name, arr, typ):
    global off
    b = arr.astype({'u32': np.uint32, 'f32': np.float32, 'f16': np.float16}[typ]).tobytes()
    pad = (-len(b)) % 4
    parts.append(b + b'\0' * pad); blocks[name] = [off, int(arr.size), typ]; off += len(b) + pad
add('tris', TRI.ravel(), 'u32'); add('mean', mean, 'f32'); add('basis', basis.ravel(), 'f16'); add('coef', coef.ravel(), 'f32')
add('csrOff', csrOff, 'u32'); add('csrTri', csrTri, 'u32'); add('bodyKeep', bodyKeep, 'u32')
rel = {k: list(v) for k, v in blocks.items()}
base = 0
for _ in range(5):
    head = dict(nv=nv, nt=len(TRI), K=K, frames=FR, fps=30, seconds=LOOP, blocks={k: [v[0] + base, v[1], v[2]] for k, v in rel.items()})
    hj = json.dumps(head).encode(); hj += b' ' * ((-(8 + len(hj))) % 4)
    if 8 + len(hj) == base: break
    base = 8 + len(hj)
with open(out, 'wb') as f:
    f.write(b'HCL1'); f.write(np.uint32(len(hj)).tobytes()); f.write(hj)
    for p in parts: f.write(p)
import os; print('wrote', out, '%.2f MB' % (os.path.getsize(out) / 1e6))
