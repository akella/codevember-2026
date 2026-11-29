// the trunk of a rigged scan weighted by height: the spine bones share the trunk's weight by where a vertex is
// between their joints (so a bend is one arc), and the collarbones keep only the top of the shoulder (owning the
// upper back, they lift it into a hump when the arms move). node tools/trunk.mjs in.glb joints.json out.glb (joints.json: the rig's joints, Blender z-up, as ~/git/rigging writes them)
import fs from "fs";
const [src, jf, out] = process.argv.slice(2);
const b = Buffer.from(fs.readFileSync(src));
const L = b.readUInt32LE(12), j = JSON.parse(b.subarray(20, 20 + L)), d = 20 + L + 8;
const J = JSON.parse(fs.readFileSync(jf, "utf8"));
const h = (k) => J[k][2]; // blender z = height
const p = j.meshes[0].primitives[0].attributes;
const at = (a) => d + j.bufferViews[j.accessors[a].bufferView].byteOffset + (j.accessors[a].byteOffset || 0);
const names = j.skins[0].joints.map((i) => j.nodes[i].name.replace(/^mixamorig\d*:/, ""));
const id = (n) => names.indexOf(n);
const TR = ["Hips", "Spine", "Spine1", "Spine2", "Neck"].map(id);
const ctr = [h("Hips") - 0.02, h("Spine") + 0.01, h("Spine1") + 0.01, h("Spine2") + 0.03, (h("Neck") + h("Head")) / 2];
const SH = ["LeftShoulder", "RightShoulder"].map(id);
const sm = (a, c, x) => { const t = Math.min(1, Math.max(0, (x - a) / (c - a))); return t * t * (3 - 2 * t); };
const n = j.accessors[p.POSITION].count, P = at(p.POSITION), JO = at(p.JOINTS_0), WO = at(p.WEIGHTS_0);
let moved = 0;
for (let i = 0; i < n; i++) {
  const x = b.readFloatLE(P + i * 12), y = b.readFloatLE(P + i * 12 + 4);
  const w = new Map();
  for (let k = 0; k < 4; k++) { const wk = b.readFloatLE(WO + i * 16 + k * 4); if (wk > 0) w.set(b[JO + i * 4 + k], (w.get(b[JO + i * 4 + k]) ?? 0) + wk); }
  let pool = TR.reduce((s, t) => s + (w.get(t) ?? 0), 0);
  for (const s of SH) {
    const keep = sm(0.07, 0.15, Math.abs(x)) * sm(h("Spine2"), h("LeftShoulder") + 0.03, y);
    const m = (w.get(s) ?? 0) * (1 - keep);
    if (m > 0) { w.set(s, w.get(s) - m); pool += m; moved += m; }
  }
  if (pool < 1e-5) continue;
  const share = [0, 0, 0, 0, 0];
  if (y <= ctr[0]) share[0] = 1;
  else if (y >= ctr[4]) share[4] = 1;
  else for (let k = 0; k < 4; k++) if (ctr[k] <= y && y < ctr[k + 1]) { const t = sm(ctr[k], ctr[k + 1], y); share[k] = 1 - t; share[k + 1] = t; }
  TR.forEach((t, k) => w.set(t, pool * share[k]));
  const top = [...w.entries()].filter((e) => e[1] > 1e-4).sort((a, c) => c[1] - a[1]).slice(0, 4);
  const s = top.reduce((a, e) => a + e[1], 0);
  for (let k = 0; k < 4; k++) {
    b[JO + i * 4 + k] = top[k]?.[0] ?? 0;
    b.writeFloatLE(top[k] ? top[k][1] / s : 0, WO + i * 16 + k * 4);
  }
}
console.log("trunk centres", ctr.map((c) => c.toFixed(3)).join(" "), "collarbone weight moved to the trunk", moved.toFixed(0));
fs.writeFileSync(out, b);
