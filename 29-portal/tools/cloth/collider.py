import sys; sys.path.insert(0, __import__('os').path.dirname(__import__('os').path.abspath(__file__)))
import numpy as np, trimesh
from load import load
g,P,N,F,J,W,names,IBM = load(__import__('os').environ.get('HOOD', 'work') + '/hoodie_rigged.glb')
bind = np.linalg.inv(IBM); jp = {n: bind[i][:3,3] for i,n in enumerate(names)}
parts = []  # (vertices in bind space, faces, bone name)
def ell(bone, c, r, sub=2):
    m = trimesh.creation.icosphere(subdivisions=sub); v = m.vertices * np.array(r) + np.array(c); parts.append((v, m.faces, bone))
def cap(bone, a, b, r, flat=1.0):
    a, b = np.array(a, float), np.array(b, float); d = b - a; L = np.linalg.norm(d)
    m = trimesh.creation.capsule(height=L, radius=r, count=[12, 8])
    v = m.vertices.copy(); v[:,2] += L/2  # along +z from 0 to L
    v[:,1] *= flat
    z = d / L; x = np.cross(z, [0,1,0]); x = x/np.linalg.norm(x) if np.linalg.norm(x) > 1e-6 else np.array([1,0,0]); y = np.cross(z, x)
    v = v @ np.stack([x, y, z]) + a
    parts.append((v, m.faces, bone))
cx, cz = 0.0, -0.028
ell('Hips',   (cx, 0.90, cz), (0.165, 0.13, 0.115))
ell('Spine',  (cx, 1.05, cz), (0.150, 0.11, 0.105))
ell('Spine1', (cx, 1.19, cz), (0.160, 0.12, 0.115))
ell('Spine2', (cx, 1.31, cz), (0.170, 0.11, 0.115))
ell('Spine2', (cx, 1.39, cz - 0.01), (0.175, 0.055, 0.085))
cap('Neck', jp['Neck'] + [0,-0.03,0], jp['Head'] + [0,0.02,0], 0.055)
ell('Head', (0.004, 1.59, -0.005), (0.075, 0.11, 0.095))
for s in ('Left', 'Right'):
    cap(f'{s}Shoulder', jp[f'{s}Shoulder'], jp[f'{s}Arm'], 0.05)
    cap(f'{s}Arm', jp[f'{s}Arm'], jp[f'{s}ForeArm'], 0.043)
    cap(f'{s}ForeArm', jp[f'{s}ForeArm'], jp[f'{s}Hand'], 0.034)
    if __import__('os').environ.get('HANDS', '1') == '1': cap(f'{s}Hand', jp[f'{s}Hand'], jp[f'{s}HandMiddle4'], 0.03, flat=0.55)
    cap(f'{s}UpLeg', jp[f'{s}UpLeg'], jp[f'{s}Leg'], 0.075)
    cap(f'{s}Leg', jp[f'{s}Leg'], jp[f'{s}Foot'], 0.05)
    cap(f'{s}Foot', jp[f'{s}Foot'], jp[f'{s}ToeBase'] + [0,0,0.04], 0.04)
V = np.concatenate([p[0] for p in parts]); off = np.cumsum([0] + [len(p[0]) for p in parts])
T = np.concatenate([p[1] + off[i] for i, p in enumerate(parts)])
B = np.concatenate([np.full(len(p[0]), names.index(p[2])) for p in parts])
np.savez(__import__('os').environ.get('HOOD', 'work') + '/collider.npz', V=V, T=T, B=B)
with open(__import__('os').environ.get('HOOD', 'work') + '/collider.ply','w') as f:
    f.write(f"ply\nformat ascii 1.0\nelement vertex {len(V)}\nproperty float x\nproperty float y\nproperty float z\nelement face {len(T)}\nproperty list uchar int vertex_indices\nend_header\n")
    for p in V: f.write(f"{p[0]} {-p[2]} {p[1]}\n")
    for t in T: f.write(f"3 {t[0]} {t[1]} {t[2]}\n")
G = np.load(__import__('os').environ.get('HOOD', 'work') + '/' + __import__('os').environ.get('GARMENT', 'garment') + '.npz')['V']
ins = np.zeros(len(G), bool); dmin = np.full(len(G), np.inf)
for v, f, b in parts:
    m = trimesh.Trimesh(v, f, process=False)
    ins |= m.contains(G)
    _, d, _ = trimesh.proximity.closest_point(m, G); dmin = np.minimum(dmin, d)
print('collider verts', len(V), 'tris', len(T), 'cloth inside', ins.sum(), 'gap min %.4f p5 %.4f median %.4f' % (dmin[~ins].min(), np.percentile(dmin,5), np.median(dmin)))
bad = ins | (dmin < 0.006)
for p in G[bad][:40].round(3): print(p)
