// The veil's run, apart from how it is drawn: the statues and their row, the sim, and the laps (see studio.ts,
// which has the same in line: this is that, lifted out for the pages that draw it differently).
import { BufferAttribute, BufferGeometry, FloatType, NearestFilter, RGBAFormat, StorageTexture } from "three/webgpu";
import type { WebGPURenderer } from "three/webgpu";
import { fetchPacked, unpackField, unpackMesh, unpackStart } from "./packed.js";
import { makeLap, row } from "./show.ts";
import type { Field, Standing } from "./sim.ts";
import { cloth, fieldTextures, startTextures, VeilSim } from "./sim.ts";

// the statues there are, and the row made of them (?row=venus,neptune: any of them, in any order, up to three kinds)
export const CAST: Record<string, { turn: number; height: number }> = {
  venus: { turn: 0, height: 2.12 },
  neptune: { turn: -1.0, height: 2.12 }, // turned to face the wind, his trident on the far side
  face: { turn: 0.3, height: 1.7 }, // the front of a head, a piece of a colossus: lower than the others
};

async function loadStatue(name: string) {
  const [meta, mesh, sdf] = await Promise.all([fetch(`./${name}.json`).then((r) => r.json()), fetchPacked(`./${name}.meshz`), fetchPacked(`./${name}.sdfz`)]);
  if (!mesh || !sdf) throw new Error(`veil: ${name} is not there`);
  const V = meta.vertices as number, I = meta.indices as number;
  const { quant: q, index } = unpackMesh(mesh, V, I);
  const position = new Float32Array(V * 3);
  for (let i = 0; i < V * 3; i++) position[i] = meta.lo[i % 3] + (q[i] / 65535) * (meta.hi[i % 3] - meta.lo[i % 3]);
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(position, 3));
  geometry.setIndex(new BufferAttribute(index, 1));
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  const field: Field = { data: unpackField(sdf, meta.field.dims), dims: meta.field.dims, corner: meta.field.corner, cell: meta.field.cell };
  return { geometry, field, tall: meta.hi[1] as number };
}

// ---- a statue never moves, so what its own shape does to its light is worked out once, at each vertex, from its
// field of distances, and the picture reads it off the mesh (it was 12 looks into the field at every pixel)
const HALF = new Float32Array(65536);
for (let h = 0; h < 65536; h++) {
  const e = (h >> 10) & 31, m = h & 1023;
  HALF[h] = (h & 0x8000 ? -1 : 1) * (e === 0 ? m * 2 ** -24 : e === 31 ? Infinity : (1 + m / 1024) * 2 ** (e - 15));
}
/** The field read at a place (in the statue's own space and units), between its cells as the card reads it */
const fieldAt = (f: Field) => {
  const [nx, ny, nz] = f.dims, d = f.data;
  return (x: number, y: number, z: number) => {
    const u = Math.min(nx - 1, Math.max(0, (x - f.corner[0]) / f.cell - 0.5)), v = Math.min(ny - 1, Math.max(0, (y - f.corner[1]) / f.cell - 0.5)), w = Math.min(nz - 1, Math.max(0, (z - f.corner[2]) / f.cell - 0.5));
    const i = Math.min(nx - 2, u | 0), j = Math.min(ny - 2, v | 0), k = Math.min(nz - 2, w | 0);
    const a = u - i, b = v - j, c = w - k, at = (k * ny + j) * nx + i, up = nx * ny;
    const lo = (HALF[d[at]] * (1 - a) + HALF[d[at + 1]] * a) * (1 - b) + (HALF[d[at + nx]] * (1 - a) + HALF[d[at + nx + 1]] * a) * b;
    const hi = (HALF[d[at + up]] * (1 - a) + HALF[d[at + up + 1]] * a) * (1 - b) + (HALF[d[at + up + nx]] * (1 - a) + HALF[d[at + up + nx + 1]] * a) * b;
    return lo * (1 - c) + hi * c;
  };
};
const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
/** How shut in each vertex is ("shut"): a few steps out along its normal, asking the field how far the nearest
 *  stone is from each. In the open that is the step itself; in a fold or a hollow, less. scale: metres a unit */
export function bakeShut(geometry: BufferGeometry, field: Field, scale: number) {
  const P = geometry.getAttribute("position").array, N = geometry.getAttribute("normal").array, n = P.length / 3;
  const sd = fieldAt(field), shut = new Float32Array(n);
  [0.012, 0.03, 0.06, 0.11, 0.19].forEach((d, i) => {
    const s = d / scale;
    for (let v = 0; v < n; v++) shut[v] += clamp01((d - sd(P[3 * v] + N[3 * v] * s, P[3 * v + 1] + N[3 * v + 1] * s, P[3 * v + 2] + N[3 * v + 2] * s) * scale) / d) * 0.5 ** i;
  });
  geometry.setAttribute("shut", new BufferAttribute(shut, 1));
}
/** How much stone the sun crosses to get to each vertex ("stone", m): from just under the surface, a few steps
 *  towards the sun, counting those in the stone. sun: its direction in the statue's own space. Again when it moves */
export function bakeStone(geometry: BufferGeometry, field: Field, scale: number, sun: number[]) {
  const P = geometry.getAttribute("position").array, N = geometry.getAttribute("normal").array, n = P.length / 3;
  const sd = fieldAt(field), stone = new Float32Array(n), under = 0.006 / scale;
  const depths = [0.008, 0.02, 0.035, 0.055, 0.08, 0.11, 0.15];
  depths.forEach((d, i) => {
    const wide = d - (i ? depths[i - 1] : 0), s = d / scale;
    // (a step is in the stone by as much as the field says it is, measured against the step's own length: counted
    // as in or out, the count jumps where a step crosses the surface, and the statue is banded)
    for (let v = 0; v < n; v++) stone[v] += clamp01((-sd(P[3 * v] - N[3 * v] * under + sun[0] * s, P[3 * v + 1] - N[3 * v + 1] * under + sun[1] * s, P[3 * v + 2] - N[3 * v + 2] * under + sun[2] * s) * scale) / wide + 0.5) * wide;
  });
  const old = geometry.getAttribute("stone") as BufferAttribute | undefined;
  if (old) {
    (old.array as Float32Array).set(stone);
    old.needsUpdate = true;
  } else geometry.setAttribute("stone", new BufferAttribute(stone, 1));
}

const storageTexture = (w: number, h: number) => {
  const t = new StorageTexture(w, h);
  t.format = RGBAFormat;
  t.type = FloatType;
  t.minFilter = t.magFilter = NearestFilter;
  t.generateMipmaps = false;
  return t;
};

/** turns: how a page wants a statue turned, if not as the cast has it */
export async function createRun(renderer: WebGPURenderer, query: URLSearchParams, turns: Record<string, number> = {}) {
  const backend = renderer.backend as unknown as { device?: GPUDevice; get(t: unknown): { texture: GPUTexture } };
  if (!backend.device) throw new Error("the veil needs WebGPU");
  const device = backend.device;

  const names = (query.get("row") ?? "venus,neptune").split(",").filter((n) => n in CAST).slice(0, 3);
  row.period = row.gap * names.length;
  const loaded = await Promise.all(names.map(loadStatue));
  /** The row's statues: where each stands (in the first repeat of the row), how it is turned and scaled */
  const statues = names.map((name, k) => ({ name, x: k * row.gap, z: 0, turn: turns[name] ?? CAST[name].turn, height: CAST[name].height, scale: CAST[name].height / loaded[k].tall, ...loaded[k] }));
  const standing: Standing[] = statues.map((s) => ({ at: [s.x, 0, s.z], scale: s.scale, turn: s.turn, on: true }));

  // ---- the sims: the veil, and one more that keeps the state every lap starts from
  const NX = cloth.nx, NY = cloth.ny;
  const fields = statues.map((s) => s.field);
  const volumes = fieldTextures(device, fields);
  const start = startTextures(device, NX, NY);
  const posTex = storageTexture(NX, NY), norTex = storageTexture(NX, NY);
  renderer.initTexture(posTex);
  renderer.initTexture(norTex);
  const sim = new VeilSim(device, cloth, backend.get(posTex).texture, backend.get(norTex).texture, fields, volumes, start);
  const canon = new VeilSim(device, cloth, backend.get(posTex).texture, backend.get(norTex).texture, fields, volumes, start);
  const lap = makeLap(NX, NY, canon.width);
  const F = lap.frames, P = row.period;
  const drive = (f: number, drawn = 1, drawnNext = drawn) => ({ leads: lap.leads(f, drawn, drawnNext), statues: standing, period: P, lap: lap.seconds, bear: lap.bear(f) });

  // ---- the laps: each begins from the same kept state, and ends steered into it (veil.wgsl, "coming home")
  const state = { age: -1, home: true, baked: false };
  const keepStart = async () => {
    const { pos, vel } = await canon.read();
    start.fill(pos, vel);
    state.age = -1;
  };
  /** From a flat sheet: a moment to gather, `laps` laps with no statues in the way, and where it is then is
   *  the start of every lap */
  const settle = async (laps = 0) => {
    const open = standing.map((s) => ({ ...s, on: false }));
    const pre = Math.round(1.2 / lap.dt);
    const from = -laps * F - pre;
    canon.reset(lap.place(from));
    const drawn = (f: number) => (f - from) / (pre * 0.7);
    for (let f = from; f < 0; f++) {
      canon.time = f * lap.dt;
      canon.advance(lap.dt, { ...drive(f, drawn(f), drawn(f + 1)), statues: open }, false);
      if ((f - from) % 6 === 5) await device.queue.onSubmittedWorkDone();
    }
    await keepStart();
  };
  {
    const kept = query.has("fresh") ? null : await fetchPacked("./start.binz");
    const a = kept && kept.length === 4 * (4 + NX * NY * 6) ? unpackStart(kept) : null;
    if (a && a[0] === NX && a[1] === NY) {
      const n = NX * NY, w = 1 / canon.mass;
      const pos = new Float32Array(n * 4), vel = new Float32Array(n * 4);
      for (let i = 0; i < n; i++) {
        pos.set([a[4 + 3 * i], a[5 + 3 * i], a[6 + 3 * i], w], 4 * i);
        vel.set([a[4 + 3 * (n + i)], a[5 + 3 * (n + i)], a[6 + 3 * (n + i)], 0], 4 * i);
      }
      canon.load(pos, vel);
      start.fill(pos, vel);
      state.baked = true;
    } else {
      console.warn("veil: no kept start for this veil, making one");
      await settle(0);
    }
  }
  /** The veil `steps` frames on from the start of a lap */
  const bring = (steps: number) => {
    if (state.age < 0 || state.age > steps) {
      sim.restore(canon);
      state.age = 0;
    }
    while (state.age < steps) {
      const f = state.age;
      sim.time = f * lap.dt;
      sim.advance(lap.dt, { ...drive(f), home: state.home ? lap.home(f) : undefined, balls: lap.ballsOver(f) }, state.age === steps - 1);
      state.age++;
    }
  };
  /** How far the veil at a lap's end is from the start of the next, m */
  const seam = async () => {
    bring(F);
    const [a, b] = [await sim.read(), await canon.read()];
    let sum = 0, worst = 0;
    for (let i = 0; i < NX * NY; i++) {
      const d = Math.hypot(a.pos[4 * i] - P - b.pos[4 * i], a.pos[4 * i + 1] - b.pos[4 * i + 1], a.pos[4 * i + 2] - b.pos[4 * i + 2]);
      sum += d * d;
      worst = Math.max(worst, d);
    }
    return { rms: Math.sqrt(sum / (NX * NY)), worst };
  };
  return { device, statues, standing, NX, NY, posTex, norTex, sim, canon, lap, F, P, state, settle, bring, seam };
}
export type Run = Awaited<ReturnType<typeof createRun>>;
