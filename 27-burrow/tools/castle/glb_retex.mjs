// Rewrite a GLB with a replacement texture and, optionally, without some vertex attributes.
//   node tools/glb_retex.mjs in.glb out.glb image.(jpg|webp) [--drop TANGENT,...]
// A .webp image is stored with EXT_texture_webp (three's GLTFLoader reads it natively).
// Only for single-image GLBs (the rider and the sunflower); everything else is copied as is.
import fs from "fs";

const [inp, out, imgPath, ...rest] = process.argv.slice(2);
const drop = rest[0] === "--drop" ? rest[1].split(",") : [];
const b = fs.readFileSync(inp);
const jl = b.readUInt32LE(12);
const j = JSON.parse(b.subarray(20, 20 + jl).toString());
const bin = b.subarray(20 + jl + 8, 20 + jl + 8 + b.readUInt32LE(20 + jl));
if ((j.images ?? []).length !== 1) throw new Error("expected exactly one image");

const webp = imgPath.endsWith(".webp");
const img = fs.readFileSync(imgPath);

// drop attributes: forget their accessors' buffer views (accessor indices stay valid)
const dead = new Set();
for (const m of j.meshes)
  for (const p of m.primitives)
    for (const a of drop)
      if (a in p.attributes) {
        dead.add(j.accessors[p.attributes[a]].bufferView);
        delete p.attributes[a];
      }

// rebuild the binary chunk view by view (4-byte aligned), swapping in the new image
const parts = [];
let o = 0;
const imgView = j.images[0].bufferView;
j.bufferViews = j.bufferViews.map((v, i) => {
  const data = i === imgView ? img : dead.has(i) ? Buffer.alloc(0) : bin.subarray(v.byteOffset ?? 0, (v.byteOffset ?? 0) + v.byteLength);
  const pad = (4 - (o % 4)) % 4;
  if (pad) parts.push(Buffer.alloc(pad)), (o += pad);
  parts.push(data);
  const nv = { ...v, byteOffset: o, byteLength: data.length };
  o += data.length;
  return nv;
});
j.images[0].mimeType = webp ? "image/webp" : "image/jpeg";
if (webp) {
  for (const t of j.textures) {
    t.extensions = { ...(t.extensions ?? {}), EXT_texture_webp: { source: t.source } };
    delete t.source;
  }
  j.extensionsUsed = [...new Set([...(j.extensionsUsed ?? []), "EXT_texture_webp"])];
  j.extensionsRequired = [...new Set([...(j.extensionsRequired ?? []), "EXT_texture_webp"])];
}
let binOut = Buffer.concat(parts);
binOut = Buffer.concat([binOut, Buffer.alloc((4 - (binOut.length % 4)) % 4)]);
j.buffers = [{ byteLength: binOut.length }];

let json = Buffer.from(JSON.stringify(j));
json = Buffer.concat([json, Buffer.alloc((4 - (json.length % 4)) % 4, 0x20)]);
const header = Buffer.alloc(12);
header.writeUInt32LE(0x46546c67, 0);
header.writeUInt32LE(2, 4);
header.writeUInt32LE(12 + 8 + json.length + 8 + binOut.length, 8);
const chunk = (len, type) => {
  const h = Buffer.alloc(8);
  h.writeUInt32LE(len, 0);
  h.writeUInt32LE(type, 4);
  return h;
};
fs.writeFileSync(out, Buffer.concat([header, chunk(json.length, 0x4e4f534a), json, chunk(binOut.length, 0x004e4942), binOut]));
console.log(`${out}: ${(fs.statSync(inp).size / 1e6).toFixed(2)} → ${(fs.statSync(out).size / 1e6).toFixed(2)} MB${drop.length ? ` (dropped ${drop})` : ""}`);
