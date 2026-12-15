import * as T from 'three'
import { V, rng, sin, cos, PI, TAU, abs, min, max, finish, canvasMap, builder, surface } from './build.js'

export function traces(scene) {
  const b = builder(scene),
    { box, push, tube, cyl, frame, flush } = b,
    r = rng(7723)
  const cinder = surface('concrete', 0xa29a8a),
    plaster = surface('concrete', 0xe8e1c9)
  const rust = finish(0x853c21, 0.72, 0.32),
    iron = finish(0x423f38, 0.5, 0.54)
  const hoses = [finish(0x101214, 0.49), finish(0x6d3620, 0.56), finish(0x1e2320, 0.62)]
  const rubble = [cinder, plaster, cinder, plaster, finish(0x43443c, 0.97)]
  const glint = finish(0x6a7974, 0.095, 0.8)
  const turf = [0x575628, 0x4b532d, 0x816934, 0x2d4125, 0x857442].map((col) =>
    finish(col, 0.72, 0, { side: T.DoubleSide }),
  )
  const pick = (arr) => arr[Math.floor(r() * arr.length)]
  // Worn stenciled safety perimeter
  const stripe = canvasMap(2048, 2048, (c, w, h) => {
    c.translate(1024, 1024)
    c.fillStyle = c.strokeStyle = '#ecb05b'
    function circle(radius, width, pattern = []) {
      c.beginPath()
      c.arc(0, 0, radius, 0, TAU)
      c.lineWidth = width
      c.setLineDash(pattern)
      c.stroke()
    }
    circle(782, 23)
    circle(745, 6)
    circle(666, 40, [8, 39])
    circle(637, 4)
    for (let k = 0; k < 8; k++) {
      if (k % 2 === 0) {
        c.font = 'bold 38px Arial'
        c.textAlign = 'center'
        c.fillText('З О Н А    0 7', 0, 858)
        for (let j of [-1, 1]) c.fillRect(j * 162 - 12, 801, 24, 61)
      }
      for (let i = 0; i < 10; i++) {
        c.rotate(PI / 40)
        c.fillRect(-3, 696, i % 5 ? 3 : 8, i % 5 ? 16 : 36)
      }
    }
    c.resetTransform()
    c.globalCompositeOperation = 'destination-out'
    // Fine chips, boot scuffs, irregular areas of wholesale paint loss.
    for (let i = 0; i < 46000; i++) {
      let a = r(0, TAU),
        d = r(613, 880),
        x = 1024 + sin(a) * d,
        y = 1024 + cos(a) * d
      c.globalAlpha = r(0.16, 0.94)
      let size = r() ** 12
      c.fillRect(x, y, r(1, 6) + size * 24, r(1, 7) + size * 17)
    }
    c.lineWidth = 1.2
    c.setLineDash([])
    for (let i = 0; i < 4100; i++) {
      let x = r(0, w),
        y = r(0, h)
      c.beginPath()
      c.moveTo(x, y)
      c.lineTo(x + r(-100, 130), y + r(-40, 100))
      c.stroke()
    }
  })
  const paint = finish(0xffffff, 0.65, 0, {
    map: stripe,
    alphaTest: 0.37,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -1,
  })
  paint.userData.noCast = true
  push(paint, new T.PlaneGeometry(5.34, 5.34), 0, 0.0009, 0, -PI / 2)
  // Teardown leads. Branches split at clamped couplings on the perimeter.
  for (let i = 0; i < 7; i++) {
    let j = i % 3,
      clusters = [
        [
          [0.93, 0.14, 0.59],
          [1.32, 0.045, 0.76],
          [2.08, 0.034, 0.73],
          [2.83, 0.028, 1.42],
          [3.31, 0.031, 2.32],
          [4.14, 0.03, 2.75],
          [4.86, 0.025, 3.56],
          [5.8, 0.13, 3.78],
        ],
        [
          [-0.8, 0.19, -0.85],
          [-1.35, 0.025, -1.43],
          [-1.25, 0.025, -2.15],
          [-0.28, 0.025, -3.9],
          [-0.84, 0.025, -4.77],
          [-0.26, 0.021, -5.84],
          [0.01, 0.45, -6.77],
        ],
        [
          [-0.71, 0.14, 0.91],
          [-1.09, 0.026, 1.46],
          [-1.34, 0.022, 2.45],
          [-2.43, 0.025, 3.03],
          [-3.26, 0.021, 2.35],
          [-3.86, 0.024, 0.83],
          [-5.21, 0.02, 0.8],
          [-6.74, 0.38, 0.28],
        ],
      ]
    let d = i < 3 ? 0.031 : i > 5 ? 0.012 : 0.018
    let points = clusters[j].map(([x, y, z], k) => [
      x + i * 0.04 + sin(k * i) * i * 0.04,
      y > 0.1 ? y : d + 0.002,
      z + cos(k * i) * i * 0.074,
    ])
    tube(hoses[i === 6 ? 1 : i % 2 === 0 ? 2 : 0], points, d, 55, 9)
  }
  for (let j = 0; j < 3; j++) {
    let pts = []
    for (let k = 0; k <= 48; k++) {
      let a = (k * PI) / 16 + 0.12 * j
      pts.push([
        3.76 + sin(a) * (0.42 + 0.022 * j) + k * 0.005,
        0.022 + 0.016 * j + 0.012 * sin(3 * a),
        1.99 + cos(a) * 0.55 - 0.008 * k,
      ])
    }
    tube(hoses[2], pts, 0.013, 55, 6)
  }
  // Chunks and chips fan out from the opening. Low, sharp glints of safety glass.
  for (let i = 0; i < 1330; i++) {
    let cluster = i < 800,
      ang = cluster ? r(3.63, 4.61) : r(0, TAU)
    let rad = cluster ? 7.51 - r() ** 2 * 4.99 : r(1.38, 7.23)
    let size =
      (cluster ? 0.012 : 0.006) +
      r() ** 4 * (cluster ? 0.056 + 0.26 * max(0, rad - 5) * 0.41 : 0.029 + (rad > 5 ? 0.07 : 0))
    let x = sin(ang) * rad,
      z = cos(ang) * rad,
      aspect = r(0.18, 0.77)
    let g = new T.DodecahedronGeometry(size, 0)
    const p = g.attributes.position
    for (let j = 0; j < p.count; j++) {
      let x = p.getX(j),
        y = p.getY(j),
        z = p.getZ(j)
      let offset = 0.91 + 0.19 * sin((x * 5 + y * 43 + z * 3) * 28)
      p.setXYZ(j, x * offset, y * offset * aspect, z * offset * 0.81)
    }
    g.computeVertexNormals()
    push(i % 9 ? pick(rubble) : glint, g, x, size * aspect * 0.54, z, r(-0.1, 0.13), r(0, 6), r(-0.15, 0.15))
  }
  for (let j = 0; j < 30; j++) {
    let a = r(3.71, 4.52),
      R = r(5.93, 7.32)
    frame(a, R)
    box(
      pick(rubble),
      r(0.17, 0.75),
      r(0.06, 0.22),
      r(0.13, 0.32),
      0,
      r(0.031, 0.132),
      0,
      0,
      r(-0.31, 0.2),
      r(0, 6),
      r(-0.43, 0.42),
    )
  }
  for (let j = 0; j < 9; j++) {
    frame(r(3.74, 4.38), r(5.38, 7.32))
    box(
      j % 2 === 0 ? iron : rust,
      r(0.69, 2.02),
      0.067,
      0.055,
      0,
      r(0.17, 0.32),
      0,
      0,
      r(),
      r(0, 3),
      r(-0.32, 0.37),
    )
  }
  // First shoots in cracks, ivy descending along the damaged lintel.
  function leaf(x, y, z, len, w, a, drop, material) {
    const g = new T.PlaneGeometry(w, len, 2, 2)
    const p = g.attributes.position
    for (let q = 0; q < p.count; q++) {
      let u = p.getX(q),
        v = p.getY(q) / len + 0.5
      p.setXYZ(q, u * (1 - 0.978 * abs(v - 0.48) * 1.91), v * len, v * v * len * 0.37 + abs(u) * 0.47)
    }
    g.computeVertexNormals()
    push(material, g, x, y, z, drop, a)
  }
  for (let i = 0; i < 112; i++) {
    let a = i < 79 ? r(3.74, 4.55) : pick([2.358, 1.8, 4.74, 5.5]) + r(-0.26, 0.26)
    frame(a, r(5.99, 7.39))
    const h = r(0.13, 0.76)
    for (let j = 0; j < 19; j++) {
      let len = h * r(0.32, 1.1)
      leaf(r(-0.09, 0.09), 0.003, r(-0.09, 0.09), len, r(0.017, 0.047), r(0, 6), r(-0.74, 0.78), pick(turf))
    }
  }
  for (let i = 0; i < 37; i++) {
    frame(pick([3.71, 3.93, 4.46, 4.5, 4.63, 2.21]) + r(-0.08, 0.08), r(6.87, 7.27))
    let length = r(0.31, 2.72),
      pts = [],
      phi = r() * 7
    for (let j = 0; j < 21; j++) {
      let t = j / 20,
        x = sin(t * 9 + phi) * 0.082 + t * 0.15,
        y = 5.05 - length * t,
        z = cos(t * 6 + phi) * 0.071
      pts.push([x, y, z])
      let s = r(0.065, 0.21)
      leaf(x, y, z, s, s * 0.63, r(0, TAU), r(1.24, 2.42), pick(turf))
    }
    tube(turf[0], pts, 0.008, 22, 4)
  }
  frame()
  // Unbound log sheets, film sleeves and scattered Polaroid prints.
  const docs = [0, 1, 2, 3].map((i) => {
    const map = canvasMap(384, 512, (c, w, h) => {
      c.fillStyle = ['#c5bda0', '#cccbbd', '#9ba68a', '#e2dac9'][i]
      c.fillRect(0, 0, w, h)
      if (i === 3) {
        c.fillStyle = '#232826'
        c.fillRect(22, 25, 340, 365)
        c.fillStyle = '#54564e'
        c.fillRect(23, 232, 339, 157)
        c.fillStyle = '#9ba698'
        c.fillRect(27, 29, 332, 127)
        for (let j = 0; j < 12; j++) {
          c.fillStyle = j % 2 ? '#25281e' : '#434434'
          c.fillRect(r(30, 310), r(89, 143), r(11, 46), r(67, 179))
        }
      } else {
        c.fillStyle = '#35352a'
        c.font = 'bold 18px monospace'
        c.fillText('ПРОТОКОЛ   №   0' + (7 + i), 23, 45)
        for (let j = 0; j < 28; j++) {
          let y = 82 + j * 14
          for (let k = 0; k < 8; k++) c.fillRect(22 + k * 42, y, r(15, 39), r(2, 4))
          if (i === 1) c.fillRect(22, y + 6, 330, 1)
        }
        c.strokeStyle = '#414064'
        c.lineWidth = 3
        c.beginPath()
        c.arc(305, 440, 42, 0, TAU)
        c.stroke()
      }
      for (let k = 0; k < 190; k++) {
        c.fillStyle = '#59341b10'
        c.beginPath()
        c.arc(r() * w, r() * h, r(2, 14), 0, TAU)
        c.fill()
      }
    })
    return finish(0xffffff, 0.87, 0, { map, side: T.DoubleSide })
  })
  for (let i = 0; i < 83; i++) {
    let [x, z] = pick([
      [2.98, 1.91],
      [2, -4.79],
      [-2.15, 2.55],
      [-4.73, -0.4],
      [0.5, -5],
      [4.8, -0.23],
    ])
    let a = r() * TAU,
      d = r() ** 2 * 1.95
    x += d * cos(a)
    z += d * sin(a)
    if (x * x + z * z < 1.8) continue
    let mat = pick(docs),
      w = (mat === docs[3] ? 0.112 : 0.213) * r(0.78, 1.14)
    let g = new T.PlaneGeometry(w, w * 1.37, 8, 4)
    let p = g.attributes.position,
      k = r(0.002, 0.041)
    for (let j = 0; j < p.count; j++) {
      let u = p.getX(j) / w,
        v = p.getY(j) / w
      p.setZ(j, k * ((u + 0.5) ** 4 + 0.064 * (1 + sin(v * 6))) + 0.01 * (v + 0.7) ** 3)
    }
    g.computeVertexNormals()
    push(mat, g, x, 0.003 + 0.001 * (i % 6), z, -PI / 2, r(0, TAU))
  }
  for (let k = 0; k < 62; k++) {
    let a = r(0, TAU),
      dist = r(2.1, 6.98)
    leaf(
      sin(a) * dist,
      0.003,
      cos(a) * dist,
      r(0.042, 0.136),
      r(0.029, 0.082),
      a + r(-0.9, 0.9),
      PI / 2 - 0.34,
      pick(turf.slice(2)),
    )
  }
  flush()
}
