"""Turn one closed cycle (a BVH cut by tools/cycle.py: Mixamo's names, heading +z, rest in a T) into what the pond's
runner reads: for N moments of the cycle each joint's turn from its rest in the figure's own axes, where the hips
are, and where the ankles and toes are, all with the cycle's steady progress taken out (metres).

  python tools/gait.py in.bvh out.json [N=48]
"""
import sys, json
import numpy as np
from scipy.spatial.transform import Rotation as R, Slerp

sys.path.insert(0, __file__.rsplit("/", 1)[0])
import bvhio

src, dst = sys.argv[1], sys.argv[2]
n = int(sys.argv[3]) if len(sys.argv) > 3 else 48
b = bvhio.load(src)
pos, rot = bvhio.fk(b)
names = [x.replace("mixamorig", "") if x else None for x in b["names"]]
F = len(pos) - 1  # the last frame is the first again
dt = b["dt"]
hips = names.index("Hips")
go = pos[F, hips, 2] - pos[0, hips, 2]
s = np.arange(n) / n * F
i0 = np.floor(s).astype(int)
k = (s - i0)[:, None]
progress = (np.arange(n) / n * go)[:, None] * np.array([0, 0, 1])


def at(j):
    p = pos[i0, j] * (1 - k) + pos[i0 + 1, j] * k
    return (p - pos[0, hips] * np.array([1, 0, 1]) - progress) / 100


out = {"n": n, "secs": F * dt, "stride": go / 100, "turn": {}, "at": {}}
keep = ["Hips", "Spine", "Spine1", "Spine2", "Neck", "Head"]
for side in ("Left", "Right"):
    keep += [side + x for x in ("Shoulder", "Arm", "ForeArm", "Hand", "UpLeg", "Leg", "Foot", "ToeBase")]
for name in keep:
    j = names.index(name)
    q = Slerp(np.arange(F + 1), rot[j][: F + 1])(s).as_quat()
    # keep neighbours on the same side of the sphere, so they can be blended plainly
    for i in range(1, n):
        if np.dot(q[i], q[i - 1]) < 0:
            q[i] = -q[i]
    out["turn"][name] = [round(float(x), 5) for x in q.ravel()]
for name in ("Hips", "LeftFoot", "RightFoot", "LeftToeBase", "RightToeBase", "LeftUpLeg", "RightUpLeg", "RightHand"):
    out["at"][name] = [round(float(x), 4) for x in at(names.index(name)).ravel()]
off = b["off"]
leg = lambda sd: float(np.linalg.norm(off[names.index(sd + "Leg")]) + np.linalg.norm(off[names.index(sd + "Foot")])) / 100
out["leg"] = (leg("Left") + leg("Right")) / 2
la, ra = np.array(out["at"]["LeftFoot"]).reshape(n, 3), np.array(out["at"]["RightFoot"]).reshape(n, 3)
out["floor"] = float(min(la[:, 1].min(), ra[:, 1].min()))
json.dump(out, open(dst, "w"), separators=(",", ":"))
hp = np.array(out["at"]["Hips"]).reshape(n, 3)
print(f"{dst}: {n} moments of {out['secs']:.3f} s, {out['stride']:.3f} m a cycle, leg {out['leg']:.3f} m, hips {hp[:,1].min():.3f}..{hp[:,1].max():.3f} m, ankles from {out['floor']:.3f} m")
low = lambda a: "".join("_" if y < out["floor"] + 0.035 else "^" for y in a[:, 1])
print(" left ", low(la)); print(" right", low(ra))
print(" left ankle z", np.round(la[::4, 2], 2).tolist()); print(" right hand", np.round(np.array(out["at"]["RightHand"]).reshape(n, 3)[::8], 2).tolist())
