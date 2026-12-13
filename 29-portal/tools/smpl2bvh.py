"""Turn GVHMR's SMPL-X fit of a video (the `<name>_smpl.npz` of ~/git/rigging/tools/gvhmr_run_mac.py) into a BVH
with 100STYLE's joint names, so that tools/cycle.py and tools/gait.py can make a run cycle of it.

  SLOW=1.6 python tools/smpl2bvh.py in_smpl.npz out.bvh [from_s to_s]

SLOW: how much slower than life the video plays (stock footage is often slowed); the clip's clock is sped up by it.

SMPL-X's rest is a T with every joint's axes the world's, as 100STYLE's is, so a joint's turn carries over as it is.
The video's camera may follow the runner (GVHMR is told it stands still), so where the body goes is not taken from
the fit: the planted foot does not move on the ground, so how fast it slides back under the hips is the speed. The
heading the fit drifts through (the camera panning) is smoothed and taken out, the hips' height keeps its bob about
a slow mean, and they keep to her line (SIDE= keeps a share of the fitted sideways wander). Written at 60 frames a second, in centimetres, as 100STYLE's takes are.
"""
import sys
import numpy as np
from scipy.spatial.transform import Rotation as R, Slerp

src, dst = sys.argv[1], sys.argv[2]
t0 = float(sys.argv[3]) if len(sys.argv) > 3 else 0.0
t1 = float(sys.argv[4]) if len(sys.argv) > 4 else 1e9

z = np.load(src)
fps = float(z["fps"])
L = len(z["transl"])
a, b = int(round(t0 * fps)), min(L, int(round(t1 * fps)))
go = z["global_orient"][a:b]
bp = z["body_pose"][a:b].reshape(-1, 21, 3)
J = z["joints_global"][a:b]  # (L,22,3) metres, Y up
rest = z["rest_joints"]
par = z["parents"]
n0 = len(go)

# SMPL-X joints -> 100STYLE names (cycle.py maps those on to Mixamo's)
SMPL = ["pelvis", "left_hip", "right_hip", "spine1", "left_knee", "right_knee", "spine2", "left_ankle", "right_ankle", "spine3", "left_foot", "right_foot", "neck", "left_collar", "right_collar", "head", "left_shoulder", "right_shoulder", "left_elbow", "right_elbow", "left_wrist", "right_wrist"]
NAME = {"pelvis": "Hips", "spine1": "Chest", "spine2": "Chest2", "spine3": "Chest4", "neck": "Neck", "head": "Head"}
for s, S in (("left", "Left"), ("right", "Right")):
    NAME.update({f"{s}_hip": f"{S}Hip", f"{s}_knee": f"{S}Knee", f"{s}_ankle": f"{S}Ankle", f"{s}_foot": f"{S}Toe", f"{s}_collar": f"{S}Collar", f"{s}_shoulder": f"{S}Shoulder", f"{s}_elbow": f"{S}Elbow", f"{s}_wrist": f"{S}Wrist"})

# local turns per joint, at the video's rate
loc = [R.from_rotvec(go)] + [R.from_rotvec(bp[:, j - 1]) for j in range(1, 22)]

# to 60 a second
m = int((n0 - 1) * 60 / fps) + 1
ts = np.arange(m) / 60 * fps
loc = [Slerp(np.arange(n0), r)(ts) for r in loc]
Ji = np.stack([np.stack([np.interp(ts, np.arange(n0), J[:, j, c]) for c in range(3)], 1) for j in range(22)], 1)

# heading: the pelvis's forward (+z of its axes) in the plan, smoothed over a second, then taken out
fwd = loc[0].apply([0, 0, 1])
yaw = np.unwrap(np.arctan2(fwd[:, 0], fwd[:, 2]))
k = 61
pad = np.pad(yaw, k // 2, mode="edge")
yaw_s = np.convolve(pad, np.ones(k) / k, "valid")
Ry = R.from_euler("y", -yaw_s)
loc[0] = Ry * loc[0]

# in the runner's own frame (heading taken out, hips at the origin in plan): where the ankles are
hip = Ji[:, 0]
rel = np.stack([Ry.apply(Ji[:, j] - hip * np.array([1, 0, 1])) for j in range(22)], 1)
la, ra = rel[:, 7], rel[:, 8]
dt = 1 / 60
# a foot is planted while it is the lower and near its lowest; its slide back under the hips is the speed
low = np.minimum(la[:, 1], ra[:, 1])
floor = np.percentile(low, 5)
speeds = []
for foot, other in ((la, ra), (ra, la)):
    planted = (foot[:, 1] < floor + 0.04) & (foot[:, 1] <= other[:, 1])
    v = -np.gradient(foot[:, 2], dt)
    speeds += list(v[planted])
speed = float(np.median(speeds)) if speeds else 2.5
print(f"{n0} frames at {fps:.0f}/s -> {m} at 60/s; heading drifts {np.degrees(yaw_s[-1] - yaw_s[0]):.0f} deg (taken out); speed from the planted feet {speed:.2f} m/s; {len(speeds)} planted samples")

# the hips: forward at that speed, sideways as fitted about a slow mean, height's bob about a slow mean
side = Ry.apply(hip)[:, 0]
side_s = np.convolve(np.pad(side, k // 2, mode="edge"), np.ones(k) / k, "valid")
y = hip[:, 1] - floor
y_s = np.convolve(np.pad(y, k // 2, mode="edge"), np.ones(k) / k, "valid")
height = float(np.median(y))
# (sideways is mostly the following camera's drift in the fit, not the runner: a runner's hips hardly leave her
# line, so only SIDE of it is kept; 0 by default)
SIDE = float(__import__("os").environ.get("SIDE", "0"))
P = np.stack([(side - side_s) * SIDE, height + (y - y_s), speed * np.arange(m) * dt], 1)

# write: SMPL-X's tree with 100STYLE's names, offsets from the rest joints (cm), ZXY channels
lines, order = ["HIERARCHY"], []
kids = {j: [c for c in range(22) if par[c] == j] for j in range(22)}
ENDS = {"head": [0, 10, 0], "left_wrist": [8, 0, 0], "right_wrist": [-8, 0, 0], "left_foot": [0, 0, 5], "right_foot": [0, 0, 5]}


def joint(j, depth):
    ind = " " * depth
    off = (rest[j] - rest[par[j]]) * 100 if par[j] >= 0 else np.zeros(3)
    lines.extend([f"{ind}{'ROOT' if par[j] < 0 else 'JOINT'} {NAME[SMPL[j]]}", f"{ind}{{", f"{ind} OFFSET {off[0]:.6f} {off[1]:.6f} {off[2]:.6f}"])
    lines.append(f"{ind} CHANNELS 6 Xposition Yposition Zposition Zrotation Xrotation Yrotation" if par[j] < 0 else f"{ind} CHANNELS 3 Zrotation Xrotation Yrotation")
    order.append(j)
    for c in kids[j]:
        joint(c, depth + 1)
    if SMPL[j] in ENDS:
        e = ENDS[SMPL[j]]
        lines.extend([f"{ind} End Site", f"{ind} {{", f"{ind}  OFFSET {e[0]} {e[1]} {e[2]}", f"{ind} }}"])
    lines.append(f"{ind}}}")


joint(0, 0)
SLOWED = float(__import__("os").environ.get("SLOW", "1"))
lines += ["MOTION", f"Frames: {m}", f"Frame Time: {dt / SLOWED:.6f}"]
eul = {j: loc[j].as_euler("ZXY", degrees=True) for j in order}
for f in range(m):
    row = []
    for j in order:
        if par[j] < 0:
            row += list(P[f] * 100)
        row += list(eul[j][f])
    lines.append(" ".join(f"{x:.4f}" for x in row))
open(dst, "w").write("\n".join(lines) + "\n")
print(f"wrote {dst}: {speed * SLOWED:.2f} m/s in life, hips {height:.2f} m up, leg {np.linalg.norm(rest[4]-rest[1]) + np.linalg.norm(rest[7]-rest[4]):.2f} m")
