import * as T from 'three'
import { graffiti } from './graffiti.js'
import {
  V,
  PI,
  TAU,
  sin,
  cos,
  abs,
  min,
  max,
  floor,
  rng,
  finish,
  canvasMap,
  surface,
  builder,
} from './build.js'
export const SUN = V(-0.71, 0.34, -0.62).normalize()
export function addRoom(scene) {
  const { box, push, frame, cyl, tube, ring, flush } = builder(scene),
    r = rng(7549)
  const concrete = surface('concrete'),
    tile = surface('tile'),
    enamel = surface('enamel', 0x819590, 1, 0.12)
  const stone = surface('concrete', 0x938779)
  const dark = finish(0x242727, 0.44, 0.65),
    iron = finish(0x4a4941, 0.49, 0.63),
    rust = finish(0x6c3721, 0.78, 0.48)
  const duct = finish(0x6e7975, 0.56, 0.62),
    yellow = finish(0xc78a33, 0.66, 0.45),
    wire = finish(0x141518, 0.66, 0.1)
  const glass = finish(0x7c9c9a, 0.24, 0.26, {
    side: T.DoubleSide,
    transparent: true,
    opacity: 0.19,
    depthWrite: false,
  })
  const step = TAU / 16,
    W = 15 * Math.tan(step / 2)
  // The slab under the plant. Kept separate for its reflected camera.
  const floorMat = surface('floor')
  const slab = new T.Mesh(new T.PlaneGeometry(16.4, 16.4), floorMat)
  slab.geometry.attributes.uv.array.forEach((v, i, a) => (a[i] = (v * 16.4) / 4.8))
  slab.rotation.x = -PI / 2
  slab.receiveShadow = true
  slab.name = 'Slab'
  scene.add(slab)
  const signs = makeSigns(),
    stains = wash(r)
  const film = finish(0xd5d9cd, 0.61, 0, {
    map: stains,
    transparent: true,
    depthWrite: false,
    side: T.DoubleSide,
  })
  const shade = finish(0x171d1c)
  // Damaged panels have a faceted torn edge instead of a straight cut.
  function breakPanel(mat, pts, depth, z) {
    const s = new T.Shape(pts.map((a) => new T.Vector2(...a)))
    const g = new T.ExtrudeGeometry(s, { depth, bevelEnabled: false })
    push(mat, g, 0, 0, z)
  }
  function shard(x1, x2, y1, y2) {
    let o = r() > 0.5 ? 1 : -1,
      pts = [
        [x1, y1],
        [x1, y2],
        [x2, y2],
      ]
    for (let i = 0; i < 7; i++) pts.push([r(x1, x2), r(y1 + 0.04, y2 - 0.04)])
    pts = pts.slice(0, 3).concat(pts.slice(3).sort((a, b) => b[0] - a[0]))
    if (o < 0) pts.forEach((p) => (p[1] = y1 + y2 - p[1]))
    push(glass, new T.ShapeGeometry(new T.Shape(pts.map((a) => new T.Vector2(...a)))), 0, 0, 7.572)
  }
  for (let i = 0; i < 16; i++) {
    let a = step * i,
      window = [2, 3, 5, 6, 9, 10, 11, 12, 14].includes(i),
      hole = i === 10 || i === 11
    frame(a)
    if (i === 0) {
      for (const side of [-1, 1]) {
        box(enamel, 1.45, 3, 0.14, side * 0.76, 1.5, 7.51, 0.01)
        box(dark, 0.65, 0.57, 0.06, side * 0.58, 1.76, 7.416, 0.02)
        box(duct, 0.6, 0.52, 0.07, side * 0.58, 1.76, 7.415)
        for (let k = -2; k < 3; k++) box(iron, 0.6, 0.012, 0.012, side * 0.58, 1.76 + k * 0.089, 7.37)
        box(iron, 0.38, 0.075, 0.07, side * 0.3, 1, 7.406, 0.018)
      }
      box(concrete, W, 2.5, 0.45, 0, 4.25, 7.72)
      box(dark, W, 0.14, 0.21, 0, 3, 7.45)
      box(shade, 0.1, 3, 0.1, 0, 1.5, 7.55)
      push(signs[4], new T.PlaneGeometry(1.35, 0.67), 0, 2.63, 7.406, 0, PI)
    } else if (!hole) {
      let h = window ? 1.04 : 1.77
      box(concrete, W + 0.09, h, 0.48, 0, h / 2, 7.75)
      box(tile, W - 0.08, h - 0.08, 0.028, 0, h / 2 + 0.02, 7.502, 0, 0, 0, 0, [0.5, h / 3.6])
      box(iron, W - 0.08, 0.055, 0.075, 0, h, 7.457)
      if (!window) {
        box(concrete, W + 0.12, 3.59, 0.5, 0, 3.565, 7.751)
        push(film, new T.PlaneGeometry(2.87, 5.18), 0, 2.63, 7.467, 0, PI)
        // Leave the original slab and breakage random sequence intact.
        const label = { 7: 1, 8: 0, 4: 2, 13: 3, 15: 6, 1: 5 }[i]
        const x = r(-0.08, 0.08)
        const y = label === 0 ? 2.55 : r(1.61, 2.12)
        const tilt = r(-0.05, 0.05)
        const tag = {
          7:  [2.54, 0, 2.36, 0.032],
          13: [2.14, -0.19, 2.88, -0.049],
          15: [2.54, 0, 2.98, 0.042],
        }[i]
        if (tag) {
          const [width, cx, cy, angle] = tag
          push(signs[label], new T.PlaneGeometry(width, width/2), cx, cy, 7.485, 0, PI, angle)
        } else {
          push(signs[label], new T.PlaneGeometry(2.34, 1.17), x, y, 7.393, 0, PI, tilt)
        }
        if (i === 8 || i === 13 || i === 4) {
          for (let j = 0; j < 3; j++) {
            let p = 1.05 - j * 0.102
            cyl(j === 0 ? rust : iron, 0.037, 3.96, p, 2.08, 7.33)
            for (let k = 0; k < 4; k++) cyl(dark, 0.047, 0.086, p, 0.37 + k * 1.07, 7.33)
          }
        }
        if (i === 7 || i === 15)
          for (let j = 0; j < 19; j++) {
            const cx = -1.08 + j * 0.113
            box(enamel, 0.093, 0.83, 0.18, cx, 0.495, 7.27, 0.021)
          }
      } else {
        box(concrete, W + 0.15, 0.98, 0.54, 0, 4.86, 7.77)
        box(stone, W, 0.09, 0.76, 0, 1.055, 7.55, 0.012)
        for (let j = 0; j <= 4; j++) {
          const x = -1.38 + 0.69 * j
          if (j !== 2 || i !== 9) box(iron, 0.062, 3.35, 0.108, x, 2.742, 7.602)
          if (j === 4) continue
          for (let k = 0; k < 3; k++) {
            const y = 1.11 + k * 1.08
            if (k === 0 || r() < 0.83) box(iron, 0.69, 0.049, 0.079, x + 0.345, y, 7.59)
            if (r() < 0.34) box(glass, 0.67, 1.05, 0.009, x + 0.345, y + 0.54, 7.59)
            else if (r() < 0.69) shard(x + 0.015, x + 0.675, y + 0.015, y + 1.062)
          }
        }
        if (i === 9 || i === 6 || i === 14) {
          let count = i === 9 ? 6 : 11
          for (let j = 0; j < count; j++) {
            let len = r() < 0.23 ? r(0.85, 2.51) : 2.62
            box(
              enamel,
              len,
              0.029,
              0.132,
              (2.62 - len) * 0.5,
              4.24 - 0.097 * j,
              7.332,
              0,
              r(-0.7, -0.36),
              0,
              (j / count) ** 3 * (i === 9 ? 0.25 : -0.235),
            )
          }
          for (let j of [-1, 0, 1])
            tube(
              wire,
              [
                [1.05 * j, 4.3, 7.343],
                [1.05 * j, 3.96, 7.33],
                [1.05 * j + 0.02, 2.8 + r(-1, 0), 7.342],
              ],
              0.004,
              6,
              4,
            )
        }
      }
    } else {
      let pts = [
        [-1.59, -0.3],
        [1.59, -0.3],
      ]
      for (let j = 0; j <= 22; j++) {
        let x = 1.59 - (3.18 * j) / 22,
          dist = i === 10 ? 1.59 - x : x + 1.59
        pts.push([x, 0.07 + dist ** 2 * 0.06 + r(-0.14, 0.25)])
      }
      breakPanel(concrete, pts, 0.55, 7.48)
      pts = [
        [-1.61, 5.5],
        [1.61, 5.5],
      ]
      for (let j = 0; j <= 25; j++)
        pts.push([1.61 - (3.22 * j) / 25, 5.21 - r(0.025, 0.23) - Math.pow(j / 25 - 0.5, 2) * 1.7])
      breakPanel(concrete, pts, 0.75, 7.35)
      for (let j = 0; j < 19; j++) {
        let x = r(-1.46, 1.46)
        tube(
          rust,
          [
            [x, 5.23, 7.6],
            [x, 4.88, 7.54],
            [x + r(-0.19, 0.16), r(4.13, 4.79), r(7.28, 7.77)],
          ],
          r(0.007, 0.014),
          5,
          5,
        )
      }
      for (let j = 0; j < 5; j++) {
        let x = r(-1.36, 1.42)
        tube(
          rust,
          [
            [x, 0.04, 7.6],
            [x, 0.46, 7.54],
            [x + r(-0.38, 0.3), r(0.58, 1.34), r(7.2, 7.75)],
          ],
          0.012,
          6,
          6,
        )
      }
    }
    if (!hole) {
      box(stone, W + 0.14, 0.59, 0.55, 0, 5.035, 7.31)
      box(dark, W + 0.1, 0.105, 0.29, 0, 0.077, 7.376)
      box(enamel, W + 0.05, 0.29, 0.34, 0, 4.527, 7.275, 0.012)
      for (let k = 0; k < 3; k++) box(dark, W, 0.012, 0.012, 0, 4.44 + 0.087 * k, 7.099)
      for (let k of [-1, 1]) box(iron, 0.068, 0.36, 0.37, k * 1.193, 4.527, 7.26)
    }
    // Ring of concrete piers. One has completely sheared.
    frame(a + step / 2)
    if (i !== 10) {
      box(concrete, 0.369, 5.44, 0.68, 0, 2.69, 7.44, 0.022)
      box(enamel, 0.387, 1.69, 0.71, 0, 0.868, 7.43, 0.018)
      box(iron, 0.4, 0.085, 0.723, 0, 1.72, 7.43, 0.008)
      box(stone, 0.591, 0.52, 0.96, 0, 4.843, 7.28, 0.019)
      if (i % 2 === 0) {
        box(iron, 0.255, 0.364, 0.163, 0, 1.934, 7.04, 0.015)
        cyl(duct, 0.018, 2.69, 0.069, 3.45, 7.06)
        box(yellow, 0.17, 0.058, 0.012, 0, 1.98, 6.954)
        cyl(rust, 0.044, 0.05, 0, 1.888, 6.95, 14, PI / 2)
      }
    }
    if (i !== 10) box(stone, 0.24, 0.318, 4.85, 0, 5.19, 5.031, 0.012)
    // Recessed service channel, fluorescent trays and suspension rails.
    if (i % 2 === 0) {
      frame(a)
      let y = i === 12 ? 3.99 : 4.58,
        tilt = i === 12 ? 0.265 : 0
      for (let j of [-1, 1]) {
        const h = 5.36 - y - j * tilt * 0.77
        cyl(iron, 0.01, h, j * 0.767, 5.36 - h * 0.5, 4.89)
      }
      box(enamel, 1.95, 0.13, 0.38, 0, y, 4.89, 0.013, 0, 0, tilt)
      for (let j of [-1, 1]) {
        if (i === 12 && j === -1) continue
        const m =
          i === 4 || i === 14 ? new T.MeshBasicMaterial({ color: new T.Color(1.22, 1.56, 1.54) }) : duct
        cyl(m, 0.028, 1.81, 0, y - 0.099, 4.89 + j * 0.088, 10, 0, PI / 2 + tilt)
      }
    }
  }
  frame()
  cyl(concrete, 8.29, 0.24, 0, 5.47, 0, 64)
  ring(stone, 2.62, 3.01, 5.13, 0.49)
  ring(enamel, 2.69, 3.085, 4.88, 0.121)
  ring(dark, 2.21, 2.68, 5.181, 0.091)
  for (let j = 0; j < 4; j++) {
    push(
      j === 2 ? rust : iron,
      new T.TorusGeometry(5.937 + j * 0.137, j === 2 ? 0.077 : 0.053, 8, 122),
      0,
      4.78,
      0,
      PI / 2,
    )
  }
  for (let i = 0; i < 32; i++) {
    frame(((i + 0.5) * TAU) / 32)
    box(iron, 0.044, 0.073, 0.74, 0, 4.67, 6.144)
    for (let q of [-1, 1]) box(iron, 0.039, 0.69, 0.039, 0, 5.017, 6.155 + q * 0.342)
  }
  // Irregular fallen loom and loops draping in front of the window heads.
  for (let k = 0; k < 28; k++) {
    let a = r(0, TAU),
      span = r(0.25, 0.84),
      d = r(4.73, 6.9),
      h = r(0.54, 2.23)
    for (let j = 0; j < (k % 3 ? 1 : 4); j++) {
      let points = []
      for (let i = 0; i <= 6; i++) {
        let f = i / 6,
          an = a + span * f,
          R = d - 0.71 * sin(PI * f) + 0.055 * j
        points.push([sin(an) * R, 5.23 - (h + j * 0.097) * sin(PI * f), cos(an) * R])
      }
      frame()
      tube(j === 1 ? rust : wire, points, r(0.007, 0.025), 21, 6)
    }
  }
  flush()
  return slab
}

function wash(r) {
  return canvasMap(512, 1024, (c, w, h) => {
    for (let i = 0; i < 1300; i++) {
      let x = r() * w,
        y = r() ** 5 * h,
        d = r(2, 43),
        l = r(7, 470)
      let g = c.createLinearGradient(0, y, 0, y + l)
      g.addColorStop(0, 'rgba(43,30,19,' + r(0.02, 0.13) + ')')
      g.addColorStop(1, 'rgba(18,12,6,0)')
      c.fillStyle = g
      c.fillRect(x, y, d * r() ** 2, l)
    }
  })
}
function makeSigns() {
  const r = rng(810)
  return ['07', 'three.js', 'ДІЛЯНКА  Б', 'thespite', 'ВИХІД', 'СЕКТОР  7', 'mrdoob'].map((label, i) => {
    if (i === 1 || i === 3 || i === 6) return graffiti(label)
    const map = canvasMap(1024, 512, (c, w, h) => {
      c.textAlign = 'center'
      c.fillStyle = i === 4 ? '#d9dcbd' : '#252520'
      c.strokeStyle = '#342d25'
      if (i === 0) {
        c.font = '900 425px Arial'
        c.fillText('07', 480, 370)
        c.fillRect(208, 391, 551, 7)
        c.font = 'bold 45px Arial'
        c.fillText('Л А Б О Р А Т О Р І Я', 482, 451)
      } else {
        c.font = 'bold 91px Arial'
        c.fillText(label, 512, 228)
        c.fillRect(164, 260, 699, 9)
        c.font = 'bold 49px Arial'
        c.fillText(i === 4 ? 'EXIT' : i === 2 ? 'ДОСТУП ОБМЕЖЕНО' : 'БІОФІЗИКА', 512, 344)
      }
      c.globalCompositeOperation = 'destination-out'
      for (let k = 0; k < 30500; k++) {
        c.fillStyle = 'rgba(0,0,0,' + r(0.13, 0.83) + ')'
        c.fillRect(r() * w, r() * h, r(0.4, 5), r(0.5, 6))
      }
    })
    const m = finish(0xffffff, 0.86, 0, { map, transparent: true, opacity: 0.89, depthWrite: false })
    m.userData.order = 2
    return m
  })
}
