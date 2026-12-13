"""Cut one straight, closed walk cycle out of a long 100STYLE take (BVH, 60 fps) and write it as a short BVH whose
joints carry Mixamo's names, for the walker (src/walker.ts) to load in place of an FBX clip.

  python tools/cycle.py in.bvh out.bvh [cycles=1]

A cycle runs from one left touchdown to the next. Of every such pair the one picked walks straightest, at the take's
usual pace, and ends in the pose it started in. Its heading is turned to +z, the turn it still makes over the cycle
is taken out gradually, and what little each joint's turn and the hips' height and sideways place differ between the
two ends is spread over the cycle, so it repeats without a jump.
"""
import sys
import numpy as np
from scipy.spatial.transform import Rotation as R, Slerp

sys.path.insert(0, __file__.rsplit("/", 1)[0])
import bvhio

src, dst = sys.argv[1], sys.argv[2]
k = int(sys.argv[3]) if len(sys.argv) > 3 else 1

NAMES = {"Hips": "Hips", "Chest": "Spine", "Chest2": "Spine1", "Chest4": "Spine2", "Neck": "Neck", "Head": "Head"}
for s in ("Left", "Right"):
    NAMES.update({f"{s}Collar": f"{s}Shoulder", f"{s}Shoulder": f"{s}Arm", f"{s}Elbow": f"{s}ForeArm", f"{s}Wrist": f"{s}Hand", f"{s}Hip": f"{s}UpLeg", f"{s}Knee": f"{s}Leg", f"{s}Ankle": f"{s}Foot", f"{s}Toe": f"{s}ToeBase"})

# (a cycle's length in frames at 60/s, and how still a foot must be to be down: 100STYLE's walks and runs by
# default; a child's run is quicker, and a fit from video shakes more: CYCLE=30,80 STILL=120)
import os
CMIN, CMAX = (int(x) for x in os.environ.get("CYCLE", "50,110").split(","))
STILL = float(os.environ.get("STILL", "60"))
b = bvhio.load(src)
pos, _ = bvhio.fk(b)
N, dt = b["names"], b["dt"]
F = len(pos)
H = pos[:, N.index("Hips")]
la = pos[:, N.index("LeftAnkle")]
v = np.linalg.norm(np.gradient(H[:, [0, 2]], axis=0), axis=1) / dt
vs = np.convolve(v, np.ones(30) / 30, "same")
vmed = np.median(vs[vs > 40])

# left touchdowns: the ankle at a low point of its height while it is nearly still
h = la[:, 1]
sp = np.linalg.norm(np.gradient(la, axis=0), axis=1) / dt
down = [i for i in range(2, F - 2) if h[i] <= h[i - 2 : i + 3].min() and h[i] < h.min() + 4 and sp[i] < STILL]
down = [d for j, d in enumerate(down) if j == 0 or d - down[j - 1] > 20]

# local joint turns: the channel data per joint, as rotations
rots, c = {}, 0
for j, ch in b["chan"]:
    names = [n for n in ch if n.endswith("rotation")]
    idx = [c + i for i, n in enumerate(ch) if n.endswith("rotation")]
    rots[j] = R.from_euler("".join(n[0] for n in names), b["data"][:, idx], degrees=True)
    c += len(ch)
hipsJ = N.index("Hips")


def heading(i):
    f = rots[hipsJ][i].apply([0, 0, 1])
    return np.arctan2(f[0], f[2])


best = None
for a in range(len(down) - k):
    i0, i1 = down[a], down[a + k]
    if not CMIN * k < i1 - i0 < CMAX * k:
        continue
    seg = H[i0 : i1 + 1][:, [0, 2]]
    d = seg[-1] - seg[0]
    L = np.linalg.norm(d)
    # straightness: how far the hips stray from the chord, and how much the heading turns
    u = d / L
    off = np.abs((seg - seg[0]) @ np.array([-u[1], u[0]])).max()
    turn = abs((heading(i1) - heading(i0) + np.pi) % (2 * np.pi) - np.pi)
    pose = sum(np.linalg.norm((rots[j][i1] * rots[j][i0].inv()).as_rotvec()) for j in rots if j != hipsJ)
    pace = abs(np.mean(vs[i0:i1]) / vmed - 1)
    score = off / 3 + np.degrees(turn) / 4 + np.degrees(pose) / 40 + pace * 10
    if best is None or score < best[0]:
        best = (score, i0, i1, off, np.degrees(turn), np.degrees(pose), np.mean(vs[i0:i1]) / 100)
score, i0, i1, off, turn, pose, speed = best
print(f"cycle {i0}..{i1} ({(i1 - i0) * dt:.2f} s), stray {off:.1f} cm, turn {turn:.1f} deg, pose gap {pose:.1f} deg summed, {speed:.2f} m/s (take's median {vmed / 100:.2f})")

n = i1 - i0 + 1
s = np.linspace(0, 1, n)
seg = H[i0 : i1 + 1].copy()
d = seg[-1] - seg[0]
yaw0 = np.arctan2(d[0], d[2])  # face the chord along +z
# the heading's leftover turn over the cycle, taken out gradually
dy = (heading(i1) - heading(i0) + np.pi) % (2 * np.pi) - np.pi
yaw = -yaw0 - dy * s
Ry = R.from_euler("y", yaw[:, None])
p = seg - seg[0]
p = Ry.apply(p)
# root path: forward stays as it is; sideways and up drift closed linearly
p[:, 0] -= p[-1, 0] * s
p[:, 1] -= p[-1, 1] * s
p[:, 1] += seg[0, 1]
out = {}
for j in rots:
    r = rots[j][i0 : i1 + 1]
    if j == hipsJ:
        r = Ry * r
    # spread the turn left between the two ends over the cycle so the last pose is the first
    gap = r[0] * r[-1].inv()
    corr = Slerp([0, 1], R.concatenate([R.identity(), gap]))(s)
    out[j] = corr * r

# write: same hierarchy, Mixamo names, ZXY channels; the last frame is the first again a cycle on, so the clip's
# length is the whole cycle
lines, order = ["HIERARCHY"], []


def joint(j, depth):
    ind = " " * depth
    kids = [c for c in range(len(N)) if b["par"][c] == j]
    if N[j] is None:
        lines.extend([f"{ind}End Site", f"{ind}{{", f"{ind} OFFSET {' '.join(f'{x:.6f}' for x in b['off'][j])}", f"{ind}}}"])
        return
    name = "mixamorig" + NAMES.get(N[j], N[j])
    lines.extend([f"{ind}{'ROOT' if j == hipsJ else 'JOINT'} {name}", f"{ind}{{", f"{ind} OFFSET {' '.join(f'{x:.6f}' for x in b['off'][j])}"])
    lines.append(f"{ind} CHANNELS 6 Xposition Yposition Zposition Zrotation Xrotation Yrotation" if j == hipsJ else f"{ind} CHANNELS 3 Zrotation Xrotation Yrotation")
    order.append(j)
    for c in kids:
        joint(c, depth + 1)
    lines.append(f"{ind}}}")


joint(hipsJ, 0)
m = n
lines += ["MOTION", f"Frames: {m}", f"Frame Time: {dt:.6f}"]
eul = {j: out[j].as_euler("ZXY", degrees=True) for j in order}
for f in range(m):
    row = []
    for j in order:
        if j == hipsJ:
            row += list(p[f])
        row += list(eul[j][f])
    lines.append(" ".join(f"{x:.4f}" for x in row))
open(dst, "w").write("\n".join(lines) + "\n")
print(f"wrote {dst}: {m} frames, {p[-1, 2] / 100:.3f} m forward a cycle")
