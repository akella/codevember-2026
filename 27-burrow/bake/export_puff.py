# /// script
# requires-python = ">=3.11"
# dependencies = ["torch", "numpy", "OpenEXR", "pillow"]
# ///
"""A creature for the page -> ../public/puff/ (puff.json, puff.bin).   uv run export_puff.py
SUBJECT=roller (or strider) for the others -> ../public/roller/ (roller.json, roller.bin).

What the page gets: every hair's control points (rounded, as steps of steps), each hair's learnt numbers, the two
learnt textures over the body, and the networks' weights as 16-bit floats. All of it in one gzipped file.
"""

import gzip
import json
import os
from pathlib import Path

os.environ.setdefault("SUBJECT", "fluff")

import numpy as np  # noqa: E402
import torch  # noqa: E402

import train_hero  # noqa: E402

H, C = train_hero.H, train_hero.C
NAME = os.environ["SUBJECT"]
OUT = Path(__file__).parent.parent / "public" / NAME
STEP = getattr(H, "STEP", 1e-4)         # a hair is 6e-3 to 8e-3 wide (a subject more than 6.5 across sets a coarser one)


def main():
    T, Hero = train_hero.model_class()
    OUT.mkdir(parents=True, exist_ok=True)
    shells, sets = H.load()
    sd = torch.load(train_hero.RUN / "model.pt", map_location="cpu")
    model = Hero(sets, sd["nets.on.0.weight"].shape[0], "cpu")
    model.load_state_dict(sd)
    layers = lambda net: [(l.weight.detach().numpy(), l.bias.detach().numpy()) for l in net]
    nets = {"on": layers(model.nets["on"]), "shell": layers(model.nets["shell"]), "lamp": layers(model.lamp.layers)}
    parts, head, size = [], {"sections": {}}, 0

    def put(name, a, dtype=np.uint8):
        nonlocal size
        b = np.ascontiguousarray(a, dtype=dtype).tobytes()
        b += b"\0" * (-len(b) % 4)
        head["sections"][name] = [size, len(b)]
        parts.append(b)
        size += len(b)

    head["shapes"] = {k: [list(w.shape) for w, _ in net] for k, net in nets.items()}
    put("weights", np.concatenate([np.concatenate([w.ravel(), b]) for net in nets.values() for w, b in net]), np.float16)
    base = np.concatenate([p.reshape(-1, 3) for p in sets.values()]).min(0)
    head["points"] = dict(base=base.tolist(), span=STEP * 65535)
    head["kinds"] = {}
    for k in C.KINDS:
        p = sets[k]
        q = np.round((p - base) / STEP).astype(np.int64)
        assert q.max() < 65536
        d = np.diff(q, axis=1, prepend=0)
        dd = np.concatenate([d[:, :2], np.diff(d[:, 1:], axis=1)], 1)
        zig = np.where(dd >= 0, dd * 2, -dd * 2 - 1)
        zig[:, 0] = q[:, 0]
        assert 0 <= zig.min() and zig.max() < 65536
        z = zig.transpose(2, 1, 0).astype("<u2").ravel()
        put(f"points.{k}", np.concatenate([(z & 255).astype(np.uint8), (z >> 8).astype(np.uint8)]))
        # [fibre, knot, 4], as the 8 bits the training rounded them to
        put(f"codes.{k}", np.round(torch.sigmoid(model.codes[k]).detach().numpy() * 255))
        head["kinds"][k] = dict(n=len(p), points=p.shape[1], knots=T.KNOTS[k], own=model.codes[k].shape[-1], radius=C.RADIUS[k],
                                taper=list(getattr(H, "TAPER", {}).get(k, (0.72, 1.6))))
    with torch.no_grad():
        # [v, u, channel]
        a = np.round(torch.sigmoid(model.coarse).numpy() * 255)[0].transpose(1, 2, 0)
        put("coarse", a)
        head["coarse"] = dict(u=a.shape[1], v=a.shape[0], channels=a.shape[2])
        fine = sum(torch.nn.functional.interpolate(l, size=(T.FINE_V, T.FINE_U), mode="bilinear", align_corners=False) for l in model.fine)
        a = np.round(torch.sigmoid(fine).numpy() * 255)[0].transpose(1, 2, 0)
        put("fine", a)
        head["fine"] = dict(u=a.shape[1], v=a.shape[0], channels=a.shape[2])
    c = C.COCOONS[0]
    head["body"] = dict(M=C.frame(c).tolist(), A=c["A"], B=c["B"], p=c["p"])
    head["K"], head["off"], head["taper"] = T.K, T.OFF, [0.72, 1.6]
    head["tint"] = model.tint.detach().numpy().tolist()
    head["ground"] = H.GROUND
    sh = shells[0]
    if hasattr(H, "mouth"):
        head["mouth"] = np.round(H.mouth(), 5).tolist()
    head["eyes"] = [dict(at=(d * (C.radial(sh.c, d @ sh.M.T) - H.EYE_SUNK)).tolist(), radius=H.EYE_RADIUS) for d in H.EYES]
    if hasattr(H, "BEAK"):
        head["beak"] = dict(at=(H.BEAK * C.radial(sh.c, H.BEAK @ sh.M.T)).tolist(), way=H.BEAK.tolist(), radius=H.BEAK_RADIUS, length=H.BEAK_LENGTH)
    if hasattr(H, "parts"):
        # what sits on the body and is no fur: the page draws these itself
        head["parts"] = [{k: (np.asarray(v).tolist() if not isinstance(v, (str, float, int)) else v) for k, v in part.items()} for part in H.parts()]
    head["snow"] = getattr(H, "SNOW", True)
    if hasattr(H, "arm_lines"):
        # (the drifter) its arms as they hang at rest: the page's ropes are hung on these
        head["arms"] = np.round(H.arm_lines(), 4).tolist()
    if hasattr(H, "tendril_lines"):
        head["tendrils"] = np.round(H.tendril_lines(), 4).tolist()
    if hasattr(H, "hips"):
        head["hips"] = [h.tolist() for h in H.hips()]
    raw = b"".join(parts)
    (OUT / f"{NAME}.bin").write_bytes(gzip.compress(raw, 9))
    (OUT / f"{NAME}.json").write_text(json.dumps(head))
    for k, (o, n) in head["sections"].items():
        print(f"{k:14s} {n / 1e6:7.2f} MB -> {len(gzip.compress(raw[o:o + n], 9)) / 1e6:6.2f}")
    print("total", f"{sum(f.stat().st_size for f in OUT.iterdir()) / 1e6:.2f} MB")


if __name__ == "__main__":
    main()
