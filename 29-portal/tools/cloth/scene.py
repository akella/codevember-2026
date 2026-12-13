import json, numpy as np
from safetensors.numpy import save_file
H = __import__('os').environ.get('HOOD', 'work') + '/'
hd = json.load(open(H + 'body.json')); nb = len(hd['bones']); n = hd['frames']
M = np.fromfile(H + 'body.bin', dtype=np.float32).reshape(n, nb + 2, 4, 4).transpose(0, 1, 3, 2).astype(np.float64)  # column-major -> row
bones, mesh, root = M[:, :nb], M[:, nb], M[:, nb + 1]
binv = np.array(hd['boneInverses'], np.float64).reshape(nb, 4, 4).transpose(0, 2, 1)
bindM = np.array(hd['bind'], np.float64).reshape(4, 4).T
c = np.load(H + 'collider.npz'); CV, CT, CB = c['V'], c['T'], c['B']
gm = np.load(H + __import__('os').environ.get('GARMENT', 'garment') + '.npz'); GV, GT = gm['V'], gm['T']
h4 = lambda v: np.concatenate([v, np.ones((len(v), 1))], 1)
# the page's bone order is the glTF skin's: check by name
from pygltflib import GLTF2
g = GLTF2().load(H + 'hoodie_rigged.glb'); gl_names = [g.nodes[j].name for j in g.skins[0].joints]
assert [b.replace(':', '') for b in gl_names] == [b.replace(':', '') for b in hd['bones']], (gl_names[:4], hd['bones'][:4])
# the body: each part rigid on its bone; the first 0.3 s held in the T, then into the walk by 1.5 s
s = hd['from'] + np.arange(n) / hd['hz']
k = np.clip((s - (hd['from'] + 0.3)) / 1.2, 0, 1); k = k * k * (3 - 2 * k)
BV = np.empty((n, len(CV), 3), np.float32)
local = (bindM @ h4(CV).T).T  # bind space
for f in range(n):
    skin = bones[f] @ binv  # per bone
    posed = np.einsum('vij,vj->vi', skin[CB], local)[:, :3]
    tpose = (mesh[f] @ h4(CV).T).T[:, :3]
    BV[f] = tpose + (posed - tpose) * k[f]
rest = (mesh[0] @ h4(GV).T).T[:, :3]
print('frames', n, 'body verts', len(CV), 'cloth verts', len(GV), 'tris', len(GT))
print('body span', BV.reshape(-1, 3).min(0).round(2), BV.reshape(-1, 3).max(0).round(2))
out = {
    'garment.rest': rest.astype(np.float32), 'garment.cloth_positions': rest.astype(np.float32),
    'garment.cloth_velocities': np.zeros_like(rest, np.float32), 'garment.triangles': GT.astype(np.int32),
    'garment.component_id': np.zeros(len(GV), np.int32),
    'body.vertices': BV, 'body.timestamps': (s - s[0]).astype(np.float64), 'body.body_triangles': CT.astype(np.int32),
}
save_file({k_: np.ascontiguousarray(v) for k_, v in out.items()}, H + __import__('os').environ.get('SCENE', 'hoodie_scene') + '.safetensors')
np.save(H + 'root.npy', root.astype(np.float32))
print('wrote scene')
