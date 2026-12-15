// Runtime skeleton for the portrait, written by tools/akella.py.
// The baked mesh is the bind state. Bones turn relative to that pose, so an
// untouched skeleton leaves the body, strands and collapse exactly as baked.
import * as THREE from 'three'

export async function loadRig() {
  const response = await fetch(THREE.DefaultLoadingManager.resolveURL('./akella-rig.dat'))
  if (!response.ok) return null
  const data = await new Response(
    response.body.pipeThrough(new DecompressionStream('gzip')),
  ).arrayBuffer()
  const size = new Uint32Array(data, 0, 1)[0]
  const { bones } = JSON.parse(new TextDecoder().decode(new Uint8Array(data, 4, size)))
  let offset = 4 + size
  const take = (count) => {
    const block = new Uint8Array(data, offset, count)
    offset += count
    return block
  }
  return { bones, take }
}

// Joint matrices in specimen space (millimetres). current * bind^-1 for each
// bone, refreshed by update(). Points are skinned on the CPU with the same
// matrices the GPU uses for the body.
export function createRig(group, body, paths, { bones: spec, take }) {
  const g = body.geometry,
    vertices = g.attributes.position.count
  g.setAttribute('skinIndex', new THREE.BufferAttribute(take(vertices * 4), 4))
  g.setAttribute('skinWeight', new THREE.BufferAttribute(take(vertices * 4), 4, true))
  const points = paths.reduce((n, p) => n + p.count, 0)
  const pointIndex = take(points * 4),
    pointWeight = take(points * 4)

  const holder = new THREE.Group()
  holder.name = '07 / skeleton'
  const bones = spec.map((b) => {
    const bone = new THREE.Bone()
    bone.name = b.name
    bone.position.fromArray(b.position)
    bone.quaternion.fromArray(b.quaternion)
    bone.scale.fromArray(b.scale)
    return bone
  })
  spec.forEach((b, i) => {
    if (b.parent >= 0) return bones[b.parent].add(bones[i])
    const root = new THREE.Group()
    root.matrixAutoUpdate = false
    root.matrix.fromArray(b.frame)
    root.add(bones[i])
    holder.add(root)
  })
  group.add(holder)
  group.updateMatrixWorld(true)
  const toLocal = group.matrixWorld.clone().invert()
  const local = (bone, out) => out.multiplyMatrices(toLocal, bone.matrixWorld)
  const bindInverse = bones.map((bone) => local(bone, new THREE.Matrix4()).invert())
  // The body sits at the group origin, so its bind matrix is the group's.
  body.bind(
    new THREE.Skeleton(
      bones,
      bones.map((bone) => bone.matrixWorld.clone().invert()),
    ),
    group.matrixWorld,
  )
  body.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 1170, 0), 1540)
  const rest = bones.map((bone) => bone.quaternion.clone())
  const restPosition = bones.map((bone) => bone.position.clone())
  const byName = Object.fromEntries(bones.map((bone, i) => [bone.name, i]))

  // The baked weights fade the head into the neck across the whole lower
  // face (the mouth followed the neck ~75%), so a turning head sheared the
  // face. Everything above a jawline that slants from under the chin up to
  // the nape now follows the head; the blend into the neck sits in a 40 mm
  // band below it. Strand points rooted on the face get the same weights.
  {
    const head = byName.Head, neck = byName.Neck
    const H = new THREE.Vector3().setFromMatrixPosition(local(bones[head], new THREE.Matrix4()))
    const firm = (indices, weights, k, x, y, z) => {
      const dx = x - H.x, dy = y - H.y, dz = z - H.z
      if (dy < -175 || Math.abs(dx) > 140) return
      let headW = 0, both = 0
      for (let j = 0; j < 4; j++) {
        const b = indices[k + j], w = weights[k + j]
        if (b === head) headW += w
        if (b === head || b === neck) both += w
      }
      if (both < 0.85 * 255) return // shoulders, collar
      const jaw = Math.min(-35, Math.max(-145, -70 - 0.5 * (dz + 30)))
      const u = Math.min(1, Math.max(0, (dy - jaw + 30) / 40))
      const target = 255 * u * u * (3 - 2 * u)
      if (target <= headW + 1) return
      let slot = -1
      for (let j = 0; j < 4; j++) if (indices[k + j] === head) slot = j
      if (slot < 0) {
        slot = 0
        for (let j = 1; j < 4; j++) if (weights[k + j] < weights[k + slot]) slot = j
        headW = 0
        indices[k + slot] = head
        weights[k + slot] = 0
      }
      const rest = 255 - headW, keep = rest > 0 ? (255 - target) / rest : 0
      let sum = 0
      for (let j = 0; j < 4; j++) if (j !== slot) sum += weights[k + j] = Math.round(weights[k + j] * keep)
      weights[k + slot] = 255 - sum
    }
    const position = g.attributes.position, si = g.attributes.skinIndex.array, sw = g.attributes.skinWeight.array
    for (let i = 0; i < vertices; i++) firm(si, sw, 4 * i, position.getX(i), position.getY(i), position.getZ(i))
    let k = 0
    for (const p of paths)
      for (let i = 0; i < p.count; i++, k += 4) {
        const o = i * p.stride
        firm(pointIndex, pointWeight, k, p.points[o], p.points[o + 1], p.points[o + 2])
      }
  }

  // The head as an ellipsoid in its bone's axes, spanning everything the head bone carries (bind
  // pose, 2nd to 98th percentile on each axis, drawn in a little so it stays within the cheeks), so
  // filaments that belong to the arms and torso can be kept outside it as the head turns and bows
  // into them. headShare: per strand point, how much of it rides on the head (strands grown on the
  // face stay where they were grown).
  const headShape = (() => {
    const head = byName.Head
    const toHead = bindInverse[head]
    const si = g.attributes.skinIndex.array, sw = g.attributes.skinWeight.array, pos = g.attributes.position
    const v = new THREE.Vector3(), axes = [[], [], []]
    for (let i = 0; i < vertices; i++) {
      let w = 0
      for (let j = 0; j < 4; j++) if (si[4 * i + j] === head) w += sw[4 * i + j]
      if (w < 0.95 * 255) continue
      v.fromBufferAttribute(pos, i).applyMatrix4(toHead)
      axes[0].push(v.x), axes[1].push(v.y), axes[2].push(v.z)
    }
    const span = axes.map((a) => {
      a.sort((p, q) => p - q)
      return [a[Math.floor(0.02 * (a.length - 1))], a[Math.floor(0.98 * (a.length - 1))]]
    })
    const centre = new THREE.Vector3(...span.map(([lo, hi]) => (lo + hi) / 2))
    const radii = new THREE.Vector3(...span.map(([lo, hi]) => 0.46 * (hi - lo)))
    const shape = new THREE.Matrix4().compose(centre, new THREE.Quaternion(), radii)
    let k = 0
    for (const p of paths) {
      p.headShare = new Float32Array(p.count)
      for (let i = 0; i < p.count; i++, k += 4)
        for (let j = 0; j < 4; j++) if (pointIndex[k + j] === head) p.headShare[i] += pointWeight[k + j] / 255
    }
    // unit: unit sphere to specimen space now; inverse: back; radius: its mean in millimetres.
    return { shape, unit: new THREE.Matrix4(), inverse: new THREE.Matrix4(), radius: 0 }
  })()

  const jointNow = new Float32Array(bones.length * 12)
  // Joints for the strands: the arms' swing without their twist, hands
  // riding rigidly on the forearms. The matter follows where the arms go,
  // but turning a hand no longer spins the arcs rooted on it.
  const steady = new Float32Array(bones.length * 12)
  const scratch = new THREE.Matrix4()
  function refresh(joint) {
    holder.updateMatrixWorld(true)
    bones.forEach((bone, i) => {
      const e = local(bone, scratch).multiply(bindInverse[i]).elements
      const o = i * 12
      // Rows of the upper 3x4 block.
      joint[o] = e[0]; joint[o + 1] = e[4]; joint[o + 2] = e[8]; joint[o + 3] = e[12]
      joint[o + 4] = e[1]; joint[o + 5] = e[5]; joint[o + 6] = e[9]; joint[o + 7] = e[13]
      joint[o + 8] = e[2]; joint[o + 9] = e[6]; joint[o + 10] = e[10]; joint[o + 11] = e[14]
    })
  }
  // Blend the four weighted joint matrices, then apply to (x, y, z).
  const m = new Float32Array(12)
  function blend(indices, weights, k, joint = jointNow) {
    m.fill(0)
    for (let j = 0; j < 4; j++) {
      const w = weights[k + j] / 255
      if (!w) continue
      const o = indices[k + j] * 12
      for (let c = 0; c < 12; c++) m[c] += w * joint[o + c]
    }
  }
  function transform(src, s, dst, d) {
    const x = src[s], y = src[s + 1], z = src[s + 2]
    dst[d] = m[0] * x + m[1] * y + m[2] * z + m[3]
    dst[d + 1] = m[4] * x + m[5] * y + m[6] * z + m[7]
    dst[d + 2] = m[8] * x + m[9] * y + m[10] * z + m[11]
  }

  // Strand guides keep a pristine copy. Skinned points overwrite the live
  // arrays the filament builder already reads every frame.
  const pristine = paths.map((p) => p.points.slice())
  function skinPaths() {
    let k = 0
    paths.forEach((p, n) => {
      const src = pristine[n],
        dst = p.points
      for (let i = 0; i < p.count; i++, k += 4) {
        blend(pointIndex, pointWeight, k, steady)
        const s = i * p.stride
        transform(src, s, dst, s)
        if (p.stride === 6) transform(src, s + 3, dst, s + 3)
      }
    })
  }

  // The twist-free version of a pose for the steady joints.
  const hands = new Set(bones.filter((b) => /^(Left|Right)Hand/.test(b.name)).map((b) => b.name))
  const forearmAxis = Object.fromEntries(
    ['Left', 'Right'].map((s) => [s + 'ForeArm', bones[byName[s + 'Hand']].position.clone().normalize()]),
  )
  const swing = new THREE.Quaternion(), turn = new THREE.Quaternion(), along = new THREE.Vector3()
  function untwisted(pose) {
    const out = {}
    for (const [key, value] of Object.entries(pose)) {
      if (hands.has(key)) continue
      const axis = forearmAxis[key]
      if (!axis) {
        out[key] = value
        continue
      }
      along.set(value.x, value.y, value.z).projectOnVector(axis)
      turn.set(along.x, along.y, along.z, value.w).normalize()
      out[key] = swing.copy(value).multiply(turn.invert()).clone()
    }
    return out
  }

  let posed = false
  // offsets: { boneName: quaternion relative to the baked pose,
  //            'boneName.position': translation in the bone's parent space }.
  function set(pose) {
    bones.forEach((bone, i) => {
      bone.quaternion.copy(rest[i])
      bone.position.copy(restPosition[i])
    })
    posed = false
    for (const [key, value] of Object.entries(pose)) {
      const [name, channel] = key.split('.')
      const i = byName[name]
      if (i === undefined) throw Error('Unknown bone ' + name)
      if (channel === 'position') {
        bones[i].position.add(value)
        posed ||= value.lengthSq() > 1e-12
        continue
      }
      bones[i].quaternion.multiply(value)
      posed ||= value.w < 0.999999
    }
  }
  function apply(pose) {
    set(untwisted(pose))
    refresh(steady)
    set(pose)
    refresh(jointNow)
    local(bones[byName.Head], headShape.unit).multiply(headShape.shape)
    headShape.inverse.copy(headShape.unit).invert()
    const u = headShape.unit.elements // the bone carries a scale: radii in specimen millimetres
    headShape.radius = (Math.hypot(u[0], u[1], u[2]) + Math.hypot(u[4], u[5], u[6]) + Math.hypot(u[8], u[9], u[10])) / 3
    if (posed) skinPaths()
    else paths.forEach((p, n) => p.points.set(pristine[n]))
  }

  // Positions of the body at a given pose, for systems seeded once on load.
  function bodyAt(pose) {
    apply(pose)
    const index = g.attributes.skinIndex.array,
      weight = g.attributes.skinWeight.array,
      src = g.attributes.position.array,
      out = new Float32Array(src.length)
    for (let v = 0; v < vertices; v++) {
      blend(index, weight, v * 4)
      transform(src, v * 3, out, v * 3)
    }
    apply({})
    return out
  }

  refresh(jointNow)
  return { apply, bodyAt, bones: byName, holder, headShape }
}
