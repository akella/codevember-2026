// node tools/pack.mjs: what the bakes left in baked/ (the statues' meshes and fields, the veil's start), packed
// into public/ as the page reads them (src/packed.js: the same numbers to the bit, a third of the size). Each
// is unpacked again here and held against what went in. The bakes run this themselves.
import fs from "node:fs";
import zlib from "node:zlib";
import { packField, packMesh, packStart, unpackField, unpackMesh, unpackStart } from "../src/packed.js";

const from = new URL("../baked/", import.meta.url).pathname, to = new URL("../public/", import.meta.url).pathname;
const same = (a, b) => a.length === b.length && Buffer.compare(Buffer.from(a.buffer, a.byteOffset, a.byteLength), Buffer.from(b.buffer, b.byteOffset, b.byteLength)) === 0;
const words = (buf, Type, at, n) => new Type(buf.buffer.slice(buf.byteOffset + at, buf.byteOffset + at + n * Type.BYTES_PER_ELEMENT));
let before = 0, after = 0;
const keep = (name, raw, packed, ok) => {
  if (!ok) throw new Error(`${name}: unpacked, it is not what went in`);
  const zipped = zlib.gzipSync(packed, { level: 9 });
  fs.writeFileSync(to + name, zipped);
  before += raw;
  after += zipped.length;
  console.log(`${name.padEnd(14)} ${(raw / 1e6).toFixed(2).padStart(6)} MB -> ${(zipped.length / 1e6).toFixed(2)}`);
};
for (const file of fs.readdirSync(from).filter((f) => f.endsWith(".json"))) {
  const name = file.slice(0, -5), meta = JSON.parse(fs.readFileSync(from + file, "utf8"));
  const V = meta.vertices, I = meta.indices, n = meta.field.dims.reduce((a, b) => a * b);
  const sdf = fs.readFileSync(`${from}${name}.sdf`), half = words(sdf, Uint16Array, 0, n);
  const field = packField(half, meta.field.dims);
  keep(`${name}.sdfz`, sdf.length, field, same(unpackField(field, meta.field.dims), half));
  const mesh = fs.readFileSync(`${from}${name}.mesh`);
  const quant = words(mesh, Uint16Array, 0, V * 3), index = words(mesh, Uint32Array, 2 * (V * 3 + ((V * 3) % 2)), I);
  const packed = packMesh(quant, index), back = unpackMesh(packed, V, I);
  keep(`${name}.meshz`, mesh.length, packed, same(back.quant, quant) && same(back.index, index));
  fs.copyFileSync(from + file, to + file);
}
if (fs.existsSync(from + "start.bin")) {
  const raw = fs.readFileSync(from + "start.bin"), floats = words(raw, Float32Array, 0, raw.length / 4);
  const packed = packStart(floats);
  keep("start.binz", raw.length, packed, same(unpackStart(packed), floats));
}
console.log(`${(before / 1e6).toFixed(1)} MB -> ${(after / 1e6).toFixed(1)} MB`);
