import numpy as np, pymeshlab as ml, sys
d = np.load(__import__('os').environ.get('HOOD', 'work') + '/garment_raw.npz')
ms = ml.MeshSet(); ms.add_mesh(ml.Mesh(d['V'], d['T']))
ms.meshing_remove_duplicate_vertices(); ms.meshing_remove_unreferenced_vertices()
ms.meshing_repair_non_manifold_edges(); ms.meshing_repair_non_manifold_vertices()
ms.meshing_close_holes(maxholesize=40)
L = float(sys.argv[1]) if len(sys.argv) > 1 else 0.022
ms.meshing_isotropic_explicit_remeshing(targetlen=ml.PureValue(L), iterations=12, featuredeg=60, checksurfdist=True, maxsurfdist=ml.PureValue(0.004))
ms.meshing_repair_non_manifold_edges(); ms.meshing_repair_non_manifold_vertices()
m = ms.current_mesh(); V = m.vertex_matrix(); T = m.face_matrix()
# what is left of the face under the chin: anything inside the head or round the neck
hc = np.array([0.004, 1.59, -0.005]); hr = np.array([0.085, 0.12, 0.105])
inhead = (((V - hc) / hr)**2).sum(1) < 1.0
neck = (V[:,1] > 1.40) & (V[:,1] < 1.52) & (np.hypot(V[:,0], V[:,2] + 0.02) < 0.075)
drop = inhead | neck
T = T[~drop[T].any(1)]
import scipy.sparse as sp
from scipy.sparse.csgraph import connected_components
e = np.concatenate([T[:,[0,1]],T[:,[1,2]],T[:,[2,0]]])
n, lab = connected_components(sp.coo_matrix((np.ones(len(e)), (e[:,0], e[:,1])), shape=(len(V),len(V))), directed=False)
big = np.bincount(lab[T[:,0]]).argmax(); T = T[lab[T[:,0]] == big]
used = np.unique(T); remap = -np.ones(len(V), int); remap[used] = np.arange(len(used)); V = V[used]; T = remap[T]
print('dropped', drop.sum(), 'points round the chin')
# boundary loops
e = np.sort(np.concatenate([T[:,[0,1]],T[:,[1,2]],T[:,[2,0]]]),1)
u, c = np.unique(e, axis=0, return_counts=True)
print('verts', len(V), 'tris', len(T), 'boundary edges', (c==1).sum(), 'nonmanifold', (c>2).sum())
el = np.linalg.norm(V[e[:,0]]-V[e[:,1]],axis=1); print('edge len mean %.4f min %.4f max %.4f' % (el.mean(), el.min(), el.max()))
ms.compute_selection_by_condition_per_face  # noqa
np.savez(__import__('os').environ.get('HOOD', 'work') + '/garment.npz', V=V, T=T)
with open(__import__('os').environ.get('HOOD', 'work') + '/garment.ply','w') as f:
    f.write(f"ply\nformat ascii 1.0\nelement vertex {len(V)}\nproperty float x\nproperty float y\nproperty float z\nelement face {len(T)}\nproperty list uchar int vertex_indices\nend_header\n")
    for p in V: f.write(f"{p[0]} {-p[2]} {p[1]}\n")
    for t in T: f.write(f"3 {t[0]} {t[1]} {t[2]}\n")
