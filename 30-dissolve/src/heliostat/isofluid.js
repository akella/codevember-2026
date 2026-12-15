import * as T from 'three'

// Compact density kernels in specimen space (millimetres). Grid cells with
// sign changes produce one vertex at the average of their edge crossings.
// Each crossing joins four such vertices, so streams fuse and pinch apart
// without maintaining a fixed mesh topology.
const S = 16,
  X = 114,
  Y = 148,
  Z = 114,
  XY = X * Y,
  N = XY * Z
const ox = X / 2,
  oy = 5,
  oz = Z / 2
const offsets = [0, 1, X, X + 1, XY, XY + 1, XY + X, XY + X + 1]
const edges = []
for (let a = 0; a < 8; a++) for (let d = 1; d <= 4; d *= 2) if (!(a & d)) edges.push([a, a + d])
const cases = Array.from({ length: 256 }, (_, mask) =>
  edges.filter(([a, b]) => ((mask >> a) ^ (mask >> b)) & 1).flat(),
)
const MAX = 68000
const attr = () => new T.BufferAttribute(new Float32Array(MAX * 3), 3).setUsage(T.StreamDrawUsage)
export class IsoFluid {
  constructor() {
    this.g = new T.BufferGeometry()
    this.g.setAttribute('position', attr())
    this.g.setAttribute('normal', attr())
    this.g.setIndex(new T.BufferAttribute(new Uint32Array(MAX * 9), 1).setUsage(T.StreamDrawUsage))
    this.g.boundingSphere = new T.Sphere(new T.Vector3(0, 1080, 0), 1610)
    this.d = new Float32Array(N)
    this.id = new Uint32Array(N)
    this.low = new Int32Array(Y * Z)
    this.high = new Int32Array(Y * Z)
    this.v = new Float32Array(8)
    this.norm = new Float32Array(MAX * 3)
  }
  clear() {
    this.d.fill(0)
    this.low.fill(X)
    this.high.fill(0)
  }
  add(px, py, pz, r, w) {
    if (py < -r || r < 1 || w < 0.001) return
    const x = px / S + ox,
      y = py / S + oy,
      z = pz / S + oz,
      R = r / S,
      inv = 1 / (R * R)
    const x0 = Math.max(2, Math.ceil(x - R)),
      x1 = Math.min(X - 3, Math.floor(x + R))
    const y0 = Math.max(2, Math.ceil(y - R)),
      y1 = Math.min(Y - 3, Math.floor(y + R))
    const z0 = Math.max(2, Math.ceil(z - R)),
      z1 = Math.min(Z - 3, Math.floor(z + R))
    const { d, low, high } = this
    for (let k = z0; k <= z1; k++) {
      const q = 1 - (k - z) * (k - z) * inv
      for (let j = y0; j <= y1; j++) {
        const c = q - (j - y) * (j - y) * inv
        if (c <= 0) continue
        const row = k * Y + j
        low[row] = Math.min(low[row], x0 - 1)
        high[row] = Math.max(high[row], x1)
        for (let i = x0, u = row * X + x0; i <= x1; i++, u++) {
          const f = c - (i - x) * (i - x) * inv
          if (f > 0) d[u] += f * f * f * w
        }
      }
    }
  }
  finish() {
    const { g, id, d, v, low, high, norm } = this
    const p = g.attributes.position.array,
      normal = g.attributes.normal.array,
      idx = g.index.array
    let n = 0,
      count = 0
    const face = (k, u, w) => {
      const a = id[k],
        b = id[k - u],
        c = id[k - u - w],
        e = id[k - w]
      idx[count++] = a
      idx[count++] = b
      idx[count++] = c
      idx[count++] = a
      idx[count++] = c
      idx[count++] = e
      // Accumulate neighbour normals across quad edges only, avoiding
      // a directional bias along each triangulation diagonal.
      for (let i = 0; i < 3; i++) {
        const h = norm[3 * a + i] + norm[3 * c + i],
          f = norm[3 * b + i] + norm[3 * e + i]
        normal[3 * a + i] += f
        normal[3 * c + i] += f
        normal[3 * b + i] += h
        normal[3 * e + i] += h
      }
    }
    for (let z = 1; z < Z - 1; z++)
      for (let y = 1; y < Y - 1; y++) {
        const row = z * Y + y
        const l = Math.min(low[row], low[row + 1], low[row + Y], low[row + Y + 1])
        const h = Math.max(high[row], high[row + 1], high[row + Y], high[row + Y + 1])
        for (let x = l, k = l + row * X; x <= h; x++, k++) {
          let mask = 0
          for (let j = 0; j < 8; j++) {
            const q = d[k + offsets[j]] - 1
            v[j] = q
            if (q > 0) mask |= 1 << j
          }
          if (!mask || mask === 255) continue
          const crossing = cases[mask]
          let ax = 0,
            ay = 0,
            az = 0
          for (let j = 0; j < crossing.length; j += 2) {
            const a = crossing[j],
              b = crossing[j + 1],
              t = v[a] / (v[a] - v[b])
            ax += (a & 1) + ((a ^ b) === 1 ? t : 0)
            ay += ((a >> 1) & 1) + ((a ^ b) === 2 ? t : 0)
            az += (a >> 2) + ((a ^ b) === 4 ? t : 0)
          }
          const scale = 2 / crossing.length
          const i = n * 3
          if (n >= MAX) throw new Error('Liquid surface capacity exceeded')
          p[i] = (x + ax * scale - ox) * S
          p[i + 1] = Math.max(0.1, (y + ay * scale - oy) * S)
          p[i + 2] = (z + az * scale - oz) * S
          const dx = v[0] + v[2] + v[4] + v[6] - v[1] - v[3] - v[5] - v[7]
          const dy = v[0] + v[1] + v[4] + v[5] - v[2] - v[3] - v[6] - v[7]
          const dz = v[0] + v[1] + v[2] + v[3] - v[4] - v[5] - v[6] - v[7]
          const il = 1 / Math.sqrt(dx * dx + dy * dy + dz * dz + 1e-10)
          norm[i] = dx * il
          norm[i + 1] = dy * il
          norm[i + 2] = dz * il
          for (let j = i; j < i + 3; j++) normal[j] = norm[j] * 6
          id[k] = n++
          const inside = mask & 1
          if (((mask >> 1) ^ mask) & 1) inside ? face(k, X, XY) : face(k, XY, X)
          if (((mask >> 2) ^ mask) & 1) inside ? face(k, XY, 1) : face(k, 1, XY)
          if (((mask >> 4) ^ mask) & 1) inside ? face(k, 1, X) : face(k, X, 1)
        }
      }
    if (count > idx.length) throw new Error('Liquid index capacity exceeded')
    g.setDrawRange(0, count)
    for (const a of [g.attributes.position, g.attributes.normal, g.index]) {
      a.clearUpdateRanges()
      a.addUpdateRange(0, a === g.index ? count : n * 3)
      a.needsUpdate = true
    }
    return count > 0
  }
}
