import numpy as np, trimesh, scipy.sparse as sp
from scipy.sparse.csgraph import connected_components
def thickness(P, N, F):
    m = trimesh.Trimesh(P, F, process=False)
    o = P - N*1e-4
    loc, ri, ti = m.ray.intersects_location(o, -N, multiple_hits=False)
    d = np.full(len(P), np.inf)
    d[ri] = np.linalg.norm(loc - o[ri], axis=1)
    return d
def weld(P, eps=1e-5):
    key = np.round(P / eps).astype(np.int64)
    _, first, inv = np.unique(key, axis=0, return_index=True, return_inverse=True)
    return first, inv.ravel()
def segment(P, N, F, J, W, names):
    bone = np.array(names)[J[np.arange(len(J)), W.argmax(1)]]
    hand = np.isin(bone, ['LeftHand','RightHand','LeftHandMiddle4','RightHandMiddle4']) | (np.abs(P[:,0]) > 0.64)
    cuffcap = (np.abs(P[:,0]) > 0.57) & (np.abs(N[:,0]) > 0.6)
    legs = P[:,1] < 0.675
    under = (P[:,1] < 0.78) & (N[:,1] < -0.45)
    # inside the hood: the surface turns in over the rim; there it faces the head; the face is the bump at the back of it
    c = np.array([0.004, 1.58, -0.03])
    rel = P - c
    relh = rel * np.array([1, 0, 1])
    head = (P[:,1] > 1.47) & (np.linalg.norm(rel, axis=1) < 0.26)
    rimZ = P[head, 2].max()
    # (the walls face the head's axis, the ceiling faces down; the face is the bump behind the opening)
    inner = head & (((N*relh).sum(1) < -0.03) | ((N[:,1] < -0.5) & (P[:,1] > 1.6)))
    face = head & (P[:,2] < rimZ - 0.02) & (N[:,2] > 0.3) & (N[:,1] < 0.35) & (np.abs(P[:,0]) < 0.1) & (P[:,1] < 1.72)
    th = thickness(P, N, F)
    cord = (th < 0.009) & (P[:,1] > 1.0) & (P[:,1] < 1.48) & (np.abs(P[:,0]) < 0.12) & (P[:,2] > 0.05)
    drop = hand | cuffcap | legs | under | inner | face | cord
    keepF = ~drop[F].any(1)
    # the largest piece only
    first, inv = weld(P)
    G = inv[F[keepF]]
    e = np.concatenate([G[:,[0,1]], G[:,[1,2]], G[:,[2,0]]])
    M = inv.max() + 1
    A = sp.coo_matrix((np.ones(len(e)), (e[:,0], e[:,1])), shape=(M, M))
    n, lab = connected_components(A, directed=False)
    big = np.bincount(lab[G[:,0]]).argmax()
    keepF[keepF] = lab[G[:,0]] == big
    return dict(hand=hand|cuffcap, legs=legs, faceonly=face, face=face|inner, under=under, cord=cord, keepF=keepF, th=th)
