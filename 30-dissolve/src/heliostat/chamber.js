import * as T from 'three'
import { ext } from './build.js'

const TAU = Math.PI * 2
const V = T.Vector3
const Y = new V(0, 1, 0)
const polar = (a, y, r, tangent = 0) =>
  new V(Math.sin(a) * r + Math.cos(a) * tangent, y, Math.cos(a) * r - Math.sin(a) * tangent)

// All static pieces sharing a finish are submitted together. Keep metric UVs on
// machined parts so the scale of the scratches is independent of part size.
class Fabrication {
  bins = new Map()

  bin(m) {
    if (!this.bins.has(m)) this.bins.set(m, { p: [], n: [], uv: [], idx: [], rgb: [] })
    return this.bins.get(m)
  }

  place(m, g, tint = 1) {
    const { p, n, uv, idx, rgb } = this.bin(m)
    const start = p.length / 3
    const v = g.getAttribute('position'),
      normal = g.getAttribute('normal'),
      u = g.getAttribute('uv')
    for (let i = 0; i < v.count; i++) {
      p.push(v.getX(i), v.getY(i), v.getZ(i))
      n.push(normal.getX(i), normal.getY(i), normal.getZ(i))
      uv.push(u.getX(i), u.getY(i))
      rgb.push(tint, tint, tint)
    }
    if (g.index) for (const j of g.index.array) idx.push(j + start)
    else for (let j = 0; j < v.count; j++) idx.push(j + start)
  }

  // Profile follows the outline of the part in the radius/height plane.
  // Turning just a section produces removable, separately weathered panels.
  turn(m, profile, a = 0, arc = TAU, tint = 1, decal = false, density = 128) {
    const { p, n, uv, idx, rgb } = this.bin(m)
    const steps = Math.max(2, Math.ceil((arc * density) / TAU))
    let v = profile[0][1] + a * 0.4
    for (let k = 1; k < profile.length; k++) {
      const [r, y, f = 1] = profile[k - 1],
        [R, h, F = 1] = profile[k]
      const len = Math.hypot(R - r, h - y),
        nr = (h - y) / len,
        ny = (r - R) / len
      const first = p.length / 3
      for (let j = 0; j <= steps; j++) {
        const t = j / steps,
          angle = a + arc * (t - 0.5),
          sn = Math.sin(angle),
          cs = Math.cos(angle)
        p.push(r * sn, y, r * cs, R * sn, h, R * cs)
        n.push(sn * nr, ny, cs * nr, sn * nr, ny, cs * nr)
        rgb.push(tint * f, tint * f, tint * f, tint * F, tint * F, tint * F)
        if (decal) uv.push(t, 0, t, 1)
        else if (Math.abs(ny) > 0.95) uv.push((sn * r) / 1.5, (cs * r) / 1.5, (sn * R) / 1.5, (cs * R) / 1.5)
        else {
          const u = (angle * r) / 1.5
          uv.push(u, v / 1.5, u, (v + len) / 1.5)
        }
        if (j) {
          const i = first + 2 * j
          idx.push(i - 2, i, i + 1, i - 2, i + 1, i - 1)
        }
      }
      v += len
    }
    if (arc < TAU && !decal) {
      for (const sign of [-1, 1]) {
        const angle = a + sign * arc * 0.5,
          cs = Math.cos(angle),
          sn = Math.sin(angle)
        const first = p.length / 3
        for (let j = 0; j < profile.length - 1; j++) {
          const [r, h] = profile[j]
          p.push(r * sn, h, r * cs)
          n.push(cs * sign, 0, -sn * sign)
          uv.push(r / 1.5, h / 1.5)
          rgb.push(0.72 * tint, 0.72 * tint, 0.72 * tint)
          if (j > 1) {
            if (sign > 0) idx.push(first, first + j, first + j - 1)
            else idx.push(first, first + j - 1, first + j)
          }
        }
      }
    }
  }

  finish(scene) {
    const rack = new T.Group()
    rack.name = '07 • containment vessel'
    for (const [mat, { p, n, uv, idx, rgb }] of this.bins) {
      const g = new T.BufferGeometry()
      g.setAttribute('position', new T.Float32BufferAttribute(p, 3))
      g.setAttribute('normal', new T.Float32BufferAttribute(n, 3))
      g.setAttribute('uv', new T.Float32BufferAttribute(uv, 2))
      g.setAttribute('color', new T.Float32BufferAttribute(rgb, 3))
      g.setIndex(idx)
      mat.vertexColors = true
      const mesh = new T.Mesh(g, mat)
      mesh.name = 'Vessel • ' + mat.name
      mesh.castShadow = !mat.alphaTest && !mat.emissiveIntensity
      mesh.receiveShadow = true
      rack.add(mesh)
    }
    scene.add(rack)
  }
}

function stencil(w, h, draw, rng, wear = 0.16) {
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const c = canvas.getContext('2d')
  const text = (str, x, y, size, ink, font = 'Arial') => {
    c.font = 'bold ' + size + 'px ' + font
    c.fillStyle = ink
    c.fillText(str, x, y)
  }
  draw(c, text)
  c.globalCompositeOperation = 'destination-out'
  for (let i = 0; i < w * h * wear * 0.21; i++) {
    c.globalAlpha = 0.1 + rng() * 0.9
    c.fillRect(rng() * w, rng() * h, 1 + rng() ** 6 * 10, 1 + rng() ** 3 * 5)
  }
  const tex = new T.CanvasTexture(canvas)
  tex.anisotropy = 4
  tex.colorSpace = T.SRGBColorSpace
  return new T.MeshStandardMaterial({
    name: 'screen print',
    map: tex,
    roughness: 0.7,
    alphaTest: 0.46,
    emissiveIntensity: 0,
  })
}

function finishSet() {
  const loader = new T.TextureLoader()
  const load = (suffix) => {
    const map = loader.load((import.meta.env?.BASE_URL || './') + 'surfaces/enamel' + suffix + ext(suffix))
    map.wrapS = map.wrapT = T.RepeatWrapping
    map.anisotropy = 4
    return map
  }
  const map = load(''),
    normalMap = load('-n'),
    roughnessMap = load('-r')
  map.colorSpace = T.SRGBColorSpace
  const material = (name, color, metalness, roughness, bump = 0.5, paint = true) =>
    new T.MeshStandardMaterial({
      name,
      color,
      metalness,
      roughness,
      emissiveIntensity: 0,
      map: paint ? map : null,
      roughnessMap: paint ? roughnessMap : null,
      normalMap: bump ? normalMap : null,
      normalScale: new T.Vector2(bump, bump),
    })
  const light = (name, r, g, b) =>
    new T.MeshStandardMaterial({
      name,
      color: 0x8f9897,
      roughness: 0.29,
      emissive: new T.Color(r, g, b),
    })
  return {
    ivory: material('glass enamel', 0xf9f5e8, 0.22, 0.79),
    teal: material('machinery paint', 0x6b8281, 0.4, 0.72),
    safety: material('signal paint', 0xf49533, 0.35, 0.77),
    black: material('phosphated steel', 0x485051, 0.6, 0.78, 0.42),
    inlet: material('recess', 0x0d1012, 0.03, 0.86, 0, false),
    seal: material('rubber', 0x1e2122, 0.04, 0.61, 0.27, false),
    hose: material('hydraulic lines', 0x222427, 0.12, 0.36, 0.19, false),
    steel: material('steel', 0x90908b, 0.86, 0.53, 0.31),
    bright: material('bright edges', 0xaaaead, 0.84, 0.27, 0.12, false),
    brass: material('brass', 0xbc8854, 0.76, 0.6, 0.45),
    red: material('insulation', 0xa74b30, 0.07, 0.52, 0.31),
    white: light('fluorescent', 3.2, 4.85, 5.3),
    amber: light('pilot lamps', 4.8, 0.91, 0.086),
  }
}

export function addChamber(scene) {
  let state = 41
  const rng = () => (state = (Math.imul(1664525, state) + 1013904223) >>> 0) / 4294967296
  const rig = new Fabrication()
  const turn = rig.turn.bind(rig)
  const { ivory, teal, safety, black, inlet, seal, hose, steel, bright, brass, red, white, amber } =
    finishSet()

  const band = (m, r, R, y, H, b = 0.002, a = 0, arc = TAU, tint = 1, segments = 128) => {
    b = Math.min((R - r) * 0.4, H * 0.4, b)
    const profile = [
      [r, y, 0.66],
      [R - b, y, 0.72],
      [R, y + b, 0.9],
      [R, y + H - b],
      [R - b, y + H, 1.1],
      [r, y + H, 0.8],
      [r, y, 0.66],
    ]
    turn(m, profile, a, arc, tint, false, segments)
  }
  const strip = (m, r, y, h, a = 0, arc = TAU, tint = 1, density = 128) =>
    turn(
      m,
      [
        [r, y],
        [r, y + h],
      ],
      a,
      arc,
      tint,
      false,
      density,
    )
  const stencilArc = (m, r, y, h, a, w) =>
    turn(
      m,
      [
        [r, y],
        [r, y + h],
      ],
      a,
      w / r,
      1,
      true,
      160,
    )
  const box = (m, a, r, y, w, h, d, x = 0, tint = 1) => {
    const g = new T.BoxGeometry(w, h, d)
    const uv = g.attributes.uv
    for (let j = 0; j < uv.count; j++) uv.setXY(j, (uv.getX(j) * w) / 1.5 + a, (uv.getY(j) * h) / 1.5 + y)
    g.translate(x, y, r).rotateY(a)
    rig.place(m, g, tint)
  }
  const post = (m, from, to, r, sides = 12, tip = r, cap = true, tint = 1) => {
    const direction = to.clone().sub(from)
    const length = direction.length()
    const g = new T.CylinderGeometry(tip, r, length, sides, 1, !cap)
    const uv = g.attributes.uv
    for (let j = 0; j < uv.count; j++)
      uv.setXY(j, (uv.getX(j) * TAU * r) / 1.5 + from.x, (uv.getY(j) * length) / 1.5 + from.y)
    const q = new T.Quaternion().setFromUnitVectors(Y, direction.normalize())
    g.applyQuaternion(q)
    const center = from.clone().lerp(to, 0.5)
    g.translate(center.x, center.y, center.z)
    rig.place(m, g, tint)
  }
  const stud = (m, a, r, y, depth, size, sides = 12, x = 0, tip = size, cap = true, tint = 1) =>
    post(m, polar(a, y, r, x), polar(a, y, r + depth, x), size, sides, tip, cap, tint)
  const hex = (a, r, y, size, x = 0) => {
    stud(inlet, a, r, y, size * 0.31, size * 1.4, 10, x, size * 1.4, false)
    stud(steel, a, r + size * 0.22, y, size * 0.55, size, 6, x, size * 0.89, true, 0.78 + rng() * 0.35)
  }
  const radial = (count, work, start = 0) => {
    for (let j = 0; j < count; j++) work(start + (TAU * j) / count, j)
  }
  const tube = (m, points, r, steps = 24, sides = 8) => {
    const path = new T.CatmullRomCurve3(points)
    const g = new T.TubeGeometry(path, steps, r, sides, false)
    const uv = g.attributes.uv,
      length = path.getLength()
    for (let j = 0; j < uv.count; j++)
      uv.setXY(j, (uv.getX(j) * length) / 1.5, (uv.getY(j) * TAU * r) / 1.5 + points[0].y)
    rig.place(m, g)
    return path
  }
  const collar = (m, path, t, half, r, sides = 12) => {
    const p = path.getPointAt(t),
      d = path.getTangentAt(t)
    post(m, p.clone().addScaledVector(d, -half), p.clone().addScaledVector(d, half), r, sides)
  }

  const sign = stencil(
    1024,
    216,
    (c, txt) => {
      const color = '#181b1d'
      txt('07', 0, 197, 246, color)
      c.clearRect(64, 0, 6, 207)
      c.clearRect(145, 91, 135, 6)
      c.fillRect(318, 10, 6, 198)
      txt('К А М Е Р А', 360, 87, 69, color)
      txt('ІЗОЛЯЦІЯ   •   КМ–14', 364, 155, 39, color)
      c.fillRect(364, 184, 629, 5)
      for (let k = 0; k < 18; k++) c.fillRect(850 + k * 8, 29, 3 + (k % 3), 57)
    },
    rng,
  )
  const caution = stencil(
    768,
    185,
    (c, txt) => {
      c.fillStyle = '#d49a38'
      c.fillRect(3, 3, 762, 179)
      c.strokeStyle = '#242625'
      c.lineWidth = 7
      c.strokeRect(12, 12, 744, 161)
      c.beginPath()
      c.moveTo(102, 30)
      c.lineTo(40, 152)
      c.lineTo(169, 152)
      c.closePath()
      c.stroke()
      txt('!', 90, 139, 90, '#1b1d1d')
      txt('УВАГА', 207, 91, 72, '#171b1e')
      txt('ВИСОКИЙ  ТИСК', 206, 140, 39, '#171b1e')
      for (let i = 0; i < 6; i++) {
        c.fillRect(539, 41 + i * 10, 184, 4)
      }
    },
    rng,
    0.29,
  )
  const stripes = stencil(
    1024,
    112,
    (c) => {
      c.fillStyle = '#dca140'
      c.fillRect(0, 0, 1024, 112)
      c.transform(1, 0, -0.55, 1, 0, 0)
      c.fillStyle = '#161b1d'
      for (let j = 0; j < 10; j++) c.fillRect(j * 128, 0, 64, 112)
    },
    rng,
    0.44,
  )

  // Deck, drainage channels and back-lit annular diffuser.
  turn(black, [
    [0, 0.006],
    [1.17, 0.006],
    [1.19, 0.019],
    [1.19, 0.256],
    [1.14, 0.31],
    [1.06, 0.32],
    [0, 0.32],
  ])
  band(seal, 1.13, 1.22, 0.005, 0.052, 0.007)
  band(steel, 1.16, 1.234, 0.051, 0.023, 0.003)
  band(inlet, 1.175, 1.2, 0.074, 0.176)
  band(black, 0.69, 1.21, 0.243, 0.034, 0.004)
  turn(steel, [
    [1.115, 0.274],
    [1.208, 0.274],
    [1.218, 0.284],
    [1.218, 0.309],
    [1.207, 0.32],
    [1.115, 0.32],
    [1.115, 0.274],
  ])
  band(bright, 1.07, 1.191, 0.32, 0.012)
  band(seal, 1.055, 1.115, 0.331, 0.028)
  band(steel, 1.07, 1.121, 0.337, 0.012)
  band(black, 0.001, 1.062, 0.312, 0.029, 0.004)
  turn(steel, [
    [0, 0.349],
    [0.734, 0.349],
    [0.734, 0.357],
    [0.728, 0.36],
    [0, 0.36],
  ])
  band(inlet, 0.72, 0.947, 0.339, 0.012)
  for (const r of [0.739, 0.773, 0.811, 0.849, 0.887, 0.921]) band(black, r, r + 0.014, 0.349, 0.011)
  radial(64, (a) => box(black, a, 0.838, 0.354, 0.014, 0.011, 0.223))
  band(bright, 0.942, 0.958, 0.349, 0.011)
  band(white, 0.96, 0.989, 0.344, 0.013)
  band(black, 0.99, 1.058, 0.339, 0.021)
  radial(16, (a) => box(black, a, 0.975, 0.355, 0.009, 0.007, 0.047))

  // Upper bonnet, deep louver gap and lip under the vacuum seal.
  turn(black, [
    [0, 3.035],
    [1.122, 3.035],
    [1.149, 3.075],
    [1.149, 3.293],
    [1.067, 3.36],
    [0.75, 3.402],
    [0, 3.402],
  ])
  band(seal, 1.052, 1.107, 2.97, 0.046, 0.004)
  band(steel, 1.07, 1.13, 2.982, 0.019, 0.003)
  band(black, 0.74, 1.175, 3.004, 0.044, 0.007)
  band(bright, 1.121, 1.194, 3.043, 0.011)
  band(inlet, 1.127, 1.154, 3.056, 0.216)
  for (let i = 0; i < 3; i++)
    band(i === 1 ? brass : steel, 1.146, 1.17, 3.06 + i * 0.015, 0.008, 0.002, 0, TAU, 0.68)
  band(seal, 1.11, 1.166, 3.266, 0.018)
  band(steel, 1.092, 1.194, 3.286, 0.031, 0.005)
  turn(teal, [
    [0.71, 3.313],
    [1.17, 3.313],
    [1.118, 3.347],
    [0.85, 3.38],
    [0.71, 3.38],
    [0.71, 3.313],
  ])
  band(black, 0.002, 0.91, 3.378, 0.032)
  band(brass, 0.79, 0.83, 3.404, 0.02)
  band(steel, 0.001, 0.779, 3.405, 0.077, 0.008)
  band(inlet, 0.001, 0.756, 3.48, 0.016)
  band(black, 0.002, 0.62, 3.493, 0.062)
  band(black, 0.001, 0.726, 3.02, 0.037)
  band(bright, 0.71, 0.84, 3.01, 0.038)
  band(white, 0.748, 0.816, 2.999, 0.015)
  band(steel, 0.823, 0.863, 2.996, 0.035)
  band(inlet, 0.864, 0.967, 3.006, 0.017)
  band(steel, 0.969, 1.049, 3.003, 0.029)
  radial(
    20,
    (a, i) => {
      box(black, a, 0.781, 3.003, 0.023, 0.018, 0.114)
      box(black, a, 0.913, 3.009, 0.048, 0.017, 0.118)
      const r = 1.012
      post(steel, polar(a, 3.002, r), polar(a, 2.987, r), 0.017, 6)
      if (i % 5 === 0) {
        post(black, polar(a, 3.024, 0.57), polar(a, 2.992, 0.57), 0.097, 20)
        post(bright, polar(a, 2.992, 0.57), polar(a, 2.98, 0.57), 0.078, 20)
        post(inlet, polar(a, 2.98, 0.57), polar(a, 2.974, 0.57), 0.057, 20)
        post(amber, polar(a, 2.973, 0.57), polar(a, 2.97, 0.57), 0.012, 8)
      }
    },
    0.15,
  )

  // Eight removable covers sit over the copper heat exchanger. Repeating the
  // clamp stations on both ends keeps the central glass visually uninterrupted.
  const step = TAU / 8
  radial(8, (a, i) => {
    const cover = i === 2 ? teal : ivory
    band(cover, 1.149, 1.185, 3.104, 0.167, 0.007, a, step - 0.038, 0.84 + rng() * 0.16)
    band(i === 5 ? black : teal, 1.187, 1.222, 0.083, 0.155, 0.006, a, step - 0.047, 0.8 + rng() * 0.2)
    if (i === 0 || i === 4) {
      stencilArc(sign, 1.187, 3.123, 0.13, a, 0.616)
    } else if (i % 2 === 0) {
      stencilArc(caution, 1.187, 3.13, 0.106, a, 0.44)
    } else {
      for (let j = -7; j <= 7; j++) {
        const b = a + j * 0.03
        box(inlet, b, 1.186, 3.185, 0.019, 0.083, 0.003)
        box(steel, b, 1.187, 3.227, 0.023, 0.004, 0.005)
      }
    }
    if (i === 0 || i === 4) {
      band(black, 1.21, 1.236, 0.09, 0.136, 0.005, a, 0.52)
      band(steel, 1.23, 1.24, 0.105, 0.112, 0.002, a, 0.484)
      band(inlet, 1.237, 1.244, 0.11, 0.102, 0.002, a, 0.474)
      for (let j = 0; j < 3; j++) {
        const k = a - 0.17 + j * 0.043
        stud(steel, k, 1.24, 0.162, 0.012, 0.019)
        stud(j === 1 ? red : amber, k, 1.252, 0.162, 0.01, 0.014, 12, 0, 0.012)
      }
      for (let k = 0; k < 14; k++) {
        box(k === 9 ? safety : black, a + 0.04 + k * 0.012, 1.248, 0.16, 0.009, 0.077, 0.013)
      }
      stud(steel, a - 0.018, 1.24, 0.16, 0.021, 0.033, 12)
      stud(black, a - 0.018, 1.261, 0.16, 0.028, 0.025, 14)
      box(ivory, a - 0.018, 1.29, 0.174, 0.005, 0.019, 0.004)
    } else if (i % 2 === 0) {
      stencilArc(stripes, 1.224, 0.123, 0.064, a, 0.59)
    } else {
      band(inlet, 1.215, 1.227, 0.111, 0.094, 0.002, a, 0.51)
      for (let j = 0; j < 4; j++) {
        strip(steel, 1.232, 0.121 + j * 0.021, 0.008, a, 0.49, 0.57)
      }
      for (let j = -2; j < 3; j++) {
        box(black, a + j * 0.115, 1.231, 0.157, 0.018, 0.111, 0.013)
      }
    }
    for (const dir of [-1, 1]) {
      for (const h of [0.118, 0.204]) hex(a + dir * 0.298, 1.222, h, 0.012)
      for (const h of [3.132, 3.237]) hex(a + dir * 0.298, 1.185, h, 0.012)
      stud(black, a + dir * 0.315, 1.191, 0.3, 0.027, 0.01, 10)
    }

    const b = a + step * 0.5
    // Cam latches, bail, pin heads and gasket.
    band(seal, 1.147, 1.2, 3.056, 0.228, 0.003, b, 0.122)
    band(black, 1.168, 1.21, 3.088, 0.179, 0.005, b, 0.112)
    for (const s of [-1, 1]) {
      box(steel, b, 1.22, 3.168, 0.014, 0.185, 0.034, 0.048 * s)
      hex(b, 1.24, 3.215, 0.009, 0.047 * s)
    }
    for (const y of [3.08, 3.218]) {
      post(steel, polar(b, y, 1.233, -0.069), polar(b, y, 1.233, 0.069), 0.017)
    }
    band(i % 3 === 2 ? black : safety, 1.202, 1.246, 3.109, 0.097, 0.006, b, 0.049)
    box(brass, b, 1.252, 3.172, 0.03, 0.012, 0.012)
    // Lower body duct clamps and anchors.
    band(black, 1.177, 1.235, 0.068, 0.183, 0.007, b, 0.121)
    band(steel, 1.219, 1.244, 0.087, 0.144, 0.007, b, 0.092)
    band(black, 1.217, 1.266, 0.019, 0.054, 0.009, b, 0.18)
    for (const y of [0.118, 0.197]) hex(b, 1.244, y, 0.017)
    hex(b, 1.266, 0.046, 0.013, 0.074)
    hex(b, 1.266, 0.046, 0.013, -0.074)
  })

  // A narrow pair of guide rods for raising the lid, with limit stops.
  for (const a of [TAU * 0.25, TAU * 0.75]) {
    const vertical = (m, x, y, end, r, d = 14) =>
      post(m, polar(a, y, 1.149, x), polar(a, end, 1.149, x), r, d)
    vertical(bright, 0, 0.33, 3.014, 0.0195)
    vertical(hose, -0.033, 0.32, 3.013, 0.008, 8)
    for (const [y, d] of [
      [0.328, 1],
      [3.013, -1],
    ]) {
      vertical(black, 0, y, y + d * 0.052, 0.067)
      vertical(steel, 0, y + d * 0.052, y + d * 0.082, 0.049)
      vertical(black, 0, y + d * 0.082, y + d * 0.157, 0.037)
      vertical(brass, 0, y + d * 0.16, y + d * 0.173, 0.033)
      vertical(steel, 0, y + d * 0.174, y + d * 0.212, 0.029)
      for (let j = 0; j < 4; j++) {
        vertical(seal, 0, y + d * (0.084 + j * 0.018), y + d * (0.092 + j * 0.018), 0.041)
      }
    }
    for (const y of [1.02, 2.49]) vertical(black, -0.008, y, y + 0.021, 0.039)
  }

  // Aged supply hoses: two corrugated trunks, a return, and a loosely tied
  // loom. Every end has a strain relief and the same bolt-on inlet flange.
  const link = (a, r, y, t = 0) => polar(a, y, r, t)
  function port(pt, d, R) {
    const local = (m, x, z, scale, n = 16) => {
      post(m, pt.clone().addScaledVector(Y, d * x), pt.clone().addScaledVector(Y, d * z), R * scale, n)
    }
    local(steel, 0, 0.037, 1.73)
    local(black, 0.037, 0.057, 1.39)
    local(brass, 0.057, 0.13, 1.25, 8)
    local(seal, 0.13, 0.167, 1.12)
    local(steel, 0.167, 0.19, 1.15)
  }
  function feed(a, r, R, spread, t, top, bow, m, corrugated = false) {
    const bottom = link(a, r, 3.54)
    const end = link(a + 0.35, top, 5.36, t)
    port(bottom, 1, R)
    port(end, -1, R)
    const path = tube(
      m,
      [
        bottom,
        bottom.clone().addScaledVector(Y, 0.222),
        link(a, r + spread * 0.37, 3.96, bow),
        link(a + 0.17, r + spread, 4.21, bow + t * 0.45),
        link(a + 0.3, top + 0.07, 4.68, t + 0.08),
        end.clone().addScaledVector(Y, -0.24),
        end,
      ],
      R,
      62,
      14,
    )
    if (corrugated) {
      const rings = Math.ceil(path.getLength() / 0.042)
      for (let j = 0; j < rings; j++) collar(seal, path, j / rings, 0.009, R * 1.085, 12)
    }
    for (const h of [0.244, 0.785]) {
      collar(steel, path, h, 0.024, R * 1.123)
      collar(black, path, h, 0.011, R * 1.138)
    }
  }
  feed(-1.84, 0.39, 0.124, 1.09, -0.26, 1.33, 0.13, hose, true)
  feed(0.96, 0.385, 0.099, 0.7, 0.12, 1.3, -0.32, hose, true)
  feed(2.68, 0.39, 0.08, 0.75, 0.4, 1.2, 0.4, teal)
  feed(-0.12, 0.43, 0.049, 0.46, -0.42, 0.86, 0.06, red)
  feed(-0.56, 0.46, 0.055, 0.62, -0.73, 1.14, -0.12, hose)
  feed(1.7, 0.48, 0.036, 0.48, 0.35, 1.02, 0.21, brass)
  for (let j = 0; j < 10; j++) {
    const a = j * 0.18 - 1.33
    const r = 0.72
    const start = link(a, r, 3.493)
    const end = link(-0.2, 0.6, 5.42, (j - 5) * 0.048)
    const thick = 0.009 + rng() * 0.01
    post(brass, start, link(a, r, 3.57), thick * 1.6, 8)
    tube(
      j === 2 ? safety : hose,
      [
        start,
        link(a, r, 3.61),
        link(a, r + 0.22 + rng() * 0.33, 3.86 + rng() * 0.14),
        link(a + 0.06, 1.14 + rng() * 0.38, 4.04 + rng() * 0.34),
        link(-0.22, 0.78, 4.86, (j - 5) * 0.06),
        end,
      ],
      thick,
      39,
      7,
    )
  }
  band(black, 0.001, 1.68, 5.323, 0.069, 0.012)
  band(steel, 1.64, 1.699, 5.31, 0.048, 0.006)
  band(black, 0.001, 0.951, 5.258, 0.077)
  band(teal, 0.926, 0.964, 5.246, 0.052)
  rig.finish(scene)
}
