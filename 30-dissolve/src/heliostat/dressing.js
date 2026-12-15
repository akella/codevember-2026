// Service benches, abandoned apparatus, camp and the inspection trolley.
// Each assembly has a local +Z front. Static surfaces are batched by finish.
import * as T from 'three'

function painter(size) {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  return canvas.getContext('2d')
}
function texture(ctx) {
  const t = new T.CanvasTexture(ctx.canvas)
  t.colorSpace = T.SRGBColorSpace
  t.wrapS = t.wrapT = T.RepeatWrapping
  t.anisotropy = 4
  return t
}

function patina(r, fabric = false) {
  const c = painter(512)
  c.fillStyle = '#e1dfd8'
  c.fillRect(0, 0, 512, 512)
  for (const n of [8, 32, 128, 512]) {
    const noise = painter(n),
      d = noise.createImageData(n, n)
    for (let k = 0; k < d.data.length; k += 4) {
      const v = 255 * r()
      d.data.set([v, v, v, 255], k)
    }
    noise.putImageData(d, 0, 0)
    c.globalAlpha = n === 512 ? 0.18 : 0.145
    c.drawImage(noise.canvas, 0, 0, 512, 512)
  }
  if (fabric) {
    c.globalAlpha = 0.24
    c.fillStyle = '#534e44'
    for (let j = 0; j < 512; j += 3) {
      c.fillRect(0, j, 512, 1)
      c.fillRect(j, 0, 1, 512)
    }
  }
  for (let i = 0; i < 800; i++) {
    const x = r() * 512,
      y = r() * 512,
      a = 0.2 + Math.pow(r(), 9) * 4
    if (!fabric && r() < 0.35) {
      c.globalAlpha = 0.11 * r()
      c.fillStyle = '#55210d'
      c.fillRect(x - a, y, a * 1.5, 8 + 70 * r())
    }
    c.fillStyle = r() < 0.75 ? '#342719' : '#9f582b'
    c.globalAlpha = 0.11 + r() * 0.58
    for (let j = 0; j < 6; j++) c.fillRect(x + r() * a * 2, y + r() * a, a * 0.68, a * 0.8)
    if (!fabric && r() < 0.22) {
      c.globalAlpha = 0.37
      c.fillStyle = r() < 0.25 ? '#282622' : '#fffbee'
      c.save()
      c.translate(x, y)
      c.rotate(r() - 0.5)
      c.fillRect(0, 0, r() * 33, 0.8)
      c.restore()
    }
  }
  c.globalAlpha = 1
  return texture(c)
}

// 512 x 256 plates, with UV gutters. Shared physical details are added in 3D.
function panels(r, dirt) {
  const c = painter(2048)
  const ink = '#1d2422',
    linen = '#cdc6af',
    teal = '#465754',
    red = '#922014'
  const rect = (x, y, w, h, col) => {
    c.fillStyle = col
    c.fillRect(x, y, w, h)
  }
  const text = (x, y, str, s, color = ink, font = 'bold') => {
    c.fillStyle = color
    c.font = font + ' ' + s + 'px "Arial Narrow", Arial, sans-serif'
    c.fillText(str, x, y)
  }
  const line = (x, y, u, v, col, width = 1.4) => {
    c.strokeStyle = col
    c.lineWidth = width
    c.beginPath()
    c.moveTo(x, y)
    c.lineTo(u, v)
    c.stroke()
  }
  const plate = (id, color, fn) => {
    c.save()
    c.translate((id % 4) * 512, Math.floor(id / 4) * 256)
    c.beginPath()
    c.rect(0, 0, 512, 256)
    c.clip()
    rect(0, 0, 512, 256, color)
    fn()
    c.globalCompositeOperation = 'multiply'
    c.globalAlpha = 0.84
    c.drawImage(dirt.image, -10, -r() * 200, 535, 535)
    c.restore()
  }
  plate(0, '#183332', () => {
    for (let i = -6; i < 7; i++) line(256 + 40 * i, 8, 256 + 40 * i, 248, '#78958e', 1.5)
    for (let i = -3; i < 4; i++) line(0, 128 + 40 * i, 512, 128 + 40 * i, '#78958e', 1.5)
    for (let i = 0; i < 64; i++) line(i * 8, 123, i * 8, 133, '#839d8c')
    for (let i = 0; i < 32; i++) line(249, i * 8, 263, i * 8, '#839d8c')
    const g = c.createRadialGradient(256, 128, 16, 256, 128, 258)
    g.addColorStop(0, '#b2c5bb22')
    g.addColorStop(1, '#000808be')
    rect(0, 0, 512, 256, g)
  })
  plate(1, linen, () => {
    text(26, 35, 'ОСЦИЛЛОГРАФ    С1–94', 24)
    text(403, 35, '∿  10 МГц', 17)
    line(12, 49, 500, 49, ink)
    for (let j = 0; j < 2; j++)
      for (let i = 0; i < 5; i++) {
        let x = 54 + 98 * i,
          y = 86 + 100 * j
        text(
          x - 35,
          y + 49,
          [
            'ВРЕМЯ',
            'УСИЛ.',
            'V / ДЕЛ',
            'СИНХР.',
            'ЗАПУСК',
            '   ВХОД',
            'УРОВЕНЬ',
            'ФОКУС',
            '  1 МΩ',
            '  СЕТЬ',
          ][j * 5 + i],
          14,
        )
        for (let k = -8; k < 9; k++) {
          const a = k * 0.294
          line(
            x + 24 * Math.sin(a),
            y - 24 * Math.cos(a),
            x + 32 * Math.sin(a),
            y - 32 * Math.cos(a),
            ink,
            k % 4 ? 1.6 : 4,
          )
        }
      }
  })
  plate(2, ink, () => {
    rect(11, 10, 490, 232, '#f2e9d0')
    text(24, 45, 'Э 378', 20)
    text(211, 202, 'mA', 52)
    for (let i = -25; i <= 25; i++) {
      const x = 256 + 299 * Math.sin(i * 0.031),
        y = 363 - 299 * Math.cos(i * 0.031)
      line(
        x,
        y,
        x - (i % 5 ? 9 : 22) * Math.sin(i * 0.031),
        y + (i % 5 ? 9 : 22) * Math.cos(i * 0.031),
        i > 19 ? red : ink,
        i % 5 ? 2 : 4,
      )
      if (i % 5 === 0) text(x - 13, y - 8, String(25 + i), 21)
    }
    line(256, 324, 88, 117, red, 5)
    text(36, 221, 'ГОСТ 8711–78', 14)
  })
  plate(3, '#444743', () => {
    for (let x = 0; x < 5; x++)
      for (let i = 0; i < 18; i++) {
        const a = 10 + x * 102,
          t = 12 + i * 13
        rect(a, t, 85, 7, '#0a0b0a')
        rect(a, t + 7, 85, 2, '#94988f')
      }
  })
  plate(4, '#171e20', () => {
    text(21, 45, 'БЛОК ПИТАНИЯ   Б5–47', 25, '#dad5bf')
    for (let j = 0; j < 6; j++) {
      const x = 23 + j * 81
      rect(x, 86, 64, 97, '#818885')
      rect(x + 5, 90, 54, 89, ink)
      text(x + 19, 214, String(j + 1).padStart(2, '0'), 20, '#d2d0ba')
      for (let i = 0; i < 6; i++) rect(x + 9, 94 + i * 14, 47, 11, r() < 0.13 ? '#811e0b' : '#363938')
    }
  })
  plate(5, '#212b28', () => {
    rect(6, 6, 500, 244, '#d4cfb6')
    rect(11, 11, 490, 234, ink)
    text(47, 66, 'ИНСТИТУТ БИОФИЗИКИ', 33, linen)
    line(18, 87, 493, 87, linen, 3)
    text(43, 156, 'ЛАБ. 07', 52, linen)
    text(42, 216, 'ИНВ. № 001482    •    1986 г.', 30, linen)
  })
  plate(6, '#eed054', () => {
    c.strokeStyle = ink
    c.lineWidth = 15
    c.beginPath()
    c.moveTo(256, 22)
    c.lineTo(470, 232)
    c.lineTo(42, 232)
    c.closePath()
    c.stroke()
    c.fillStyle = ink
    c.beginPath()
    for (const [x, y] of [
      [263, 66],
      [295, 66],
      [256, 126],
      [285, 123],
      [234, 210],
      [245, 147],
      [216, 153],
    ])
      c.lineTo(x, y)
    c.fill()
  })
  plate(7, '#b9b8a8', () => {
    text(22, 51, 'АВАРИЙНОЕ', 38, red)
    text(22, 100, 'ОТКЛЮЧЕНИЕ', 38, red)
    rect(10, 126, 492, 120, red)
    text(35, 208, 'СЕКТОР   07', 60, linen)
  })
  plate(8, '#e3dfcc', () => {
    text(36, 55, 'ЖУРНАЛ НАБЛЮДЕНИЙ', 33)
    text(36, 90, 'ЛАБОРАТОРИЯ № 07', 24)
    line(18, 112, 494, 112, ink, 4)
    text(49, 187, 'Серия   № 82 – 3         17 / VI', 28, '#242962', 'italic')
    line(24, 206, 493, 206, ink)
  })
  plate(9, '#c44423', () => {
    rect(0, 16, 512, 226, linen)
    text(34, 86, 'НАРЗАН', 68, '#385055')
    text(39, 131, 'МИНЕРАЛЬНЫЙ', 28, '#385055')
    rect(0, 154, 512, 68, red)
    text(84, 198, 'КИСЛОВОДСК', 30, linen)
  })
  plate(10, '#e1dac0', () => {
    text(38, 66, 'НЕ ВКЛЮЧАТЬ', 53, red)
    rect(0, 92, 512, 9, red)
    text(50, 170, 'не работает!', 49, ink, 'italic')
    text(307, 235, '4.V.92', 33, ink, 'italic')
  })
  plate(11, teal, () => {
    for (let i = 0; i < 8; i++)
      for (let j = 0; j < 18; j++) {
        let x = 10 + j * 28,
          y = 16 + i * 29
        rect(x, y, 20, 23, '#181a19')
        rect(x, y, 19, 19, j === 17 && i === 0 ? red : i === 7 ? '#77776f' : '#b3ad94')
        text(x + 4, y + 13, 'ЙЦУКЕНГШЩЗХЪФЫВАПР'[j], 10)
      }
  })
  return texture(c)
}

export function addDressing(scene, obstacle) {
  let seed = 19366
  const rnd = () => (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296
  const range = (a, b) => a + (b - a) * rnd()
  const metalMap = patina(rnd),
    clothMap = patina(rnd, true),
    atlas = panels(rnd, metalMap)
  const finishes = []
  function finish(map, metalness, roughness, bumpScale = 0) {
    const mat = new T.MeshStandardMaterial({
      map,
      metalness,
      roughness,
      vertexColors: true,
      ...(bumpScale ? { bumpMap: map, bumpScale } : {}),
    })
    const data = { mat, p: [], n: [], color: [], uv: [], indices: [] }
    finishes.push(data)
    return data
  }
  const paint = finish(metalMap, 0.24, 0.56, 0.00075)
  const steel = finish(metalMap, 0.73, 0.42, 0.0006)
  const textile = finish(clothMap, 0, 0.92, 0.0007)
  const rubber = finish(null, 0.07, 0.64)
  const glass = finish(null, 0.33, 0.16)
  const labels = finish(atlas, 0.16, 0.56)
  const screen = finish(atlas, 0.3, 0.14)
  const C = new T.Color(),
    V = new T.Vector3(),
    N = new T.Vector3(),
    Q = new T.Quaternion()
  const tau = 2 * Math.PI,
    h = Math.PI / 2
  const blue = 0x64847e,
    green = 0x365956,
    ivory = 0xddd6b9,
    black = 0x202326,
    gray = 0x656866,
    chrome = 0xb5ada0,
    rust = 0xae4e22,
    wire = 0x151615
  const boxGeo = new T.BoxGeometry(1, 1, 1),
    cylinderCache = new Map()
  let world = new T.Matrix4()
  const mat = (x, y, z, a = 0, rx = 0, rz = 0) =>
    new T.Matrix4().makeRotationFromEuler(new T.Euler(rx, a, rz, 'YXZ')).setPosition(x, y, z)
  function local(x, y, z, a, fn, rx = 0, rz = 0) {
    const prev = world
    world = prev.clone().multiply(mat(x, y, z, a, rx, rz))
    fn()
    world = prev
  }
  const bay = (i, r, fn, x = 0, a = 0) => {
    const b = (i * tau) / 16
    local(Math.sin(b) * r - x * Math.cos(b), 0, Math.cos(b) * r + x * Math.sin(b), b + Math.PI + a, fn)
  }
  const block = (w, d, x = 0, z = 0) => {
    V.set(x, 0, z).applyMatrix4(world)
    const a = Math.atan2(world.elements[8], world.elements[10])
    obstacle(V.x, V.z, w, d, a)
  }
  // Batch a transformed mesh and apply metric texture coordinates to block faces.
  function add(g, m, color, matrix, dims, tile = -1) {
    const { position, normal, uv } = g.attributes
    const transform = world.clone().multiply(matrix)
    Q.setFromRotationMatrix(transform)
    const offset = m.p.length / 3
    C.set(color)
    const intensity = range(0.9, 1.05)
    const u0 = rnd(),
      v0 = rnd()
    for (let i = 0; i < position.count; i++) {
      N.fromBufferAttribute(normal, i)
      V.fromBufferAttribute(position, i)
      let u = uv.getX(i),
        v = uv.getY(i)
      if (dims) {
        V.multiply(dims)
        if (tile < 0) {
          u = u * (Math.abs(N.x) > 0.5 ? dims.z : dims.x) * 1.54 + u0
          v = v * (Math.abs(N.y) > 0.5 ? dims.z : dims.y) * 1.54 + v0
        }
      }
      if (tile >= 0) {
        u = ((tile % 4) + 0.012 + u * 0.976) * 0.25
        v = 1 - (Math.floor(tile / 4) + 0.025 + (1 - v) * 0.95) * 0.125
      }
      N.applyQuaternion(Q)
      V.applyMatrix4(transform)
      const s = intensity * (V.y < 0.18 ? 0.68 + Math.max(0, V.y) * 1.77 : 1) * (N.y < -0.4 ? 0.63 : 1)
      m.p.push(V.x, V.y, V.z)
      m.n.push(N.x, N.y, N.z)
      m.color.push(C.r * s, C.g * s, C.b * s)
      m.uv.push(u, v)
    }
    for (const id of g.index.array) m.indices.push(id + offset)
  }
  const size = new T.Vector3()
  function box(x, y, z, w, b, d, col, m = paint, a = 0, rx = 0, rz = 0) {
    add(boxGeo, m, col, mat(x, y, z, a, rx, rz), size.set(w, b, d))
  }
  const plane = new T.PlaneGeometry(1, 1)
  function label(tile, x, y, z, w, b, rx = 0, a = 0, rz = 0) {
    add(plane, tile === 0 ? screen : labels, 0xffffff, mat(x, y, z, a, rx, rz), size.set(w, b, 1), tile)
  }
  function cyl(x, y, z, r, length, col, m = steel, rx = 0, rz = 0, sides = 10, top = 1) {
    const key = sides + '-' + top
    if (!cylinderCache.has(key)) cylinderCache.set(key, new T.CylinderGeometry(top, 1, 1, sides, 1))
    add(cylinderCache.get(key), m, col, mat(x, y, z, 0, rx, rz), size.set(r, length, r))
  }
  function cord(points, radius = 0.009, color = wire, m = rubber, segments = 28, sides = 6) {
    const curve = new T.CatmullRomCurve3(points.map((v) => new T.Vector3(...v)))
    const tube = new T.TubeGeometry(curve, segments, radius, sides, false)
    add(tube, m, color, new T.Matrix4())
  }
  function pipe(a, b, radius = 0.012, color = chrome, m = steel) {
    const start = new T.Vector3(...a),
      end = new T.Vector3(...b)
    const length = start.distanceTo(end)
    const q = new T.Quaternion().setFromUnitVectors(
      new T.Vector3(0, 1, 0),
      end.clone().sub(start).normalize(),
    )
    const matrix = new T.Matrix4().makeRotationFromQuaternion(q).setPosition(start.lerp(end, 0.5))
    if (!cylinderCache.has('pipe')) cylinderCache.set('pipe', new T.CylinderGeometry(1, 1, 1, 8))
    add(cylinderCache.get('pipe'), m, color, matrix, size.set(radius, length, radius))
  }

  // A rolled sheet-metal lip around housings. Central faces retain flat normals.
  const roundGeo = new T.BoxGeometry(1, 1, 1, 3, 3, 3),
    base = roundGeo.attributes.position.clone()
  function housing(x, y, z, w, b, d, color, m = paint, bevel = 0.009) {
    const { position, normal, uv } = roundGeo.attributes
    const half = [w / 2, b / 2, d / 2]
    bevel = Math.min(bevel, w * 0.46, b * 0.46, d * 0.46)
    for (let i = 0; i < position.count; i++) {
      V.fromBufferAttribute(base, i)
      N.set(0, 0, 0)
      let count = 0
      for (let k = 0; k < 3; k++) {
        let v = V.getComponent(k)
        if (Math.abs(v) > 0.4) {
          N.setComponent(k, Math.sign(v))
          count++
        }
        V.setComponent(k, Math.sign(v) * (half[k] - bevel))
      }
      N.normalize()
      V.addScaledVector(N, bevel)
      position.setXYZ(i, V.x, V.y, V.z)
      normal.setXYZ(i, N.x, N.y, N.z)
      uv.setXY(i, (i < 32 ? V.z : V.x) * 1.75 + 0.5, (i >= 32 && i < 64 ? V.z : V.y) * 1.75 + 0.5)
    }
    add(roundGeo, m, color, mat(x, y, z))
  }
  function grip(x, y, z, l, col = chrome) {
    for (const side of [-1, 1]) box(x + side * (l / 2 - 0.01), y, z + 0.014, 0.013, 0.013, 0.03, col, steel)
    box(x, y, z + 0.033, l, 0.015, 0.015, col, steel)
  }
  function dial(x, y, z, r, col = black) {
    cyl(x, y, z + 0.003, r * 1.15, 0.006, chrome, steel, h, 0, 12)
    cyl(x, y, z + 0.015, r, 0.022, col, rubber, h, 0, 12, 0.92)
    const a = range(-2.2, 2.2)
    box(
      x - Math.sin(a) * r * 0.56,
      y + Math.cos(a) * r * 0.56,
      z + 0.0265,
      0.0025,
      r * 0.65,
      0.002,
      ivory,
      paint,
      0,
      0,
      a,
    )
  }
  function meter(col = ivory) {
    housing(0, 0.082, 0, 0.36, 0.164, 0.32, col)
    label(2, -0.068, 0.091, 0.1606, 0.178, 0.107)
    dial(0.095, 0.082, 0.16, 0.037)
    dial(0.148, 0.045, 0.16, 0.012, 0xa6351d)
    label(3, 0, 0.1646, -0.009, 0.228, 0.158, -h)
    label(5, 0, 0.081, -0.1606, 0.14, 0.065, 0, Math.PI)
  }
  function scope() {
    housing(0, 0.16, 0, 0.565, 0.32, 0.456, 0xb0b5a7, paint, 0.015)
    housing(0, 0.163, 0.221, 0.566, 0.313, 0.044, ivory)
    housing(-0.131, 0.159, 0.251, 0.258, 0.234, 0.04, 0x454947, rubber)
    housing(-0.131, 0.159, 0.271, 0.225, 0.205, 0.023, black, rubber)
    label(0, -0.131, 0.159, 0.283, 0.211, 0.189)
    label(1, 0.132, 0.161, 0.244, 0.257, 0.277)
    for (let i = 0; i < 5; i++)
      for (let j = 0; j < 2; j++) {
        let x = 0.132 + (i - 2) * 0.05,
          y = 0.161 + (42 - 100 * j) * 0.00108
        if (j === 1 && i < 2) {
          cyl(x, y, 0.252, 0.012, 0.016, chrome, steel, h)
          cyl(x, y, 0.263, 0.009, 0.011, black, rubber, h)
        } else dial(x, y, 0.244, i % 2 ? 0.016 : 0.021, j === 1 && i === 4 ? 0xa5452d : black)
      }
    for (let i = 0; i < 2; i++) {
      label(3, i * 0.273 - 0.136, 0.3206, -0.108, 0.204, 0.124, -h)
      label(3, i * 0.566 - 0.283, 0.189, -0.048, 0.26, 0.127, 0, i ? h : -h)
      box(i * 0.578 - 0.289, 0.149, 0.017, 0.013, 0.028, 0.392, gray, steel)
      cyl(i * 0.589 - 0.2945, 0.149, -0.172, 0.022, 0.024, black, rubber, 0, h)
    }
    label(3, 0, 0.18, -0.2285, 0.45, 0.19, 0, Math.PI)
    grip(-0.13, 0.022, 0.242, 0.195)
  }
  function crt(body = ivory) {
    box(0, 0.024, 0, 0.351, 0.048, 0.304, gray)
    housing(0, 0.222, -0.05, 0.397, 0.361, 0.414, body, paint, 0.045)
    housing(0, 0.222, 0.179, 0.485, 0.404, 0.177, body, paint, 0.03)
    housing(0, 0.237, 0.262, 0.435, 0.33, 0.036, 0x393831, rubber, 0.014)
    housing(0, 0.237, 0.28, 0.399, 0.301, 0.059, 0x203031, glass, 0.022)
    for (let k = 0; k < 3; k++) dial(0.164 - k * 0.037, 0.046, 0.267, 0.011)
    label(5, -0.139, 0.047, 0.268, 0.126, 0.046)
    label(3, 0, 0.408, -0.079, 0.32, 0.19, -h)
    label(3, 0, 0.212, -0.2576, 0.28, 0.19, 0, Math.PI)
  }
  function keyboard() {
    housing(0, 0.021, 0, 0.391, 0.042, 0.164, ivory)
    label(11, 0, 0.0425, 0, 0.356, 0.151, -h)
  }
  function journal(n = 4) {
    const colors = [rust, green, 0x8a734d, 0x713733, 0x353943]
    let y = 0
    for (let i = 0; i < n; i++) {
      const b = range(0.018, 0.046),
        w = range(0.185, 0.236),
        d = range(0.241, 0.296)
      local(range(-0.02, 0.02), y, 0, range(-0.21, 0.21), () => {
        box(0, b / 2, 0, w - 0.007, b - 0.003, d - 0.008, 0xe7d8ad, paint)
        const col = colors[Math.floor(rnd() * colors.length)]
        box(0, b - 0.001, 0, w, 0.003, d, col)
        box(-w * 0.5, b * 0.5, 0, 0.008, b, d, col)
        if (i === n - 1) label(8, 0, b + 0.001, -0.027, w * 0.76, d * 0.36, -h)
      })
      y += b
    }
  }
  function bottle(x, y, z, col = 0x37462a, s = 1) {
    cyl(x, y + 0.091 * s, z, 0.039 * s, 0.182 * s, col, glass)
    cyl(x, y + 0.206 * s, z, 0.039 * s, 0.048 * s, col, glass, 0, 0, 10, 0.42)
    cyl(x, y + 0.25 * s, z, 0.0164 * s, 0.044 * s, col, glass)
    cyl(x, y + 0.278 * s, z, 0.02 * s, 0.015 * s, gray, steel)
    cyl(x, y + 0.096 * s, z, 0.04 * s, 0.081 * s, 0xd3bb89, paint)
    label(9, x, y + 0.096 * s, z + 0.04 * s, 0.049 * s, 0.07 * s)
  }
  function jar(x, y, z, s = 1) {
    cyl(x, y + 0.057 * s, z, 0.043 * s, 0.114 * s, 0x653717, glass)
    cyl(x, y + 0.119 * s, z, 0.043 * s, 0.016 * s, black, rubber)
    if (rnd() < 0.7) cyl(x, y + 0.06 * s, z, 0.044 * s, 0.063 * s, ivory, paint)
  }
  function mug(x, y, z) {
    cyl(x, y + 0.053, z, 0.048, 0.106, ivory, paint, 0, 0, 15)
    cyl(x, y + 0.106, z, 0.045, 0.002, 0x403b2a, paint)
    cyl(x, y + 0.103, z, 0.049, 0.005, green, steel, 0, 0, 15)
    cord(
      [
        [x + 0.041, y + 0.088, z],
        [x + 0.081, y + 0.081, z],
        [x + 0.075, y + 0.039, z],
        [x + 0.043, y + 0.02, z],
      ],
      0.007,
      ivory,
      paint,
      10,
    )
  }
  function wheel(x, z) {
    cyl(x, 0.059, z, 0.058, 0.037, black, rubber, h, 0, 14)
    cyl(x, 0.059, z, 0.032, 0.044, chrome, steel, h, 0, 14)
    box(x - 0.027, 0.093, z - 0.024, 0.087, 0.073, 0.01, gray, steel, 0, 0, 0.43)
    cyl(x - 0.035, 0.129, z, 0.024, 0.044, chrome)
  }
  function trolley() {
    block(1.14, 0.765)
    const w = 1.125,
      d = 0.68
    for (const s of [-1, 1])
      for (const t of [-1, 1]) {
        wheel(s * 0.48, t * 0.271)
        cyl(s * 0.54, 0.539, t * 0.31, 0.022, 0.814, chrome)
        cyl(s * 0.54, 0.945, t * 0.31, 0.025, 0.024, black, rubber)
      }
    for (const y of [0.171, 0.496, 0.852]) {
      housing(0, y, 0, w, 0.053, d, blue)
      box(0, y + 0.027, 0, w - 0.049, 0.003, d - 0.049, 0x424942, paint)
      box(0, y + 0.037, -0.334, w, 0.072, 0.012, green)
      for (const s of [-1, 1]) box(s * 0.554, y + 0.038, 0, 0.019, 0.072, 0.661, green)
    }
    for (const s of [-1, 1]) {
      cord(
        [
          [s * 0.54, 0.93, -0.304],
          [s * 0.54, 1, -0.297],
          [s * 0.54, 1.014, -0.184],
          [s * 0.54, 1.014, 0.184],
          [s * 0.54, 1, 0.297],
          [s * 0.54, 0.93, 0.304],
        ],
        0.016,
        chrome,
        steel,
        16,
      )
      cyl(s * 0.54, 1.015, 0, 0.021, 0.319, black, rubber, h)
    }
    label(5, 0, 0.852, 0.341, 0.102, 0.044)
    local(-0.202, 0.881, 0, -0.055, scope)
    local(0.286, 0.881, -0.059, 0.091, () => meter(gray))
    local(0.275, 1.045, -0.052, -0.051, () => meter())
    local(-0.225, 1.202, -0.015, 0.13, () => journal(3))
    jar(-0.018, 1.202, 0.128, 0.91)
    mug(0.352, 0.881, 0.205)
    local(-0.221, 0.525, 0.01, 0.092, () => meter())
    local(0.273, 0.525, -0.037, 0.11, () => journal(5))
    box(-0.23, 0.304, 0, 0.489, 0.205, 0.53, 0x786744, paint)
    box(-0.23, 0.407, 0, 0.111, 0.004, 0.534, 0xa29a78, paint)
    label(6, -0.234, 0.339, 0.2658, 0.105, 0.086)
    for (let k = 0; k < 3; k++) jar(0.147 + k * 0.117, 0.2, range(0.075, 0.22), range(0.89, 1.27))
    // Tangled lead from the oscilloscope to the trolley's cable tray.
    for (let i = 0; i < 2; i++) {
      const o = i * 0.048
      cord(
        [
          [-0.182 + o, 0.978, 0.256],
          [-0.161 + o, 0.962, 0.369],
          [-0.07 + o, 0.701, 0.406],
          [0.19 + o, 0.654, 0.385],
          [0.323 + o, 0.792, 0.311],
          [0.31 + o, 0.54, 0.142],
        ],
        0.0067,
        i ? wire : rust,
      )
    }
    cord(
      [
        [0.308, 1.114, -0.211],
        [0.316, 1.115, -0.383],
        [0.446, 0.702, -0.443],
        [0.689, 0.083, -0.334],
        [0.73, 0.011, -0.254],
        [1.162, 0.011, 0.184],
        [1.072, 0.011, 0.54],
        [0.427, 0.012, 0.647],
        [0.053, 0.012, 0.445],
        [-0.134, 0.012, 0.622],
      ],
      0.009,
      wire,
      rubber,
      47,
    )
    box(-0.174, 0.023, 0.637, 0.114, 0.046, 0.045, black, rubber, 0.28)
  }
  local(-2, 0, 2.1, 0.733, trolley)

  function stool(tipped = false, col = green) {
    function seat() {
      cyl(0, 0.469, 0, 0.176, 0.054, col, rubber, 0, 0, 24)
      cyl(0, 0.438, 0, 0.165, 0.014, chrome, steel, 0, 0, 16)
      for (let i = 0; i < 4; i++) {
        const a = i * h + Math.PI / 4,
          x = Math.sin(a),
          z = Math.cos(a)
        pipe([x * 0.132, 0.444, z * 0.132], [x * 0.21, 0.018, z * 0.21])
        cyl(x * 0.21, 0.018, z * 0.21, 0.016, 0.036, wire, rubber, 0, 0, 8)
      }
      const ring = new T.TorusGeometry(0.183, 0.009, 5, 16)
      add(ring, steel, chrome, mat(0, 0.165, 0, 0, h))
    }
    if (tipped) {
      block(0.46, 0.535, 0, 0.246)
      local(0, 0.167, 0, 0, seat, h + 0.054)
    } else {
      block(0.403, 0.403)
      seat()
    }
  }
  function taskLight(col = green) {
    cyl(0, 0.022, 0, 0.127, 0.044, col, paint, 0, 0, 16, 0.76)
    for (let i of [-1, 1]) {
      const z = i * 0.021
      pipe([0, 0.04, z], [-0.202, 0.406, z], 0.011, gray)
      pipe([-0.202, 0.406, z], [0.178, 0.579, z], 0.011, chrome)
    }
    for (const [x, y] of [
      [0, 0.054],
      [-0.202, 0.406],
      [0.178, 0.579],
    ])
      cyl(x, y, 0, 0.024, 0.072, black, rubber, h)
    local(
      0.21,
      0.54,
      0,
      0,
      () => {
        cyl(0, 0.018, 0, 0.053, 0.123, col, paint)
        cyl(0, -0.079, 0, 0.117, 0.094, col, paint, 0, 0, 22, 0.45)
        cyl(0, -0.13, 0, 0.119, 0.011, chrome, steel, 0, 0, 22)
        cyl(0, -0.136, 0, 0.109, 0.004, ivory, paint, 0, 0, 22)
        cyl(0, -0.151, 0, 0.044, 0.046, 0xccbd94, glass, 0, 0, 12, 0.89)
      },
      0,
      0.681,
    )
    cord(
      [
        [-0.087, 0.026, 0],
        [-0.175, 0.011, -0.031],
        [-0.271, 0.007, -0.216],
        [-0.109, 0.007, -0.25],
      ],
      0.0058,
      wire,
      rubber,
      13,
    )
  }
  function drawers(x, open, col) {
    local(x, 0, 0, 0, () => {
      box(0, 0.426, -0.272, 0.609, 0.704, 0.056, 0x34382e)
      for (let s of [-1, 1]) box(0.292 * s, 0.431, 0, 0.026, 0.762, 0.635, col)
      for (let k = 0; k < 4; k++) {
        const y = 0.178 + 0.181 * k
        const slide = k === open ? 0.31 : rnd() * 0.024
        box(0, y - 0.088, 0, 0.563, 0.017, 0.591, gray)
        box(0, y - 0.067, slide, 0.52, 0.012, 0.554, 0x43423d)
        for (let s of [-1, 1]) box(s * 0.259, y - 0.012, slide, 0.017, 0.135, 0.553, gray)
        box(0, y, slide + 0.288, 0.559, 0.17, 0.033, col)
        grip(0, y, slide + 0.305, 0.201)
        if (k === open) {
          box(0, y - 0.02, 0.409, 0.31, 0.073, 0.235, 0xd5cba8, paint, 0.081)
          box(-0.068, y + 0.019, 0.446, 0.207, 0.007, 0.212, ivory, paint, -0.13)
        }
      }
    })
  }
  function bench(style = 0, col = blue) {
    block(2.42, 0.855)
    housing(0, 0.863, 0, 2.42, 0.075, 0.855, 0x6e6859)
    box(0, 0.899, 0, 2.392, 0.012, 0.833, 0x494944)
    box(0, 0.797, -0.336, 2.25, 0.093, 0.059, gray, steel)
    box(0, 0.784, 0.314, 2.252, 0.091, 0.07, col)
    for (let x of [-1.111, 1.111])
      for (let z of [-0.339, 0.339]) {
        box(x, 0.422, z, 0.068, 0.824, 0.068, col)
        box(x, 0.033, z, 0.085, 0.065, 0.087, black, rubber)
      }
    box(0, 0.163, -0.338, 2.23, 0.071, 0.051, gray, steel)
    drawers(0.757, style === 0 ? 3 : style, col)
    label(5, -0.883, 0.779, 0.3498, 0.154, 0.069)
    local(0, 0.905, 0, 0, () => {
      if (style === 0) {
        local(-0.276, 0, -0.129, -0.124, () => crt())
        local(-0.246, 0, 0.244, -0.037, keyboard)
        local(0.634, 0, 0, -0.085, scope)
        local(0.478, 0.32, -0.031, -0.091, () => journal(3))
        local(-0.952, 0, -0.125, 0.134, () => taskLight())
        local(-0.904, 0, 0.171, 0.208, () => journal(4))
        mug(0.132, 0, 0.166)
        jar(0.997, 0, 0.11, 1.21)
      } else if (style === 1) {
        local(-0.751, 0, -0.044, 0.112, scope)
        local(-0.676, 0.32, 0.018, -0.04, () => meter())
        local(0.931, 0, -0.09, -2.75, () => taskLight(0x883123))
        local(0.403, 0, 0.082, -0.34, () => journal(7))
        local(0.122, 0, -0.165, 0.094, () => journal(4))
        for (let i = 0; i < 4; i++)
          bottle(-0.34 + i * 0.128, 0, range(0.04, 0.24), i % 2 ? 0x333524 : 0x3b2016, range(0.75, 1.2))
      } else {
        local(0.546, 0, -0.076, -0.257, () => crt(0xbab6a3))
        local(-0.161, 0, 0.082, 0.22, () => meter())
        local(-0.23, 0.164, 0.077, 0.33, () => meter(gray))
        local(-0.834, 0, -0.212, 0.22, () => journal(5))
        for (let i = 0; i < 4; i++) jar(-1 + i * 0.14, 0, range(0.078, 0.266), range(0.8, 1.36))
      }
    })
    for (let i = 0; i < 3; i++) {
      const x = range(-0.84, 0.044),
        dx = range(-0.196, 0.226)
      cord(
        [
          [x, 0.19, -0.335],
          [x, 0.097, -0.144],
          [x + dx, 0.08, 0.045],
          [x + dx * 1.4, 0.343, 0.171],
          [x, 0.62, 0.008],
          [x - dx, 0.821, -0.236],
        ],
        0.008,
        i === 2 ? gray : wire,
      )
    }
  }

  function cabinet(col = ivory) {
    block(1.12, 0.745)
    box(0, 1.023, -0.271, 1.04, 1.938, 0.035, 0x5b6258)
    for (const s of [-1, 1]) {
      box(s * 0.522, 1.022, 0, 0.053, 1.938, 0.54, col)
      box(s * 0.264, 0.393, 0.28, 0.512, 0.652, 0.053, col)
      box(s * 0.059, 0.404, 0.339, 0.018, 0.201, 0.025, gray, steel)
      for (const z of [-0.218, 0.218]) cyl(0.451 * s, 0.045, z, 0.036, 0.09, gray)
    }
    for (let k = 0; k < 5; k++) box(0, 0.736 + 0.314 * k, 0, 1.085, 0.028, 0.558, col)
    box(0, 2.008, 0, 1.133, 0.041, 0.589, col)
    label(7, -0.254, 0.481, 0.309, 0.34, 0.189)
    for (let k = 0; k < 4; k++) {
      for (let i = 0; i < 7; i++) {
        if (rnd() < 0.34) continue
        const x = -0.415 + i * 0.139,
          z = range(-0.121, 0.143),
          y = 0.75 + 0.314 * k
        if (i % 3 === 0) bottle(x, y, z, 0x334343, 0.965)
        else jar(x, y, z, range(0.838, 1.392))
      }
    }
    // Missing panes, one remaining enamel door hanging open on its hinge.
    local(-0.511, 0.759, 0.282, -0.983, () => {
      for (let x of [0.017, 0.491]) box(x, 0.609, 0, 0.034, 1.219, 0.045, col)
      for (let y of [0.019, 1.196]) box(0.254, y, 0, 0.51, 0.039, 0.045, col)
      box(0.476, 0.388, 0.037, 0.017, 0.179, 0.038, gray, steel)
      block(0.507, 0.064, 0.25)
    })
    local(-0.197, 2.029, -0.012, 0.109, () => journal(3))
    box(0.218, 2.141, 0, 0.404, 0.224, 0.425, 0x8d7347, paint, 0.135)
  }
  function rack(col, height, style = 0) {
    block(0.777, 0.745)
    housing(0, height / 2 + 0.04, 0, 0.748, height, 0.682, col, paint, 0.022)
    box(0, 0.082, 0, 0.672, 0.164, 0.612, 0x333936)
    box(0, height / 2 + 0.042, 0.341, 0.666, height - 0.104, 0.033, black, rubber)
    for (let s of [-1, 1]) {
      box(s * 0.349, height / 2 + 0.039, 0.356, 0.019, height - 0.063, 0.031, chrome, steel)
      label(3, s * 0.375, 0.393, 0, 0.395, 0.324, 0, s * h)
      label(3, s * 0.375, height - 0.265, 0, 0.405, 0.249, 0, s * h)
    }
    for (let k = 0; k < Math.floor((height - 0.1) / 0.297); k++) {
      const y = height - 0.18 - k * 0.297
      const t = (style + k) % 5
      if (t === 4) {
        for (let i = 0; i < 4; i++) {
          const x = -0.185 + i * 0.114
          cord(
            [
              [x, y + 0.102, 0.353],
              [x - 0.037, y + 0.067, 0.478],
              [x - 0.104, y - 0.31 - rnd() * 0.319, 0.51],
              [x + 0.107, y - 0.277, 0.467],
              [x + 0.077, y - 0.111, 0.345],
            ],
            0.009,
            i === 3 ? rust : wire,
          )
        }
        continue
      }
      box(0, y, 0.377, 0.637, 0.287, 0.064, t ? gray : ivory)
      if (t === 0) {
        for (let x of [-0.122, 0.122]) label(2, x, y + 0.035, 0.41, 0.224, 0.139)
        dial(-0.163, y - 0.08, 0.41, 0.038)
        dial(0.16, y - 0.08, 0.41, 0.028, rust)
        label(5, 0, y - 0.083, 0.41, 0.131, 0.065)
      } else {
        label([0, 4, 3, 1][t], 0, y, 0.41, 0.525, 0.237)
        if (t === 3) for (let i = 0; i < 5; i++) dial((i - 2) * 0.101, y + 0.04, 0.412, 0.033)
      }
      for (let s of [-1, 1]) {
        box(s * 0.29, y, 0.448, 0.014, 0.186, 0.018, chrome, steel)
        for (let y1 of [-0.086, 0.086]) box(s * 0.29, y + y1, 0.431, 0.013, 0.013, 0.041, chrome, steel)
      }
    }
    if (style === 2) label(10, 0.022, height - 0.214, 0.424, 0.334, 0.176, 0, 0, -0.132)
    if (style === 3) label(6, -0.375, 1.04, 0, 0.232, 0.214, 0, -h)
  }
  function flask(height = 1.42, col = 0x337188) {
    block(0.336, 0.336)
    cyl(0, height * 0.45, 0, 0.147, height * 0.899, col, paint, 0, 0, 18)
    cyl(0, height * 0.946, 0, 0.147, height * 0.095, col, paint, 0, 0, 18, 0.307)
    cyl(0, height * 0.033, 0, 0.151, 0.085, gray, steel, 0, 0, 18)
    cyl(0, height * 0.69, 0, 0.149, 0.065, ivory, paint, 0, 0, 18)
    cyl(0, height + 0.04, 0, 0.041, 0.121, gray)
    cyl(0.015, height + 0.077, 0.022, 0.02, 0.152, 0xb49e59, steel, 0, h)
    cyl(0.083, height + 0.112, 0.031, 0.049, 0.048, gray, steel, h)
    cyl(0.083, height + 0.112, 0.056, 0.043, 0.006, ivory, paint, h)
    cyl(0, height + 0.134, 0, 0.062, 0.027, 0xaf3522, paint)
    label(5, 0, height * 0.621, 0.15, 0.107, 0.049)
    cord(
      [
        [-0.045, height + 0.072, 0.029],
        [-0.232, height * 0.961, 0.078],
        [-0.204, 0.35, 0.181],
        [-0.113, 0.023, 0.31],
        [0.192, 0.012, 0.284],
        [0.21, 0.015, 0.112],
      ],
      0.012,
    )
  }
  function crate() {
    block(0.763, 0.534)
    housing(0, 0.18, 0, 0.72, 0.36, 0.485, 0x60624c)
    box(0, 0.368, 0, 0.743, 0.036, 0.505, 0x535840)
    for (const s of [-1, 1]) {
      box(s * 0.21, 0.192, 0, 0.056, 0.38, 0.513, 0x393a30, steel)
      box(s * 0.209, 0.306, 0.258, 0.08, 0.11, 0.028, gray, steel)
      box(s * 0.209, 0.302, 0.276, 0.054, 0.068, 0.012, 0x3b3229, steel)
    }
    grip(0, 0.189, 0.244, 0.236)
    label(5, 0, 0.097, 0.244, 0.142, 0.062)
  }
  function camp() {
    block(2.012, 0.967)
    housing(0, 0.079, 0, 1.934, 0.158, 0.843, 0xbcab8b, textile, 0.061)
    local(
      -0.664,
      0.227,
      0,
      0.105,
      () => housing(0, 0, 0, 0.435, 0.191, 0.633, ivory, textile, 0.095),
      0.038,
      -0.143,
    )
    // Rucked sleeping bag, stitched baffles and a section hanging over the edge.
    const geom = new T.PlaneGeometry(1, 1, 68, 36),
      pos = geom.attributes.position
    for (let i = 0; i < pos.count; i++) {
      const u = pos.getX(i) + 0.5,
        v = 0.5 - pos.getY(i)
      const x = 0.969 - u * 1.382 + 0.033 * Math.sin(4 * v + 11 * u) + 0.145 * v
      const z = v - 0.391 - 0.019 * Math.sin(11 * u) + 0.045 * Math.sin(3.2 * u + v * 6)
      const y =
        0.212 +
        0.098 * Math.sin(v * 3.1416) +
        0.043 * Math.sin(v * 17 + u * 7) +
        0.026 * Math.cos(u * 41 + Math.sin(v * 6)) +
        0.019 * Math.sin(v * 37 + u * 19) -
        Math.max(0, z - 0.397) * 1.173
      pos.setXYZ(i, x, Math.max(0.011, y), z)
    }
    geom.computeVertexNormals()
    textile.mat.side = T.DoubleSide
    add(geom, textile, 0x6d7660, new T.Matrix4())
    for (let s of [-1, 1]) box(0, 0.09, 0.421 * s, 1.813, 0.012, 0.007, 0x795d47, textile)
    local(-1.187, 0, -0.031, 0.023, () => {
      box(0, 0.138, 0, 0.374, 0.276, 0.44, 0xa98461, paint)
      mug(-0.052, 0.277, 0.047)
      bottle(0.074, 0.276, -0.119, 0x603924, 0.86)
    })
    bottle(-1.196, 0, 0.318)
    bottle(-1.057, 0, 0.416, 0x633619, 0.87)
    local(0.924, 0, 0.712, 0.33, () => journal(2))
    local(-0.716, 0.044, 0.61, -0.46, () => bottle(0, 0, 0), 0, h)
  }
  function extension() {
    cord(
      [
        [-0.267, 0.172, -0.874],
        [-0.671, 0.014, -0.723],
        [-0.48, 0.013, 0.158],
        [-0.779, 0.013, 0.678],
        [-1.056, 0.013, 0.272],
        [-0.478, 0.017, 0.214],
        [0.103, 0.013, 0.471],
        [0.423, 0.013, 0.212],
        [0.157, 0.013, 0.098],
        [-0.021, 0.022, 0.533],
        [0.233, 0.013, 0.67],
        [0.715, 0.013, 0.469],
      ],
      0.01,
      0x9b441a,
      rubber,
      68,
    )
    local(0.838, 0.026, 0.465, 0.063, () => {
      housing(0, 0, 0, 0.293, 0.048, 0.067, ivory)
      for (let i = 0; i < 4; i++) cyl(-0.094 + 0.063 * i, 0.024, 0, 0.025, 0.004, 0x292624, rubber)
    })
  }

  bay(1, 6.732, () => bench(2, ivory))
  bay(1, 5.653, () => stool(false), -0.085, 0.157)
  bay(2, 6.821, () => rack(green, 2.19, 1), -0.808)
  bay(2, 6.821, () => rack(blue, 2.19, 3))
  bay(2, 6.812, () => rack(blue, 1.671, 2), 0.809, -0.055)
  bay(2, 5.274, extension)
  bay(3, 6.426, camp, 0, -0.137)
  bay(4, 6.804, cabinet, -0.641, 0.058)
  bay(4, 6.598, () => flask(1.468), 0.451, 0.123)
  bay(4, 6.491, () => flask(1.258, 0x5b6056), 0.795, -0.071)
  bay(5, 6.366, crate, -0.744, 0.378)
  bay(
    5,
    6.685,
    () => {
      crate()
      local(0, 0.386, 0, 0.067, crate)
    },
    0.131,
  )
  bay(6, 6.857, () => cabinet(blue), -0.482, 0.013)
  bay(6, 6.733, () => rack(green, 1.892, 2), 0.681, -0.119)
  bay(6, 5.355, () => stool(true), -0.197, 0.835)
  bay(7, 6.717, () => bench(0))
  bay(7, 5.556, () => stool(false, 0xa24e33), -0.839, 0.477)
  bay(7, 5.32, extension, 0.177)
  bay(8, 6.655, () => bench(1, ivory), 0.081, -0.041)
  bay(8, 5.53, () => stool(true, 0x343838), 0.63, -0.541)
  bay(10, 6.11, () => stool(true), 0.488, 1.819)
  bay(12, 6.752, () => bench(2, green))
  bay(12, 5.387, () => stool(false), -0.516, -0.399)
  bay(13, 6.931, () => rack(blue, 2.177, 0), -0.683)
  bay(13, 6.872, () => rack(0x999e93, 1.844, 1), 0.151)
  bay(13, 6.676, () => flask(1.523), 0.895, -0.127)
  bay(
    14,
    6.049,
    () => {
      crate()
      local(0, 0.386, 0, 0.039, () => meter())
    },
    -0.634,
    -0.217,
  )
  bay(14, 6.498, crate, 0.163, 0.481)
  bay(15, 6.791, () => cabinet(0xb1b7a6), -0.316, -0.057)

  for (const [idx, f] of finishes.entries()) {
    if (!f.indices.length) continue
    const g = new T.BufferGeometry()
    g.setAttribute('position', new T.Float32BufferAttribute(f.p, 3))
    g.setAttribute('normal', new T.Float32BufferAttribute(f.n, 3))
    g.setAttribute('uv', new T.Float32BufferAttribute(f.uv, 2))
    g.setAttribute('color', new T.Float32BufferAttribute(f.color, 3))
    g.setIndex(f.indices)
    const mesh = new T.Mesh(g, f.mat)
    mesh.name =
      'Lab furnishings / ' + ['enamel', 'steel', 'cloth', 'rubber', 'glass', 'plates', 'graticule'][idx]
    mesh.castShadow = mesh.receiveShadow = true
    scene.add(mesh)
  }
}
