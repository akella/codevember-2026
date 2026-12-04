// The veil on the GPU (veil.wgsl): buffers, pipelines, one submit per frame of all its substeps. It shares three's
// device and writes straight into the two textures the veil's mesh reads. Runs repeat exactly: start two sims from
// the same state (restore) and drive them alike, and they stay alike, which is what the loop is made of.
import source from "./veil.wgsl?raw";

export const cloth = {
  nx: 320, // particles along the veil (its length is the way it flies); multiples of 4
  ny: 240,
  length: 2.6, // m; its width follows from the grid
  density: 0.08, // kg/m²: chiffon
  hStep: 1 / 1600, // the longest substep, s: the speed of the picture changes the count, not the physics
  sweeps: 2, // over the grid's springs, each substep
  gravity: 4, // m/s²: slow and light
  letGo: false, // the kernel can let the sheet's rear go (show.release): built in only where a page asks
  lee: 1, // let go, how much of the wind the rear loses (1: it is in still air)
  heavy: 0, // and how much faster it falls (1: twice as fast)
  damping: 0.2, // 1/s, everywhere
  air: 1.3, // drag coefficient against the face (as the square of the speed)
  airAlong: 0.3, // 1/s along the face
  stretch: 0, // compliance in units of the particle's inverse mass: 0 is inextensible
  shear: 0.1,
  bend: 160,
  gap: 0.007, // how far the cloth keeps off the stone
  friction: 0.08,
  self: true, // keep the cloth off itself
  thick: 0.008, // how far apart layers keep: about the particles' spacing, or a layer slips through the gaps
  selfFriction: 0.2,
  listEvery: 4, // substeps between rebuilding the neighbour lists
  maxSpeed: 25,
  guideSoft: 6, // how gently a guide leads: 0 pins its place, more lets it lag
  wind: [2.1, 0.3, -0.1], // m/s, steady: it goes the veil's way, a little slower than the guides between statues
  gust: 1.2, // m/s
  gustScale: 1.1, // 1/m: how fine the gusts are
  gustRate: 1, // how fast they change: a whole number (they change that many times a lap, and more)
};
export type ClothParams = typeof cloth;

/** A statue's field of distances (half floats, x fastest): see tools/bake.mjs */
export type Field = { data: Uint16Array<ArrayBuffer>; dims: number[]; corner: number[]; cell: number };
/** Where a statue stands (its field repeats along x every `period`) */
export type Standing = { at: number[]; scale: number; turn: number; on: boolean };
/** A place on the sheet (in cells) led from a to b over the frame */
export type Lead = { u: number; v: number; reach: number; firm: number; a: number[]; b: number[] };
/** lap: how long the row's repeat takes the veil, s (the gusts repeat with it) */
/** Steering into the start at a lap's end: left: seconds to the end at the frame's start; over: how long before the
 *  end it begins; from, to: how far along x the guides are from where this lap started them, at the frame's
 *  start and end; speed: theirs there */
export type Home = { left: number; over: number; hard: number; believe: number; from: number; to: number; speed: number };
/** The whole sheet borne along: rate 1/s; long, wide: how much of its length and width its place leaves it; from, to:
 *  the front edge along x at the frame's start and end; mid: its middle's y and z; edge: its direction in y and z */
/** free: how much of the rate the sheet's rear has lost, 0..1 */
export type Bear = { rate: number; long: number; wide: number; free?: number; from: number; to: number; mid: number[]; edge: number[] };
/** A solid ball over a frame: its middle at the frame's start and end, its radius */
export type Ball = { a: number[]; b: number[]; r: number };
export type Drive = { leads: Lead[]; statues: Standing[]; period: number; lap: number; home?: Home; bear?: Bear; balls?: Ball[]; floorY?: number; sweeps?: number; listEvery?: number };

const STORAGE = GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC;
const PASS_STRIDE = 256;
const MAX_SUBS = 64;
const K = 16;
const PARAMS = 896;
export const KINDS = 3; // kinds of statue a row can have
const KERNELS = ["predict", "edges", "hashClear", "hashCount", "scanBlocks", "scanSums", "scatter", "neighbours", "selfCollide", "collide", "publish"] as const;

export function fieldTextures(device: GPUDevice, fields: Field[]) {
  // (a row with fewer kinds than there are places for: the rest are one empty cell each, never asked)
  const all = [...fields];
  while (all.length < KINDS) all.push({ data: new Uint16Array([0x3c00, 0]), dims: [1, 1, 1], corner: [0, 0, 0], cell: 1 });
  return all.map((f) => {
    const [fx, fy, fz] = f.dims;
    const t = device.createTexture({ size: [fx, fy, fz], dimension: "3d", format: "r16float", usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
    device.queue.writeTexture({ texture: t }, f.data, { bytesPerRow: fx * 2, rowsPerImage: fy }, [fx, fy, fz]);
    return t;
  });
}

/** The two textures a veil's start is kept in for steering home (see `Home`), and how to fill them */
export function startTextures(device: GPUDevice, nx: number, ny: number) {
  const make = () => device.createTexture({ size: [nx, ny], format: "rgba32float", usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
  const pos = make(), vel = make();
  /** from four numbers a particle each, as VeilSim.read gives them */
  const fill = (p: Float32Array<ArrayBuffer>, v: Float32Array<ArrayBuffer>) => {
    device.queue.writeTexture({ texture: pos }, p, { bytesPerRow: nx * 16 }, [nx, ny]);
    device.queue.writeTexture({ texture: vel }, v, { bytesPerRow: nx * 16 }, [nx, ny]);
  };
  return { pos, vel, fill };
}

export class VeilSim {
  readonly nx: number;
  readonly ny: number;
  readonly d: number;
  readonly p: ClothParams;
  private device: GPUDevice;
  private pipelines = {} as Record<(typeof KERNELS)[number], GPUComputePipeline>;
  private group: GPUBindGroup;
  private buffers: Record<"pos" | "old" | "vel" | "tmp" | "counts" | "slots" | "nbr" | "params" | "passes", GPUBuffer>;
  private params = new ArrayBuffer(PARAMS);
  private f32 = new Float32Array(this.params);
  private u32 = new Uint32Array(this.params);
  private hashSize: number;
  private fields: Field[];
  time = 0;
  steps = 0;
  subs = 0;

  constructor(device: GPUDevice, p: ClothParams, posTexture: GPUTexture, norTexture: GPUTexture, fields: Field[], textures: GPUTexture[], start: { pos: GPUTexture; vel: GPUTexture }) {
    if (p.nx % 4 || p.ny % 4) throw new Error("the grid must be multiples of 4");
    this.device = device;
    this.p = p;
    this.nx = p.nx;
    this.ny = p.ny;
    this.fields = fields;
    this.d = p.length / (p.nx - 1);
    const count = this.nx * this.ny;
    this.hashSize = 1 << Math.max(16, Math.ceil(Math.log2(count * 4))); // at least 256 blocks of 256
    const make = (size: number, usage = STORAGE) => device.createBuffer({ size, usage });
    this.buffers = {
      pos: make(count * 16),
      old: make(count * 16),
      vel: make(count * 16),
      tmp: make(count * 16),
      counts: make(this.hashSize * 4),
      slots: make((this.hashSize + this.hashSize / 256 + count) * 4), // bucket starts, block starts, sorted particles
      nbr: make(count * K * 4),
      params: make(PARAMS, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST),
      passes: make(PASS_STRIDE * (12 + MAX_SUBS), GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST),
    };
    // (a page that lets the veil's rear go gets the kernel with that in it; one that does not, the kernel as it was)
    const code = p.letGo ? source.replace(/^.*\/\/ @whole\s*$/gm, "").replaceAll("// @letgo ", "").replaceAll("LEE", p.lee.toFixed(3)).replaceAll("HEAVY", p.heavy.toFixed(3)) : source;
    const module = device.createShaderModule({ code });
    module.getCompilationInfo().then((info) => info.messages.forEach((m) => console.warn(`veil.wgsl ${m.lineNum}:${m.linePos} ${m.message}`)));
    const C = { visibility: GPUShaderStage.COMPUTE };
    const buffer = (binding: number, type: GPUBufferBindingType, hasDynamicOffset = false): GPUBindGroupLayoutEntry => ({ binding, ...C, buffer: { type, hasDynamicOffset } });
    const store = (binding: number): GPUBindGroupLayoutEntry => ({ binding, ...C, storageTexture: { access: "write-only", format: "rgba32float", viewDimension: "2d" } });
    const plain = (binding: number): GPUBindGroupLayoutEntry => ({ binding, ...C, texture: { sampleType: "unfilterable-float", viewDimension: "2d" } });
    const volume = (binding: number): GPUBindGroupLayoutEntry => ({ binding, ...C, texture: { sampleType: "float", viewDimension: "3d" } });
    const layout = device.createBindGroupLayout({
      entries: [...[0, 1, 2, 3, 4, 5, 6].map((k) => buffer(k, "storage")), buffer(7, "uniform"), buffer(8, "uniform", true), store(9), store(10), volume(11), volume(12), { binding: 13, ...C, sampler: { type: "filtering" } }, plain(14), plain(15), volume(16)],
    });
    const pipelineLayout = device.createPipelineLayout({ bindGroupLayouts: [layout] });
    for (const entryPoint of KERNELS) this.pipelines[entryPoint] = device.createComputePipeline({ layout: pipelineLayout, compute: { module, entryPoint } });
    const b = this.buffers;
    this.group = device.createBindGroup({
      layout,
      entries: [
        ...(["pos", "old", "vel", "tmp", "counts", "slots", "nbr", "params"] as const).map((k, binding) => ({ binding, resource: { buffer: b[k] } })),
        { binding: 8, resource: { buffer: b.passes, size: 16 } },
        { binding: 9, resource: posTexture.createView() },
        { binding: 10, resource: norTexture.createView() },
        { binding: 11, resource: textures[0].createView() },
        { binding: 12, resource: textures[1].createView() },
        { binding: 13, resource: device.createSampler({ magFilter: "linear", minFilter: "linear", addressModeU: "clamp-to-edge", addressModeV: "clamp-to-edge", addressModeW: "clamp-to-edge" }) },
        { binding: 14, resource: start.pos.createView() },
        { binding: 15, resource: start.vel.createView() },
        { binding: 16, resource: textures[2].createView() },
      ],
    });
    // the passes: 12 spring slots, then one per substep (its end as a fraction of the frame)
    const passes = new ArrayBuffer(PASS_STRIDE * (12 + MAX_SUBS));
    const pu = new Uint32Array(passes);
    for (let k = 0; k < 6; k++) for (let c = 0; c < 2; c++) pu.set([k, c], ((2 * k + c) * PASS_STRIDE) / 4);
    device.queue.writeBuffer(this.buffers.passes, 0, passes);
  }

  get count() {
    return this.nx * this.ny;
  }
  get width() {
    return this.d * (this.ny - 1);
  }
  get mass() {
    return this.p.density * this.d * this.d;
  }

  /** The sheet laid out still: `place` gives where the particle u along and v across (in metres) starts */
  reset(place: (u: number, v: number) => number[]) {
    const { nx, ny, d, device } = this;
    const w = 1 / this.mass;
    const x = new Float32Array(nx * ny * 4);
    for (let j = 0; j < ny; j++)
      for (let i = 0; i < nx; i++) {
        const q = place(i * d, j * d);
        x.set([q[0], q[1], q[2], w], (j * nx + i) * 4);
      }
    device.queue.writeBuffer(this.buffers.pos, 0, x);
    device.queue.writeBuffer(this.buffers.old, 0, x);
    device.queue.writeBuffer(this.buffers.tmp, 0, x);
    device.queue.writeBuffer(this.buffers.vel, 0, new Float32Array(nx * ny * 4));
    device.queue.writeBuffer(this.buffers.nbr, 0, new Uint32Array(nx * ny * K).fill(0xffffffff));
    this.time = 0;
    this.steps = 0;
  }

  /** This sim's state becomes `from`'s, moving as it moves; its clock starts again */
  restore(from: VeilSim) {
    const { device } = this;
    const size = this.count * 16;
    const encoder = device.createCommandEncoder();
    for (const k of ["pos", "old", "tmp"] as const) encoder.copyBufferToBuffer(from.buffers.old, 0, this.buffers[k], 0, size);
    encoder.copyBufferToBuffer(from.buffers.vel, 0, this.buffers.vel, 0, size);
    device.queue.submit([encoder.finish()]);
    this.time = 0;
    this.steps = 0;
  }

  private writeParams(dt: number, S: number, o: Drive) {
    const { f32, u32, p } = this;
    const h = dt / S;
    u32.set([this.nx, this.ny, S, this.hashSize - 1], 0);
    f32.set([h, this.d, p.gravity, Math.exp(-p.damping * h)], 4);
    // drag per area 1/2 rho_air C v², over the cloth's mass per area
    f32.set([p.stretch, p.shear, p.bend, (0.5 * 1.2 * p.air) / p.density], 8);
    f32.set([p.airAlong, p.friction, p.thick, p.selfFriction], 12);
    f32.set([p.guideSoft, p.maxSpeed, 2 * p.thick, p.gap], 16);
    u32.set([p.self ? 1 : 0, Math.min(8, o.leads.length)], 20);
    f32.set([o.period, o.floorY ?? 0], 22);
    f32.set([this.time, dt, p.gust, p.gustScale], 24);
    f32.set([p.wind[0], p.wind[1], p.wind[2], 0], 28);
    f32.set([o.period / o.lap, (2 * Math.PI) / o.lap, Math.round(p.gustRate), 0], 32);
    const hm = o.home;
    f32.set(hm ? [hm.left, hm.hard, hm.over, hm.believe, hm.from, hm.to, hm.speed, 0] : [0, 0, 0, 0, 0, 0, 0, 0], 36);
    const br = o.bear;
    f32.set(br ? [br.rate, br.long, br.wide, br.free ?? 0, br.from, br.to, br.mid[0], br.mid[1], br.edge[0], br.edge[1], p.length, this.width] : new Array(12).fill(0), 44);
    for (let k = 0; k < 3; k++) {
      const ball = o.balls?.[k];
      f32.set(ball ? [ball.a[0], ball.a[1], ball.a[2], ball.r, ball.b[0], ball.b[1], ball.b[2], 0] : [0, 0, 0, 0, 0, 0, 0, 0], 56 + k * 8);
    }
    for (let s = 0; s < KINDS; s++) {
      const st = o.statues[s], f = this.fields[s];
      const at = 80 + s * 16;
      if (!st || !st.on) {
        f32.fill(0, at, at + 16);
        continue;
      }
      f32.set([st.at[0], st.at[1], st.at[2], st.scale], at);
      f32.set([Math.cos(st.turn), Math.sin(st.turn), 0, 1], at + 4);
      f32.set([f.corner[0], f.corner[1], f.corner[2], f.cell], at + 8);
      f32.set([f.dims[0] * f.cell, f.dims[1] * f.cell, f.dims[2] * f.cell, 0], at + 12);
    }
    for (let k = 0; k < 8; k++) {
      const g = o.leads[k];
      const at = 128 + k * 12;
      if (!g) {
        f32.fill(0, at, at + 12);
        continue;
      }
      f32.set([g.a[0], g.a[1], g.a[2], g.firm], at);
      f32.set([g.b[0], g.b[1], g.b[2], g.reach], at + 4);
      f32.set([g.u, g.v, 0, 0], at + 8);
    }
    this.device.queue.writeBuffer(this.buffers.params, 0, this.params);
    const passes = new ArrayBuffer(PASS_STRIDE * S);
    const pf = new Float32Array(passes);
    for (let s = 0; s < S; s++) pf[(s * PASS_STRIDE) / 4 + 2] = (s + 1) / S;
    this.device.queue.writeBuffer(this.buffers.passes, 12 * PASS_STRIDE, passes);
  }

  // the frame's dispatches, in order
  private schedule(S: number, run: (kernel: (typeof KERNELS)[number], groups: number, slot?: number) => void, publish: boolean, o: Drive) {
    const { p, count } = this;
    const sweeps = o.sweeps ?? p.sweeps, every = o.listEvery ?? p.listEvery;
    const nodes = Math.ceil(count / 256);
    const edges = Math.ceil(count / 2 / 256);
    for (let s = 0; s < S; s++) {
      run("predict", nodes, 12 + s);
      for (let k = 0; k < sweeps; k++) for (let slot = 0; slot < 12; slot++) run("edges", edges, slot);
      if (p.self && (this.steps * S + s) % every === 0) {
        run("hashClear", this.hashSize / 256);
        run("hashCount", nodes);
        run("scanBlocks", this.hashSize / 256);
        run("scanSums", 1);
        run("scatter", nodes);
        run("neighbours", nodes);
      }
      run("selfCollide", nodes);
      run("collide", nodes, 12 + s);
    }
    if (publish) run("publish", nodes);
  }

  /** One frame of dt simulated seconds */
  advance(dt: number, o: Drive, publish = true) {
    const { device, p } = this;
    const S = Math.min(MAX_SUBS, Math.max(1, Math.ceil(dt / p.hStep - 1e-6)));
    this.subs = S;
    this.writeParams(dt, S, o);
    const encoder = device.createCommandEncoder();
    const pass = encoder.beginComputePass();
    this.schedule(
      S,
      (kernel, groups, slot = 0) => {
        pass.setPipeline(this.pipelines[kernel]);
        pass.setBindGroup(0, this.group, [slot * PASS_STRIDE]);
        pass.dispatchWorkgroups(groups);
      },
      publish,
      o,
    );
    pass.end();
    device.queue.submit([encoder.finish()]);
    this.steps++;
    this.time += dt;
  }

  /** A state from outside: positions and velocities, four numbers a particle each (as `read` gives them) */
  load(pos: Float32Array<ArrayBuffer>, vel: Float32Array<ArrayBuffer>) {
    const { device } = this;
    for (const k of ["pos", "old", "tmp"] as const) device.queue.writeBuffer(this.buffers[k], 0, pos);
    device.queue.writeBuffer(this.buffers.vel, 0, vel);
    this.time = 0;
    this.steps = 0;
  }

  /** Positions (w: the inverse mass) and velocities back to the CPU, for tests */
  async read() {
    const { device } = this;
    const size = this.count * 16;
    const a = device.createBuffer({ size, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
    const b = device.createBuffer({ size, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
    const encoder = device.createCommandEncoder();
    encoder.copyBufferToBuffer(this.buffers.old, 0, a, 0, size);
    encoder.copyBufferToBuffer(this.buffers.vel, 0, b, 0, size);
    device.queue.submit([encoder.finish()]);
    await Promise.all([a.mapAsync(GPUMapMode.READ), b.mapAsync(GPUMapMode.READ)]);
    const pos = new Float32Array(a.getMappedRange().slice(0));
    const vel = new Float32Array(b.getMappedRange().slice(0));
    a.destroy();
    b.destroy();
    return { pos, vel };
  }
}
