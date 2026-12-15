import * as T from 'three'
import { rng } from './build.js'
import { IsoFluid } from './isofluid.js'
import { ease, fallTime, poolLevel } from './cycle.js'
const { cos, sin, max, min, abs, sqrt } = Math

// One staggered failure time per point, shared with the mesh cut-off and
// the shadow pass. The highest point yields first: the crown, or a hand
// raised above it. The free hand drips early. top: height of that point.
// Nothing releases before the cue (a pose reaching far forward would
// otherwise start dripping early); the forward parts still lead their height.
function release(x, y, z, top = 2120) {
  return max(0.05,
    0.14 +
    1.47 * (1 - y / top) +
    0.066 * sin(0.023 * x + 0.003 * y) +
    0.047 * cos(0.029 * z - 0.007 * x) +
    0.036 * sin(0.044 * x + 0.006 * y - 0.04 * z) -
    0.32 * ease(210, 410, z) * ease(900, 1150, y)
  )
}

function acceleration(y, band, scatter) {
  return (1780 + 1080 * ease(60, 790, y)) * (1 + 0.27 * band + 0.08 * scatter)
}

// Stratified surface samples avoid density changes between finely triangulated
// areas (eyes and fingers) and the large garment triangles.
function seeds(g, rand, positions) {
  const p = positions ? new T.BufferAttribute(positions, 3) : g.attributes.position,
    index = g.index.array
  const times = new Float32Array(p.count)
  let top = 2120
  for (let i = 0; i < p.count; i++) top = Math.max(top, p.getY(i))
  const a = new T.Vector3(),
    b = new T.Vector3(),
    c = new T.Vector3(),
    cross = new T.Vector3()
  const emit = []
  for (let i = 0; i < p.count; i++) times[i] = release(p.getX(i), p.getY(i), p.getZ(i), top)
  g.setAttribute('releaseAt', new T.BufferAttribute(times, 1))
  let carry = 0.5
  for (let i = 0; i < index.length; i += 3) {
    a.fromBufferAttribute(p, index[i])
    b.fromBufferAttribute(p, index[i + 1]).sub(a)
    c.fromBufferAttribute(p, index[i + 2]).sub(a)
    carry += cross.crossVectors(b, c).length() / (2 * 212)
    while (carry >= 1) {
      carry--
      const u = sqrt(rand()),
        s = u * rand(),
        v = u - s
      const x = a.x + b.x * s + c.x * v,
        y = a.y + b.y * s + c.y * v,
        z = a.z + b.z * s + c.z * v
      const delay = release(x, y, z, top)
      const channel = sin(x * 0.021 + z * 0.014 + y * 0.003) + 0.64 * cos(z * 0.037 - y * 0.005)
      emit.push(x, y, z, delay, channel, rand(-1, 1))
    }
  }
  return new Float32Array(emit)
}

// positions: the body as it stands when it falls, if it moved since baking.
export function createCollapse(group, body, material, positions) {
  const rand = rng(8224)
  const points = seeds(body.geometry, rand, positions)
  const field = new IsoFluid()
  const mass = new T.Mesh(field.g, material)
  mass.name = '07 / continuous liquid'
  mass.visible = false
  mass.castShadow = mass.receiveShadow = true
  group.add(mass)
  // Finer free droplets use instanced ellipsoids rather than sub-voxel
  // kernels. The same transforms are used for shadows and reflections.
  const drops = new T.InstancedMesh(new T.SphereGeometry(1, 8, 6), material, 1100)
  drops.name = '07 / spray'
  drops.instanceMatrix.setUsage(T.DynamicDrawUsage)
  drops.frustumCulled = false
  drops.castShadow = drops.receiveShadow = true
  drops.visible = false
  group.add(drops)
  const dummy = new T.Object3D(),
    axis = new T.Vector3(0, 1, 0),
    velocity = new T.Vector3()
  // Sample impacts from actual falling parcels. The launch energy comes
  // from the height lost by that parcel. Low releases simply merge with
  // the surface. Nothing emits on a prescribed circle.
  const spray = []
  for (let i = 0; i < points.length; i += 6) {
    const x = points[i], y = points[i+1], z = points[i+2]
    const energy = ease(230, 1960, y)
    if (rand() >= 0.13 * energy) continue
    const band = points[i+4], scatter = points[i+5]
    const accel = acceleration(y, band, scatter)
    const dt = sqrt((y - 35) / accel)
    const birth = points[i+3] + dt
    // Material still crossing the legs is absorbed by the lower mass.
    const speed = 2 * accel * dt * (1 - 0.74 * ease(1.09, 1.69, birth))
    const angle = Math.atan2(z, x) + rand(-1.22, 1.22)
    const side = speed * rand(0.06, 0.31)
    const up = speed * (0.13 + rand() ** 2 * 0.47)
    const edge = rand(55, 166)
    const r = rand(1.6, 7.6) * (0.58 + 0.42 * energy)
    spray.push({
      birth, x: x * 1.17 + edge * cos(angle), z: z * 1.17 + edge * sin(angle),
      vx: side * cos(angle), vz: side * sin(angle), vy: up, r,
    })
  }
  function bead(x, y, z, vx, vy, vz, r) {
    if (y < 4 || r < 0.68 || x * x + z * z > 985 * 985) return
    const stretch = min(4.6, 1 + abs(vy) * 0.00063)
    dummy.position.set(x, y, z)
    dummy.scale.set(r / sqrt(stretch), r * stretch, r / sqrt(stretch))
    dummy.quaternion.setFromUnitVectors(axis, velocity.set(vx, vy, vz).normalize())
    dummy.updateMatrix()
    if (drops.count >= drops.instanceMatrix.count) throw Error('Spray capacity exceeded')
    drops.setMatrixAt(drops.count++, dummy.matrix)
  }
  function bodyFlow(t, base) {
    // Gravity acts after a local release. Neighbouring particles share
    // drag and lateral flow, and compress into broad sheets at the waist.
    for (let i = 0; i < points.length; i += 6) {
      const x = points[i],
        y = points[i + 1],
        z = points[i + 2]
      const age = t - points[i + 3],
        band = points[i + 4],
        scatter = points[i + 5]
      if (age < -0.19) continue
      const moving = max(0, age)
      const energy = ease(60, 790, y)
      const fall = acceleration(y, band, scatter) * moving * moving
      const h = y - fall
      if (h < base - 48 && h + fall * 0.19 < base) continue
      const b = ease(-0.155, 0.036, age)
      const k = ease(-0.04, 0.65, age) * (0.16 + 0.84 * energy)
      const swirl = sin(0.018 * z + 0.012 * x + 0.004 * y + age * 3.1)
      const across = ease(590, 80, h) * k
      const r = 1 - 0.27 * k + 0.53 * across
      const px = x * r + k * (69 * swirl + 21 * band + scatter * 9)
      const pz = z * r + k * (57 * cos(0.021 * x + 0.004 * y + age * 4.8) + 21 * band + scatter * 9)
      // Spread the foot of each stream, losing vertical relief at the
      // waterline. This also avoids a last row of beads sitting on the deck.
      const settle = ease(base + 99, base - 10, h) * ease(0, 0.13, age)
      const wet = ease(base - 26, base + 20, h)
      const reach = 1 + settle * (0.046 + 0.17 * energy)
      field.add(px * reach, h - settle * 14, pz * reach, 33 + 6 * b + 4 * k + 12 * settle, 0.96 * b * wet)
      if (i % 102 === 0 && age > 0.072 && h + fall * 0.19 >= base && y > 220) {
        const drift = 1 + k * 0.74
        bead(px * drift, h + fall * 0.19, pz * drift, px, -moving * 4500, pz, 3.8 + scatter * 2.8)
      }
    }
    // Hanging threads at the elbow, finger tips and shoulders. The neck
    // of each strand pulls thin before the beads break free.
    for (let j = 0; j < 46; j++) {
      const i = (Math.floor(j * 341.21) % Math.floor(points.length / 6)) * 6
      const x = points[i],
        y = points[i + 1],
        z = points[i + 2]
      const age = t - max(points[i + 3], 0.15) + 0.36 // not before the cue
      if (age < 0 || age > 1.46 || y < 410) continue
      const delay = 0.26 + 0.18 * cos(j * 13.42)
      const length = 28
      for (let n = 0; n <= length; n++) {
        const u = n / length,
          dt = age - (1 - u) * delay
        if (dt <= 0) continue
        const h = y - 2740 * dt * dt
        if (h < 0) break
        const bulge = 1 + sin(18 * u + j + age * 6) * 0.18
        const px = x * (1 + 0.21 * dt) + 36 * dt * cos(j)
        const pz = z * (1 + 0.4 * dt) + 51 * dt * sin(j)
        const w = ease(0, 0.1, dt) * ease(0.88, 0.23, dt) * (1 + 0.72 * cos(j))
        field.add(px, h, pz, 24 * bulge, w)
        if (n % 7 === 0) bead(px, h, pz, x * 0.24, -5480 * dt, z * 0.35, w * 4.7 + 1.1)
      }
    }
  }
  function sprayAt(t, base) {
    for (const p of spray) {
      const age = t - p.birth
      if (age < 0) continue
      const y = base + age * (p.vy - 4905 * age)
      if (y < base - 7) continue
      const thin = ease(0, 0.035, age) * ease(base - 7, base + 18, y)
      bead(p.x + p.vx * age, y, p.z + p.vz * age, p.vx, p.vy - 9810 * age, p.vz, p.r * thin)
    }
  }
  return function update(t) {
    const s = fallTime(t),
      base = (poolLevel(t) - 0.36) * 1010
    mass.visible = drops.visible = false
    if (s < -0.62 || s > 2.85) return
    field.clear()
    drops.count = 0
    bodyFlow(s, base)
    if (s > 0.64) sprayAt(s, base)
    mass.visible = field.finish()
    drops.visible = drops.count > 0
    if (drops.visible) drops.instanceMatrix.needsUpdate = true
  }
}
