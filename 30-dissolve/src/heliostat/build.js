import * as T from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'

export const PI = Math.PI,
  TAU = PI * 2
export const { sin, cos, abs, max, min, pow, floor } = Math
export const V = (x, y, z) => new T.Vector3(x, y, z)
export function rng(seed) {
  return (l = 0, h = 1) => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
    return l + ((h - l) * seed) / 4294967296
  }
}
export const finish = (color, roughness = 0.72, metalness = 0, params = {}) =>
  new T.MeshStandardMaterial({ color, roughness, metalness, ...params })
export function canvasMap(w, h, draw) {
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  draw(canvas.getContext('2d'), w, h)
  const tex = new T.CanvasTexture(canvas)
  tex.colorSpace = T.SRGBColorSpace
  tex.anisotropy = 8
  return tex
}
// Colour and roughness are WebP (roughness at 1024, as grey); normal maps stay full-chroma JPEG, since
// lossy WebP halves colour resolution, and a normal map's direction is its colour.
export const ext = (suffix) => (suffix === '-n' ? '.jpg' : '.webp')
export function surface(name, color = 0xffffff, rough = 1, metal = 0) {
  const loader = new T.TextureLoader()
  function image(suffix) {
    const t = loader.load((import.meta.env?.BASE_URL || './') + 'surfaces/' + name + suffix + ext(suffix))
    t.wrapS = t.wrapT = T.RepeatWrapping
    t.anisotropy = suffix === '' ? 8 : 4
    if (!suffix) t.colorSpace = T.SRGBColorSpace
    return t
  }
  const m = finish(color, rough, metal, { map: image(''), normalMap: image('-n'), roughnessMap: image('-r') })
  m.userData.metres = { floor: 4.8, tile: 1.8, concrete: 3, enamel: 1.5 }[name]
  m.name = name
  return m
}
// Dominant-axis projection in metres, prior to placing the part in its bay.
function project(g, unit, s, t) {
  const { position: p, normal: n } = g.attributes
  let a = new T.BufferAttribute(new Float32Array(p.count * 2), 2)
  for (let i = 0; i < p.count; i++) {
    let x = p.getX(i),
      y = p.getY(i),
      z = p.getZ(i)
    let nx = n.getX(i),
      ny = n.getY(i),
      nz = n.getZ(i)
    let u, v
    if (abs(ny) > 0.65) {
      u = x
      v = ny > 0 ? -z : z
    } else if (abs(nx) > 0.65) {
      u = nx > 0 ? -z : z
      v = y
    } else {
      u = nz > 0 ? x : -x
      v = y
    }
    a.setXY(i, u / unit + s, v / unit + t)
  }
  g.setAttribute('uv', a)
}
export function builder(scene) {
  const batches = new Map(),
    rnd = rng(931)
  let base = new T.Matrix4()
  const frame = (a = 0, r = 0, y = 0) => {
    base.makeRotationY(a).setPosition(sin(a) * r, y, cos(a) * r)
  }
  function push(m, g, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, uv) {
    if (g.index) g = g.toNonIndexed()
    if (m.userData.metres) project(g, m.userData.metres, ...(uv || [rnd(), rnd()]))
    g.applyMatrix4(new T.Matrix4().makeRotationFromEuler(new T.Euler(rx, ry, rz, 'YXZ')).setPosition(x, y, z))
    g.applyMatrix4(base)
    if (!batches.has(m)) batches.set(m, [])
    batches.get(m).push(g)
  }
  const box = (m, w, h, d, x, y, z, bevel = 0, rx = 0, ry = 0, rz = 0, uv) =>
    push(
      m,
      bevel ? new RoundedBoxGeometry(w, h, d, 1, bevel) : new T.BoxGeometry(w, h, d),
      x,
      y,
      z,
      rx,
      ry,
      rz,
      uv,
    )
  const tube = (m, path, r, n = 20, s = 7) => {
    let curve = new T.CatmullRomCurve3(path.map((p) => V(...p)))
    push(m, new T.TubeGeometry(curve, n, r, s, false))
  }
  const cyl = (m, r, h, x, y, z, n = 12, rx = 0, rz = 0) =>
    push(m, new T.CylinderGeometry(r, r, h, n), x, y, z, rx, 0, rz)
  const ring = (m, r, R, y, h = 0, n = 128) => {
    if (!h) push(m, new T.RingGeometry(r, R, n), 0, y, 0, -PI / 2)
    else {
      const g = new T.LatheGeometry(
        [
          [r, -h / 2],
          [R, -h / 2],
          [R, h / 2],
          [r, h / 2],
          [r, -h / 2],
        ].map((p) => new T.Vector2(...p)),
        n,
      )
      push(m, g, 0, y, 0)
    }
  }
  function flush() {
    for (const [m, parts] of batches) {
      let mesh = new T.Mesh(mergeGeometries(parts), m)
      mesh.castShadow = !(m.transparent || m.userData.noCast)
      mesh.receiveShadow = true
      if (m.userData.order) mesh.renderOrder = m.userData.order
      scene.add(mesh)
    }
    batches.clear()
  }
  return { frame, push, box, tube, cyl, ring, flush }
}
