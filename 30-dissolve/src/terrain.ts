// The ground it walks on: gentle studio dunes, a height function the physics and the floor mesh share.
export function ground(x: number, z: number): number {
  return 0.26 * Math.sin(0.23 * x + 1.3) * Math.sin(0.19 * z + 0.4) + 0.13 * Math.sin(0.41 * x - 0.33 * z + 2.1) + 0.05 * Math.sin(0.93 * x + 0.71 * z) * Math.cos(0.83 * z - 0.31 * x);
}

// normal by central differences, written into out[0..2]
export function groundNormal(x: number, z: number, out: number[] | Float32Array) {
  const e = 0.05;
  const dx = (ground(x + e, z) - ground(x - e, z)) / (2 * e);
  const dz = (ground(x, z + e) - ground(x, z - e)) / (2 * e);
  const l = Math.hypot(dx, 1, dz);
  out[0] = -dx / l;
  out[1] = 1 / l;
  out[2] = -dz / l;
}

// first hit of a ray on the ground, by marching then bisecting
export function rayGround(o: number[], d: number[]): number[] | null {
  let t = 0;
  let prev = o[1] - ground(o[0], o[2]);
  if (prev < 0) return null;
  for (let i = 0; i < 400; i++) {
    const tn = t + 0.1 + t * 0.02;
    const y = o[1] + d[1] * tn - ground(o[0] + d[0] * tn, o[2] + d[2] * tn);
    if (y < 0) {
      let a = t,
        b = tn;
      for (let k = 0; k < 24; k++) {
        const m = (a + b) / 2;
        if (o[1] + d[1] * m - ground(o[0] + d[0] * m, o[2] + d[2] * m) < 0) b = m;
        else a = m;
      }
      return [o[0] + d[0] * a, o[1] + d[1] * a, o[2] + d[2] * a];
    }
    prev = y;
    t = tn;
  }
  return null;
}
