// Compress a GLB's mesh data with EXT_meshopt_compression (three: GLTFLoader.setMeshoptDecoder).
//   node tools/glb_meshopt.mjs in.glb out.glb
// Vertices are reordered for the GPU's vertex cache and fetch locality (which also packs best),
// then every attribute is meshopt-encoded. Floats stay floats: the exponential filter only trims
// their mantissas, so no KHR_mesh_quantization (whose 8-bit normals have no 3-component
// WebGPU vertex format). Bits kept per attribute: BITS below. Images and other views are copied.
import fs from "fs";
import { MeshoptEncoder as E } from "meshoptimizer";

const BITS = { POSITION: 15, NORMAL: 10, TEXCOORD_0: 14, WEIGHTS_0: 10 }; // ~0.06 mm on a 1.9 m figure; UV ≈ 1/16 texel at 1024
const [inp, out] = process.argv.slice(2);
await E.ready;

const b = fs.readFileSync(inp);
const jl = b.readUInt32LE(12);
const j = JSON.parse(b.subarray(20, 20 + jl).toString());
const bin = b.subarray(20 + jl + 8, 20 + jl + 8 + b.readUInt32LE(20 + jl));
const SIZE = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 };
const NCOMP = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };
const bytesOf = (acc) => {
  const v = j.bufferViews[acc.bufferView];
  const stride = SIZE[acc.componentType] * NCOMP[acc.type];
  if (v.byteStride && v.byteStride !== stride) throw new Error("interleaved views not supported");
  const o = (v.byteOffset ?? 0) + (acc.byteOffset ?? 0);
  return { data: new Uint8Array(bin.buffer.slice(bin.byteOffset + o, bin.byteOffset + o + acc.count * stride)), stride };
};

const compressed = []; // { view index, bytes (encoded), raw length, stride, mode, filter, count }
const meshViews = new Set();
for (const m of j.meshes)
  for (const p of m.primitives) {
    if (p.targets) throw new Error("morph targets not supported");
    const ia = j.accessors[p.indices];
    const idx = Uint32Array.from(new (ia.componentType === 5125 ? Uint32Array : Uint16Array)(bytesOf(ia).data.buffer));
    const [remap, unique] = E.reorderMesh(idx, true, false); // rewrites idx in place
    for (const [name, ai] of Object.entries(p.attributes)) {
      const acc = j.accessors[ai];
      const { data, stride } = bytesOf(acc);
      const out = new Uint8Array(unique * stride);
      for (let i = 0; i < acc.count; i++) if (remap[i] !== 0xffffffff) out.set(data.subarray(i * stride, (i + 1) * stride), remap[i] * stride);
      let enc = out, filter;
      if (acc.componentType === 5126 && BITS[name]) {
        enc = E.encodeFilterExp(new Float32Array(out.buffer), unique, stride, BITS[name]);
        filter = "EXPONENTIAL";
      }
      meshViews.add(acc.bufferView);
      acc.bufferView = j.bufferViews.push({}) - 1;
      acc.byteOffset = 0;
      acc.count = unique;
      compressed.push({ view: acc.bufferView, bytes: E.encodeGltfBuffer(enc, unique, stride, "ATTRIBUTES"), raw: unique * stride, stride, mode: "ATTRIBUTES", filter, count: unique });
    }
    const isz = unique > 65535 ? 4 : 2;
    const ib = new Uint8Array((isz === 4 ? idx : Uint16Array.from(idx)).buffer);
    meshViews.add(ia.bufferView);
    ia.bufferView = j.bufferViews.push({}) - 1;
    ia.byteOffset = 0;
    ia.componentType = isz === 4 ? 5125 : 5123;
    compressed.push({ view: ia.bufferView, bytes: E.encodeGltfBuffer(ib, idx.length, isz, "TRIANGLES"), raw: idx.length * isz, stride: isz, mode: "TRIANGLES", count: idx.length });
  }

// lay out buffer 0 (real bytes) and buffer 1 (the uncompressed "fallback" the decoder fills)
const parts = [];
let o = 0;
const put = (data) => {
  const pad = (4 - (o % 4)) % 4;
  if (pad) parts.push(Buffer.alloc(pad)), (o += pad);
  parts.push(Buffer.from(data));
  const at = o;
  o += data.length;
  return at;
};
j.bufferViews = j.bufferViews.map((v, i) => {
  if (meshViews.has(i) || !("buffer" in v)) return v; // old mesh views are left empty below
  const s = bin.subarray(v.byteOffset ?? 0, (v.byteOffset ?? 0) + v.byteLength);
  return { ...v, buffer: 0, byteOffset: put(s) };
});
let fo = 0;
for (const c of compressed) {
  const at = put(c.bytes);
  fo += (4 - (fo % 4)) % 4;
  j.bufferViews[c.view] = {
    buffer: 1,
    byteOffset: fo,
    byteLength: c.raw,
    ...(c.mode === "ATTRIBUTES" ? { byteStride: c.stride, target: 34962 } : { target: 34963 }),
    extensions: {
      EXT_meshopt_compression: { buffer: 0, byteOffset: at, byteLength: c.bytes.length, byteStride: c.stride, mode: c.mode, count: c.count, ...(c.filter ? { filter: c.filter } : {}) },
    },
  };
  fo += c.raw;
}
// drop the now-unreferenced original mesh views (renumbering every reference)
const keep = j.bufferViews.map((_, i) => !meshViews.has(i));
const newIndex = [];
let n = 0;
keep.forEach((k, i) => (newIndex[i] = k ? n++ : -1));
j.bufferViews = j.bufferViews.filter((_, i) => keep[i]);
for (const a of j.accessors) if (a.bufferView != null) a.bufferView = newIndex[a.bufferView];
for (const im of j.images ?? []) if (im.bufferView != null) im.bufferView = newIndex[im.bufferView];

let binOut = Buffer.concat(parts);
binOut = Buffer.concat([binOut, Buffer.alloc((4 - (binOut.length % 4)) % 4)]);
j.buffers = [{ byteLength: binOut.length }, { byteLength: fo, extensions: { EXT_meshopt_compression: { fallback: true } } }];
for (const k of ["extensionsUsed", "extensionsRequired"]) j[k] = [...new Set([...(j[k] ?? []), "EXT_meshopt_compression"])];

let json = Buffer.from(JSON.stringify(j));
json = Buffer.concat([json, Buffer.alloc((4 - (json.length % 4)) % 4, 0x20)]);
const head = Buffer.alloc(12);
head.writeUInt32LE(0x46546c67, 0);
head.writeUInt32LE(2, 4);
head.writeUInt32LE(12 + 8 + json.length + 8 + binOut.length, 8);
const chunk = (len, type) => {
  const h = Buffer.alloc(8);
  h.writeUInt32LE(len, 0);
  h.writeUInt32LE(type, 4);
  return h;
};
fs.writeFileSync(out, Buffer.concat([head, chunk(json.length, 0x4e4f534a), json, chunk(binOut.length, 0x004e4942), binOut]));
const raw = compressed.reduce((a, c) => a + c.raw, 0), cmp = compressed.reduce((a, c) => a + c.bytes.length, 0);
console.log(`${out}: mesh data ${(raw / 1e6).toFixed(2)} → ${(cmp / 1e6).toFixed(2)} MB, file ${(fs.statSync(inp).size / 1e6).toFixed(2)} → ${(fs.statSync(out).size / 1e6).toFixed(2)} MB`);
