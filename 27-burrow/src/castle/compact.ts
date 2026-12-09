import { IndirectStorageBufferAttribute, type BufferGeometry } from "three/webgpu";
import { Fn, atomicAdd, atomicStore, storage, uint } from "three/tsl";
import type { N } from "./globals";

/**
 * GPU-side culling for instanced vegetation: the geometry is drawn indirectly, with an
 * instance count the compute pass fills in. Each frame `reset` zeroes the count, then every
 * visible instance `claim()`s the next slot and writes its records there — so the draw (and
 * the shadow pass) only ever runs the vertex shader for instances that are actually drawn.
 */
export function compactDraw(geo: BufferGeometry) {
  const indexCount = geo.index ? geo.index.count : geo.getAttribute("position").count;
  // drawIndexedIndirect args: indexCount, instanceCount, firstIndex, baseVertex, firstInstance
  const args = new IndirectStorageBufferAttribute(new Uint32Array([indexCount, 0, 0, 0, 0]), 1);
  geo.setIndirect(args as N);
  const node = storage(args as N, "uint", 5).toAtomic();
  const reset = Fn(() => {
    atomicStore(node.element(1), uint(0));
  })().compute(1);
  /** inside a compute Fn: reserve the next draw slot (call once per drawn instance) */
  const claim = () => atomicAdd(node.element(1), uint(1)).toVar();
  return { reset, claim };
}
