// Dissolve: the creature stops, and its flesh turns to liquid from the outside in, the top and the thin parts first;
// what has turned runs down it and pools on the floor. Then the film of that runs backwards: the pool gathers, climbs
// back into it, and it walks on.
//
// The flesh is the skin's own field eaten away (skin.wgsl: field + erode(p), the depth eaten at p by then). Its volume
// is a lattice of particles sampled inside it when it stops; each is set free when the eaten depth reaches it, and is
// then a particle of a liquid (position based fluids, Macklin & Müller 2013: one-sided density constraint, so it
// spreads but never pulls into clumps; cohesion and viscosity for goo). The free particles are drawn into the same
// field as a sum of kernels, so liquid and flesh are one surface. Everything from the stop on is recorded, so going
// back is the same frames in reverse, and ends exactly where it stopped.
import { Matrix4, Quaternion, Vector3 } from "three/webgpu";
import { BODY, type Creature } from "./creature.ts";
import { ground } from "./terrain.ts";

export const melt = {
  auto: true,
  first: 7, // s of walking before the first time
  every: 18, // s of walking between
  hold: 2.5, // s as a pool, then back
  back: 4.5, // s to gather back
  spacing: 0.085, // m between particles
  spread: 1.3, // s for the melt to come down from the top to the floor (the slump carries the rest)
  noise: 0.4, // s of unevenness in when it starts
  rate: 0.09, // m/s eaten
  accel: 0.18, // m/s^2: and faster as it goes
  visc: 0.3,
  cohesion: 8,
  stick: 0.6, // floor friction: what of its move along the floor it loses
  sag: 0.42, // how far down it slumps under its own weight (of its height), and wider to keep its volume
  adhere: 6, // m/s^2: the liquid clings to what is left, so it runs down it and drips only from beneath
  drag: 1.2, // 1/s: and is slowed along it
  smooth: 0.8, // drawn positions pulled to their neighbours' mean (Yu & Turk 2013), so the liquid is not a pile of beads
};

// the unevenness: the same sum of waves as erode() in skin.wgsl
const MW = [
  [3.7, 1.9, -2.3, 0.0, 0.45],
  [-2.1, 4.4, 3.1, 1.3, 0.3],
  [5.3, -2.6, 1.7, 2.1, 0.1],
  [-7.9, -3.1, -6.2, 4.4, 0.0],
];
export function meltWaves() {
  return MW;
}
// depth eaten at local q by melt clock t
export function eaten(x: number, y: number, z: number, t: number, yF: number, yT: number) {
  const hn = Math.min(1, Math.max(0, (y - yF) / (yT - yF)));
  let nz = 0;
  for (const w of MW) nz += Math.sin(x * w[0] + y * w[1] + z * w[2] + w[3]) * w[4];
  const tau = (1 - hn) * melt.spread + (nz * 0.5 + 0.5) * melt.noise;
  const s = Math.max(0, t - tau);
  return melt.rate * s + melt.accel * s * s;
}

// the slump: about the floor, lower by sy and, near the middle, wider by 1/sqrt(sy) (the body's volume kept; the arms
// out along the floor are not pushed out with it), slow at first then giving way
export function sagAt(t: number, over: number) {
  const u = Math.min(1, Math.max(0, t / over));
  return 1 - melt.sag * u * u * (3 - 2 * u);
}

// distance to a round cone (iq), as skin.wgsl
function cone(px: number, py: number, pz: number, c: Float32Array, o: number) {
  const ax = c[o],
    ay = c[o + 1],
    az = c[o + 2],
    r1 = c[o + 3];
  const bx = c[o + 4] - ax,
    by = c[o + 5] - ay,
    bz = c[o + 6] - az,
    r2 = c[o + 7];
  const l2 = bx * bx + by * by + bz * bz;
  if (l2 < 1e-10) return Math.hypot(px - ax, py - ay, pz - az) - Math.max(r1, r2);
  const rr = r1 - r2,
    a2 = l2 - rr * rr,
    il2 = 1 / l2;
  const qx = px - ax,
    qy = py - ay,
    qz = pz - az;
  const y = qx * bx + qy * by + qz * bz,
    z = y - l2;
  const xx = qx * l2 - bx * y,
    xy = qy * l2 - by * y,
    xz = qz * l2 - bz * y;
  const x2 = xx * xx + xy * xy + xz * xz,
    y2 = y * y * l2,
    z2 = z * z * l2;
  const k = Math.sign(rr) * rr * rr * x2;
  if (Math.sign(z) * a2 * z2 > k) return Math.sqrt(x2 + z2) * il2 - r2;
  if (Math.sign(y) * a2 * y2 < k) return Math.sqrt(x2 + y2) * il2 - r1;
  return (Math.sqrt(x2 * a2 * il2) + y * rr) * il2 - r1;
}
// the egg, without its lumps
function egg(x: number, y: number, z: number, r: number[]) {
  const ry = r[1] * (y < 0 ? BODY.flat + (1 - BODY.flat) * Math.min(1, Math.max(0, (y + 0.7 * r[1]) / (1.05 * r[1]))) : 1);
  const a = x / r[0],
    b = y / ry,
    c = z / r[2];
  const k0 = Math.hypot(a, b, c);
  const k1 = Math.hypot(a / r[0], b / ry, c / r[2]) || 1e-6;
  return (k0 * (k0 - 1)) / k1;
}

// the pool: what lies on the floor is drawn as a smooth layer, its thickness the volume of the particles there spread
// over a grid and blurred (a pile two or three particles deep, drawn as particles, is all lumps and holes)
export const POOL = { n: 96, size: 4, min: 0.006 };
const PC = POOL.size / POOL.n;

// the film: what clings to the flesh, its volume spread over a grid round the body and blurred, drawn where there is
// enough of it (a film one particle thick, drawn as particles, is all beads and holes)
export const FILM = { nx: 80, ny: 38, nz: 80, c: 0.04, ox: -1.6, oy: -0.6, oz: -1.6 };

const MAXN = 40;
const TABLE = 1 << 13;

export type Phase = "idle" | "settle" | "melt" | "hold" | "back";

export class Melt {
  phase: Phase = "idle";
  clock = 0; // s in this phase
  t = -1; // melt clock (what the skin is eaten by), < 0 when whole
  wait = melt.first;
  c: Creature;
  // the frozen frame
  pos = new Vector3();
  q = new Quaternion();
  qi = new Quaternion();
  yF = -0.44;
  yT = 0.6;
  rBody = [BODY.rx, BODY.ry, BODY.rz];
  // particles
  n = 0;
  p0 = new Float32Array(0); // local, where it was in the flesh
  rel = new Float32Array(0); // melt clock it is set free at
  x = new Float32Array(0); // world
  v = new Float32Array(0);
  xp = new Float32Array(0);
  free = new Uint8Array(0);
  nb = new Int32Array(0);
  nc = new Uint8Array(0);
  lam = new Float32Array(0);
  rho0 = 1;
  h = 0.14;
  // spatial hash
  cellCount = new Int32Array(TABLE + 1);
  sorted = new Int32Array(0);
  keys = new Int32Array(0);
  // the film
  rec: Float32Array[] = [];
  recT: number[] = [];
  xs = new Float32Array(0); // world, smoothed: what is drawn and recorded
  local = new Float32Array(0); // what is drawn: free particles in the body's frame
  weight = new Float32Array(0); // and how much each is there yet (it comes out of the flesh over a moment)
  // the flesh as it was, on the lattice (rest frame, body local), for the liquid to run over
  L = new Float32Array(0);
  lo = [0, 0, 0];
  dims = [0, 0, 0];
  // the chains as they stood (world, and body local), to slump them
  restW: Float32Array[] = [];
  restL: Float32Array[] = [];
  sy = 1;
  floorY = new Float32Array(POOL.n * POOL.n); // the floor under each cell, body local y
  poolMap = new Float32Array(POOL.n * POOL.n * 2); // floor y, and the layer's thickness less POOL.min (for the GPU)
  thick = new Float32Array(POOL.n * POOL.n);
  M = new Float32Array(9); // world -> body local, rotation
  tv = new Vector3();
  nDraw = 0;
  last = 0; // index of the frame shown when going back
  stats = { ms: 0, free: 0 };
  savedPause = 0;

  constructor(c: Creature) {
    this.c = c;
  }

  get frozen() {
    return this.phase === "melt" || this.phase === "hold" || this.phase === "back";
  }

  trigger() {
    if (this.phase === "idle") this.begin();
    else if (this.phase === "hold") this.goBack();
  }

  begin() {
    this.phase = "settle";
    this.clock = 0;
    this.savedPause = this.c.pause;
    this.c.pause = 1e9;
  }

  // called each frame before the creature steps; capData is the skin's last cones, in the body's frame
  update(dt: number, capData: Float32Array, nCaps: number) {
    this.clock += dt;
    if (this.phase === "idle") {
      if (melt.auto) {
        this.wait -= dt;
        if (this.wait <= 0) this.begin();
      }
      return;
    }
    if (this.phase === "settle") {
      // let it come to a stand, its swinging arms down
      const swinging = this.c.legs.some((l) => l.swing && !l.away);
      if ((!swinging && this.clock > 0.3) || this.clock > 1.2) this.freeze(capData, nCaps);
      return;
    }
    const t0 = performance.now();
    if (this.phase === "hold" && this.clock > 1) {
      // settled: a pool, still (nothing to step or record, the film goes back from here), until it is time or asked
      if (melt.auto && this.clock > melt.hold) this.goBack();
      this.stats.ms = performance.now() - t0;
      return;
    } else if (this.phase === "melt" || this.phase === "hold") {
      this.t += dt;
      this.step(dt);
      this.rec.push(this.xs.slice());
      this.recT.push(this.t);
      if (this.phase === "melt" && this.t > this.tEnd) {
        this.phase = "hold";
        this.clock = 0;
      }
      if (this.phase === "hold" && this.clock > melt.hold && melt.auto) this.goBack();
    } else if (this.phase === "back") {
      const u = Math.min(1, this.clock / melt.back);
      // slow to start, slow to end: the pool stirs, and it settles into itself
      const e = u * u * (3 - 2 * u);
      const N = this.rec.length - 1;
      const f = N * (1 - e);
      const i = Math.min(N - 1, Math.floor(f)),
        w = f - i;
      const A = this.rec[i],
        B = this.rec[i + 1];
      for (let k = 0; k < this.x.length; k++) this.x[k] = this.xs[k] = A[k] + (B[k] - A[k]) * w;
      this.t = this.recT[i] + (this.recT[i + 1] - this.recT[i]) * w;
      for (let k = 0; k < this.n; k++) this.free[k] = this.rel[k] <= this.t ? 1 : 0;
      if (u >= 1) this.end();
    }
    this.slump();
    this.toLocal();
    this.stats.ms = performance.now() - t0;
  }

  tEnd = 0;
  freeze(cd: Float32Array, nCaps: number) {
    const c = this.c;
    this.pos.copy(c.pos);
    this.q.copy(c.q);
    this.qi.copy(c.q).invert();
    const e = new Matrix4().makeRotationFromQuaternion(this.qi).elements; // column major
    this.M.set([e[0], e[4], e[8], e[1], e[5], e[9], e[2], e[6], e[10]]);
    this.rBody = [cd[0], cd[1], cd[2]];
    this.Rb = Math.max(cd[0], cd[2]) * 1.15;
    this.yF = new Vector3(0, ground(c.pos.x, c.pos.z) - c.pos.y, 0).applyQuaternion(this.qi).y;
    this.yT = cd[1] * 1.08;
    // the flesh on a lattice: the union of the egg and the cones
    const s = melt.spacing;
    const lo = [-2, this.yF - 0.1, -2],
      dims = [Math.ceil(4 / s), Math.ceil((this.yT - lo[1] + 0.1) / s), Math.ceil(4 / s)];
    const L = new Float32Array(dims[0] * dims[1] * dims[2]).fill(1e3);
    const at = (i: number, j: number, k: number) => i + dims[0] * (j + dims[1] * k);
    const raster = (bl: number[], bh: number[], d: (x: number, y: number, z: number) => number) => {
      const i0 = Math.max(0, Math.floor((bl[0] - lo[0]) / s)),
        i1 = Math.min(dims[0] - 1, Math.ceil((bh[0] - lo[0]) / s));
      const j0 = Math.max(0, Math.floor((bl[1] - lo[1]) / s)),
        j1 = Math.min(dims[1] - 1, Math.ceil((bh[1] - lo[1]) / s));
      const k0 = Math.max(0, Math.floor((bl[2] - lo[2]) / s)),
        k1 = Math.min(dims[2] - 1, Math.ceil((bh[2] - lo[2]) / s));
      for (let k = k0; k <= k1; k++)
        for (let j = j0; j <= j1; j++)
          for (let i = i0; i <= i1; i++) {
            const g = at(i, j, k);
            const v = d(lo[0] + i * s, lo[1] + j * s, lo[2] + k * s);
            if (v < L[g]) L[g] = v;
          }
    };
    const R = this.rBody;
    const M = 0.25; // past the surface too: the liquid runs over it
    raster([-R[0] - M, -R[1] - M, -R[2] - M], [R[0] + M, R[1] * 1.05 + M, R[2] + M], (x, y, z) => egg(x, y, z, R));
    for (let k = 1; k < nCaps; k++) {
      const o = k * 16;
      if (cd[o + 14] !== 0) continue;
      const r = Math.max(cd[o + 3], cd[o + 7]) + M;
      raster(
        [Math.min(cd[o], cd[o + 4]) - r, Math.min(cd[o + 1], cd[o + 5]) - r, Math.min(cd[o + 2], cd[o + 6]) - r],
        [Math.max(cd[o], cd[o + 4]) + r, Math.max(cd[o + 1], cd[o + 5]) + r, Math.max(cd[o + 2], cd[o + 6]) + r],
        (x, y, z) => cone(x, y, z, cd, o),
      );
    }
    this.L = L;
    this.lo = lo;
    this.dims = dims;
    this.restW = c.chains.map((ch) => ch.draw.slice());
    this.restL = c.chains.map((ch) => {
      const out = new Float32Array(ch.draw.length);
      const v = new Vector3();
      for (let i = 0; i < ch.n; i++) {
        v.set(ch.draw[i * 3] - c.pos.x, ch.draw[i * 3 + 1] - c.pos.y, ch.draw[i * 3 + 2] - c.pos.z).applyQuaternion(this.qi);
        out[i * 3] = v.x;
        out[i * 3 + 1] = v.y;
        out[i * 3 + 2] = v.z;
      }
      return out;
    });
    this.sy = 1;
    // the floor under the pool's cells, in the body's frame
    {
      const w = new Vector3();
      for (let k = 0; k < POOL.n; k++)
        for (let i = 0; i < POOL.n; i++) {
          const lx = -POOL.size / 2 + (i + 0.5) * PC,
            lz = -POOL.size / 2 + (k + 0.5) * PC;
          let ly = this.yF;
          for (let it = 0; it < 3; it++) {
            w.set(lx, ly, lz).applyQuaternion(this.q).add(this.pos);
            w.set(w.x, ground(w.x, w.z), w.z).sub(this.pos).applyQuaternion(this.qi);
            ly = w.y;
          }
          this.floorY[i + POOL.n * k] = ly;
        }
    }
    let rs = 9;
    const rnd = () => (rs = (rs * 16807) % 2147483647) / 2147483647 - 0.5;
    const pts: number[] = [],
      deps: number[] = [];
    for (let k = 0; k < dims[2]; k++)
      for (let j = 0; j < dims[1]; j++)
        for (let i = 0; i < dims[0]; i++) {
          const d = L[at(i, j, k)];
          if (d > -0.25 * s) continue;
          pts.push(lo[0] + (i + rnd() * 0.3) * s, lo[1] + (j + rnd() * 0.3) * s, lo[2] + (k + rnd() * 0.3) * s);
          deps.push(-d);
        }
    const n = (this.n = deps.length);
    this.p0 = new Float32Array(pts);
    this.rel = new Float32Array(n);
    this.x = new Float32Array(n * 3);
    this.v = new Float32Array(n * 3);
    this.xs = new Float32Array(n * 3);
    this.xp = new Float32Array(n * 3);
    this.free = new Uint8Array(n);
    this.nb = new Int32Array(n * MAXN);
    this.nc = new Uint8Array(n);
    this.lam = new Float32Array(n);
    this.sorted = new Int32Array(n);
    this.keys = new Int32Array(n);
    this.local = new Float32Array(n * 3);
    this.weight = new Float32Array(n);
    // when each is set free: once the depth eaten has passed it, so it is born outside what is left (the liquid's
    // kernel is wider than the gap, so it still covers the cut)
    this.tEnd = 0;
    for (let i = 0; i < n; i++) {
      const want = deps[i] + 0.5 * s;
      let a = 0,
        b = 30;
      for (let it = 0; it < 30; it++) {
        const m = (a + b) / 2;
        if (eaten(pts[i * 3], pts[i * 3 + 1], pts[i * 3 + 2], m, this.yF, this.yT) >= want) b = m;
        else a = m;
      }
      this.rel[i] = b;
      this.tEnd = Math.max(this.tEnd, b);
      this.world(i);
    }
    this.xs.set(this.x);
    this.tEnd += 0.4;
    // rest density of the lattice
    this.h = 1.75 * s;
    let rho = 0;
    for (let k = -2; k <= 2; k++) for (let j = -2; j <= 2; j++) for (let i = -2; i <= 2; i++) rho += this.W(Math.hypot(i, j, k) * s);
    this.rho0 = rho;
    this.rec = [this.xs.slice()];
    this.recT = [0];
    this.t = 0;
    this.phase = "melt";
    this.clock = 0;
  }

  // body local, rest -> slumped, in place: y about the floor by sy, xz out by 1 + b exp(-(r/Rb)^2)
  get sagB() {
    return 1 / Math.sqrt(this.sy) - 1;
  }
  Rb = 0.7;
  sag(v: Vector3) {
    const r = Math.hypot(v.x, v.z) / this.Rb;
    const S = 1 + this.sagB * Math.exp(-r * r);
    return v.set(v.x * S, this.yF + (v.y - this.yF) * this.sy, v.z * S);
  }
  // and back (r S(r) only grows with r, and r = r'/S(r) closes in fast)
  unsag(v: Vector3) {
    const b = this.sagB,
      rb = this.Rb;
    const r1 = Math.hypot(v.x, v.z);
    let r = r1;
    for (let it = 0; it < 4; it++) r = r1 / (1 + b * Math.exp(-(r / rb) * (r / rb)));
    const k = r1 > 1e-9 ? r / r1 : 1;
    return v.set(v.x * k, this.yF + (v.y - this.yF) / this.sy, v.z * k);
  }

  // p0 of particle i into the world, where the slumped flesh has carried it
  world(i: number) {
    const v = this.sag(new Vector3(this.p0[i * 3], this.p0[i * 3 + 1], this.p0[i * 3 + 2]))
      .applyQuaternion(this.q)
      .add(this.pos);
    this.x[i * 3] = v.x;
    this.x[i * 3 + 1] = v.y;
    this.x[i * 3 + 2] = v.z;
  }

  W(r: number) {
    const h = this.h;
    if (r >= h) return 0;
    const d = h * h - r * r;
    return (315 / (64 * Math.PI * h ** 9)) * d * d * d;
  }

  // what is left of the flesh at a world point, for the liquid to run over: the lattice (egg and arms) where the
  // slumped flesh came from, eaten
  solid(x: number, y: number, z: number) {
    const M = this.M,
      dx = x - this.pos.x,
      dy = y - this.pos.y,
      dz = z - this.pos.z;
    const u = this.unsag(this.tv.set(M[0] * dx + M[1] * dy + M[2] * dz, M[3] * dx + M[4] * dy + M[5] * dz, M[6] * dx + M[7] * dy + M[8] * dz));
    const vx = u.x,
      vy = u.y,
      vz = u.z;
    const s = melt.spacing,
      D = this.dims;
    const fx = (vx - this.lo[0]) / s,
      fy = (vy - this.lo[1]) / s,
      fz = (vz - this.lo[2]) / s;
    const i = Math.floor(fx),
      j = Math.floor(fy),
      k = Math.floor(fz);
    if (i < 0 || j < 0 || k < 0 || i >= D[0] - 1 || j >= D[1] - 1 || k >= D[2] - 1) return 1;
    const a = fx - i,
      b = fy - j,
      c = fz - k;
    const L = this.L,
      sj = D[0],
      sk = D[0] * D[1];
    const g = i + sj * j + sk * k;
    const l00 = L[g] + (L[g + 1] - L[g]) * a,
      l10 = L[g + sj] + (L[g + sj + 1] - L[g + sj]) * a,
      l01 = L[g + sk] + (L[g + sk + 1] - L[g + sk]) * a,
      l11 = L[g + sj + sk] + (L[g + sj + sk + 1] - L[g + sj + sk]) * a;
    const d = l00 + (l10 - l00) * b + (l01 - l00 + (l11 - l01 - l10 + l00) * b) * c;
    return Math.min(1, d) * this.sy + eaten(vx, vy, vz, this.t, this.yF, this.yT);
  }

  // the chains slumped with the flesh (the skin and the tubes are built from them)
  slump() {
    this.sy = sagAt(this.t, 0.85 * this.tEnd);
    const v = new Vector3();
    this.c.chains.forEach((ch, ci) => {
      const r = this.restL[ci];
      if (!r) return;
      for (let i = 0; i < ch.n; i++) {
        this.sag(v.set(r[i * 3], r[i * 3 + 1], r[i * 3 + 2]))
          .applyQuaternion(this.q)
          .add(this.pos);
        ch.draw[i * 3] = v.x;
        ch.draw[i * 3 + 1] = v.y;
        ch.draw[i * 3 + 2] = v.z;
      }
    });
  }

  step(dt: number) {
    const n = this.n,
      x = this.x,
      v = this.v,
      xp = this.xp,
      fr = this.free,
      h = this.h,
      s = melt.spacing;
    for (let i = 0; i < n; i++) {
      if (fr[i] || this.rel[i] > this.t) continue;
      fr[i] = 1;
      this.world(i);
      v[i * 3] = v[i * 3 + 1] = v[i * 3 + 2] = 0;
    }
    let nf = 0;
    for (let i = 0; i < n; i++) {
      if (!fr[i]) {
        xp[i * 3] = x[i * 3];
        xp[i * 3 + 1] = x[i * 3 + 1];
        xp[i * 3 + 2] = x[i * 3 + 2];
        continue;
      }
      nf++;
      v[i * 3 + 1] -= 9.81 * dt;
      for (let d = 0; d < 3; d++) xp[i * 3 + d] = x[i * 3 + d] + v[i * 3 + d] * dt;
    }
    this.stats.free = nf;
    // neighbours, from a hash of cells h wide
    const key = (px: number, py: number, pz: number) => {
      const i = Math.floor(px / h),
        j = Math.floor(py / h),
        k = Math.floor(pz / h);
      return ((i * 73856093) ^ (j * 19349663) ^ (k * 83492791)) & (TABLE - 1);
    };
    const cc = this.cellCount;
    cc.fill(0);
    for (let i = 0; i < n; i++) {
      if (!fr[i]) continue;
      const kk = key(xp[i * 3], xp[i * 3 + 1], xp[i * 3 + 2]);
      this.keys[i] = kk;
      cc[kk + 1]++;
    }
    for (let k = 0; k < TABLE; k++) cc[k + 1] += cc[k];
    const fill = cc.slice(0, TABLE);
    for (let i = 0; i < n; i++) if (fr[i]) this.sorted[fill[this.keys[i]]++] = i;
    const nb = this.nb,
      nc = this.nc,
      h2 = h * h;
    const seen = new Int32Array(27);
    for (let i = 0; i < n; i++) {
      if (!fr[i]) continue;
      let m = 0,
        ns = 0;
      const px = xp[i * 3],
        py = xp[i * 3 + 1],
        pz = xp[i * 3 + 2];
      const ci = Math.floor(px / h),
        cj = Math.floor(py / h),
        ck = Math.floor(pz / h);
      for (let dk = -1; dk <= 1; dk++)
        for (let dj = -1; dj <= 1; dj++)
          for (let di = -1; di <= 1; di++) {
            const kk = (((ci + di) * 73856093) ^ ((cj + dj) * 19349663) ^ ((ck + dk) * 83492791)) & (TABLE - 1);
            let dup = false;
            for (let q = 0; q < ns; q++) if (seen[q] === kk) dup = true;
            if (dup) continue;
            seen[ns++] = kk;
            for (let a = cc[kk]; a < cc[kk + 1]; a++) {
              const j = this.sorted[a];
              if (j === i) continue;
              const dx = xp[j * 3] - px,
                dy = xp[j * 3 + 1] - py,
                dz = xp[j * 3 + 2] - pz;
              if (dx * dx + dy * dy + dz * dz < h2 && m < MAXN) nb[i * MAXN + m++] = j;
            }
          }
      nc[i] = m;
    }
    // density, one-sided
    const k6 = 315 / (64 * Math.PI * h ** 9),
      kg = -45 / (Math.PI * h ** 6);
    const lam = this.lam,
      r0 = this.rho0;
    for (let it = 0; it < 3; it++) {
      for (let i = 0; i < n; i++) {
        if (!fr[i]) continue;
        let rho = k6 * h2 * h2 * h2,
          gx = 0,
          gy = 0,
          gz = 0,
          g2 = 0;
        for (let a = 0; a < nc[i]; a++) {
          const j = nb[i * MAXN + a];
          const dx = xp[i * 3] - xp[j * 3],
            dy = xp[i * 3 + 1] - xp[j * 3 + 1],
            dz = xp[i * 3 + 2] - xp[j * 3 + 2];
          const r2 = dx * dx + dy * dy + dz * dz;
          if (r2 >= h2) continue;
          const d = h2 - r2;
          rho += k6 * d * d * d;
          const r = Math.sqrt(r2) || 1e-6;
          const w = (kg * (h - r) * (h - r)) / r / r0;
          gx += w * dx;
          gy += w * dy;
          gz += w * dz;
          g2 += w * w * r2;
        }
        const C = rho / r0 - 1;
        lam[i] = C > 0 ? -C / (g2 + gx * gx + gy * gy + gz * gz + 1e2) : 0;
      }
      for (let i = 0; i < n; i++) {
        if (!fr[i]) continue;
        let ox = 0,
          oy = 0,
          oz = 0;
        for (let a = 0; a < nc[i]; a++) {
          const j = nb[i * MAXN + a];
          const dx = xp[i * 3] - xp[j * 3],
            dy = xp[i * 3 + 1] - xp[j * 3 + 1],
            dz = xp[i * 3 + 2] - xp[j * 3 + 2];
          const r2 = dx * dx + dy * dy + dz * dz;
          if (r2 >= h2) continue;
          const r = Math.sqrt(r2) || 1e-6;
          const w = ((lam[i] + lam[j]) * kg * (h - r) * (h - r)) / r / r0;
          ox += w * dx;
          oy += w * dy;
          oz += w * dz;
        }
        xp[i * 3] += ox;
        xp[i * 3 + 1] += oy;
        xp[i * 3 + 2] += oz;
      }
      // the floor, and what is left of it to run down
      const rc = 0.45 * s;
      for (let i = 0; i < n; i++) {
        if (!fr[i]) continue;
        const px = xp[i * 3],
          pz = xp[i * 3 + 2];
        const g = ground(px, pz) + rc;
        if (xp[i * 3 + 1] < g) {
          xp[i * 3 + 1] = g;
          // sticky: what touches the floor keeps part of where it was
          xp[i * 3] = px + (x[i * 3] - px) * melt.stick;
          xp[i * 3 + 2] = pz + (x[i * 3 + 2] - pz) * melt.stick;
        }
        const py = xp[i * 3 + 1];
        const d = this.solid(xp[i * 3], py, xp[i * 3 + 2]);
        if (d < rc) {
          const e = 0.01;
          const gx = this.solid(xp[i * 3] + e, py, xp[i * 3 + 2]) - d,
            gy = this.solid(xp[i * 3], py + e, xp[i * 3 + 2]) - d,
            gz = this.solid(xp[i * 3], py, xp[i * 3 + 2] + e) - d;
          const gl = Math.hypot(gx, gy, gz) || 1;
          // moved out with where it was too, so the push is not speed
          const push = Math.min(rc - d, 0.05);
          for (const [dd, gg] of [
            [0, gx],
            [1, gy],
            [2, gz],
          ]) {
            xp[i * 3 + dd] += (gg / gl) * push;
            x[i * 3 + dd] += (gg / gl) * push;
          }
        }
        // kept inside the skin's grid
        const ox = xp[i * 3] - this.pos.x,
          oz = xp[i * 3 + 2] - this.pos.z;
        const rr = Math.hypot(ox, oz);
        if (rr > 1.8) {
          xp[i * 3] = x[i * 3] = this.pos.x + (ox / rr) * 1.8;
          xp[i * 3 + 2] = x[i * 3 + 2] = this.pos.z + (oz / rr) * 1.8;
        }
      }
    }
    // velocity; viscosity (XSPH) and cohesion pull it toward its neighbours
    for (let i = 0; i < n; i++) {
      if (!fr[i]) continue;
      for (let d = 0; d < 3; d++) v[i * 3 + d] = (xp[i * 3 + d] - x[i * 3 + d]) / dt;
      const sp = Math.hypot(v[i * 3], v[i * 3 + 1], v[i * 3 + 2]);
      if (sp > 2.5) for (let d = 0; d < 3; d++) v[i * 3 + d] *= 2.5 / sp;
      // a film on what is left: pulled onto it and slowed along it, so it runs down it and lets go only where the
      // flesh turns under it (where gravity's pull off it beats the cling)
      const px = xp[i * 3],
        py = xp[i * 3 + 1],
        pz = xp[i * 3 + 2];
      const d = this.solid(px, py, pz);
      if (d < 0.45 * s + 0.8 * s) {
        const e = 0.02;
        let nx = this.solid(px + e, py, pz) - d,
          ny = this.solid(px, py + e, pz) - d,
          nz = this.solid(px, py, pz + e) - d;
        const nl = Math.hypot(nx, ny, nz) || 1;
        nx /= nl;
        ny /= nl;
        nz /= nl;
        const vn = v[i * 3] * nx + v[i * 3 + 1] * ny + v[i * 3 + 2] * nz;
        const k = Math.exp(-melt.drag * dt);
        const a = melt.adhere * dt;
        v[i * 3] = (v[i * 3] - vn * nx) * k + (vn - a) * nx;
        v[i * 3 + 1] = (v[i * 3 + 1] - vn * ny) * k + (vn - a) * ny;
        v[i * 3 + 2] = (v[i * 3 + 2] - vn * nz) * k + (vn - a) * nz;
      }
    }
    const vn = v.slice();
    for (let i = 0; i < n; i++) {
      if (!fr[i]) continue;
      let ax = 0,
        ay = 0,
        az = 0,
        ws = 0,
        cx = 0,
        cy = 0,
        cz = 0;
      for (let a = 0; a < nc[i]; a++) {
        const j = nb[i * MAXN + a];
        const dx = xp[j * 3] - xp[i * 3],
          dy = xp[j * 3 + 1] - xp[i * 3 + 1],
          dz = xp[j * 3 + 2] - xp[i * 3 + 2];
        const r = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1e-6;
        const w = 1 - r / h;
        ax += w * (vn[j * 3] - vn[i * 3]);
        ay += w * (vn[j * 3 + 1] - vn[i * 3 + 1]);
        az += w * (vn[j * 3 + 2] - vn[i * 3 + 2]);
        ws += w;
        // cohesion: past the rest spacing, pulled together
        const pull = r > s ? Math.sin((Math.PI * (r - s)) / (h - s)) : 0;
        cx += (pull * dx) / r;
        cy += (pull * dy) / r;
        cz += (pull * dz) / r;
      }
      if (ws > 0) {
        const k = melt.visc / Math.max(1, ws * 0.25);
        v[i * 3] += ax * k;
        v[i * 3 + 1] += ay * k;
        v[i * 3 + 2] += az * k;
      }
      const kc = melt.cohesion * dt * s;
      v[i * 3] += cx * kc;
      v[i * 3 + 1] += cy * kc;
      v[i * 3 + 2] += cz * kc;
      // goo: it loses speed
      const damp = Math.exp(-1.2 * dt);
      for (let d = 0; d < 3; d++) {
        v[i * 3 + d] *= damp;
        x[i * 3 + d] = xp[i * 3 + d];
      }
    }
    // what is drawn: each pulled toward its neighbours' weighted mean, twice
    const xs = this.xs,
      lb = melt.smooth;
    xs.set(x);
    this.smoothOnce(x, xs, lb);
    const tmp = xs.slice();
    this.smoothOnce(tmp, xs, lb);
  }

  smoothOnce(x: Float32Array, xs: Float32Array, lb: number) {
    const n = this.n,
      fr = this.free,
      nb = this.nb,
      nc = this.nc,
      h2 = this.h * this.h;
    for (let i = 0; i < n; i++) {
      if (!fr[i] || nc[i] === 0) continue;
      let sx = 0,
        sy = 0,
        sz = 0,
        ws = 0;
      for (let a = 0; a < nc[i]; a++) {
        const j = nb[i * MAXN + a];
        const dx = x[j * 3] - x[i * 3],
          dy = x[j * 3 + 1] - x[i * 3 + 1],
          dz = x[j * 3 + 2] - x[i * 3 + 2];
        const u = 1 - (dx * dx + dy * dy + dz * dz) / h2;
        if (u <= 0) continue;
        const w = u * u * u;
        sx += w * dx;
        sy += w * dy;
        sz += w * dz;
        ws += w;
      }
      // with itself in the mean, so a lone pair does not fall into one point
      const k = lb / (ws + 1);
      xs[i * 3] += sx * k;
      xs[i * 3 + 1] += sy * k;
      xs[i * 3 + 2] += sz * k;
    }
  }

  goBack() {
    this.phase = "back";
    this.clock = 0;
  }

  end() {
    // the chains as they stood, exactly
    this.c.chains.forEach((ch, ci) => this.restW[ci] && ch.draw.set(this.restW[ci]));
    this.restW = [];
    this.restL = [];
    this.sy = 1;
    this.phase = "idle";
    this.clock = 0;
    this.t = -1;
    this.nDraw = 0;
    this.rec = [];
    this.recT = [];
    this.wait = melt.every;
    this.c.pause = 0.3;
  }

  // the floor under a body-local xz
  floorAt(x: number, z: number) {
    const N = POOL.n;
    const fx = Math.min(N - 1.001, Math.max(0, (x + POOL.size / 2) / PC - 0.5)),
      fz = Math.min(N - 1.001, Math.max(0, (z + POOL.size / 2) / PC - 0.5));
    const i = Math.floor(fx),
      k = Math.floor(fz),
      a = fx - i,
      b = fz - k;
    const F = this.floorY,
      g = i + N * k;
    return (F[g] * (1 - a) + F[g + 1] * a) * (1 - b) + (F[g + N] * (1 - a) + F[g + N + 1] * a) * b;
  }

  // the free particles in the body's frame: those up in the air or on the flesh as drops, those in the layer on the
  // floor into the pool's map (between, some of each). Which is which is judged against the layer itself, found
  // first from what lies lowest, so a pile three deep is all pool and a film on the flesh above it is not.
  toLocal() {
    const v = new Vector3();
    const s = melt.spacing,
      L = this.local,
      W = this.weight;
    const hps = this.hps.length === this.n ? this.hps : (this.hps = new Float32Array(this.n));
    const idx = this.idx.length === this.n ? this.idx : (this.idx = new Int32Array(this.n));
    let m = 0;
    for (let i = 0; i < this.n; i++) {
      if (!this.free[i]) continue;
      v.set(this.xs[i * 3] - this.pos.x, this.xs[i * 3 + 1] - this.pos.y, this.xs[i * 3 + 2] - this.pos.z).applyQuaternion(this.qi);
      L[m * 3] = v.x;
      L[m * 3 + 1] = v.y;
      L[m * 3 + 2] = v.z;
      const a = Math.min(1, Math.max(0, (this.t - this.rel[i]) / 0.5));
      W[m] = a * a * (3 - 2 * a); // born
      hps[m] = v.y - this.floorAt(v.x, v.z);
      idx[m] = i;
      m++;
    }
    this.nDraw = m;
    const share = this.share.length === this.n ? this.share : (this.share = new Float32Array(this.n));
    // the layer as the lowest make it
    for (let k = 0; k < m; k++) share[k] = hps[k] < 2.5 * s ? 1 : 0;
    this.splat(share);
    const th = this.thick;
    const N = POOL.n;
    // then all that lies within it, or just above
    for (let k = 0; k < m; k++) {
      const fx = Math.min(N - 1, Math.max(0, Math.round((L[k * 3] + POOL.size / 2) / PC - 0.5))),
        fz = Math.min(N - 1, Math.max(0, Math.round((L[k * 3 + 2] + POOL.size / 2) / PC - 0.5)));
      const top = th[fx + N * fz];
      const u = Math.min(1, Math.max(0, (hps[k] - top - 0.5 * s) / s));
      share[k] = 1 - u * u * (3 - 2 * u);
    }
    this.splat(share);
    // what is not in the pool and clings to the flesh goes into the film; the rest are drops
    const fs = this.fshare.length === this.n ? this.fshare : (this.fshare = new Float32Array(this.n));
    const X = this.xs;
    for (let k = 0; k < m; k++) {
      const i = idx[k];
      const d = this.solid(X[i * 3], X[i * 3 + 1], X[i * 3 + 2]);
      // (a few deep: liquid piled on the liquid on the flesh is film too)
      const u = Math.min(1, Math.max(0, (d - 1.5 * s) / (1.5 * s)));
      const f = (1 - u * u * (3 - 2 * u)) * (1 - share[k]);
      fs[k] = f * W[k];
      W[k] *= 1 - share[k] - f;
    }
    this.filmSplat(fs);
    const pm = this.poolMap;
    for (let g = 0; g < N * N; g++) {
      pm[g * 2] = this.floorY[g];
      pm[g * 2 + 1] = th[g] - POOL.min;
    }
  }
  hps = new Float32Array(0);
  share = new Float32Array(0);
  idx = new Int32Array(0);
  fshare = new Float32Array(0);
  film = new Float32Array(FILM.nx * FILM.ny * FILM.nz);
  filmTmp = new Float32Array(FILM.nx * FILM.ny * FILM.nz);
  filmBox = [0, -1, 0, 0, 0, 0]; // cells with film: k0, k1 (z, the slowest), i0, i1, j0, j1
  filmOn = false;

  // the clinging particles' volume into the film grid, blurred, only over the box they are in
  filmSplat(share: Float32Array) {
    const F = FILM,
      g = this.film,
      tmp = this.filmTmp,
      L = this.local,
      W = this.weight,
      s = melt.spacing;
    const sl = F.nx * F.ny;
    const b = this.filmBox;
    if (b[1] >= b[0]) g.fill(0, b[0] * sl, (b[1] + 1) * sl);
    const vol = (s * s * s) / (F.c * F.c * F.c);
    let i0 = 1e9,
      i1 = -1,
      j0 = 1e9,
      j1 = -1,
      k0 = 1e9,
      k1 = -1;
    for (let k = 0; k < this.nDraw; k++) {
      const w = share[k] * vol;
      if (w <= 0.001) continue;
      const fx = (L[k * 3] - F.ox) / F.c - 0.5,
        fy = (L[k * 3 + 1] - F.oy) / F.c - 0.5,
        fz = (L[k * 3 + 2] - F.oz) / F.c - 0.5;
      const i = Math.floor(fx),
        j = Math.floor(fy),
        kk = Math.floor(fz);
      if (i < 4 || j < 4 || kk < 4 || i >= F.nx - 5 || j >= F.ny - 5 || kk >= F.nz - 5) continue;
      const a = fx - i,
        bb = fy - j,
        c = fz - kk;
      const o = i + F.nx * j + sl * kk;
      g[o] += w * (1 - a) * (1 - bb) * (1 - c);
      g[o + 1] += w * a * (1 - bb) * (1 - c);
      g[o + F.nx] += w * (1 - a) * bb * (1 - c);
      g[o + F.nx + 1] += w * a * bb * (1 - c);
      g[o + sl] += w * (1 - a) * (1 - bb) * c;
      g[o + sl + 1] += w * a * (1 - bb) * c;
      g[o + sl + F.nx] += w * (1 - a) * bb * c;
      g[o + sl + F.nx + 1] += w * a * bb * c;
      if (i < i0) i0 = i;
      if (i > i1) i1 = i;
      if (j < j0) j0 = j;
      if (j > j1) j1 = j;
      if (kk < k0) k0 = kk;
      if (kk > k1) k1 = kk;
    }
    this.filmOn = i1 >= 0;
    if (!this.filmOn) {
      this.filmBox = [0, -1, 0, 0, 0, 0];
      return;
    }
    // the box, with room for the blur
    i0 = Math.max(0, i0 - 3);
    i1 = Math.min(F.nx - 1, i1 + 4);
    j0 = Math.max(0, j0 - 3);
    j1 = Math.min(F.ny - 1, j1 + 4);
    k0 = Math.max(0, k0 - 3);
    k1 = Math.min(F.nz - 1, k1 + 4);
    this.filmBox = [k0, k1, i0, i1, j0, j1];
    tmp.fill(0, (k0 - 1) * sl, (k1 + 2) * sl);
    // blurred: a box of three, three times, along each axis (near a Gaussian of 1.4 cells)
    const along = (src: Float32Array, dst: Float32Array, st: number) => {
      for (let kk = k0; kk <= k1; kk++)
        for (let j = j0; j <= j1; j++)
          for (let i = i0; i <= i1; i++) {
            const o = i + F.nx * j + sl * kk;
            dst[o] = (src[o - st] + src[o] + src[o + st]) / 3;
          }
    };
    for (let p = 0; p < 3; p++) {
      // the box is at least a cell in from every edge, so o +- st stays inside, and what is round it is empty
      along(g, tmp, 1);
      along(tmp, g, F.nx);
      along(g, tmp, sl);
      g.set(tmp.subarray(k0 * sl, (k1 + 1) * sl), k0 * sl);
    }
  }
  blurTmp = new Float32Array(POOL.n * POOL.n);

  // the volume of the drawn particles, each by its share (and how far out it is), into the thickness map, blurred
  // (three box passes each way: near a Gaussian ~9 cm wide)
  splat(share: Float32Array) {
    const N = POOL.n,
      th = this.thick,
      L = this.local,
      W = this.weight,
      s = melt.spacing;
    th.fill(0);
    const vol = (s * s * s) / (PC * PC);
    for (let k = 0; k < this.nDraw; k++) {
      const w = share[k] * W[k] * vol;
      if (w <= 0) continue;
      const fx = (L[k * 3] + POOL.size / 2) / PC - 0.5,
        fz = (L[k * 3 + 2] + POOL.size / 2) / PC - 0.5;
      const ci = Math.floor(fx),
        ck = Math.floor(fz);
      if (ci < 0 || ck < 0 || ci >= N - 1 || ck >= N - 1) continue;
      const ax = fx - ci,
        az = fz - ck,
        g = ci + N * ck;
      th[g] += w * (1 - ax) * (1 - az);
      th[g + 1] += w * ax * (1 - az);
      th[g + N] += w * (1 - ax) * az;
      th[g + N + 1] += w * ax * az;
    }
    const tmp = this.blurTmp;
    const box = (src: Float32Array, dst: Float32Array, step: number, along: number) => {
      const r = 2;
      for (let o = 0; o < N; o++)
        for (let i = 0; i < N; i++) {
          let acc = 0;
          for (let d = -r; d <= r; d++) acc += src[o * along + Math.min(N - 1, Math.max(0, i + d)) * step];
          dst[o * along + i * step] = acc / (2 * r + 1);
        }
    };
    for (let p = 0; p < 3; p++) {
      box(th, tmp, 1, N);
      box(tmp, th, N, 1);
    }
  }

  // the depth eaten at a node of a chain (world), for what the skin does not draw (the tubes)
  eatenAt(x: number, y: number, z: number) {
    if (this.t < 0) return 0;
    const v = this.unsag(new Vector3(x - this.pos.x, y - this.pos.y, z - this.pos.z).applyQuaternion(this.qi));
    return eaten(v.x, v.y, v.z, this.t, this.yF, this.yT);
  }
}
