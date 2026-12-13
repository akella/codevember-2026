// The glass in the gate (meadow.html): a pane that fills the opening, cracked from one point into shards along
// rays and rings. At rest the shards tile the opening; once a loop they burst out to both sides, hang in the air
// turning, and are drawn back, each to its own place. Where every shard is at a time is worked out here from the
// time alone (out and back along one way, a whole number of turns), so the loop closes with nothing to blend.
// The page draws each shard as a window into the other world; this only says where they are.
import { BufferAttribute, BufferGeometry, Quaternion, Vector3 } from "three/webgpu";

type P2 = [number, number]; // (y, z) on the pane

export type GlassOptions = {
  W: number;
  H: number;
  impact: P2; // where it is struck (y, z)
  seed: number;
  secs: number; // the loop's length
  eyeAt: (t: number) => Vector3; // the eye's way, to keep the shards off it
};

// the moments, in seconds of a 46 second loop
const AT = { crack: 18.5, burst: 20.5, back: 35, sealed: 43, healed: 44.2 };

const smoother = (v: number) => {
  const x = Math.min(1, Math.max(0, v));
  return x * x * x * (x * (6 * x - 15) + 10);
};
// how far out a shard is, u seconds after it left: most of the way in the first second, then a long creep
const out = (u: number) => 1 - Math.pow(1 + Math.max(u, 0) / 0.5, -1.5);

// a convex polygon cut by the half plane a·y + b·z <= c
const cut = (poly: P2[], a: number, b: number, c: number) => {
  const res: P2[] = [];
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i],
      q = poly[(i + 1) % poly.length];
    const dp = a * p[0] + b * p[1] - c,
      dq = a * q[0] + b * q[1] - c;
    if (dp <= 0) res.push(p);
    if (dp * dq < 0) {
      const k = dp / (dp - dq);
      res.push([p[0] + (q[0] - p[0]) * k, p[1] + (q[1] - p[1]) * k]);
    }
  }
  return res;
};
const areaOf = (poly: P2[]) => {
  let a = 0;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i],
      q = poly[(i + 1) % poly.length];
    a += p[0] * q[1] - q[0] * p[1];
  }
  return a / 2;
};

export function makeGlass(o: GlassOptions) {
  let s = o.seed | 0;
  const rnd = () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const F = (sec: number) => sec / 46;
  const T = { crack: F(AT.crack), burst: F(AT.burst), back: F(AT.back), sealed: F(AT.sealed), healed: F(AT.healed) };
  const [iy, iz] = o.impact;
  const far = Math.max(...[0, o.H].flatMap((y) => [-o.W / 2, o.W / 2].map((z) => Math.hypot(y - iy, z - iz))));

  // ---- the cracks: rays from the struck point, and across each pair of rays a few cracks at uneven distances
  const RAYS = 9;
  const BANDS = [0.42, 1.05, 1.95, 3.0];
  const angles = Array.from({ length: RAYS }, (_, k) => ((k + (rnd() - 0.5) * 0.7) / RAYS) * Math.PI * 2);
  // (uneven, so the cross cracks do not line up into rings)
  const radii = angles.map(() => [0, ...BANDS.map((b) => b * (0.66 + 0.68 * rnd())), far * 1.2]);
  const at = (k: number, j: number): P2 => [iy + Math.sin(angles[k]) * radii[k][j], iz + Math.cos(angles[k]) * radii[k][j]];
  const polys: P2[][] = [];
  for (let k = 0; k < RAYS; k++) {
    const k1 = (k + 1) % RAYS;
    for (let j = 0; j + 1 < radii[k].length; j++) {
      let poly: P2[] = j === 0 ? [at(k, 0), at(k, 1), at(k1, 1)] : [at(k, j), at(k, j + 1), at(k1, j + 1), at(k1, j)];
      poly = cut(poly, -1, 0, 0); // y >= 0
      poly = cut(poly, 1, 0, o.H);
      poly = cut(poly, 0, -1, o.W / 2);
      poly = cut(poly, 0, 1, o.W / 2);
      if (poly.length >= 3 && Math.abs(areaOf(poly)) > 0.006) polys.push(poly);
    }
  }

  // ---- each shard: where it turns about, where it hangs, how it turns
  const shards = polys.map((poly) => {
    const a = areaOf(poly);
    let cy = 0,
      cz = 0;
    for (let i = 0; i < poly.length; i++) {
      const p = poly[i],
        q = poly[(i + 1) % poly.length];
      const w = p[0] * q[1] - q[0] * p[1];
      cy += (p[0] + q[0]) * w;
      cz += (p[1] + q[1]) * w;
    }
    cy /= 6 * a;
    cz /= 6 * a;
    const local = poly.map(([y, z]) => [y - cy, z - cz] as P2);
    const radius = Math.max(...local.map((p) => Math.hypot(p[0], p[1])));
    const rho = Math.min(1, Math.hypot(cy - iy, cz - iz) / far);
    // out to one side or the other, away from where it was struck, and up
    const side = rnd() < 0.5 ? -1 : 1;
    const along = side * (0.7 + 4.6 * Math.pow(rnd(), 1.2));
    let ry = cy - iy,
      rz = cz - iz;
    const rl = Math.hypot(ry, rz);
    if (rl < 0.25) {
      const an = rnd() * Math.PI * 2;
      ry = Math.sin(an);
      rz = Math.cos(an);
    } else {
      ry /= rl;
      rz /= rl;
    }
    const spread = (0.3 + 1.5 * rnd()) * (0.5 + 0.35 * Math.abs(along));
    const D = new Vector3(along, ry * spread * 0.6 + 0.2 + 1.5 * rnd(), rz * spread);
    D.y = Math.min(Math.max(cy + D.y, 0.9 + radius), 6.6) - cy;
    const axis = new Vector3(rnd() - 0.5, rnd() - 0.5, rnd() - 0.5).normalize();
    const turns = (rnd() < 0.5 ? -1 : 1) * (Math.abs(a) < 0.12 ? 2 + Math.floor(rnd() * 2) : 1 + Math.floor(rnd() * 1.6));
    const tOut = T.burst + rho * F(0.55) + rnd() * F(0.1);
    const tRet = T.back + (1 - rho) * F(1.0) + rnd() * F(1.2);
    const tIn = T.sealed - rho * F(2.0) - rnd() * F(0.25);
    return {
      poly: local,
      pivot: new Vector3(0, cy, cz),
      radius,
      rho,
      D,
      axis,
      turns,
      tOut,
      tRet,
      tIn,
      bob: [rnd() * 6.283, rnd() * 6.283, rnd() * 6.283, 3 + Math.floor(rnd() * 3), 4 + Math.floor(rnd() * 3), 3 + Math.floor(rnd() * 4)],
    };
  });

  const sAt = (i: number, t: number) => {
    const h = shards[i];
    if (t <= h.tOut || t >= h.tIn) return 0;
    if (t < h.tRet) return out((t - h.tOut) * o.secs);
    return out((h.tRet - h.tOut) * o.secs) * (1 - smoother((t - h.tRet) / (h.tIn - h.tRet)));
  };
  const qAt = (i: number, t: number) => {
    const h = shards[i];
    if (t <= h.tOut) return 0;
    if (t >= h.tIn) return 1;
    const u = (t - h.tOut) * o.secs,
      U = (h.tIn - h.tOut) * o.secs;
    const c = t < h.tRet ? 0 : smoother((t - h.tRet) / (h.tIn - h.tRet));
    return (0.45 * out(u)) / out(U) + (0.25 * u) / U + 0.3 * c;
  };
  /** where shard i is at loop time t (0..1): its middle and its turn */
  const poseAt = (i: number, t: number, p: Vector3, q: Quaternion) => {
    const h = shards[i];
    const sv = sAt(i, t);
    const w = t * Math.PI * 2;
    p.set(h.pivot.x + (h.D.x + 0.12 * Math.sin(w * h.bob[3] + h.bob[0])) * sv, h.pivot.y + (h.D.y + 0.16 * Math.sin(w * h.bob[4] + h.bob[1])) * sv, h.pivot.z + (h.D.z + 0.12 * Math.sin(w * h.bob[5] + h.bob[2])) * sv);
    q.setFromAxisAngle(h.axis, Math.PI * 2 * h.turns * qAt(i, t));
  };

  // ---- keep them off the eye's way: a shard that would come too near is sent to hang further to one side
  {
    const p = new Vector3(),
      q = new Quaternion();
    for (let round = 0; round < 8; round++) {
      let moved = 0;
      shards.forEach((h, i) => {
        let near = 1e9,
          when = 0;
        for (let k = 0; k <= 400; k++) {
          const t = T.burst + ((T.sealed - T.burst) * k) / 400;
          poseAt(i, t, p, q);
          const d = p.distanceTo(o.eyeAt(t));
          if (d < near) {
            near = d;
            when = t;
          }
        }
        const clear = 0.9 + h.radius;
        if (near < clear) {
          poseAt(i, when, p, q);
          const away = p.sub(o.eyeAt(when));
          away.x *= 0.3; // mostly sideways and up: along the eye's way would only meet it later
          if (away.lengthSq() < 1e-6) away.set(0, 1, 0);
          h.D.addScaledVector(away.normalize(), (clear - near + 0.15) / Math.max(sAt(i, when), 0.35));
          h.D.y = Math.min(Math.max(h.pivot.y + h.D.y, 0.9 + h.radius), 7.5) - h.pivot.y;
          moved++;
        }
      });
      if (!moved) break;
    }
  }

  /** how many shards the way from a to b goes through, at time t */
  const P = new Vector3(),
    Q = new Quaternion(),
    A = new Vector3(),
    B = new Vector3();
  const hit = (a: Vector3, b: Vector3, t: number) => {
    let n = 0;
    for (let i = 0; i < shards.length; i++) {
      poseAt(i, t, P, Q);
      if (Math.min(a.distanceTo(P), b.distanceTo(P)) > shards[i].radius + a.distanceTo(b)) continue;
      Q.invert();
      A.copy(a).sub(P).applyQuaternion(Q);
      B.copy(b).sub(P).applyQuaternion(Q);
      if (A.x * B.x >= 0) continue;
      const k = A.x / (A.x - B.x);
      const y = A.y + (B.y - A.y) * k,
        z = A.z + (B.z - A.z) * k;
      const poly = shards[i].poly;
      let sign = 0,
        inside = true;
      for (let e = 0; e < poly.length && inside; e++) {
        const u = poly[e],
          v = poly[(e + 1) % poly.length];
        const c = (v[0] - u[0]) * (z - u[1]) - (v[1] - u[1]) * (y - u[0]);
        if (c !== 0) {
          if (sign === 0) sign = Math.sign(c);
          else if (Math.sign(c) !== sign) inside = false;
        }
      }
      if (inside) n++;
    }
    return n;
  };

  /** how far the cracks have run from the struck point (0: none; past 1: all of them) */
  const crackAt = (t: number) => {
    if (t < T.crack) return 0;
    if (t < T.burst) return 1.02 * (1 - Math.pow(1 - (t - T.crack) / (T.burst - T.crack), 2.4));
    const closing = T.sealed - F(1.6);
    if (t < closing) return 1.02;
    return 1.02 * (1 - smoother((t - closing) / (T.healed - closing)));
  };

  // ---- the triangles: each shard a fan about its middle. `edge` is the distance to the shard's outline, so a
  // line of even width can be drawn inside it
  const geometry = new BufferGeometry();
  {
    const pos: number[] = [],
      pivot: number[] = [],
      id: number[] = [],
      edge: number[] = [];
    shards.forEach((h, i) => {
      const n = h.poly.length;
      for (let e = 0; e < n; e++) {
        const u = h.poly[e],
          v = h.poly[(e + 1) % n];
        const len = Math.hypot(v[0] - u[0], v[1] - u[1]) || 1;
        const reach = Math.abs((v[0] - u[0]) * (0 - u[1]) - (v[1] - u[1]) * (0 - u[0])) / len;
        pos.push(0, h.pivot.y, h.pivot.z, 0, h.pivot.y + u[0], h.pivot.z + u[1], 0, h.pivot.y + v[0], h.pivot.z + v[1]);
        edge.push(reach, 0, 0);
        for (let c = 0; c < 3; c++) {
          pivot.push(0, h.pivot.y, h.pivot.z);
          id.push(i);
        }
      }
    });
    geometry.setAttribute("position", new BufferAttribute(new Float32Array(pos), 3));
    geometry.setAttribute("pivot", new BufferAttribute(new Float32Array(pivot), 3));
    geometry.setAttribute("shard", new BufferAttribute(new Float32Array(id), 1));
    geometry.setAttribute("edge", new BufferAttribute(new Float32Array(edge), 1));
  }

  return { geometry, count: shards.length, shards, poseAt, hit, crackAt, impact: o.impact, far, times: T };
}
