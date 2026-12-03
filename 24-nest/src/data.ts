// Reads the binaries blender/webexport.py writes: u32 header length, a JSON header, then the arrays it lists.
const KINDS = {
  float32: Float32Array,
  uint32: Uint32Array,
  int32: Int32Array,
  uint16: Uint16Array,
  int16: Int16Array,
  uint8: Uint8Array,
  int8: Int8Array,
} as const;
type Typed = InstanceType<(typeof KINDS)[keyof typeof KINDS]>;

export type Bin<H> = { head: H; arrays: Record<string, Typed> };

export async function loadBin<H = Record<string, unknown>>(url: string): Promise<Bin<H>> {
  const buf = await (await fetch(url)).arrayBuffer();
  const n = new DataView(buf).getUint32(0, true);
  const head = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, n)));
  let at = 4 + n;
  const arrays: Record<string, Typed> = {};
  for (const [name, dtype, shape] of head.arrays as [string, keyof typeof KINDS, number[]][]) {
    const K = KINDS[dtype];
    const count = shape.reduce((a, b) => a * b, 1);
    arrays[name] = new K(buf, at, count);
    at += count * K.BYTES_PER_ELEMENT;
    at += (4 - (at % 4)) % 4;
  }
  return { head, arrays };
}
