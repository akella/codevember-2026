// The statue files and the start state as they are shipped: the same numbers to the bit, put so that gzip finds
// little left in them. A field of distances is smooth, so each value is kept as its difference from what its
// neighbours along x and y foretell; a mesh's triangles name vertices near the last one named; the veil's start is
// a grid whose neighbours are alike. Then the bytes are sorted by weight (all the low bytes, then all the high),
// since the high ones are nearly all 0 or 255. 20 MB comes to 7. Packed in node (tools/pack.mjs), unpacked here.

/** The bytes of little-endian words by weight: all the lowest, then the next, ... */
const toPlanes = (words) => {
  const k = words.BYTES_PER_ELEMENT, n = words.length;
  const raw = new Uint8Array(words.buffer, words.byteOffset, n * k), out = new Uint8Array(n * k);
  for (let b = 0; b < k; b++) for (let i = 0; i < n; i++) out[b * n + i] = raw[i * k + b];
  return out;
};
const fromPlanes = (bytes, Type, n) => {
  const out = new Type(n), k = out.BYTES_PER_ELEMENT, raw = new Uint8Array(out.buffer);
  for (let b = 0; b < k; b++) for (let i = 0; i < n; i++) raw[i * k + b] = bytes[b * n + i];
  return out;
};
const join = (...parts) => {
  const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
  let at = 0;
  for (const p of parts) out.set(p, at), (at += p.length);
  return out;
};

// half floats keep a sign and a size; as whole numbers in the order of the values they stand for, a field's
// neighbours are near each other across zero too
const ordered = (h) => (h & 0x8000 ? 0x7fff - (h & 0x7fff) : 0x8000 + (h & 0x7fff));
const halfOf = (o) => (o >= 0x8000 ? o - 0x8000 : 0x8000 | (0x7fff - o));

/** A field: half floats, x fastest */
export function packField(half, [nx, ny, nz]) {
  const n = nx * ny * nz, o = new Uint16Array(n), e = new Uint16Array(n);
  for (let i = 0; i < n; i++) o[i] = ordered(half[i]);
  for (let z = 0, i = 0; z < nz; z++)
    for (let y = 0; y < ny; y++)
      for (let x = 0; x < nx; x++, i++) e[i] = o[i] - (x ? o[i - 1] : 0) - (y ? o[i - nx] : 0) + (x && y ? o[i - nx - 1] : 0);
  return toPlanes(e);
}
export function unpackField(bytes, [nx, ny, nz]) {
  const n = nx * ny * nz, o = fromPlanes(bytes, Uint16Array, n);
  for (let z = 0, i = 0; z < nz; z++)
    for (let y = 0; y < ny; y++)
      for (let x = 0; x < nx; x++, i++) o[i] = o[i] + (x ? o[i - 1] : 0) + (y ? o[i - nx] : 0) - (x && y ? o[i - nx - 1] : 0);
  for (let i = 0; i < n; i++) o[i] = halfOf(o[i]);
  return o;
}

/** A mesh: its vertices' places as 16-bit steps of its box (three each), and its triangles */
export function packMesh(quant, index) {
  const d = new Uint16Array(quant.length), z = new Uint32Array(index.length);
  for (let i = 0; i < quant.length; i++) d[i] = quant[i] - (i >= 3 ? quant[i - 3] : 0);
  for (let i = 0, last = 0; i < index.length; i++) {
    const s = (index[i] - last) | 0;
    z[i] = ((s << 1) ^ (s >> 31)) >>> 0; // (a step back or forward as a small whole number either way)
    last = index[i];
  }
  return join(toPlanes(d), toPlanes(z));
}
export function unpackMesh(bytes, V, I) {
  const quant = fromPlanes(bytes.subarray(0, V * 6), Uint16Array, V * 3), index = fromPlanes(bytes.subarray(V * 6), Uint32Array, I);
  for (let i = 3; i < quant.length; i++) quant[i] += quant[i - 3];
  for (let i = 0, last = 0; i < I; i++) {
    const z = index[i];
    last = (last + ((z >>> 1) ^ -(z & 1))) >>> 0;
    index[i] = last;
  }
  return { quant, index };
}

/** The veil's start: four numbers (the first its grid's width), then every particle's place, then its velocity */
export function packStart(floats) {
  const u = new Uint32Array(floats.buffer, floats.byteOffset, floats.length), body = u.subarray(4);
  const row = floats[0] * 3, d = new Uint32Array(body.length);
  for (let i = 0; i < body.length; i++) d[i] = body[i] - (i % row >= 3 ? body[i - 3] : 0);
  return join(new Uint8Array(u.buffer, u.byteOffset, 16).slice(), toPlanes(d));
}
export function unpackStart(bytes) {
  const n = (bytes.length - 16) / 4, out = new Uint32Array(4 + n);
  new Uint8Array(out.buffer).set(bytes.subarray(0, 16));
  out.set(fromPlanes(bytes.subarray(16), Uint32Array, n), 4);
  const row = new Float32Array(out.buffer)[0] * 3;
  for (let i = 0; i < n; i++) if (i % row >= 3) out[4 + i] += out[4 + i - 3];
  return new Float32Array(out.buffer);
}

/** A packed file, fetched and unzipped; null if it is not there */
export async function fetchPacked(url) {
  const r = await fetch(url).catch(() => null);
  if (!r || !r.ok || !r.body) return null;
  return new Uint8Array(await new Response(r.body.pipeThrough(new DecompressionStream("gzip"))).arrayBuffer());
}
